> 📖 [繁體中文](README.zh-TW.md)

# Claude Autocomplete

VS Code extension that provides inline code completions (ghost text) powered by Claude. Works out of the box with your existing Claude Code subscription, or against any OpenAI-compatible API (Ollama, LM Studio, OpenAI, etc.).

## Prerequisites

- VS Code 1.85+
- Node.js 18+
- For the `claude` backend (default): [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) installed and authenticated
- For the `openai-compatible` backend: a running OpenAI-compatible API endpoint

## Installation

```bash
git clone https://github.com/liaocCM/claude-vscode-autocomplete.git
cd claude-vscode-autocomplete
npm install
npm run build
```

Then press **F5** in VS Code to launch the Extension Development Host.

To install as a packaged extension:

```bash
npm run package
code --install-extension claude-autocomplete-0.1.0.vsix
```

## Usage

Completions trigger automatically as you type. Accept suggestions with **Tab**.

| Action | Shortcut |
|---|---|
| Trigger completion manually | `Alt+\` |
| Toggle enable/disable | Command Palette: "Claude Autocomplete: Toggle" |

## How it works

1. After a 250ms debounce, `shouldSkipPosition()` checks whether the cursor is in a location that should not trigger a completion (inside a line comment, string literal, import/require/from statement, lone closing brace, or at the end of a complete control-flow statement such as `return`, `throw`, or `break`).
2. The rate limiter enforces `maxRequestsPerMinute`.
3. The cache is checked for a forward-typing reuse match: if the user has typed further into a previously cached ghost-text completion, the remaining suffix is returned immediately without a new API call.
4. If no cache hit, a fill-in-the-middle (FIM) prompt is built with `<prefix>`/`<suffix>` XML tags. Small files (≤ `smallFileThreshold` lines) are sent in full; large files are windowed to `maxPrefixLines`/`maxSuffixLines`. When `crossFileContext` is enabled (experimental), snippets from other open tabs and recently saved files are prepended as `<file role="context">` blocks within the configured token budget.
5. The AI provider is called via `Promise.race` so requests that hang are cancelled after `timeoutMs`.
6. The response passes through a six-stage post-processing pipeline (Sourcegraph-inspired):
   - **0. Quality gate** (`isLowQuality`) — rejects completions under 3 chars, containing git diff markers, markdown headers, or long runs of repeated characters
   - **1. Clean** (`cleanCompletion`) — strips markdown fences, backticks, and XML wrapper tags
   - **2. Prefix overlap** (`removePrefixOverlap`) — strips text the model echoed from before the cursor
   - **3. Indent truncation** (`truncateAtIndentBoundary`) — stops at scope exit; allows continuation keywords (`elif`, `else`, `except`, `finally`, `catch`, `case`, `default`)
   - **4. Suffix overlap** (`removeSuffixOverlap`) — trims if the last completion line duplicates the first suffix line
   - **5. Duplicate check** (`isDuplicate`) — discards completions that already exist within ±5 nearby lines

### Backends

**`claude` (default)** — Keeps a persistent subprocess warm via the Claude Agent SDK (streaming input mode) to minimise latency after the initial cold start. Requires Claude Code CLI installed and authenticated. No API key needed.

**`openai-compatible`** — Makes standard HTTP requests to `/v1/chat/completions`. Works with Ollama, LM Studio, OpenAI, or any compatible server. Controlled by `apiBaseUrl`, `apiKey`, and `model`.

## Settings

All settings are under `claude-autocomplete.*` in VS Code settings.

| Setting | Default | Description |
|---|---|---|
| `enabled` | `true` | Enable/disable completions |
| `provider` | `claude` | AI backend: `claude` or `openai-compatible` |
| `apiBaseUrl` | `""` | Base URL for OpenAI-compatible API (e.g. `http://localhost:11434`). Only used when `provider` is `openai-compatible`. |
| `apiKey` | `""` | API key for OpenAI-compatible provider. Leave empty for local servers such as Ollama. |
| `model` | `sonnet` | Model name. For the `claude` backend: `haiku`, `sonnet`, or `opus`. For `openai-compatible`: any model string accepted by the server. |
| `triggerMode` | `automatic` | `automatic` on typing or `manual` via command |
| `debounceMs` | `250` | Delay before triggering (100–2000ms) |
| `timeoutMs` | `15000` | Max wait for a response before cancelling (3–60s) |
| `partialResultMs` | `3000` | Return partial stream results after this delay |
| `maxPrefixLines` | `100` | Context lines before cursor for large files |
| `maxSuffixLines` | `50` | Context lines after cursor for large files |
| `smallFileThreshold` | `500` | Files under this line count are sent in full |
| `maxRequestsPerMinute` | `60` | Rate limit |
| `cliPath` | `claude` | Path to Claude CLI executable (used by the `claude` backend) |
| `crossFileContext` | `false` | (Experimental) Include snippets from other open tabs and recently saved files |
| `crossFileContextTokens` | `500` | Approximate token budget for cross-file context (100–2000). Only used when `crossFileContext` is enabled. |

### Switching to an OpenAI-compatible backend

To use Ollama running locally with the `codellama` model, add to your VS Code settings:

```jsonc
{
  "claude-autocomplete.provider": "openai-compatible",
  "claude-autocomplete.apiBaseUrl": "http://localhost:11434",
  "claude-autocomplete.model": "codellama"
}
```

For OpenAI itself:

```jsonc
{
  "claude-autocomplete.provider": "openai-compatible",
  "claude-autocomplete.apiBaseUrl": "https://api.openai.com",
  "claude-autocomplete.apiKey": "sk-...",
  "claude-autocomplete.model": "gpt-4o-mini"
}
```

## Development

```bash
npm run watch       # rebuild on changes
npm test            # run unit tests
npm run test:watch  # run tests in watch mode
npm run lint        # type-check
```

Run a single test file:

```bash
npx vitest run test/cache.test.ts
```

## License

MIT
