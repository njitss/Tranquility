import { useEffect, useRef } from "react";
import { useAppTheme } from "../../../components/ThemeProvider.js";

const LOGICAL_WIDTH = 240;
const LOGICAL_HEIGHT = 200;
const BAR_WIDTH = 26;
const BAR_GAP = 23;
const BAR_HEIGHTS = [68, 112, 152, 112, 68];
const LOOP_DURATION_MS = 4000;
const WAVE_OFFSET = 0.68;
const PULSE_MIN = 0.78;
const PULSE_RANGE = 0.22;
const TAU = Math.PI * 2;

function renderVoiceBarsFrame(
  context: CanvasRenderingContext2D,
  elapsedMs: number,
  inkColor: string,
): void {
  context.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
  context.fillStyle = inkColor;
  const totalWidth = BAR_HEIGHTS.length * BAR_WIDTH + (BAR_HEIGHTS.length - 1) * BAR_GAP;
  const startX = (LOGICAL_WIDTH - totalWidth) / 2;
  const phase = (elapsedMs / LOOP_DURATION_MS) * TAU;

  BAR_HEIGHTS.forEach((baseHeight, index) => {
    const pulse = PULSE_MIN + PULSE_RANGE * (0.5 + 0.5 * Math.sin(phase - index * WAVE_OFFSET));
    const height = baseHeight * pulse;
    const x = startX + index * (BAR_WIDTH + BAR_GAP);
    const y = (LOGICAL_HEIGHT - height) / 2;
    context.beginPath();
    context.roundRect(x, y, BAR_WIDTH, height, BAR_WIDTH / 2);
    context.fill();
  });
}

export interface VoiceBarsHeroProps {
  active?: boolean;
}

/**
 * Temporary Voice Design Home hero: five rounded bars breathing in a slow, shallow traveling
 * wave until the dedicated Stitch Voice Design hero artwork is created.
 */
export function VoiceBarsHero({ active = true }: VoiceBarsHeroProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const elapsedRef = useRef(0);
  const { resolvedAppTheme } = useAppTheme();
  const inkColor = resolvedAppTheme.colors.primaryText;

  useEffect(() => {
    if (!active) {
      return;
    }
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      return;
    }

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
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const draw = () => {
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderVoiceBarsFrame(context, elapsedRef.current, inkColor);
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelWidth = LOGICAL_WIDTH * dpr;
      const pixelHeight = LOGICAL_HEIGHT * dpr;
      if (canvas.width !== pixelWidth) {
        canvas.width = pixelWidth;
      }
      if (canvas.height !== pixelHeight) {
        canvas.height = pixelHeight;
      }
      draw();
    };

    const tick = (now: number) => {
      rafId = 0;
      if (disposed || reducedMotion || !inView || !pageVisible) {
        return;
      }
      if (lastTimestamp === null) {
        lastTimestamp = now;
      }
      const deltaMs = Math.min(100, Math.max(0, now - lastTimestamp));
      lastTimestamp = now;
      elapsedRef.current = (elapsedRef.current + deltaMs) % LOOP_DURATION_MS;
      draw();
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (disposed || reducedMotion || !inView || !pageVisible || rafId !== 0) {
        return;
      }
      lastTimestamp = null;
      rafId = requestAnimationFrame(tick);
    };

    const pauseLoop = () => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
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
        draw();
      } else {
        startLoop();
      }
    };

    resize();
    startLoop();

    document.addEventListener("visibilitychange", handleVisibilityChange);
    reducedMotionQuery?.addEventListener("change", handleReducedMotionChange);
    window.addEventListener("resize", resize);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(resize);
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
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      reducedMotionQuery?.removeEventListener("change", handleReducedMotionChange);
      window.removeEventListener("resize", resize);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
    };
  }, [active, inkColor]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="voice-bars-hero"
      aria-hidden="true"
      width={LOGICAL_WIDTH * 2}
      height={LOGICAL_HEIGHT * 2}
      className="block h-auto w-full max-w-(--tq-layout-home-hero-voice-bars-max-width)"
    />
  );
}
