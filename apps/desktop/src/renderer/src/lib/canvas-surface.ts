export interface PreparedCanvasSurface {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
}

/**
 * Sizes a canvas backing store for its CSS box and device pixel ratio, resets the transform to
 * CSS pixels, and clears the frame. Returns null while the element has no layout box.
 */
export function prepareCanvasSurface(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
): PreparedCanvasSurface | null {
  const rect = canvas.getBoundingClientRect();
  const width = rect.width > 0 ? rect.width : canvas.clientWidth;
  const height = rect.height > 0 ? rect.height : canvas.clientHeight;
  if (width <= 0 || height <= 0) {
    return null;
  }

  const dpr = Math.min(2, typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);
  const pixelWidth = Math.max(1, Math.round(width * dpr));
  const pixelHeight = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);
  return { context, width, height, dpr };
}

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
