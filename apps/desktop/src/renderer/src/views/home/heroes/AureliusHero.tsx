import { useEffect, useRef } from "react";
import { useAppTheme } from "../../../components/ThemeProvider.js";
import sculptureData from "../../../vendor/aurelius-sculpture.json";

const LOGICAL_WIDTH = 420;
const LOGICAL_HEIGHT = 490;
const CAMERA_Z = 3.15;
const FOV_DEG = 44;
const OUTLINE_WIDTH = 0.36;
const OUTLINE_ALPHA = 0.22;
const EDGE_SCALE = 0.42;
const DOT_BASE = 0.42;
const DOT_SPAN = 0.64;
const HOVER_RADIUS = 110;
const TIME_STEP = 0.012;
const TAU = Math.PI * 2;

interface AureliusSculptureData {
  outlines: number[][][];
  nodes: number[][];
  edges: number[][];
}

interface SculptureNode {
  x: number;
  y: number;
  z: number;
  w: number;
  phase: number;
  speed: number;
}

interface ProjectedPoint {
  x: number;
  y: number;
  w: number;
  phase: number;
  speed: number;
  prox: number;
}

interface PointerState {
  x: number;
  y: number;
  active: boolean;
}

const AURELIUS_BUST: AureliusSculptureData = sculptureData;
const AURELIUS_NODES: SculptureNode[] = AURELIUS_BUST.nodes.map((node, index) => {
  const x = node[0] ?? 0;
  const y = node[1] ?? 0;
  const z = node[2] ?? 0;
  const w = node[3] ?? 0;
  return {
    x,
    y,
    z,
    w,
    phase: (index * 0.6180339887) % TAU,
    speed: 0.4 + w * 0.35,
  };
});

function project3D(x: number, y: number, z: number, rx: number, ry: number, focalLength: number) {
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const x1 = x * cy + z * sy;
  const z1 = -x * sy + z * cy;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const y2 = y * cx - z1 * sx;
  const z2 = y * sx + z1 * cx;
  const scale = focalLength / Math.max(0.1, CAMERA_Z - z2);
  return {
    x: LOGICAL_WIDTH / 2 + x1 * scale,
    y: LOGICAL_HEIGHT / 2 - y2 * scale,
  };
}

function renderSculptureFrame(
  context: CanvasRenderingContext2D,
  time: number,
  pointer: PointerState,
  inkColor: string,
): void {
  const focalLength = LOGICAL_HEIGHT / 2 / Math.tan((FOV_DEG * Math.PI) / 360);
  const mainRotY = Math.sin(time * 0.35) * 0.11;
  const mainRotX = Math.cos(time * 0.25) * 0.05;
  const points: ProjectedPoint[] = [];

  context.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
  context.lineCap = "round";
  context.lineJoin = "round";

  for (const node of AURELIUS_NODES) {
    const breath = Math.sin(time * node.speed + node.phase) * 0.004;
    const projected = project3D(node.x, node.y, node.z + breath, mainRotX, mainRotY, focalLength);
    let prox = 0;
    if (pointer.active) {
      const distance = Math.hypot(projected.x - pointer.x, projected.y - pointer.y);
      if (distance < HOVER_RADIUS) {
        const linear = 1 - distance / HOVER_RADIUS;
        prox = linear * linear;
      }
    }
    points.push({
      x: projected.x,
      y: projected.y,
      w: node.w,
      phase: node.phase,
      speed: node.speed,
      prox,
    });
  }

  context.strokeStyle = inkColor;
  context.fillStyle = inkColor;

  for (const edge of AURELIUS_BUST.edges) {
    const a = points[edge[0] ?? -1];
    const b = points[edge[1] ?? -1];
    if (!a || !b) {
      continue;
    }
    const alpha = Number(edge[2] ?? 0);
    const feature = Number(edge[3] ?? 0);
    const boost = Math.max(a.prox, b.prox) * 0.22;
    const combinedAlpha = Math.min(0.68, alpha * (0.34 + feature * EDGE_SCALE) + boost);
    if (combinedAlpha > 0.025) {
      context.globalAlpha = combinedAlpha;
      context.lineWidth = feature > 0.45 ? 0.42 + feature * 0.48 : 0.36;
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();
    }
  }

  if (AURELIUS_BUST.outlines.length > 0) {
    context.globalAlpha = OUTLINE_ALPHA;
    context.lineWidth = OUTLINE_WIDTH;
    for (const outline of AURELIUS_BUST.outlines) {
      if (outline.length < 2) {
        continue;
      }
      context.beginPath();
      for (let index = 0; index < outline.length; index += 1) {
        const point = outline[index];
        if (!point) {
          continue;
        }
        const projected = project3D(
          point[0] ?? 0,
          point[1] ?? 0,
          point[2] ?? 0,
          mainRotX,
          mainRotY,
          focalLength,
        );
        if (index === 0) {
          context.moveTo(projected.x, projected.y);
        } else {
          context.lineTo(projected.x, projected.y);
        }
      }
      context.closePath();
      context.stroke();
    }
  }

  for (const point of points) {
    const pulse = 0.5 + 0.5 * Math.sin(time * point.speed + point.phase);
    const radius = DOT_BASE + point.w * DOT_SPAN + point.prox * 0.55;
    context.globalAlpha = Math.min(0.86, 0.2 + point.w * 0.52 + pulse * 0.08 + point.prox * 0.2);
    context.beginPath();
    context.arc(point.x, point.y, radius, 0, TAU);
    context.fill();
  }
  context.globalAlpha = 1;
}

export interface AureliusHeroProps {
  active?: boolean;
}

/**
 * Stitch Aurelius Landing Page constellation sculpture, faithfully ported into its own canvas layer.
 * The artwork renders at the midpoint 367.5x428.75 size (12.5% below Stitch's 420x490 display) and
 * uses the shared hero ink.
 */
export function AureliusHero({ active = true }: AureliusHeroProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef(0);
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
    const pointer: PointerState = { x: -9999, y: -9999, active: false };
    let disposed = false;
    let rafId = 0;
    let inView = true;
    let lastTimestamp: number | null = null;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const draw = () => {
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderSculptureFrame(context, timeRef.current, pointer, inkColor);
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

    const handleMouseMove = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }
      pointer.x = ((event.clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
      pointer.y = ((event.clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
      pointer.active = true;
      if (reducedMotion) {
        draw();
      }
    };

    const handleMouseLeave = () => {
      pointer.active = false;
      if (reducedMotion) {
        draw();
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
      const deltaMs = Math.min(100, Math.max(0, now - lastTimestamp));
      lastTimestamp = now;
      timeRef.current += (deltaMs / 1000) * (TIME_STEP * 60);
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

    canvas.addEventListener("mousemove", handleMouseMove);
    canvas.addEventListener("mouseleave", handleMouseLeave);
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
      canvas.removeEventListener("mousemove", handleMouseMove);
      canvas.removeEventListener("mouseleave", handleMouseLeave);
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
      data-testid="aurelius-hero"
      aria-hidden="true"
      width={LOGICAL_WIDTH * 2}
      height={LOGICAL_HEIGHT * 2}
      className="block h-auto max-h-(--tq-layout-home-hero-aurelius-height) w-full max-w-(--tq-layout-home-hero-aurelius-width)"
    />
  );
}
