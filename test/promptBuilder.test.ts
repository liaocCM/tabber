import { describe, it, expect, vi } from "vitest";

// Mock vscode before importing the module
vi.mock("vscode", () => import("./__mocks__/vscode"));

import { shouldSkipPosition } from "../src/core/promptBuilder";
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

  it("skips cursor at end of return statement (Python no-semicolon)", () => {
    const doc = makeDocument(["    return a + b"]);
    // cursor at position 16 (end of line)
    expect(shouldSkipPosition(doc, new Position(0, 16) as any)).toBe(true);
  });

  it("skips cursor at end of bare return", () => {
    const doc = makeDocument(["    return"]);
    expect(shouldSkipPosition(doc, new Position(0, 10) as any)).toBe(true);
  });

  it("skips cursor at end of throw statement", () => {
    const doc = makeDocument(['    throw new Error("oops")']);
    // length = 27, cursor at position 27 (after the closing paren)
    expect(shouldSkipPosition(doc, new Position(0, 27) as any)).toBe(true);
  });

  it("skips cursor at end of pass/break/continue", () => {
    const doc = makeDocument(["    pass"]);
    expect(shouldSkipPosition(doc, new Position(0, 8) as any)).toBe(true);
  });

  it("does not skip mid-return expression (cursor not at end of line)", () => {
    // cursor is between 'return ' and 'b' — textAfterCursor = "b", not empty
    const doc = makeDocument(["    return a + b"]);
    expect(shouldSkipPosition(doc, new Position(0, 14) as any)).toBe(false);
  });

  it("does not skip identifier that starts with a keyword (return_value)", () => {
    const doc = makeDocument(["    return_value = 5"]);
    // 'return_value' — \b after 'return' fails because '_' is a word char
    expect(shouldSkipPosition(doc, new Position(0, 20) as any)).toBe(false);
  });

  it("allows cursor inside a line comment (user is writing a comment)", () => {
    const doc = makeDocument(["# function to"]);
    expect(shouldSkipPosition(doc, new Position(0, 13) as any)).toBe(false);
  });

  it("allows cursor after // in a JS comment", () => {
    const doc = makeDocument(["// helper that"]);
    expect(shouldSkipPosition(doc, new Position(0, 14) as any)).toBe(false);
  });

  it("skips cursor on import line", () => {
    const doc = makeDocument(["import { foo } from 'bar'"]);
    expect(shouldSkipPosition(doc, new Position(0, 10) as any)).toBe(true);
  });

  it("skips cursor on require line", () => {
    // require must be at the start of the line (module-level declaration)
    const doc = makeDocument(["require('module')"]);
    expect(shouldSkipPosition(doc, new Position(0, 8) as any)).toBe(true);
  });

  it("skips cursor on from line", () => {
    const doc = makeDocument(["from module import foo"]);
    expect(shouldSkipPosition(doc, new Position(0, 5) as any)).toBe(true);
  });

  it("skips lone closing brace line", () => {
    const doc = makeDocument(["}"]);
    // cursor at position 1 (after the "}") — textBeforeCursor = "}"
    expect(shouldSkipPosition(doc, new Position(0, 1) as any)).toBe(true);
  });

  it("does not skip closing brace with content after cursor", () => {
    const doc = makeDocument(["} else {"]);
    // textBeforeCursor = "}" but the line has more content
    // Actually at position 1, textBeforeCursor = "}" which is lone
    // At position 2, textBeforeCursor = "} " which still starts with }
    // The check is: /^\s*[}\])]/.test(textBeforeCursor) && trimmed.length <= 1
    // textBeforeCursor at pos 7 = "} else " (trimEnd = "} else") → trimmed.length > 1 → no skip
    expect(shouldSkipPosition(doc, new Position(0, 7) as any)).toBe(false);
  });

  it("skips cursor inside a double-quoted string", () => {
    // textBeforeCursor has 1 unescaped " → inside string
    const doc = makeDocument(['const s = "hello']);
    expect(shouldSkipPosition(doc, new Position(0, 16) as any)).toBe(true);
  });

  it("does not skip cursor outside a string (even number of quotes)", () => {
    const doc = makeDocument(['const s = "hello" + ']);
    // cursor after the closing quote → 2 unescaped " → even → not inside string
    expect(shouldSkipPosition(doc, new Position(0, 20) as any)).toBe(false);
  });

  it("skips cursor inside a template literal", () => {
    const doc = makeDocument(["const s = `hello"]);
    // one backtick before cursor → inside template literal
    expect(shouldSkipPosition(doc, new Position(0, 16) as any)).toBe(true);
  });

  it("does not skip cursor outside a template literal (even backticks)", () => {
    const doc = makeDocument(["const s = `hello` + "]);
    // two backticks before cursor → outside template literal
    expect(shouldSkipPosition(doc, new Position(0, 20) as any)).toBe(false);
  });

  it("skips at end of a complete comment sentence ending with period", () => {
    const doc = makeDocument(["// Non-numeric values are returned unchanged."]);
    const len = doc.lineAt(0).text.length;
    expect(shouldSkipPosition(doc, new Position(0, len) as any)).toBe(true);
  });

  it("skips at end of a Python comment ending with period", () => {
    const doc = makeDocument(["# Returns the formatted string."]);
    const len = doc.lineAt(0).text.length;
    expect(shouldSkipPosition(doc, new Position(0, len) as any)).toBe(true);
  });

  it("does not skip at end of a comment without closing punctuation", () => {
    const doc = makeDocument(["// Angular pipe that formats numbers"]);
    const len = doc.lineAt(0).text.length;
    expect(shouldSkipPosition(doc, new Position(0, len) as any)).toBe(false);
  });

  it("does not skip mid-comment even if earlier text ends with period", () => {
    // cursor is not at end of line
    const doc = makeDocument(["// Returns the value. See also"]);
    expect(shouldSkipPosition(doc, new Position(0, 20) as any)).toBe(false);
  });
});
