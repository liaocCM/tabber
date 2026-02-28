import * as vscode from "vscode";
import { AutocompleteProvider } from "./core/completionProvider";
import { getConfig, onConfigChange } from "./core/config";
import * as statusBar from "./core/statusBar";
import * as cache from "./core/cache";
import { log, dispose as disposeLogger } from "./core/logger";

let provider: AutocompleteProvider | undefined;

const recentSavedFiles: string[] = [];
const MAX_RECENT_FILES = 5;

export function activate(context: vscode.ExtensionContext) {
  log("Claude Autocomplete activating...");

  const config = getConfig();

  // Status bar
  const bar = statusBar.create();
  context.subscriptions.push(bar);

  if (!config.enabled) {
    statusBar.setDisabled();
  }

  // Track recently saved files for cross-file context
  const saveListener = vscode.workspace.onDidSaveTextDocument((doc) => {
    const uri = doc.uri.toString();
    const idx = recentSavedFiles.indexOf(uri);
    if (idx !== -1) {
      recentSavedFiles.splice(idx, 1);
    }
    recentSavedFiles.unshift(uri);
    if (recentSavedFiles.length > MAX_RECENT_FILES) {
      recentSavedFiles.pop();
    }
  });
  context.subscriptions.push(saveListener);

  // Register completion provider
  provider = new AutocompleteProvider(() => recentSavedFiles);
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
    log("Configuration changed, resetting provider");
    if (newConfig.enabled) {
      statusBar.setIdle();
    } else {
      statusBar.setDisabled();
    }
    cache.clear();
    // Reset provider on config change (model or provider may have changed)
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
