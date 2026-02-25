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

  return false;
}

export function buildPrompt(
  document: vscode.TextDocument,
  position: vscode.Position,
  config: Config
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
    const prefixLines = Math.min(config.maxPrefixLines, 30);
    const suffixLines = Math.min(config.maxSuffixLines, 15);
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

  return `<file name="${fileName}" language="${languageId}">
<prefix>${prefix}</prefix>
<suffix>${suffix}</suffix>
</file>

Fill in code between </prefix> and <suffix>. Output ONLY the raw code to insert.`;
}
