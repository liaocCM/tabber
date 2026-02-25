import * as vscode from "vscode";
import { getConfig, Config } from "./config";
import { ClaudeSession, ClaudeCliError } from "./claudeSession";
import { buildPrompt, shouldSkipPosition } from "./promptBuilder";
import * as cache from "./cache";
import * as statusBar from "./statusBar";
import { log, logError } from "./logger";

// Rate limiter: track request timestamps
const requestTimestamps: number[] = [];

function isRateLimited(config: Config): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  while (requestTimestamps.length > 0 && requestTimestamps[0] < windowStart) {
    requestTimestamps.shift();
  }
  return requestTimestamps.length >= config.maxRequestsPerMinute;
}

function recordRequest(): void {
  requestTimestamps.push(Date.now());
}

/**
 * Clean LLM output: remove markdown fences, backticks, XML tags.
 */
export function cleanCompletion(text: string): string {
  let result = text;

  // Remove markdown fences
  result = result.replace(/^```\w*\n?/, "").replace(/\n?```$/, "");

  // Remove surrounding backticks
  result = result.replace(/^`+|`+$/g, "");

  // Remove any XML-like wrapper tags the model might echo
  result = result.replace(/^<\/?(?:code|completion|insert|output)>\n?/gi, "");
  result = result.replace(/\n?<\/?(?:code|completion|insert|output)>$/gi, "");

  return result;
}

// Keywords that continue a parent block (e.g. elif/else for if, except/finally for try)
const CONTINUATION_KEYWORD =
  /^(elif|else|except|finally|catch|case|default)\b/;

/**
 * Truncate completion at indentation boundary.
 * If the completion starts a new block, stop when indentation returns
 * to the same or lower level (Sourcegraph technique).
 * Continuation keywords (elif, else, except, …) are allowed through
 * even at lower indentation since they belong to the parent block.
 */
export function truncateAtIndentBoundary(
  text: string,
  cursorIndent: number
): string {
  const lines = text.split("\n");
  if (lines.length <= 1) {
    return text;
  }

  const result: string[] = [lines[0]];
  let effectiveIndent = cursorIndent;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();

    // Allow empty lines
    if (trimmed.length === 0) {
      result.push(line);
      continue;
    }

    const indent = line.length - trimmed.length;

    // Continuation keywords (elif, else, except, …) belong to the
    // parent block — allow them and shift the effective boundary to
    // their indentation level so lines inside the continuation block
    // are also kept.
    if (indent <= effectiveIndent && CONTINUATION_KEYWORD.test(trimmed)) {
      effectiveIndent = indent;
      result.push(line);
      continue;
    }

    // If this line's indentation is at or below the effective level,
    // the completion has left the current scope — stop here.
    // Exception: closing brackets which end the current block.
    if (
      indent <= effectiveIndent &&
      !trimmed.startsWith("}") &&
      !trimmed.startsWith(")")
    ) {
      break;
    }

    result.push(line);
  }

  // Strip trailing empty lines at the truncation boundary
  while (result.length > 1 && result[result.length - 1].trim() === "") {
    result.pop();
  }

  return result.join("\n");
}

/**
 * Remove prefix overlap: if the completion starts with text already present
 * before the cursor (end of the current line prefix), strip the overlap.
 * Example: prefix="func multiplyTwoNumbers", completion="woNumbers(a, b int)"
 *   → "woNumbers" overlaps with end of prefix → strip → "(a, b int)"
 */
export function removePrefixOverlap(
  completion: string,
  prefixLine: string
): string {
  if (!prefixLine || !completion) {
    return completion;
  }

  const firstLine = completion.split("\n")[0];

  // Find the longest prefix of the completion's first line that matches
  // a suffix of the text before cursor on the same line.
  const maxCheck = Math.min(firstLine.length, prefixLine.length);
  for (let len = maxCheck; len > 0; len--) {
    if (prefixLine.endsWith(firstLine.slice(0, len))) {
      return completion.slice(len);
    }
  }

  return completion;
}

/**
 * Remove suffix overlap: if the end of the completion matches the beginning
 * of text after cursor, trim the overlap.
 */
export function removeSuffixOverlap(completion: string, suffix: string): string {
  if (!suffix.trim()) {
    return completion;
  }

  const suffixFirstLine = suffix.split("\n")[0].trim();
  if (!suffixFirstLine) {
    return completion;
  }

  const completionLines = completion.split("\n");
  const lastLine = completionLines[completionLines.length - 1].trim();

  // If last line of completion matches first line of suffix, remove it
  if (lastLine && lastLine === suffixFirstLine) {
    completionLines.pop();
    return completionLines.join("\n");
  }

  return completion;
}

/**
 * Check if suggestion duplicates nearby existing lines.
 */
function isDuplicate(
  document: vscode.TextDocument,
  position: vscode.Position,
  suggestion: string
): boolean {
  const lines = suggestion
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 2); // Ignore trivial lines
  if (lines.length === 0) {
    return true;
  }

  const startLine = Math.max(0, position.line - 5);
  const endLine = Math.min(document.lineCount - 1, position.line + 5);

  for (let i = startLine; i <= endLine; i++) {
    const existing = document.lineAt(i).text.trim();
    if (existing.length <= 2) {
      continue;
    }
    if (existing === lines[0]) {
      return true;
    }
  }
  return false;
}

export class ClaudeCompletionProvider
  implements vscode.InlineCompletionItemProvider
{
  private pendingAbort: AbortController | undefined;
  private session: ClaudeSession | null = null;

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[]> {
    const config = getConfig();
    const triggerKind =
      context.triggerKind === vscode.InlineCompletionTriggerKind.Invoke
        ? "manual"
        : "automatic";
    log(
      `Triggered [${triggerKind}] at ${document.fileName}:${position.line + 1}:${position.character}`
    );

    if (!config.enabled) {
      return [];
    }

    if (
      config.triggerMode === "manual" &&
      context.triggerKind !== vscode.InlineCompletionTriggerKind.Invoke
    ) {
      return [];
    }

    // Position filtering: skip unhelpful positions
    if (shouldSkipPosition(document, position)) {
      log("Skipped: unhelpful position");
      return [];
    }

    if (isRateLimited(config)) {
      return [];
    }

    // Cancel pending request
    if (this.pendingAbort) {
      this.pendingAbort.abort();
    }
    this.pendingAbort = new AbortController();

    // Debounce
    await this.debounce(config.debounceMs, token);
    if (token.isCancellationRequested) {
      return [];
    }

    // Build prompt and check cache
    const prompt = buildPrompt(document, position, config);
    const cacheKey = cache.buildCacheKey(
      document.languageId,
      document.getText(
        new vscode.Range(new vscode.Position(0, 0), position)
      ),
      document.getText(
        new vscode.Range(
          position,
          new vscode.Position(document.lineCount - 1, Number.MAX_SAFE_INTEGER)
        )
      )
    );

    const cached = cache.get(cacheKey);
    if (cached) {
      log("Cache hit");
      return [
        new vscode.InlineCompletionItem(
          cached,
          new vscode.Range(position, position)
        ),
      ];
    }

    // Make request
    statusBar.setLoading();
    recordRequest();
    const startTime = Date.now();
    log("Sending request to Claude session...");

    if (!this.session) {
      this.session = new ClaudeSession(config);
    }

    try {
      const result = await this.session.getCompletion(prompt, token);
      const elapsed = Date.now() - startTime;
      statusBar.setIdle();

      if (!result.text) {
        log(`Empty response (${elapsed}ms)`);
        return [];
      }

      let cleaned = cleanCompletion(result.text);
      if (!cleaned) {
        log(`Empty after cleanup (${elapsed}ms)`);
        return [];
      }

      // Post-processing pipeline (Sourcegraph-inspired)

      const currentLine = document.lineAt(position.line).text;

      // 1. Remove prefix overlap (completion echoing already-typed text)
      const prefixLine = currentLine.slice(0, position.character);
      cleaned = removePrefixOverlap(cleaned, prefixLine);
      if (!cleaned) {
        log(`Empty after prefix overlap removal (${elapsed}ms)`);
        return [];
      }

      // 2. Truncate at indentation boundary
      const cursorIndent =
        currentLine.length - currentLine.trimStart().length;
      cleaned = truncateAtIndentBoundary(cleaned, cursorIndent);

      // 3. Remove suffix overlap
      const textAfterCursor = document.getText(
        new vscode.Range(
          position,
          new vscode.Position(
            Math.min(document.lineCount - 1, position.line + 5),
            Number.MAX_SAFE_INTEGER
          )
        )
      );
      cleaned = removeSuffixOverlap(cleaned, textAfterCursor);

      // 4. Trim trailing whitespace/newlines
      cleaned = cleaned.replace(/\s+$/, "");

      if (!cleaned) {
        log(`Empty after post-processing (${elapsed}ms)`);
        return [];
      }

      // 5. Duplicate check
      if (isDuplicate(document, position, cleaned)) {
        log(`Skipped duplicate (${elapsed}ms)`);
        return [];
      }

      cache.set(cacheKey, cleaned);

      log(
        `Completion (${elapsed}ms): ${cleaned.length} chars${result.partial ? " (partial)" : ""} → "${cleaned.slice(0, 80)}${cleaned.length > 80 ? "..." : ""}"`
      );

      return [
        new vscode.InlineCompletionItem(
          cleaned,
          new vscode.Range(position, position)
        ),
      ];
    } catch (err) {
      if (err instanceof ClaudeCliError) {
        logError("Claude CLI error", err);
        statusBar.setError(err.message);
      } else {
        logError("Unexpected error", err);
        statusBar.setError("Unexpected error");
      }
      setTimeout(() => statusBar.setIdle(), 5000);
      return [];
    }
  }

  dispose(): void {
    this.session?.dispose();
    this.session = null;
  }

  private debounce(
    ms: number,
    token: vscode.CancellationToken
  ): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      token.onCancellationRequested(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
