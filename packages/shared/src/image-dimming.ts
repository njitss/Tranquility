import { z } from "zod";

export const DEFAULT_IMAGE_DIMMING_PERCENT = 30;
export const MIN_IMAGE_DIMMING_PERCENT = 0;
export const MAX_IMAGE_DIMMING_PERCENT = 100;
export const IMAGE_DIMMING_STEP_PERCENT = 1;

/**
 * Persisted image dimming strength as an integer percentage. Legacy boolean values migrate
 * losslessly: enabled becomes the 30% default and disabled becomes 0%.
 */
export const ImageDimmingPercentSchema = z.preprocess((value) => {
  if (typeof value === "boolean") {
    return value ? DEFAULT_IMAGE_DIMMING_PERCENT : MIN_IMAGE_DIMMING_PERCENT;
  }
  return value;
}, z
  .number()
  .int()
  .min(MIN_IMAGE_DIMMING_PERCENT)
  .max(MAX_IMAGE_DIMMING_PERCENT)
  .default(DEFAULT_IMAGE_DIMMING_PERCENT));
export type ImageDimmingPercent = z.infer<typeof ImageDimmingPercentSchema>;

/**
 * Converts a dimming percentage into a CSS brightness factor: 0% stays at 1, 100% becomes 0.
 * Out-of-range or non-finite inputs clamp or fall back so rendering never emits invalid CSS.
 */
export function getImageDimmingBrightnessFactor(percent: number): number {
  const clamped = Number.isFinite(percent)
    ? Math.min(MAX_IMAGE_DIMMING_PERCENT, Math.max(MIN_IMAGE_DIMMING_PERCENT, percent))
    : DEFAULT_IMAGE_DIMMING_PERCENT;
  return Math.round(((100 - clamped) / 100) * 100) / 100;
}
