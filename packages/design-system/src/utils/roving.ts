import type { KeyboardEvent } from "react";

export type RovingStep = 1 | -1 | "first" | "last";

/**
 * Find the next enabled index in a list, wrapping around on step navigation.
 */
export function findRovingIndex(
  count: number,
  fromIndex: number,
  step: RovingStep,
  isEnabled: (index: number) => boolean,
): number {
  if (count <= 0) {
    return -1;
  }
  if (step === "first") {
    for (let i = 0; i < count; i += 1) {
      if (isEnabled(i)) {
        return i;
      }
    }
    return -1;
  }
  if (step === "last") {
    for (let i = count - 1; i >= 0; i -= 1) {
      if (isEnabled(i)) {
        return i;
      }
    }
    return -1;
  }
  for (let offset = 1; offset <= count; offset += 1) {
    const candidate = (fromIndex + step * offset + count) % count;
    if (isEnabled(candidate)) {
      return candidate;
    }
  }
  return -1;
}

/**
 * Map arrow, Home, and End keys to a roving focus step according to orientation.
 */
export function keyToRovingStep(
  event: KeyboardEvent<HTMLElement>,
  orientation: "horizontal" | "vertical" | "both" = "both",
): RovingStep | null {
  switch (event.key) {
    case "ArrowRight":
      return orientation === "vertical" ? null : 1;
    case "ArrowLeft":
      return orientation === "vertical" ? null : -1;
    case "ArrowDown":
      return orientation === "horizontal" ? null : 1;
    case "ArrowUp":
      return orientation === "horizontal" ? null : -1;
    case "Home":
      return "first";
    case "End":
      return "last";
    default:
      return null;
  }
}
