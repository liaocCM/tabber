import { query } from "@anthropic-ai/claude-agent-sdk";
import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import * as vscode from "vscode";
import { homedir } from "os";
import { join, dirname } from "path";
import { existsSync } from "fs";
import { Config } from "../../core/config";
import { log, logError } from "../../core/logger";
import { AIProvider } from "../aiProvider";
import { AIProviderError, CompletionResult } from "../types";

/**
 * Ensure common binary paths are in PATH for the subprocess.
 * VS Code's extension host often has a minimal PATH that misses
 * nvm, homebrew, and ~/.local/bin.
 */
function ensurePath(currentPath: string): string {
  const home = homedir();
  const candidates = [
    // node via nvm
    process.execPath ? dirname(process.execPath) : "",
    // claude CLI common locations
    join(home, ".local", "bin"),
    join(home, ".claude", "bin"),
    "/usr/local/bin",
    "/opt/homebrew/bin",
  ].filter((p) => p && existsSync(p));

  const existing = new Set(currentPath.split(":"));
  const missing = candidates.filter((p) => !existing.has(p));

  if (missing.length > 0) {
    return [...missing, currentPath].join(":");
  }
  return currentPath;
}

export class ClaudeCliError extends AIProviderError {
  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = "ClaudeCliError";
  }
}

type PromptResolver = {
  message: SDKUserMessage;
  resolve: () => void;
};

/**
 * Persistent Claude session using streaming input mode.
 * Keeps the subprocess warm between requests for ~2-3s latency
 * instead of ~12s cold start each time.
 */
export class ClaudeSession implements AIProvider {
  private outputIterator: AsyncGenerator<SDKMessage, void> | null = null;
  private promptQueue: PromptResolver[] = [];
  private inputResolve: ((value: IteratorResult<SDKUserMessage, void>) => void) | null = null;
  private isReady = false;
  private sessionId: string | null = null;
  private abortController: AbortController | null = null;
  /**
   * When a request is cancelled mid-stream, we drain the iterator to the
   * next "result" boundary in the background so it is clean for the next
   * call. Any subsequent getCompletion() awaits this promise first.
   */
  private drainPromise: Promise<void> | null = null;

  constructor(private config: Config) {}

  /**
   * Start the persistent session
   */
  async start(): Promise<void> {
    if (this.outputIterator) {
      return;
    }

    log("Starting persistent Claude session...");

    this.abortController = new AbortController();

    // Create async iterable for streaming input mode
    const self = this;
    const inputStream: AsyncIterable<SDKUserMessage> = {
      [Symbol.asyncIterator]() {
        return {
          next(): Promise<IteratorResult<SDKUserMessage, void>> {
            // If there's a queued prompt, return it immediately
            const queued = self.promptQueue.shift();
            if (queued) {
              queued.resolve();
              return Promise.resolve({ value: queued.message, done: false });
            }

            // Otherwise, wait for the next prompt
            return new Promise((resolve) => {
              self.inputResolve = resolve;
            });
          },
          return(): Promise<IteratorResult<SDKUserMessage, void>> {
            return Promise.resolve({ value: undefined, done: true });
          },
        };
      },
    };

    // Remove CLAUDECODE env to avoid nested session detection
    // Ensure node/claude are in PATH (nvm/homebrew may not be in VS Code's PATH)
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (key !== "CLAUDECODE" && value !== undefined) {
        env[key] = value;
      }
    }
    env.PATH = ensurePath(env.PATH || "");

    this.outputIterator = query({
      prompt: inputStream,
      options: {
        model: this.config.model,
        maxTurns: 1,
        allowedTools: [],
        systemPrompt: this.getSystemPrompt(),
        env,
        abortController: this.abortController,
        includePartialMessages: true,
      },
    });

    // Warm up: consume the init message
    try {
      const first = await this.outputIterator.next();
      if (!first.done && first.value.type === "system" && first.value.subtype === "init") {
        this.sessionId = first.value.session_id;
        this.isReady = true;
        log(`Session ready (id: ${this.sessionId}, model: ${first.value.model})`);
      }
    } catch (err) {
      logError("Failed to start Claude session", err);
      this.outputIterator = null;
      throw new ClaudeCliError("Failed to start Claude session", err);
    }
  }

  /**
   * Send a completion request and collect the response.
   *
   * When a request is cancelled mid-stream, we drain the output iterator to
   * the next "result" boundary in the background. Any subsequent call awaits
   * that drain before sending a new message, keeping the iterator clean.
   */
  async getCompletion(
    prompt: string,
    token: vscode.CancellationToken
  ): Promise<CompletionResult> {
    // Await any background drain from a previous cancelled request so the
    // output iterator is at a clean "result" boundary before we push a new
    // message into the input stream.
    if (this.drainPromise) {
      await this.drainPromise;
      this.drainPromise = null;
    }

    if (!this.outputIterator || !this.isReady) {
      await this.start();
    }

    if (token.isCancellationRequested) {
      return { text: "", partial: false };
    }

    const userMessage: SDKUserMessage = {
      type: "user",
      session_id: this.sessionId ?? "",
      message: {
        role: "user",
        content: prompt,
      },
      parent_tool_use_id: null,
    };

    // Push the message into the input stream
    if (this.inputResolve) {
      const resolve = this.inputResolve;
      this.inputResolve = null;
      resolve({ value: userMessage, done: false });
    } else {
      await new Promise<void>((resolve) => {
        this.promptQueue.push({ message: userMessage, resolve });
      });
    }

    // Collect response messages. Check cancellation before each blocking
    // read so we can drain the iterator in the background and return early.
    let accumulated = "";
    const startTime = Date.now();

    try {
      while (true) {
        // Check cancellation before blocking on the next message.
        if (token.isCancellationRequested) {
          this.drainPromise = this.drainToResult();
          return { text: accumulated.trim(), partial: true };
        }

        const next = await this.outputIterator!.next();
        if (next.done) {
          break;
        }

        const message = next.value;

        if (message.type === "stream_event") {
          const delta = (message as any).event?.delta;
          if (delta?.type === "text_delta" && typeof delta.text === "string") {
            accumulated += delta.text;
          }
        } else if (message.type === "assistant") {
          // Full assistant message — extract text content
          const content = (message as any).message?.content;
          if (Array.isArray(content)) {
            for (const block of content) {
              if (block.type === "text") {
                accumulated = block.text;
              }
            }
          }
        } else if (message.type === "result") {
          const elapsed = Date.now() - startTime;
          log(`Session response (${elapsed}ms): ${accumulated.length} chars`);
          break;
        }
      }
    } catch (err) {
      logError("Error reading session response", err);
      // Session may be dead, reset
      this.reset();
      throw new ClaudeCliError("Session error", err);
    }

    return { text: accumulated.trim(), partial: token.isCancellationRequested };
  }

  /**
   * Drain the output iterator to the next "result" message so the session
   * is at a clean boundary for the next request. Called in the background
   * after a cancellation.
   */
  private async drainToResult(): Promise<void> {
    if (!this.outputIterator) {
      return;
    }
    try {
      while (true) {
        const next = await this.outputIterator.next();
        if (next.done || next.value.type === "result") {
          break;
        }
      }
    } catch {
      // If the drain fails, reset the session so the next call gets a fresh one.
      this.reset();
    }
  }

  private getSystemPrompt(): string {
    return `You are a fill-in-the-middle code completion engine.

You receive code with <prefix> (before cursor) and <suffix> (after cursor).
Output ONLY the code to insert between them.

RULES:
1. Raw code only. No backticks, no markdown, no explanations, no XML tags.
2. Never refuse. Always output code.
3. NEVER repeat text from <prefix> or <suffix>. Only output NEW code.
4. Prefer short completions (1-3 lines). Complete the current statement first.
5. Match existing indentation and style exactly.
6. If completing a partial token (e.g. prefix ends with "ret"), continue it (e.g. "urn a + b").`;
  }

  /**
   * Reset the session (e.g., after error)
   */
  reset(): void {
    log("Resetting Claude session");
    if (this.abortController) {
      this.abortController.abort();
    }
    this.outputIterator = null;
    this.isReady = false;
    this.sessionId = null;
    this.inputResolve = null;
    this.promptQueue = [];
    this.abortController = null;
    this.drainPromise = null;
  }

  dispose(): void {
    this.reset();
  }
}
