import { createHash } from "crypto";

interface CacheEntry {
  text: string;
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

export function set(key: string, text: string): void {
  // Evict oldest if at capacity
  if (cache.size >= MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, { text, timestamp: Date.now() });
}

export function clear(): void {
  cache.clear();
}
