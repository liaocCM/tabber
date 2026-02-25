import { describe, it, expect, beforeEach } from "vitest";
import { buildCacheKey, get, set, clear } from "../src/cache";

beforeEach(() => {
  clear();
});

describe("buildCacheKey", () => {
  it("returns consistent hash for same inputs", () => {
    const a = buildCacheKey("typescript", "const x = ", ";\n");
    const b = buildCacheKey("typescript", "const x = ", ";\n");
    expect(a).toBe(b);
  });

  it("returns different hash for different language", () => {
    const a = buildCacheKey("typescript", "const x = ", ";\n");
    const b = buildCacheKey("python", "const x = ", ";\n");
    expect(a).not.toBe(b);
  });

  it("returns different hash for different prefix", () => {
    const a = buildCacheKey("typescript", "const x = ", ";\n");
    const b = buildCacheKey("typescript", "let y = ", ";\n");
    expect(a).not.toBe(b);
  });

  it("truncates long prefix to last 200 chars", () => {
    const longPrefix = "a".repeat(500);
    const key = buildCacheKey("ts", longPrefix, "suffix");
    // Should be same as using just last 200 chars
    const key2 = buildCacheKey("ts", longPrefix.slice(-200), "suffix");
    // Both should produce same hash since buildCacheKey slices internally
    expect(key).toBe(key2);
  });
});

describe("get/set", () => {
  it("returns undefined for missing key", () => {
    expect(get("nonexistent")).toBeUndefined();
  });

  it("stores and retrieves value", () => {
    set("key1", "hello world");
    expect(get("key1")).toBe("hello world");
  });

  it("overwrites existing value", () => {
    set("key1", "first");
    set("key1", "second");
    expect(get("key1")).toBe("second");
  });

  it("evicts oldest entry when at capacity", () => {
    for (let i = 0; i < 50; i++) {
      set(`key${i}`, `value${i}`);
    }
    // All 50 should exist
    expect(get("key0")).toBe("value0");

    // Adding 51st should evict key0
    set("key50", "value50");
    expect(get("key0")).toBeUndefined();
    expect(get("key50")).toBe("value50");
  });
});

describe("clear", () => {
  it("removes all entries", () => {
    set("a", "1");
    set("b", "2");
    clear();
    expect(get("a")).toBeUndefined();
    expect(get("b")).toBeUndefined();
  });
});
