> 📖 [繁體中文](README.zh-TW.md)

# Claude Autocomplete

Claude Autocomplete is a VS Code extension that shows inline "ghost text" completions as you type, powered by Claude. If you already have a Claude Code subscription, it works immediately — no extra API keys or configuration needed. Prefer to run models locally? You can point it at Ollama, LM Studio, or any OpenAI-compatible endpoint instead.

## Prerequisites

Before you get started, make sure you have the following in place:

- VS Code 1.85 or newer
- Node.js 18 or newer
- For the `claude` backend (the default): [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) installed and authenticated on your machine
- For the `openai-compatible` backend: a running server that speaks the OpenAI chat completions API (Ollama, LM Studio, OpenAI, etc.)

## Installation

Clone the repo, install dependencies, and build the extension:

```bash
git clone https://github.com/liaocCM/claude-vscode-autocomplete.git
cd claude-vscode-autocomplete
npm install
npm run build
```

Then press **F5** in VS Code to launch the Extension Development Host and try it out live.

If you'd rather install it as a proper packaged extension, you can also do:

```bash
npm run package
code --install-extension claude-autocomplete-0.1.0.vsix
```

## Usage

Once installed, completions appear automatically while you type — just press **Tab** to accept one. If you prefer to ask for a suggestion on demand rather than having them appear constantly, flip `triggerMode` to `manual` in settings and use the shortcut below.

| Action | Shortcut |
|---|---|
| Trigger completion manually | `Alt+\` |
| Toggle enable/disable | Command Palette: "Claude Autocomplete: Toggle" |

## How it works

Here is what happens from the moment you stop typing to the moment a suggestion appears in your editor.

After you pause for 250 milliseconds (the debounce delay), the extension first checks whether your cursor is somewhere a completion would be noise rather than signal — things like inside a comment, inside a string literal, on an import line, or right after a lone closing brace. If the position looks safe, it checks whether you've hit the rate limit for the current minute.

Next it looks in the cache. If you recently received a completion and have since typed a few more characters that match the start of that old suggestion, the extension trims what you already typed off the front and hands you the rest instantly, without touching the network at all.

If there is no cache hit, the extension builds a fill-in-the-middle prompt. The code before your cursor becomes the prefix, and the code after it becomes the suffix, wrapped in `<prefix>` and `<suffix>` XML tags. For files under `smallFileThreshold` lines the whole file is included. For larger files it sends a window of `maxPrefixLines` lines before and `maxSuffixLines` lines after the cursor. If you have `crossFileContext` turned on (it's off by default), snippets from your other open tabs and recently saved files are also included as extra context blocks, up to the configured token budget.

The request is sent to whichever AI backend you've configured, wrapped in a `Promise.race` against a timeout so a hung request doesn't leave you waiting forever.

When the response comes back, the raw text passes through a post-processing pipeline before it ever shows up in your editor:

- **Quality gate** — completions shorter than 3 characters, or containing git diff markers, markdown headers, or long repeated-character runs are thrown away immediately.
- **Clean** — markdown fences, stray backticks, and XML wrapper tags are stripped.
- **Prefix overlap** — if the model accidentally echoed back text that's already in front of your cursor, that part is removed.
- **Indent truncation** — the completion is cut off at scope exit (a dedent), unless the next thing is a continuation keyword like `else`, `elif`, `catch`, or `finally`.
- **Suffix overlap** — if the last line of the completion duplicates the first line that already follows your cursor, the duplicate is trimmed.
- **Duplicate check** — if the suggestion is identical to something already on a nearby line (within 5 lines either way), it's discarded rather than shown.

### Backends

**`claude` (default)** keeps a persistent subprocess alive using the Claude Agent SDK's streaming input mode. This means after the first cold start the subprocess stays warm, so subsequent completions are noticeably faster. It uses your existing Claude Code authentication — no separate API key.

**`openai-compatible`** sends standard HTTP requests to `/v1/chat/completions`. This works with Ollama, LM Studio, plain OpenAI, or any server that speaks the same protocol. You control it through the `apiBaseUrl`, `apiKey`, and `model` settings.

## Settings

All settings live under the `claude-autocomplete.*` namespace in VS Code. The quickest way to reach them is to open the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`), type "Open User Settings (JSON)", and add whichever keys you want to change.

The two settings most people need to touch first are `provider` (to switch away from the Claude backend) and `model` (to pick a faster or more capable model). Everything else has sensible defaults you can leave alone until you have a reason to tune them.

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

During development, `npm run watch` keeps the build up to date as you edit files, and pressing F5 in VS Code opens an Extension Development Host where your changes take effect immediately.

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
