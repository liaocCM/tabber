# Claude Autocomplete

VS Code extension that provides inline code completions (ghost text) powered by Claude, using your existing Claude Code subscription. No API key required.

## Prerequisites

- [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) installed and authenticated
- VS Code 1.85+
- Node.js 18+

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

- Maintains a **persistent Claude session** via the Agent SDK (streaming input mode) to minimize latency after the initial cold start
- Uses **fill-in-the-middle (FIM)** prompts with XML-tagged prefix/suffix context
- Post-processing pipeline (inspired by Sourcegraph Cody):
  - Prefix overlap removal
  - Indentation-based truncation with continuation keyword support
  - Suffix overlap removal
  - Duplicate detection
- LRU cache (50 entries, 60s TTL), debouncing (500ms), and rate limiting (60 req/min)

## Settings

All settings are under `claude-autocomplete.*` in VS Code settings.

| Setting | Default | Description |
|---|---|---|
| `enabled` | `true` | Enable/disable completions |
| `model` | `sonnet` | Claude model (`haiku`, `sonnet`, `opus`) |
| `triggerMode` | `automatic` | `automatic` on typing or `manual` via command |
| `debounceMs` | `500` | Delay before triggering (100-2000ms) |
| `timeoutMs` | `15000` | Max wait for response (3-60s) |
| `partialResultMs` | `3000` | Return partial results after this delay |
| `maxPrefixLines` | `100` | Context lines before cursor (large files) |
| `maxSuffixLines` | `50` | Context lines after cursor (large files) |
| `smallFileThreshold` | `500` | Files under this line count are sent in full |
| `maxRequestsPerMinute` | `60` | Rate limit |
| `cliPath` | `claude` | Path to Claude CLI executable |

## Development

```bash
npm run watch    # rebuild on changes
npm test         # run unit tests
npm run test:watch  # run tests in watch mode
npm run lint     # type-check
```

## License

MIT
