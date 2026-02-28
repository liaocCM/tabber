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

Two-layer architecture separating VS Code concerns from AI backend concerns.

### Layers

**Core layer** (`src/core/`) — VS Code API interactions:
- `completionProvider.ts` — `AutocompleteProvider` (`InlineCompletionItemProvider`). Orchestrates the full pipeline: debounce, rate limiting, forward cache reuse, prompt building, AI provider call (with timeout), and a post-processing pipeline. Constructor accepts an optional `getRecentFiles` callback for cross-file context.
- `promptBuilder.ts` — Builds fill-in-the-middle prompts with `<prefix>`/`<suffix>` XML tags. Small files (≤500 lines) sent in full; large files windowed to `maxPrefixLines`/`maxSuffixLines` (config-driven). Optionally prepends cross-file context blocks via `buildCrossFileContext()`. `shouldSkipPosition()` skips comments, string literals, import lines, and lone closing braces.
- `cache.ts` — LRU cache (50 entries, 60s TTL). Keys are MD5 of language + last 200 prefix chars + first 100 suffix chars. Entries store the prefix string; `findForwardMatch()` enables forward-typing reuse without a new API call.
- `config.ts` — Reads VS Code workspace configuration. Includes `provider`, `apiBaseUrl`, `apiKey`, `debounceMs` (default 250ms), `timeoutMs`, `crossFileContext`, `crossFileContextTokens`.
- `statusBar.ts` — VS Code status bar item.
- `logger.ts` — VS Code output channel logger.

**Integration layer** (`src/integrations/`) — AI backend implementations:
- `aiProvider.ts` — `AIProvider` interface, `AIProviderError`, and `createAIProvider(config)` factory.
- `claude/claudeSession.ts` — Persistent streaming session via `@anthropic-ai/claude-agent-sdk`. Uses an async prompt resolver pattern (producer/consumer queue) to keep the subprocess warm. Handles PATH setup for nvm/homebrew environments.
- `openai/openaiProvider.ts` — OpenAI-compatible HTTP provider (Ollama, LM Studio, etc.). Uses `fetch` against `/v1/chat/completions`.

### Completion flow

```
User types → debounce (250ms) → shouldSkipPosition() → rate limit check
  → forward cache reuse (findForwardMatch) → cache key lookup
  → buildPrompt() [+ optional cross-file context] → createAIProvider(config).getCompletion() [with timeoutMs race]
  → post-processing pipeline → InlineCompletionItem
```

### Adding a new AI backend

Implement `AIProvider` from `src/integrations/aiProvider.ts`, add a case to `createAIProvider()`, and add the provider name to `Config.provider` in `src/core/config.ts`.

### Post-processing pipeline (Sourcegraph-inspired)

The completion text passes through these exported pure functions in `src/core/completionProvider.ts`:

0. `isLowQuality()` — reject completions that are too short, contain git diff markers, markdown headers, or long runs of repeated characters
1. `cleanCompletion()` — strip markdown fences, backticks, XML wrapper tags
2. `removePrefixOverlap()` — strip text the model echoed from before the cursor
3. `truncateAtIndentBoundary()` — stop at scope exit; allows continuation keywords (`elif`, `else`, `except`, `finally`, `catch`, `case`, `default`)
4. `removeSuffixOverlap()` — trim if last completion line duplicates first suffix line
5. `isDuplicate()` — check ±5 nearby lines for exact matches

## Testing

Tests live in `test/` and use **vitest** with globals enabled. The `vscode` module is mocked via `test/__mocks__/vscode.ts` (Position, Range, InlineCompletionItem, workspace stubs including `textDocuments: []`). Other src modules (config, aiProvider, cache, statusBar, logger) are mocked inline with `vi.mock()`.

Pure functions are exported from source modules specifically for direct unit testing.

## Build

esbuild bundles `src/extension.ts` to CJS with `vscode` and `@anthropic-ai/claude-agent-sdk` as externals (provided by the VS Code runtime and node_modules respectively).
