import * as vscode from "vscode";

let channel: vscode.OutputChannel | undefined;

export function getChannel(): vscode.OutputChannel {
  if (!channel) {
    channel = vscode.window.createOutputChannel("Claude Autocomplete");
  }
  return channel;
}

export function log(message: string): void {
  getChannel().appendLine(`[${new Date().toISOString()}] ${message}`);
}

export function logError(message: string, error?: unknown): void {
  const errStr = error instanceof Error ? error.message : String(error ?? "");
  getChannel().appendLine(
    `[${new Date().toISOString()}] ERROR: ${message}${errStr ? ` - ${errStr}` : ""}`
  );
}

export function dispose(): void {
  channel?.dispose();
  channel = undefined;
}
