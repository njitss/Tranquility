export const TAU = Math.PI * 2;

const MAX_FRAME_DELTA_MS = 100;

/** Deterministic Park-Miller LCG returning values in (0, 1). */
export function createSeededRandom(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) {
    state += 2147483646;
  }
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

export function quantize(value: number, step: number): number {
  return Math.round(value / step) * step;
}

export interface HeroCanvasLoopOptions {
  /** Updates canvas backing dimensions; return false to skip drawing when zero-sized. */
  onResize: () => boolean;
  /** Renders a single frame. `deltaMs` is clamped to [0, 100] and is 0 on static/resize draws. */
  onDraw: (deltaMs: number, reducedMotion: boolean) => void;
  /** Optional hook to attach pointer listeners using the loop's reduced-motion redraw trigger. */
  bindEvents?: (requestReducedMotionDraw: () => void) => () => void;
}

/**
 * Attaches the shared Home hero canvas lifecycle: DPR/resize handling, `prefers-reduced-motion`,
 * `visibilitychange`, `ResizeObserver`, `IntersectionObserver`, and a clamped `requestAnimationFrame`
 * loop that pauses whenever hidden, off-screen, or reduced-motion is enabled.
 */
export function attachHeroCanvasLoop(
  canvas: HTMLCanvasElement,
  options: HeroCanvasLoopOptions,
): () => void {
  const reducedMotionQuery =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  let reducedMotion = reducedMotionQuery?.matches ?? false;
  let pageVisible = typeof document === "undefined" || !document.hidden;
  let disposed = false;
  let rafId = 0;
  let inView = true;
  let lastTimestamp: number | null = null;

  const draw = (deltaMs = 0) => {
    options.onDraw(deltaMs, reducedMotion);
  };

  const handleResize = () => {
    if (options.onResize()) {
      draw(0);
    }
  };

  const pauseLoop = () => {
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const tick = (now: number) => {
    rafId = 0;
    if (disposed || reducedMotion || !inView || !pageVisible) {
      return;
    }
    if (lastTimestamp === null) {
      lastTimestamp = now;
    }
    const deltaMs = Math.min(MAX_FRAME_DELTA_MS, Math.max(0, now - lastTimestamp));
    lastTimestamp = now;
    draw(deltaMs);
    rafId = requestAnimationFrame(tick);
  };

  const startLoop = () => {
    if (disposed || reducedMotion || !inView || !pageVisible || rafId !== 0) {
      return;
    }
    lastTimestamp = null;
    rafId = requestAnimationFrame(tick);
  };

  const handleVisibilityChange = () => {
    pageVisible = !document.hidden;
    if (pageVisible) {
      startLoop();
    } else {
      pauseLoop();
    }
  };

  const handleReducedMotionChange = (event: MediaQueryListEvent) => {
    reducedMotion = event.matches;
    if (reducedMotion) {
      pauseLoop();
      draw(0);
    } else {
      startLoop();
    }
  };

  const requestReducedMotionDraw = () => {
    if (reducedMotion) {
      draw(0);
    }
  };

  handleResize();
  startLoop();

  const unbindEvents = options.bindEvents ? options.bindEvents(requestReducedMotionDraw) : null;
  document.addEventListener("visibilitychange", handleVisibilityChange);
  reducedMotionQuery?.addEventListener("change", handleReducedMotionChange);
  window.addEventListener("resize", handleResize);

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(canvas);
  }

  let intersectionObserver: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== "undefined") {
    intersectionObserver = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      inView = entry.isIntersecting;
      if (inView) {
        startLoop();
      } else {
        pauseLoop();
      }
    });
    intersectionObserver.observe(canvas);
  }

  return () => {
    disposed = true;
    pauseLoop();
    unbindEvents?.();
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    reducedMotionQuery?.removeEventListener("change", handleReducedMotionChange);
    window.removeEventListener("resize", handleResize);
    resizeObserver?.disconnect();
    intersectionObserver?.disconnect();
  };
}
