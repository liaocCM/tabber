import { createHash } from "crypto";

interface CacheEntry {
  text: string;
  prefix: string;
  languageId: string;
  uri: string;
  timestamp: number;
}

const MAX_ENTRIES = 50;
const TTL_MS = 60_000;

const cache = new Map<string, CacheEntry>();

export function buildCacheKey(
  languageId: string,
  prefix: string,
  suffix: string
): string {
  // Use last 200 chars of prefix + first 100 chars of suffix for key
  const keySource = `${languageId}:${prefix.slice(-200)}:${suffix.slice(0, 100)}`;
  return createHash("md5").update(keySource).digest("hex");
}

export function get(key: string): string | undefined {
  const entry = cache.get(key);
  if (!entry) {
    return undefined;
  }
  if (Date.now() - entry.timestamp > TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return entry.text;
}

export function set(
  key: string,
  text: string,
  prefix: string = "",
  languageId: string = "",
  uri: string = ""
): void {
  // Evict oldest if at capacity
  if (cache.size >= MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, { text, prefix, languageId, uri, timestamp: Date.now() });
}

/**
 * Forward-typing cache reuse: if the user has typed ahead into a cached
 * completion, return the remaining portion instead of making a new request.
 *
 * Example: cached entry has prefix="fo", text="rEach(...)".
 * When user has now typed "for", newPrefix="for".
 * "for".startsWith("fo") && "rEach(...)".startsWith("r") → return "Each(...)"
 *
 * When languageId and uri are provided, only entries from the same file and
 * language are considered, preventing cross-file false positives.
 */
export function findForwardMatch(
  newPrefix: string,
  languageId?: string,
  uri?: string
): string | undefined {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now - entry.timestamp > TTL_MS) {
      cache.delete(key);
      continue;
    }
    // When caller specifies a language/uri, only match same-file entries.
    if (languageId && entry.languageId && languageId !== entry.languageId) {
      continue;
    }
    if (uri && entry.uri && uri !== entry.uri) {
      continue;
    }
    // newPrefix must extend entry.prefix (user typed more chars)
    if (newPrefix.length <= entry.prefix.length) {
      continue;
    }
    if (!newPrefix.startsWith(entry.prefix)) {
      continue;
    }
    // Characters typed since the cached entry was created
    const typedAhead = newPrefix.slice(entry.prefix.length);
    // Those chars must match the start of the cached completion
    if (entry.text.startsWith(typedAhead)) {
      return entry.text.slice(typedAhead.length);
    }
  }
  return undefined;
}

export function clear(): void {
  cache.clear();
}
