// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  DARK_SHADE_ALPHA,
  createBlinkState,
  parseCssRgb,
  resolveDarkToneAdaptation,
  smoothstep,
  stepBlink,
} from "../src/renderer/src/views/home/heroes/aurelius-geometry.js";

describe("aurelius-geometry helpers", () => {
  it("computes smoothstep with clamping and degenerate spans", () => {
    expect(smoothstep(0, 1, -0.5)).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(0, 1, 1.5)).toBe(1);
    expect(smoothstep(1, 1, 0.9)).toBe(0);
    expect(smoothstep(1, 1, 1)).toBe(1);
  });

  it("parses hex and rgb CSS colors", () => {
    expect(parseCssRgb("#fff")).toEqual([255, 255, 255]);
    expect(parseCssRgb("#181918")).toEqual([24, 25, 24]);
    expect(parseCssRgb("rgba(10, 20, 30, 0.5)")).toEqual([10, 20, 30]);
    expect(parseCssRgb(undefined)).toBeNull();
    expect(parseCssRgb("not-a-color")).toBeNull();
  });

  it("resolves dark tone adaptation near baseline and handles invalid colors", () => {
    const fallback = resolveDarkToneAdaptation(undefined, "#fff");
    expect(fallback).toEqual({ shadeAlpha: DARK_SHADE_ALPHA, floorScale: 1 });

    const baseline = resolveDarkToneAdaptation("#181918", "#f4f0e6");
    expect(baseline.shadeAlpha).toBeCloseTo(DARK_SHADE_ALPHA, 4);
    expect(baseline.floorScale).toBeCloseTo(1, 2);
  });

  it("advances blink state through closing, hold, opening, and resets on reduced motion", () => {
    const blink = createBlinkState();
    blink.wait = 1;
    expect(stepBlink(blink, 0.5, false)).toBe(0);
    expect(blink.phase).toBe("idle");

    const closing = stepBlink(blink, 0.55, false);
    expect(blink.phase).toBe("closing");
    expect(closing).toBeGreaterThan(0);
    expect(closing).toBeLessThan(1);

    const hold = stepBlink(blink, 0.05, false);
    expect(blink.phase).toBe("hold");
    expect(hold).toBe(1);

    const opening = stepBlink(blink, 0.05, false);
    expect(blink.phase).toBe("opening");
    expect(opening).toBeLessThan(1);

    expect(stepBlink(blink, 0.1, true)).toBe(0);
    expect(blink.phase).toBe("idle");
    expect(blink.elapsed).toBe(0);
  });
});
