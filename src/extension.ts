import * as vscode from "vscode";
import { ClaudeCompletionProvider } from "./completionProvider";
import { getConfig, onConfigChange } from "./config";
import * as statusBar from "./statusBar";
import * as cache from "./cache";
import { log, dispose as disposeLogger } from "./logger";

let provider: ClaudeCompletionProvider | undefined;

export function activate(context: vscode.ExtensionContext) {
  log("Claude Autocomplete activating...");

  const config = getConfig();

  // Status bar
  const bar = statusBar.create();
  context.subscriptions.push(bar);

  if (!config.enabled) {
    statusBar.setDisabled();
  }

  // Register completion provider
  provider = new ClaudeCompletionProvider();
  const providerDisposable = vscode.languages.registerInlineCompletionItemProvider(
    { pattern: "**" },
    provider
  );
  context.subscriptions.push(providerDisposable);

  // Toggle command
  const toggleCmd = vscode.commands.registerCommand(
    "claude-autocomplete.toggle",
    async () => {
      const current = getConfig().enabled;
      await vscode.workspace
        .getConfiguration("claude-autocomplete")
        .update("enabled", !current, vscode.ConfigurationTarget.Global);
      if (current) {
        statusBar.setDisabled();
        vscode.window.showInformationMessage("Claude Autocomplete disabled");
      } else {
        statusBar.setIdle();
        vscode.window.showInformationMessage("Claude Autocomplete enabled");
      }
    }
  );
  context.subscriptions.push(toggleCmd);

  // Manual trigger command
  const triggerCmd = vscode.commands.registerCommand(
    "claude-autocomplete.triggerCompletion",
    () => {
      vscode.commands.executeCommand(
        "editor.action.inlineSuggest.trigger"
      );
    }
  );
  context.subscriptions.push(triggerCmd);

  // Config change listener
  const configListener = onConfigChange((newConfig) => {
    log("Configuration changed, resetting session");
    if (newConfig.enabled) {
      statusBar.setIdle();
    } else {
      statusBar.setDisabled();
    }
    cache.clear();
    // Reset session on config change (model may have changed)
    provider?.dispose();
  });
  context.subscriptions.push(configListener);

  log("Claude Autocomplete activated");
}

export function deactivate() {
  provider?.dispose();
  statusBar.dispose();
  cache.clear();
  disposeLogger();
}
