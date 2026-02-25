import { describe, it, expect, vi } from "vitest";

// Mock vscode before importing the module
vi.mock("vscode", () => import("./__mocks__/vscode"));

import { shouldSkipPosition } from "../src/promptBuilder";
import { Position } from "./__mocks__/vscode";

function makeDocument(lines: string[]) {
  return {
    lineAt: (line: number) => ({ text: lines[line] }),
    lineCount: lines.length,
    getText: () => lines.join("\n"),
    fileName: "test/file.ts",
    languageId: "typescript",
  } as any;
}

describe("shouldSkipPosition", () => {
  it("skips cursor at start of non-empty line", () => {
    const doc = makeDocument(["const x = 1;"]);
    expect(shouldSkipPosition(doc, new Position(0, 0) as any)).toBe(true);
  });

  it("allows cursor at start of empty line", () => {
    const doc = makeDocument([""]);
    expect(shouldSkipPosition(doc, new Position(0, 0) as any)).toBe(false);
  });

  it("allows cursor mid-line", () => {
    const doc = makeDocument(["const x = "]);
    expect(shouldSkipPosition(doc, new Position(0, 10) as any)).toBe(false);
  });

  it("skips complete statement ending with semicolon", () => {
    const doc = makeDocument(["const x = 1;"]);
    // cursor at end, textAfterCursor = "", textBeforeCursor ends with ";"
    // Actually textAfterCursor = "" which matches /^[)\]};,]*$/ and textBeforeCursor ends with ";"
    expect(shouldSkipPosition(doc, new Position(0, 12) as any)).toBe(true);
  });

  it("skips line ending with semicolon and closing bracket", () => {
    const doc = makeDocument(["  return x;}"]);
    expect(shouldSkipPosition(doc, new Position(0, 11) as any)).toBe(true);
  });

  it("allows incomplete statement", () => {
    const doc = makeDocument(["const x = "]);
    expect(shouldSkipPosition(doc, new Position(0, 10) as any)).toBe(false);
  });
});
