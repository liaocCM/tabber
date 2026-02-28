import * as vscode from "vscode";
import { Config } from "./config";

/**
 * Check if cursor is at a position where completion would be unhelpful:
 * end of complete statements, closing brackets, etc.
 */
export function shouldSkipPosition(
  document: vscode.TextDocument,
  position: vscode.Position
): boolean {
  const line = document.lineAt(position.line).text;
  const textAfterCursor = line.slice(position.character).trim();
  const textBeforeCursor = line.slice(0, position.character).trimEnd();

  // Skip if cursor is at the very start of a non-empty line (user hasn't started typing)
  // but allow empty lines (user wants to add new code)
  if (position.character === 0 && line.trim().length > 0) {
    return true;
  }

  // Skip if only closing brackets/parens after cursor (line is complete)
  if (/^[)\]};,]*$/.test(textAfterCursor) && textBeforeCursor.endsWith(";")) {
    return true;
  }

  // Skip if cursor is at the end of a complete control-flow statement.
  // These keywords mark statements that are complete on their own line —
  // triggering here produces hallucinations (model tries to continue them).
  if (textAfterCursor === "" && textBeforeCursor.trim().length > 0) {
    const trimmed = textBeforeCursor.trim();
    if (/^(return|throw|raise|yield|pass|break|continue)\b/.test(trimmed)) {
      return true;
    }
  }

  // Skip on import/require/from lines (no useful completion target)
  if (/^\s*(import|from|require)\b/.test(line)) {
    return true;
  }

  // Skip at the end of a comment line that already ends with sentence-closing
  // punctuation (. ! ?). The comment is complete — offering a continuation
  // only produces meta-commentary or padding from the model.
  if (textAfterCursor === "") {
    const commentContent = textBeforeCursor.replace(/^\s*(?:\/\/+|#+|\/\*+|\*+)\s*/, "");
    if (commentContent.length > 0 && /[.!?]$/.test(commentContent)) {
      return true;
    }
  }

  // Skip after a lone closing brace/bracket (line is just a scope-closer)
  if (/^\s*[}\])]/.test(textBeforeCursor) && textBeforeCursor.trim().length <= 1) {
    return true;
  }

  // Skip if cursor is inside a string literal (odd number of unescaped quotes before cursor)
  const doubleQuotes = (textBeforeCursor.match(/(?<!\\)"/g) ?? []).length;
  const singleQuotes = (textBeforeCursor.match(/(?<!\\)'/g) ?? []).length;
  const backticks = (textBeforeCursor.match(/(?<!\\)`/g) ?? []).length;
  if (doubleQuotes % 2 === 1 || singleQuotes % 2 === 1 || backticks % 2 === 1) {
    return true;
  }

  return false;
}

/**
 * Build cross-file context blocks from open tabs and recently saved files.
 * Returns an empty string when crossFileContext is disabled (default).
 *
 * Snippets are collected within a token budget (approx. 4 chars per token)
 * in priority order: open tabs first, then recently saved files.
 */
export function buildCrossFileContext(
  currentDocument: vscode.TextDocument,
  config: Config,
  recentFileUris: string[] = []
): string {
  if (!config.crossFileContext) {
    return "";
  }

  const charBudget = config.crossFileContextTokens * 4; // ~4 chars per token
  let remaining = charBudget;
  const blocks: string[] = [];
  const includedNames = new Set<string>();

  function addDocBlock(doc: vscode.TextDocument, maxLines: number): void {
    if (remaining <= 0) return;
    if (doc.uri.toString() === currentDocument.uri.toString()) return;
    const name = doc.fileName.split("/").slice(-2).join("/");
    if (includedNames.has(name)) return;
    const snippet = doc.getText().split("\n").slice(0, maxLines).join("\n");
    if (!snippet.trim()) return;
    const truncated = snippet.slice(0, remaining);
    const block = `<file name="${name}" language="${doc.languageId}" role="context">\n${truncated}\n</file>`;
    blocks.push(block);
    remaining -= block.length;
    includedNames.add(name);
  }

  // Priority 1: other open tabs with the same language
  for (const doc of vscode.workspace.textDocuments) {
    if (doc.languageId !== currentDocument.languageId) continue;
    addDocBlock(doc, 100);
  }

  // Priority 2: recently saved files (any language — may include imports, etc.)
  for (const uri of recentFileUris) {
    const doc = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() === uri
    );
    if (doc) {
      addDocBlock(doc, 50);
    }
  }

  return blocks.join("\n");
}

export function buildPrompt(
  document: vscode.TextDocument,
  position: vscode.Position,
  config: Config,
  recentFileUris: string[] = []
): string {
  const totalLines = document.lineCount;
  const fileName = document.fileName.split("/").slice(-2).join("/");
  const languageId = document.languageId;

  let prefix: string;
  let suffix: string;

  if (totalLines <= config.smallFileThreshold) {
    prefix = document.getText(
      new vscode.Range(new vscode.Position(0, 0), position)
    );
    suffix = document.getText(
      new vscode.Range(
        position,
        new vscode.Position(totalLines - 1, Number.MAX_SAFE_INTEGER)
      )
    );
  } else {
    const prefixLines = config.maxPrefixLines;
    const suffixLines = config.maxSuffixLines;
    const prefixStart = Math.max(0, position.line - prefixLines);
    const suffixEnd = Math.min(totalLines - 1, position.line + suffixLines);

    prefix = document.getText(
      new vscode.Range(new vscode.Position(prefixStart, 0), position)
    );
    suffix = document.getText(
      new vscode.Range(
        position,
        new vscode.Position(suffixEnd, Number.MAX_SAFE_INTEGER)
      )
    );
  }

  // Critical: trim trailing whitespace from prefix (Sourcegraph found this causes bad responses)
  prefix = prefix.replace(/\s+$/, "");

  // Trim leading empty lines from suffix but preserve the first real line
  suffix = suffix.replace(/^\n+/, "\n");

  const crossFileContext = buildCrossFileContext(document, config, recentFileUris);
  const contextPrefix = crossFileContext ? crossFileContext + "\n" : "";

  // When cursor is on a comment line, the model should describe the code that
  // follows (visible in <suffix>) rather than generating new code.
  const cursorLineText = document.lineAt(position.line).text.trimStart();
  const isOnCommentLine = /^(#|\/\/|\/\*|\*)/.test(cursorLineText);
  const instruction = isOnCommentLine
    ? `Complete the comment in <prefix>. The code in <suffix> is what is being described — use it to write a concise, relevant description. Output ONLY the text to insert after the existing comment marker; no markers, no code blocks.`
    : `Fill in code between </prefix> and <suffix>. Output ONLY the raw code to insert.`;

  return `${contextPrefix}<file name="${fileName}" language="${languageId}">
<prefix>${prefix}</prefix>
<suffix>${suffix}</suffix>
</file>

${instruction}`;
}
