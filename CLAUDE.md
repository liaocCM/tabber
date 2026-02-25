# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run build        # bundle with esbuild → out/extension.js
npm run watch        # rebuild on file changes
npm run lint         # typecheck (tsc --noEmit)
npm test             # run all tests (vitest run)
npm run test:watch   # vitest in watch mode
npm run package      # produce .vsix via vsce
```

Run a single test file: `npx vitest run test/cache.test.ts`

To test the extension: press **F5** in VS Code (uses `.vscode/launch.json` extensionHost config).

## Architecture

VS Code inline completion extension that uses the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) to generate ghost text suggestions. Auth is handled by the user's existing Claude Code CLI subscription — no API key needed.

### Completion flow

```
User types → debounce (500ms) → shouldSkipPosition() → cache check
  → ClaudeSession.getCompletion() → post-processing pipeline → InlineCompletionItem
```

### Key modules

- **completionProvider.ts** — `InlineCompletionItemProvider` implementation. Orchestrates the full pipeline: debounce, rate limiting, prompt building, session call, and a 5-stage post-processing pipeline (clean → prefix overlap → indent truncate → suffix overlap → duplicate check).
- **claudeSession.ts** — Persistent streaming session via SDK `query()`. Uses an async prompt resolver pattern (producer/consumer queue) to keep the subprocess warm between requests. Handles PATH setup for nvm/homebrew environments in the VS Code extension host.
- **promptBuilder.ts** — Builds fill-in-the-middle prompts with `<prefix>`/`<suffix>` XML tags. Small files (≤500 lines) sent in full; large files windowed to 30 prefix + 15 suffix lines.
- **cache.ts** — LRU cache (50 entries, 60s TTL). Keys are MD5 of language + last 200 prefix chars + first 100 suffix chars.

### Post-processing pipeline (Sourcegraph-inspired)

The completion text passes through these exported pure functions in `completionProvider.ts`:

1. `cleanCompletion()` — strip markdown fences, backticks, XML wrapper tags
2. `removePrefixOverlap()` — strip text the model echoed from before the cursor
3. `truncateAtIndentBoundary()` — stop at scope exit; allows continuation keywords (`elif`, `else`, `except`, `finally`, `catch`, `case`, `default`)
4. `removeSuffixOverlap()` — trim if last completion line duplicates first suffix line
5. `isDuplicate()` — check ±5 nearby lines for exact matches

## Testing

Tests live in `test/` and use **vitest** with globals enabled. The `vscode` module is mocked via `test/__mocks__/vscode.ts` (Position, Range, workspace stubs). Other src modules (config, claudeSession, cache, statusBar, logger) are mocked inline with `vi.mock()`.

Pure functions are exported from source modules specifically for direct unit testing.

## Build

esbuild bundles `src/extension.ts` to CJS with `vscode` and `@anthropic-ai/claude-agent-sdk` as externals (provided by the VS Code runtime and node_modules respectively).
