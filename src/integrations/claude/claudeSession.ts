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

const VALIDATE_PROMPT = (originalPrompt: string, raw: string) =>
  `Here is the code context you were completing:\n${originalPrompt}\n\nYour completion was:\n${raw}\n\nCheck only for formatting problems: markdown fences, backtick wrappers, XML tags, or explanatory prose mixed into code. If the completion is clean insertable code, output it unchanged. If it has formatting problems, output the corrected version. Only output exactly SKIP if the completion is empty or pure prose with no code value.`;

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

  /** Lazy validator session used for Turn 2. Uses validationModel. */
  private validator: ClaudeSession | null = null;

  constructor(private config: Config, private readonly modelOverride?: string) {}

  private get effectiveModel(): string {
    return this.modelOverride ?? this.config.model;
  }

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
        model: this.effectiveModel,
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
   * Send one message and collect the full response text up to the next
   * "result" boundary. Handles cancellation by draining in the background.
   */
  private async _sendAndReceive(
    content: string,
    token: vscode.CancellationToken
  ): Promise<{ text: string; partial: boolean }> {
    if (!this.outputIterator || !this.isReady) {
      await this.start();
    }

    if (token.isCancellationRequested) {
      return { text: "", partial: true };
    }

    const userMessage: SDKUserMessage = {
      type: "user",
      session_id: this.sessionId ?? "",
      message: {
        role: "user",
        content,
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

    // Collect response messages
    let accumulated = "";
    const startTime = Date.now();

    try {
      while (true) {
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
      this.reset();
      throw new ClaudeCliError("Session error", err);
    }

    return { text: accumulated.trim(), partial: token.isCancellationRequested };
  }

  /**
   * Run the validation turn on a raw completion. Used by the parent session
   * to call into the validator's warm session.
   */
  async validate(originalPrompt: string, raw: string, token: vscode.CancellationToken): Promise<string> {
    if (this.drainPromise) {
      await this.drainPromise;
      this.drainPromise = null;
    }
    const result = await this._sendAndReceive(VALIDATE_PROMPT(originalPrompt, raw), token);
    return result.partial ? "" : result.text;
  }

  /**
   * Send a completion request and collect the response.
   *
   * When validateCompletions is enabled a second lightweight turn is sent to
   * the validator session (haiku by default) to confirm or correct the output.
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

    // Turn 1 — Generate
    const turn1 = await this._sendAndReceive(prompt, token);
    if (turn1.partial || turn1.text.trim() === "SKIP") {
      return { text: "", partial: turn1.partial };
    }

    // Turn 2 — Validate / Correct
    if (this.config.validateCompletions && !token.isCancellationRequested) {
      // Lazily create the validator session with the configured validation model
      if (!this.validator) {
        this.validator = new ClaudeSession(this.config, this.config.validationModel);
      }

      const validated = await this.validator.validate(prompt, turn1.text, token);

      if (token.isCancellationRequested || validated.trim() === "SKIP" || validated === "") {
        return { text: "", partial: token.isCancellationRequested };
      }

      return { text: validated.trim(), partial: false };
    }

    return { text: turn1.text, partial: false };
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
6. If completing a partial token (e.g. prefix ends with "ret"), continue it (e.g. "urn a + b").
7. If no insertion is appropriate, output exactly: SKIP`;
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
    if (this.validator) {
      this.validator.reset();
    }
  }

  dispose(): void {
    this.reset();
    if (this.validator) {
      this.validator.dispose();
      this.validator = null;
    }
  }
}
