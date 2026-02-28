import * as vscode from "vscode";
import { Config } from "../core/config";
import { ClaudeSession } from "./claude/claudeSession";
import { OpenAIProvider } from "./openai/openaiProvider";

export { CompletionResult, AIProviderError } from "./types";
import { CompletionResult } from "./types";

export interface AIProvider {
  getCompletion(
    prompt: string,
    token: vscode.CancellationToken
  ): Promise<CompletionResult>;
  dispose(): void;
}

export function createAIProvider(config: Config): AIProvider {
  switch (config.provider) {
    case "openai-compatible":
      return new OpenAIProvider(config);
    case "claude":
    default:
      return new ClaudeSession(config);
  }
}
