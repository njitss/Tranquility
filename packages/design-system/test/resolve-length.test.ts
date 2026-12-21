import { describe, expect, it } from "vitest";
import { resolveTokenLength, tokens } from "../src/index.js";

describe("resolveTokenLength", () => {
  const context = {
    rootFontSize: 16,
    fontSize: 20,
    viewportWidth: 1000,
    viewportHeight: 800,
  };

  it("resolves relative and pixel lengths", () => {
    expect(resolveTokenLength("2rem", context)).toBe(32);
    expect(resolveTokenLength("1.5em", context)).toBe(30);
    expect(resolveTokenLength("10vw", context)).toBe(100);
    expect(resolveTokenLength("5vh", context)).toBe(40);
    expect(resolveTokenLength("12px", context)).toBe(12);
    expect(resolveTokenLength("0", context)).toBe(0);
    expect(resolveTokenLength("+2rem", context)).toBe(32);
    expect(resolveTokenLength("-2rem", context)).toBe(-32);
    expect(resolveTokenLength(".5rem", context)).toBe(8);
  });

  it("resolves nested min, max, and clamp expressions", () => {
    expect(resolveTokenLength("max(2.5rem, 4vw)", context)).toBe(40);
    expect(resolveTokenLength("min(10rem, 20vw)", context)).toBe(160);
    expect(resolveTokenLength("clamp(2rem, 9vw, 6rem)", context)).toBe(90);
    expect(resolveTokenLength("max(1rem, min(5vw, 2rem))", context)).toBe(32);
    expect(resolveTokenLength("calc(1rem + 2px)", context)).toBe(18);
    expect(resolveTokenLength("calc(4rem - 8px)", context)).toBe(56);
    expect(resolveTokenLength("calc(2 * 1rem + 10px)", context)).toBe(42);
    expect(resolveTokenLength("min(1rem, 2rem, 3rem)", context)).toBe(16);
    expect(resolveTokenLength("max(1rem, 2rem, 3rem)", context)).toBe(48);
    expect(resolveTokenLength("clamp(1rem, 2rem, 3rem)", context)).toBe(32);
    expect(resolveTokenLength("clamp(3rem, 2rem, 1rem)", context)).toBe(16);
    expect(resolveTokenLength("calc(2rem / 2)", context)).toBe(16);
    expect(resolveTokenLength("calc(1rem + 2 * 1rem)", context)).toBe(48);
    expect(resolveTokenLength("calc(4rem - 2 * 1rem)", context)).toBe(32);
    expect(resolveTokenLength("calc(-1rem + 4rem)", context)).toBe(48);
    expect(resolveTokenLength(tokens.layout.popover["narration-width"], context)).toBe(620);
    expect(
      resolveTokenLength(tokens.layout.settings["shell-height"], {
        rootFontSize: 16,
        viewportHeight: 900,
      }),
    ).toBe(760);
  });

  it("rejects malformed or unsupported values", () => {
    expect(() => resolveTokenLength("", context)).toThrow();
    expect(() => resolveTokenLength("4", context)).not.toThrow();
    expect(resolveTokenLength("-.5rem", context)).toBe(-8);
    expect(() => resolveTokenLength(".", context)).toThrow();
    expect(() => resolveTokenLength("min(1rem)", context)).toThrow();
    expect(() => resolveTokenLength("clamp(1rem, 2rem)", context)).toThrow();
    expect(() => resolveTokenLength("min(1rem, 2rem", context)).toThrow();
    expect(() => resolveTokenLength("foo(1rem)", context)).toThrow();
    expect(() => resolveTokenLength("calc(1rem +)", context)).toThrow();
    expect(() => resolveTokenLength("calc(1rem / 0)", context)).toThrow();
    expect(() => resolveTokenLength("12pt", context)).toThrow();
    expect(() => resolveTokenLength("abc", context)).toThrow();
    expect(() => resolveTokenLength("2ex", context)).toThrow();
    expect(() => resolveTokenLength("min(1rem, 2rem))", context)).toThrow();
    expect(() => resolveTokenLength("min(1rem, max(2rem, 4vw)", context)).toThrow();
    expect(() => resolveTokenLength("calc(1rem + )", context)).toThrow();
    expect(() => resolveTokenLength("clamp(1rem, 2rem)", context)).toThrow();
    expect(() => resolveTokenLength("min(1rem) extra", context)).toThrow();
    expect(() => resolveTokenLength("calc(1 / 0 * 1rem)", context)).toThrow();
  });
});
