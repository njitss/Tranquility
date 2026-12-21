import { tokens } from "@tranquility/design-system";
import { useEffect, useRef } from "react";
import { useAppTheme } from "../../components/ThemeProvider.js";
import { readRootRemPx, remTokenToPx } from "../../lib/canvas-surface.js";

const HOME_LAYOUT = tokens.layout.home;
const DOTS_PER_TILE = 190;
const FIELD_SEED = 4219;
const TILE_SEED_STRIDE = 104729;
const TAU = Math.PI * 2;
const STATIC_TIME_STEP = 0.48;

interface InkDot {
  tile: number;
  rx: number;
  ry: number;
  radiusFactor: number;
  phase: number;
  speed: number;
}

interface ProjectedDot {
  x: number;
  y: number;
  radius: number;
  prox: number;
  vFade: number;
  breath: number;
}

interface PointerState {
  x: number;
  y: number;
  active: boolean;
  clientX: number;
  clientY: number;
  hasClient: boolean;
}

function createSeededRandom(seed: number): () => number {
  let state = seed % 2147483647;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

function normalizedAnchorPoint(
  key: "a" | "b" | "c" | "d" | "e",
  referenceWidthRem: number,
  referenceHeightRem: number,
): { rx: number; ry: number } {
  const x = Number.parseFloat(HOME_LAYOUT["ink-anchor"][`${key}-x`]) || 0;
  const y = Number.parseFloat(HOME_LAYOUT["ink-anchor"][`${key}-y`]) || 0;
  return {
    rx: x / referenceWidthRem,
    ry: y / referenceHeightRem,
  };
}

function createDotsForTile(
  tile: number,
  referenceWidthRem: number,
  referenceHeightRem: number,
): InkDot[] {
  const rand = createSeededRandom(FIELD_SEED + tile * TILE_SEED_STRIDE);
  const dots: InkDot[] = [];

  for (let index = 0; index < DOTS_PER_TILE; index += 1) {
    const rx = 0.02 + rand() * 0.96;
    const edgeLift = Math.sin((rx - 0.5) * Math.PI) ** 2;
    const minY = 0.5 - edgeLift * 0.42;
    const ry = minY + rand() * (0.99 - minY);
    const radiusFactor = rand();
    const phase = rand() * TAU;
    const speed = 0.25 + rand() * 0.2;
    dots.push({ tile, rx, ry, radiusFactor, phase, speed });
  }

  if (tile === 0) {
    const anchorKeys = ["a", "b", "c", "d", "e"] as const;
    for (const key of anchorKeys) {
      const point = normalizedAnchorPoint(key, referenceWidthRem, referenceHeightRem);
      const anchorRadiusRand = rand();
      const phase = rand() * TAU;
      const speed = 0.25 + rand() * 0.18;
      dots.push({
        tile,
        rx: point.rx,
        ry: point.ry,
        radiusFactor: (0.8 + anchorRadiusRand * 0.28 - 0.78) / 0.34,
        phase,
        speed,
      });
    }
  }

  return dots;
}

/**
 * Interactive ink-dot constellation field reproducing the reference layout: a stable 1216x475
 * reference world with a deliberate bottom-left triangle constellation and two extending lines,
 * extended horizontally at the same area density as wider windows reveal more of the field.
 */
export function InkConstellationField() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef(0);
  const { resolvedAppTheme } = useAppTheme();
  const inkColor = resolvedAppTheme.colors.primaryText;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      return;
    }
    const container = canvas.parentElement ?? canvas;

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let disposed = false;
    let rafId = 0;
    let inView = true;
    let lastTimestamp: number | null = null;
    let width = 0;
    let height = 0;
    let dpr = 1;
    const tileCache = new Map<number, InkDot[]>();
    const referenceWidthRem = Number.parseFloat(HOME_LAYOUT["ink-reference-width"]) || 76;
    const referenceHeightRem = Number.parseFloat(HOME_LAYOUT["dot-field-height"]) || 29.6875;
    const pointer: PointerState = {
      x: -9999,
      y: -9999,
      active: false,
      clientX: 0,
      clientY: 0,
      hasClient: false,
    };

    const getTileDots = (tile: number): InkDot[] => {
      let dots = tileCache.get(tile);
      if (!dots) {
        dots = createDotsForTile(tile, referenceWidthRem, referenceHeightRem);
        tileCache.set(tile, dots);
      }
      return dots;
    };

    const updatePointerActivity = () => {
      if (!pointer.hasClient) {
        pointer.active = false;
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const rootRem = readRootRemPx();
      const topSlack = remTokenToPx(HOME_LAYOUT["ink-hover-top-slack"], rootRem);
      const bottomSlack = remTokenToPx(HOME_LAYOUT["ink-hover-bottom-slack"], rootRem);
      pointer.x = pointer.clientX - rect.left;
      pointer.y = pointer.clientY - rect.top;
      pointer.active = pointer.y >= -topSlack && pointer.y <= rect.height + bottomSlack;
    };

    const resize = (): boolean => {
      const rect = canvas.getBoundingClientRect();
      const nextWidth = Math.max(1, Math.round(rect.width));
      const nextHeight = Math.max(1, Math.round(rect.height));
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      width = nextWidth;
      height = nextHeight;
      dpr = nextDpr;
      const pixelWidth = Math.max(1, Math.round(width * dpr));
      const pixelHeight = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== pixelWidth) {
        canvas.width = pixelWidth;
      }
      if (canvas.height !== pixelHeight) {
        canvas.height = pixelHeight;
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      updatePointerActivity();
      return true;
    };

    const draw = () => {
      if (width <= 0 || height <= 0) {
        return;
      }
      const rootRem = readRootRemPx();
      const unit = rootRem / 16;
      const referenceWidthPx = remTokenToPx(HOME_LAYOUT["ink-reference-width"], rootRem);
      const minRadius = remTokenToPx(HOME_LAYOUT["ink-dot-min-radius"], rootRem);
      const maxRadius = remTokenToPx(HOME_LAYOUT["ink-dot-max-radius"], rootRem);
      const threadWidth = remTokenToPx(HOME_LAYOUT["ink-thread-width"], rootRem);
      const threadDistance = remTokenToPx(HOME_LAYOUT["ink-thread-distance"], rootRem);
      const hoverRadius = remTokenToPx(HOME_LAYOUT["ink-hover-radius"], rootRem);
      const driftX = remTokenToPx(HOME_LAYOUT["ink-drift-x"], rootRem);
      const driftY = remTokenToPx(HOME_LAYOUT["ink-drift-y"], rootRem);
      const time = timeRef.current;

      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);

      const tileCount = Math.max(1, Math.ceil((width - 0.5) / referenceWidthPx));
      const points: ProjectedDot[] = [];

      for (let tile = 0; tile < tileCount; tile += 1) {
        const tileOffset = tile * referenceWidthPx;
        for (const dot of getTileDots(tile)) {
          const worldX = tileOffset + dot.rx * referenceWidthPx;
          if (worldX > width || worldX < -threadDistance) {
            continue;
          }
          const x = worldX + Math.sin(time * 0.25 + dot.phase) * driftX;
          const y = dot.ry * height + Math.cos(time * 0.22 + dot.phase) * driftY;
          const vFade = Math.min(1, Math.max(0, (dot.ry - 0.1) / 0.22));
          let prox = 0;
          if (pointer.active) {
            const distance = Math.hypot(x - pointer.x, y - pointer.y);
            if (distance < hoverRadius) {
              const linear = 1 - distance / hoverRadius;
              prox = linear * linear;
            }
          }
          const baseRadius = minRadius + dot.radiusFactor * (maxRadius - minRadius);
          const breath = 0.5 + 0.5 * Math.sin(time * dot.speed + dot.phase);
          points.push({
            x,
            y,
            radius: baseRadius * (0.88 + 0.22 * breath),
            prox,
            vFade,
            breath,
          });
        }
      }

      context.strokeStyle = inkColor;
      context.lineWidth = threadWidth;
      for (let i = 0; i < points.length; i += 1) {
        const a = points[i];
        if (!a) {
          continue;
        }
        for (let j = i + 1; j < points.length; j += 1) {
          const b = points[j];
          if (!b) {
            continue;
          }
          const distance = Math.hypot(a.x - b.x, a.y - b.y);
          if (distance >= threadDistance) {
            continue;
          }
          const baseLine = (1 - distance / threadDistance) * 0.16;
          const boost = Math.max(a.prox, b.prox) * 0.2;
          const lineAlpha = Math.min(a.vFade, b.vFade) * (baseLine + boost);
          if (lineAlpha > 0.015) {
            context.globalAlpha = Math.min(1, lineAlpha);
            context.beginPath();
            context.moveTo(a.x, a.y);
            context.lineTo(b.x, b.y);
            context.stroke();
          }
        }
      }

      context.fillStyle = inkColor;
      for (const point of points) {
        const radius = point.radius + point.prox * 0.65 * unit;
        const alpha = Math.min(1, point.vFade * (0.45 + 0.35 * point.breath + point.prox * 0.22));
        context.globalAlpha = alpha;
        context.beginPath();
        context.arc(point.x, point.y, radius, 0, TAU);
        context.fill();
      }
      context.globalAlpha = 1;
    };

    const requestReducedMotionDraw = () => {
      if (reducedMotion) {
        draw();
      }
    };

    const tick = (now: number) => {
      rafId = 0;
      if (disposed || reducedMotion || !inView) {
        return;
      }
      if (lastTimestamp === null) {
        lastTimestamp = now;
      }
      const deltaMs = Math.min(100, Math.max(0, now - lastTimestamp));
      lastTimestamp = now;
      timeRef.current += (deltaMs / 1000) * STATIC_TIME_STEP;
      draw();
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (disposed || reducedMotion || !inView || rafId !== 0) {
        return;
      }
      lastTimestamp = null;
      rafId = requestAnimationFrame(tick);
    };

    const handlePointerMove = (event: MouseEvent) => {
      pointer.clientX = event.clientX;
      pointer.clientY = event.clientY;
      pointer.hasClient = true;
      updatePointerActivity();
      requestReducedMotionDraw();
    };

    const handlePointerLeave = () => {
      pointer.active = false;
      pointer.hasClient = false;
      requestReducedMotionDraw();
    };

    const handleResize = () => {
      if (resize()) {
        draw();
      }
    };

    const handleViewportChange = () => {
      updatePointerActivity();
      if (reducedMotion) {
        draw();
      }
    };

    if (resize()) {
      draw();
    }
    startLoop();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(canvas);
    }
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleViewportChange, true);
    container.addEventListener("mousemove", handlePointerMove);
    container.addEventListener("mouseleave", handlePointerLeave);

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
        } else if (rafId !== 0) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      });
      intersectionObserver.observe(canvas);
    }

    return () => {
      disposed = true;
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
      }
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleViewportChange, true);
      container.removeEventListener("mousemove", handlePointerMove);
      container.removeEventListener("mouseleave", handlePointerLeave);
    };
  }, [inkColor]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="ink-constellation-field"
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 z-0 block h-(--tq-layout-home-dot-field-height) w-full"
    />
  );
}
