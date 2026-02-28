import * as vscode from "vscode";

export interface Config {
  enabled: boolean;
  provider: "claude" | "openai-compatible";
  model: string;
  apiBaseUrl: string;
  apiKey: string;
  debounceMs: number;
  timeoutMs: number;
  partialResultMs: number;
  maxPrefixLines: number;
  maxSuffixLines: number;
  smallFileThreshold: number;
  maxRequestsPerMinute: number;
  cliPath: string;
  triggerMode: "automatic" | "manual";
  crossFileContext: boolean;
  crossFileContextTokens: number;
  validateCompletions: boolean;
  validationModel: string;
  logprobThreshold: number;
}

const SECTION = "claude-autocomplete";

export function getConfig(): Config {
  const cfg = vscode.workspace.getConfiguration(SECTION);
  return {
    enabled: cfg.get<boolean>("enabled", true),
    provider: cfg.get<"claude" | "openai-compatible">("provider", "claude"),
    model: cfg.get<string>("model", "sonnet"),
    apiBaseUrl: cfg.get<string>("apiBaseUrl", ""),
    apiKey: cfg.get<string>("apiKey", ""),
    debounceMs: cfg.get<number>("debounceMs", 250),
    timeoutMs: cfg.get<number>("timeoutMs", 15000),
    partialResultMs: cfg.get<number>("partialResultMs", 3000),
    maxPrefixLines: cfg.get<number>("maxPrefixLines", 100),
    maxSuffixLines: cfg.get<number>("maxSuffixLines", 50),
    smallFileThreshold: cfg.get<number>("smallFileThreshold", 500),
    maxRequestsPerMinute: cfg.get<number>("maxRequestsPerMinute", 60),
    cliPath: cfg.get<string>("cliPath", "claude"),
    triggerMode: cfg.get<"automatic" | "manual">("triggerMode", "automatic"),
    crossFileContext: cfg.get<boolean>("crossFileContext", false),
    crossFileContextTokens: cfg.get<number>("crossFileContextTokens", 500),
    validateCompletions: cfg.get<boolean>("validateCompletions", false),
    validationModel: cfg.get<string>("validationModel", "claude-haiku-4-5-20251001"),
    logprobThreshold: cfg.get<number>("logprobThreshold", -2.0),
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
