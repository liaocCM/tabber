import { describe, it, expect, vi } from "vitest";

vi.mock("vscode", () => import("./__mocks__/vscode"));
vi.mock("../src/core/config", () => ({ getConfig: () => ({}) }));
vi.mock("../src/integrations/aiProvider", () => ({
  createAIProvider: () => ({}),
  AIProviderError: class extends Error {},
}));
vi.mock("../src/core/cache", () => ({
  buildCacheKey: () => "",
  get: () => undefined,
  set: () => {},
}));
vi.mock("../src/core/statusBar", () => ({
  setLoading: () => {},
  setIdle: () => {},
  setError: () => {},
}));
vi.mock("../src/core/logger", () => ({
  log: () => {},
  logError: () => {},
}));

import {
  cleanCompletion,
  truncateAtIndentBoundary,
  removePrefixOverlap,
  removeSuffixOverlap,
  isLowQuality,
  stripCommentMarkerEcho,
} from "../src/core/completionProvider";

describe("cleanCompletion", () => {
  it("returns plain text unchanged", () => {
    expect(cleanCompletion("return a + b")).toBe("return a + b");
  });

  it("strips markdown code fences", () => {
    expect(cleanCompletion("```typescript\nreturn 42\n```")).toBe("return 42");
  });

  it("strips bare code fences without language", () => {
    expect(cleanCompletion("```\nreturn 42\n```")).toBe("return 42");
  });

  it("strips surrounding backticks", () => {
    expect(cleanCompletion("`return 42`")).toBe("return 42");
  });

  it("strips triple backticks used as inline", () => {
    // ```return matches as a code fence with "return" language, leaving " 42```"
    // then trailing backticks are stripped → " 42"
    expect(cleanCompletion("```\nreturn 42\n```")).toBe("return 42");
  });

  it("strips XML wrapper tags", () => {
    expect(cleanCompletion("<code>return 42</code>")).toBe("return 42");
    expect(cleanCompletion("<completion>x + y</completion>")).toBe("x + y");
    expect(cleanCompletion("<insert>foo()</insert>")).toBe("foo()");
    expect(cleanCompletion("<output>bar</output>")).toBe("bar");
  });

  it("handles empty string", () => {
    expect(cleanCompletion("")).toBe("");
  });

  it("handles multiline code in fences", () => {
    const input = "```\nconst a = 1;\nconst b = 2;\n```";
    expect(cleanCompletion(input)).toBe("const a = 1;\nconst b = 2;");
  });
});

describe("truncateAtIndentBoundary", () => {
  it("returns single line unchanged", () => {
    expect(truncateAtIndentBoundary("return 42", 4)).toBe("return 42");
  });

  it("keeps lines with deeper indentation", () => {
    const text = "if (x) {\n        return x;\n    }";
    // cursorIndent=4, lines indented at 8 stay, closing } at 4 stays (closing bracket exception)
    expect(truncateAtIndentBoundary(text, 4)).toBe(text);
  });

  it("truncates when indentation returns to cursor level", () => {
    const text = "if (x) {\n        return x;\n    }\n    const y = 2;";
    // cursorIndent=4: the `const y = 2;` is at indent 4 (same as cursor) — should truncate
    expect(truncateAtIndentBoundary(text, 4)).toBe(
      "if (x) {\n        return x;\n    }"
    );
  });

  it("preserves empty lines", () => {
    const text = "first\n\n        second";
    expect(truncateAtIndentBoundary(text, 4)).toBe(text);
  });

  it("returns empty string for empty input", () => {
    expect(truncateAtIndentBoundary("", 0)).toBe("");
  });

  it("truncates at scope exit for top-level code", () => {
    const text = "    inner();\nouter();";
    // cursorIndent=0, `outer()` at indent 0 — stop
    expect(truncateAtIndentBoundary(text, 0)).toBe("    inner();");
  });

  it("properly truncates multi-line responses for python", () => {
    // Cursor is at 8-space indent inside `if i % 2 == 0:` block.
    // Completion includes elif/else (siblings at indent 4) and an
    // unrelated `for` loop at indent 0. The elif/else should be kept
    // as continuation keywords; the `for` loop should be truncated.
    const completion = [
      "print(i)",
      "    elif i % 3 == 0:",
      '        print(f"Multiple of 3: {i}")',
      "    else:",
      '        print(f"ODD {i}")',
      "",
      "for i in range(12):",
      '    print("unrelated")',
    ].join("\n");

    const result = truncateAtIndentBoundary(completion, 8);

    expect(result).toBe(
      [
        "print(i)",
        "    elif i % 3 == 0:",
        '        print(f"Multiple of 3: {i}")',
        "    else:",
        '        print(f"ODD {i}")',
      ].join("\n")
    );
  });
});

describe("removePrefixOverlap", () => {
  it("returns completion unchanged when no overlap", () => {
    expect(removePrefixOverlap("(a, b int) int {", "func add")).toBe(
      "(a, b int) int {"
    );
  });

  it("strips overlapping prefix from completion", () => {
    // User typed "func multiplyTwoNumbers", completion starts with "woNumbers(...)"
    expect(
      removePrefixOverlap(
        "woNumbers(a, b int) int {\n    return a * b\n}",
        "func multiplyTwoNumbers"
      )
    ).toBe("(a, b int) int {\n    return a * b\n}");
  });

  it("strips single-char overlap", () => {
    // prefix ends with "int", completion starts with "t) int {"
    expect(
      removePrefixOverlap("t) int {\n    return a + b\n}", "func add(a, b int")
    ).toBe(") int {\n    return a + b\n}");
  });

  it("strips full first-line overlap", () => {
    expect(
      removePrefixOverlap("int) int {", "func add(a, b int")
    ).toBe(") int {");
  });

  it("handles empty prefix", () => {
    expect(removePrefixOverlap("return 42", "")).toBe("return 42");
  });

  it("handles empty completion", () => {
    expect(removePrefixOverlap("", "func add")).toBe("");
  });

  it("strips multi-char overlap from function name", () => {
    // User typed "func multiplyTwoNumbers", model returns "ltiplyTwoNumbers(...)"
    expect(
      removePrefixOverlap(
        "ltiplyTwoNumbers(a, b int) int {\n    return a * b\n}",
        "func multiplyTwoNumbers"
      )
    ).toBe("(a, b int) int {\n    return a * b\n}");
  });
});

describe("stripCommentMarkerEcho", () => {
  it("strips // marker echoed by model on a JS comment line", () => {
    expect(stripCommentMarkerEcho("// Formats numbers", "// Pipe to ")).toBe(
      "Formats numbers"
    );
  });

  it("strips # marker echoed by model on a Python comment line", () => {
    expect(stripCommentMarkerEcho("# sums all values", "# helper that")).toBe(
      "sums all values"
    );
  });

  it("strips /* marker echoed by model on a block comment line", () => {
    expect(stripCommentMarkerEcho("/* returns void", "/* description")).toBe(
      "returns void"
    );
  });

  it("returns completion unchanged when prefix line is not a comment", () => {
    expect(
      stripCommentMarkerEcho("// some text", "const x = ")
    ).toBe("// some text");
  });

  it("returns completion unchanged when model did not echo the marker", () => {
    expect(
      stripCommentMarkerEcho("Formats numbers with commas", "// Pipe to ")
    ).toBe("Formats numbers with commas");
  });

  it("handles extra whitespace after marker", () => {
    expect(
      stripCommentMarkerEcho("//   extra spaces", "// Pipe to ")
    ).toBe("extra spaces");
  });
});

describe("isLowQuality", () => {
  it("returns false for normal code", () => {
    expect(isLowQuality("return a + b")).toBe(false);
  });

  it("returns true for empty string", () => {
    expect(isLowQuality("")).toBe(true);
  });

  it("returns true for whitespace-only string", () => {
    expect(isLowQuality("   ")).toBe(true);
  });

  it("returns true for very short text (less than 3 non-whitespace chars)", () => {
    expect(isLowQuality("x")).toBe(true);
    expect(isLowQuality("ab")).toBe(true);
  });

  it("returns false for exactly 3 non-whitespace chars", () => {
    expect(isLowQuality("abc")).toBe(false);
  });

  it("returns true for git diff markers (---)", () => {
    expect(isLowQuality("--- a/file.ts")).toBe(true);
  });

  it("returns true for git diff markers (+++)", () => {
    expect(isLowQuality("+++ b/file.ts")).toBe(true);
  });

  it("returns true for markdown headers", () => {
    expect(isLowQuality("# Title")).toBe(true);
    expect(isLowQuality("## Subtitle")).toBe(true);
    expect(isLowQuality("###### H6")).toBe(true);
  });

  it("returns true for 7+ repeated characters", () => {
    expect(isLowQuality("aaaaaaa")).toBe(true);
    expect(isLowQuality("=======")).toBe(true);
  });

  it("returns false for identifiers with some repeated chars but not 7+", () => {
    expect(isLowQuality("forEach")).toBe(false);
    expect(isLowQuality("aaaaaa")).toBe(false); // only 6 'a's
  });

  it("returns false for deeply-indented code (spaces not flagged as repeated)", () => {
    expect(isLowQuality("        return value;")).toBe(false);
  });

  it("returns true for parenthetical meta-commentary (4+ prose words, no code symbols)", () => {
    expect(
      isLowQuality("(blank line — the comment is already complete and no further description is needed)")
    ).toBe(true);
    expect(isLowQuality("(the comment is already complete here)")).toBe(true);
  });

  it("returns false for short or code-containing parenthetical expressions", () => {
    expect(isLowQuality("(a + b)")).toBe(false);
    expect(isLowQuality("(value: number) => string")).toBe(false);
    expect(isLowQuality("(no completion needed)")).toBe(false); // only 3 words
  });
});

describe("removeSuffixOverlap", () => {
  it("returns completion unchanged when no overlap", () => {
    expect(removeSuffixOverlap("return a + b", "}\n")).toBe("return a + b");
  });

  it("removes last line when it matches suffix first line", () => {
    expect(removeSuffixOverlap("return a + b\n}", "}")).toBe("return a + b");
  });

  it("returns completion unchanged when suffix is empty", () => {
    expect(removeSuffixOverlap("return a + b", "")).toBe("return a + b");
  });

  it("returns completion unchanged when suffix is whitespace", () => {
    expect(removeSuffixOverlap("return a + b", "   \n")).toBe("return a + b");
  });

  it("handles trimming for comparison", () => {
    // suffix has leading spaces, completion last line has trailing spaces
    expect(removeSuffixOverlap("foo\n  bar  ", "  bar\nbaz")).toBe("foo");
  });

  it("does not remove when partial match", () => {
    expect(removeSuffixOverlap("return a + b", "return a")).toBe(
      "return a + b"
    );
  });
});
