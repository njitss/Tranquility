export function readRootRemPx(): number {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return 16;
  }
  const parsed = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 16;
}

export function remTokenToPx(value: string, rootRem: number): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed * rootRem : 0;
}
