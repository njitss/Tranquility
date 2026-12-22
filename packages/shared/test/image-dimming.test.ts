import { describe, expect, it } from "vitest";
import {
  DEFAULT_IMAGE_DIMMING_PERCENT,
  IMAGE_DIMMING_STEP_PERCENT,
  ImageDimmingPercentSchema,
  MAX_IMAGE_DIMMING_PERCENT,
  MIN_IMAGE_DIMMING_PERCENT,
  getImageDimmingBrightnessFactor,
} from "../src/index.js";

describe("shared image dimming", () => {
  it("defines a 30% default within a 0-100 range at 1% steps", () => {
    expect(DEFAULT_IMAGE_DIMMING_PERCENT).toBe(30);
    expect(MIN_IMAGE_DIMMING_PERCENT).toBe(0);
    expect(MAX_IMAGE_DIMMING_PERCENT).toBe(100);
    expect(IMAGE_DIMMING_STEP_PERCENT).toBe(1);
    expect(ImageDimmingPercentSchema.parse(undefined)).toBe(30);
  });

  it("accepts integer percentages and migrates legacy booleans without changing numbers", () => {
    expect(ImageDimmingPercentSchema.parse(0)).toBe(0);
    expect(ImageDimmingPercentSchema.parse(45)).toBe(45);
    expect(ImageDimmingPercentSchema.parse(100)).toBe(100);
    expect(ImageDimmingPercentSchema.parse(true)).toBe(30);
    expect(ImageDimmingPercentSchema.parse(false)).toBe(0);
  });

  it("rejects out-of-range, fractional, and non-numeric values", () => {
    for (const value of [-1, 101, 12.5, "30", "yes", null, Symbol("x"), {}]) {
      expect(ImageDimmingPercentSchema.safeParse(value).success).toBe(false);
    }
  });

  it("computes a clamped brightness factor from the dimming percentage", () => {
    expect(getImageDimmingBrightnessFactor(30)).toBe(0.7);
    expect(getImageDimmingBrightnessFactor(0)).toBe(1);
    expect(getImageDimmingBrightnessFactor(100)).toBe(0);
    expect(getImageDimmingBrightnessFactor(50)).toBe(0.5);
    expect(getImageDimmingBrightnessFactor(33)).toBe(0.67);
    expect(getImageDimmingBrightnessFactor(-20)).toBe(1);
    expect(getImageDimmingBrightnessFactor(140)).toBe(0);
    expect(getImageDimmingBrightnessFactor(Number.NaN)).toBe(0.7);
  });
});
