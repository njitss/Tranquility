import { useEffect, useRef } from "react";
import { useAppTheme } from "../../../components/ThemeProvider.js";

const LOGICAL_WIDTH = 480;
const LOGICAL_HEIGHT = 200;
const WAVE_COUNT = 7;
const SAMPLE_COUNT = 120;
const LOOP_DURATION_MS = 9000;
const WAVE_AMPLITUDE = 34;
const WAVE_SPREAD = 18;
const WAVE_CYCLES = 1.35;
const PHASE_SPREAD = 0.65;
const TAU = Math.PI * 2;

function renderVoiceWaveFrame(
  context: CanvasRenderingContext2D,
  elapsedMs: number,
  inkColor: string,
): void {
  context.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
  context.strokeStyle = inkColor;
  context.lineCap = "round";
  context.lineJoin = "round";
  const phase = (elapsedMs / LOOP_DURATION_MS) * TAU;
  const centerY = LOGICAL_HEIGHT / 2;
  const maxDepth = (WAVE_COUNT - 1) / 2;

  for (let line = 0; line < WAVE_COUNT; line += 1) {
    const depth = maxDepth === 0 ? 0 : (line - maxDepth) / maxDepth;
    const amplitudeScale = 0.72 + 0.28 * Math.cos(depth * Math.PI * 0.5);
    const phaseOffset = depth * PHASE_SPREAD;
    const breath = 0.92 + 0.08 * Math.sin(phase + depth * 0.8);
    const lineAlpha = 0.24 + 0.28 * (1 - Math.min(1, Math.abs(depth)));

    context.globalAlpha = lineAlpha;
    context.lineWidth = 0.85;
    context.beginPath();
    for (let sample = 0; sample <= SAMPLE_COUNT; sample += 1) {
      const progress = sample / SAMPLE_COUNT;
      const envelope = Math.sin(Math.PI * progress) ** 1.15;
      const x = progress * LOGICAL_WIDTH;
      const wave =
        Math.sin(progress * TAU * WAVE_CYCLES - phase + phaseOffset) *
        WAVE_AMPLITUDE *
        amplitudeScale *
        breath *
        envelope;
      const spread = depth * WAVE_SPREAD * envelope;
      const y = centerY + spread + wave;

      if (sample === 0) {
        context.moveTo(x, y);
      } else {
        context.lineTo(x, y);
      }
    }
    context.stroke();
  }
  context.globalAlpha = 1;
}

export interface VoiceWaveHeroProps {
  active?: boolean;
}

/**
 * Temporary Voice Design Home hero: a calm monochrome ribbon of seven voice-line waves, inspired
 * by LottieFiles' Voice line | wave animation but slowed down and reduced in amplitude.
 */
export function VoiceWaveHero({ active = true }: VoiceWaveHeroProps) {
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
      renderVoiceWaveFrame(context, elapsedRef.current, inkColor);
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
      data-testid="voice-wave-hero"
      aria-hidden="true"
      width={LOGICAL_WIDTH * 2}
      height={LOGICAL_HEIGHT * 2}
      className="block h-auto w-full max-w-(--tq-layout-home-hero-voice-wave-max-width)"
    />
  );
}
