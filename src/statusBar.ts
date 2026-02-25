import * as vscode from "vscode";

let statusBarItem: vscode.StatusBarItem | undefined;

export function create(): vscode.StatusBarItem {
  statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBarItem.command = "claude-autocomplete.toggle";
  setIdle();
  statusBarItem.show();
  return statusBarItem;
}

export function setIdle(): void {
  if (!statusBarItem) {
    return;
  }
  statusBarItem.text = "$(sparkle) Claude";
  statusBarItem.tooltip = "Claude Autocomplete (click to toggle)";
  statusBarItem.backgroundColor = undefined;
}

export function setLoading(): void {
  if (!statusBarItem) {
    return;
  }
  statusBarItem.text = "$(loading~spin) Claude";
  statusBarItem.tooltip = "Claude Autocomplete: generating...";
  statusBarItem.backgroundColor = undefined;
}

export function setError(message: string): void {
  if (!statusBarItem) {
    return;
  }
  statusBarItem.text = "$(error) Claude";
  statusBarItem.tooltip = `Claude Autocomplete: ${message}`;
  statusBarItem.backgroundColor = new vscode.ThemeColor(
    "statusBarItem.errorBackground"
  );
}

export function setDisabled(): void {
  if (!statusBarItem) {
    return;
  }
  statusBarItem.text = "$(circle-slash) Claude";
  statusBarItem.tooltip = "Claude Autocomplete (disabled, click to enable)";
  statusBarItem.backgroundColor = undefined;
}

export function dispose(): void {
  statusBarItem?.dispose();
  statusBarItem = undefined;
}
