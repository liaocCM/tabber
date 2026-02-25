import { describe, it, expect, vi } from "vitest";

vi.mock("vscode", () => import("./__mocks__/vscode"));
vi.mock("../src/config", () => ({ getConfig: () => ({}) }));
vi.mock("../src/claudeSession", () => ({
  ClaudeSession: class {},
  ClaudeCliError: class extends Error {},
}));
vi.mock("../src/cache", () => ({
  buildCacheKey: () => "",
  get: () => undefined,
  set: () => {},
}));
vi.mock("../src/statusBar", () => ({
  setLoading: () => {},
  setIdle: () => {},
  setError: () => {},
}));
vi.mock("../src/logger", () => ({
  log: () => {},
  logError: () => {},
}));

import {
  cleanCompletion,
  truncateAtIndentBoundary,
  removePrefixOverlap,
  removeSuffixOverlap,
} from "../src/completionProvider";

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
