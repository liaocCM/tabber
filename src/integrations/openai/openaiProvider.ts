import * as vscode from "vscode";
import { Config } from "../../core/config";
import { log, logError } from "../../core/logger";
import { AIProvider } from "../aiProvider";
import { AIProviderError, CompletionResult } from "../types";

/**
 * OpenAI-compatible provider for local model servers (Ollama, LM Studio, etc.)
 * or any API that implements the OpenAI chat completions spec.
 *
 * Configure via:
 *   claude-autocomplete.provider = "openai-compatible"
 *   claude-autocomplete.apiBaseUrl = "http://localhost:11434"  // e.g. Ollama
 *   claude-autocomplete.apiKey = "ollama"                      // placeholder if not required
 *   claude-autocomplete.model = "codellama"
 */
export class OpenAIProvider implements AIProvider {
  private readonly systemPrompt = `You are a fill-in-the-middle code completion engine.

You receive code with <prefix> (before cursor) and <suffix> (after cursor).
Output ONLY the code to insert between them.

RULES:
1. Raw code only. No backticks, no markdown, no explanations, no XML tags.
2. Never refuse. Always output code.
3. NEVER repeat text from <prefix> or <suffix>. Only output NEW code.
4. Prefer 1-2 lines. Max 3 lines. Complete the current statement first.
5. Match existing indentation and style exactly.
6. If completing a partial token (e.g. prefix ends with "ret"), continue it (e.g. "urn a + b").`;

  constructor(private config: Config) {}

  async getCompletion(
    prompt: string,
    token: vscode.CancellationToken
  ): Promise<CompletionResult> {
    if (!this.config.apiBaseUrl) {
      throw new AIProviderError(
        "claude-autocomplete.apiBaseUrl must be set for the openai-compatible provider"
      );
    }

    const url = `${this.config.apiBaseUrl.replace(/\/$/, "")}/v1/chat/completions`;
    const controller = new AbortController();
    const cancelDisposable = token.onCancellationRequested(() =>
      controller.abort()
    );

    try {
      log(`Sending request to OpenAI-compatible endpoint: ${url}`);
      const startTime = Date.now();

      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.config.apiKey
            ? { Authorization: `Bearer ${this.config.apiKey}` }
            : {}),
        },
        body: JSON.stringify({
          model: this.config.model,
          messages: [
            { role: "system", content: this.systemPrompt },
            { role: "user", content: prompt },
          ],
          max_tokens: 256,
          temperature: 0,
          stream: false,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new AIProviderError(
          `OpenAI API error ${response.status}: ${body}`
        );
      }

      const data = (await response.json()) as any;
      const text: string = data.choices?.[0]?.message?.content ?? "";
      const elapsed = Date.now() - startTime;
      log(`OpenAI-compatible response (${elapsed}ms): ${text.length} chars`);

      return { text: text.trim(), partial: false };
    } catch (err) {
      if (err instanceof AIProviderError) {
        throw err;
      }
      if ((err as any)?.name === "AbortError") {
        return { text: "", partial: true };
      }
      logError("OpenAI-compatible provider error", err);
      throw new AIProviderError("OpenAI-compatible API request failed", err);
    } finally {
      cancelDisposable.dispose();
    }
  }

  dispose(): void {
    // No persistent connection to clean up
  }
}
