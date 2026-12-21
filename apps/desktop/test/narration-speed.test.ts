import { describe, expect, it } from "vitest";
import {
  formatNarrationSpeed,
  isNarrationSpeedPresetActive,
} from "../src/renderer/src/views/reading-room/narration-speed.js";

describe("narration speed helpers", () => {
  it("formats integer presets with one decimal and custom fractional speeds verbatim", () => {
    expect(formatNarrationSpeed(1)).toBe("1.0×");
    expect(formatNarrationSpeed(2.5)).toBe("2.5×");
    expect(formatNarrationSpeed(1.333)).toBe("1.333×");
  });

  it("treats only near-exact preset matches as active", () => {
    expect(isNarrationSpeedPresetActive(1.25, 1.25)).toBe(true);
    expect(isNarrationSpeedPresetActive(1.2504, 1.25)).toBe(true);
    expect(isNarrationSpeedPresetActive(1.26, 1.25)).toBe(false);
  });
});
