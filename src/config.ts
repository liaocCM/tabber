import * as vscode from "vscode";

export interface Config {
  enabled: boolean;
  model: string;
  debounceMs: number;
  timeoutMs: number;
  partialResultMs: number;
  maxPrefixLines: number;
  maxSuffixLines: number;
  smallFileThreshold: number;
  maxRequestsPerMinute: number;
  cliPath: string;
  triggerMode: "automatic" | "manual";
}

const SECTION = "claude-autocomplete";

export function getConfig(): Config {
  const cfg = vscode.workspace.getConfiguration(SECTION);
  return {
    enabled: cfg.get<boolean>("enabled", true),
    model: cfg.get<string>("model", "sonnet"),
    debounceMs: cfg.get<number>("debounceMs", 500),
    timeoutMs: cfg.get<number>("timeoutMs", 15000),
    partialResultMs: cfg.get<number>("partialResultMs", 3000),
    maxPrefixLines: cfg.get<number>("maxPrefixLines", 100),
    maxSuffixLines: cfg.get<number>("maxSuffixLines", 50),
    smallFileThreshold: cfg.get<number>("smallFileThreshold", 500),
    maxRequestsPerMinute: cfg.get<number>("maxRequestsPerMinute", 60),
    cliPath: cfg.get<string>("cliPath", "claude"),
    triggerMode: cfg.get<"automatic" | "manual">("triggerMode", "automatic"),
  };
}

export function onConfigChange(
  callback: (config: Config) => void
): vscode.Disposable {
  return vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration(SECTION)) {
      callback(getConfig());
    }
  });
}
