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
6. If completing a partial token (e.g. prefix ends with "ret"), continue it (e.g. "urn a + b").
7. If no insertion is appropriate, output exactly: SKIP`;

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
          logprobs: true,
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
      const rawText: string = data.choices?.[0]?.message?.content ?? "";
      const elapsed = Date.now() - startTime;

      // Logprob confidence filter — reject low-confidence completions before display.
      // Average token log-probability is a cheap proxy for model confidence.
      // Only applied when the backend actually returns logprobs (not all do).
      const logprobContent: Array<{ logprob: number }> | undefined =
        data.choices?.[0]?.logprobs?.content;
      if (logprobContent && logprobContent.length > 0) {
        const avgLogprob =
          logprobContent.reduce((sum, t) => sum + t.logprob, 0) /
          logprobContent.length;
        log(
          `OpenAI-compatible response (${elapsed}ms): ${rawText.length} chars, avg logprob ${avgLogprob.toFixed(3)}`
        );
        if (avgLogprob < this.config.logprobThreshold) {
          log(
            `Discarding low-confidence completion (${avgLogprob.toFixed(3)} < ${this.config.logprobThreshold})`
          );
          return { text: "", partial: false };
        }
      } else {
        log(`OpenAI-compatible response (${elapsed}ms): ${rawText.length} chars`);
      }

      if (rawText.trim() === "SKIP") {
        return { text: "", partial: false };
      }

      // Turn 2 — Validate / Correct (off by default, see validateCompletions config)
      if (this.config.validateCompletions && !token.isCancellationRequested) {
        const validateStartTime = Date.now();
        const validatePrompt = `Your completion was:\n${rawText}\n\nCheck only for formatting problems: markdown fences, backtick wrappers, XML tags, or explanatory prose mixed into code. If the completion is clean insertable code, output it unchanged. If it has formatting problems, output the corrected version. Only output exactly SKIP if the completion is empty or pure prose with no code value.`;

        const validateResponse = await fetch(url, {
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
              { role: "assistant", content: rawText },
              { role: "user", content: validatePrompt },
            ],
            max_tokens: 256,
            temperature: 0,
            stream: false,
          }),
          signal: controller.signal,
        });

        if (!validateResponse.ok) {
          log(`Validation request failed (${validateResponse.status}), using raw completion`);
          return { text: rawText.trim(), partial: false };
        }

        const validateData = (await validateResponse.json()) as any;
        const validatedText: string = validateData.choices?.[0]?.message?.content ?? "";
        const validateElapsed = Date.now() - validateStartTime;
        log(`OpenAI-compatible validation (${validateElapsed}ms): ${validatedText.length} chars`);

        if (validatedText.trim() === "SKIP" || validatedText === "") {
          return { text: "", partial: false };
        }

        return { text: validatedText.trim(), partial: false };
      }

      return { text: rawText.trim(), partial: false };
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
