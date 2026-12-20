export const NARRATION_SPEED_PRESETS = [0.75, 1.0, 1.25, 1.5, 2.0, 2.5] as const;

export function formatNarrationSpeed(speed: number): string {
  const formatted = Number.isInteger(speed) ? speed.toFixed(1) : String(speed);
  return `${formatted}×`;
}

export function isNarrationSpeedPresetActive(speed: number, preset: number): boolean {
  return Math.abs(speed - preset) < 0.001;
}
