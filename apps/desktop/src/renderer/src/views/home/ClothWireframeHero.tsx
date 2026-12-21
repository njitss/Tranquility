import { tokens } from "@tranquility/design-system";
import { useEffect, useRef } from "react";
import { useAppTheme } from "../../components/ThemeProvider.js";

const LOGICAL_WIDTH = 680;
const LOGICAL_HEIGHT = 510;
const CAMERA_DISTANCE = 8;
const FIELD_RESOLUTION = 32;
const TIME_SCALE = 0.078;
const TAU = Math.PI * 2;

const HERO_LAYOUT = tokens.layout.home;
const HERO_LINE_WIDTH = Number.parseFloat(HERO_LAYOUT["hero-line-width"]) || 0.75;
const HERO_LINE_OPACITY = Number.parseFloat(HERO_LAYOUT["hero-line-opacity"]) || 0.35;

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface WaveSource {
  x: number;
  z: number;
  freq: number;
  amp: number;
  phase: number;
}

function createWaveSources(time: number, scale: number): WaveSource[] {
  const sources: WaveSource[] = [];
  for (let index = 0; index < 5; index += 1) {
    const angle = (index / 5) * TAU;
    const radius = scale * (1 + Math.sin(angle * 3) * 0.2);
    sources.push({
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
      freq: 2 + Math.sin(angle * 2),
      amp: 0.3 + Math.cos(angle) * 0.1,
      phase: time * 3 + angle,
    });
  }
  sources.push({ x: 0, z: 0, freq: 3, amp: 0.4, phase: time * 4 });
  return sources;
}

/**
 * Three.js default Euler('XYZ'): M = Rx * Ry * Rz (apply Rz, then Ry, then Rx).
 */
function rotateEulerXyz(x: number, y: number, z: number, rx: number, ry: number, rz: number): Vec3 {
  const cosZ = Math.cos(rz);
  const sinZ = Math.sin(rz);
  const x1 = x * cosZ - y * sinZ;
  const y1 = x * sinZ + y * cosZ;

  const cosY = Math.cos(ry);
  const sinY = Math.sin(ry);
  const x2 = x1 * cosY + z * sinY;
  const z2 = -x1 * sinY + z * cosY;

  const cosX = Math.cos(rx);
  const sinX = Math.sin(rx);
  return {
    x: x2,
    y: y1 * cosX - z2 * sinX,
    z: y1 * sinX + z2 * cosX,
  };
}

function drawInterferenceField(
  context: CanvasRenderingContext2D,
  sources: readonly WaveSource[],
  fieldSize: number,
  time: number,
  positionY: number,
  rx: number,
  ry: number,
  rz: number,
  mainRotX: number,
  mainRotY: number,
  focalLength: number,
): void {
  const resolution = FIELD_RESOLUTION;
  const step = fieldSize / resolution;
  const rowSize = resolution + 1;
  const heights = new Float32Array(rowSize * rowSize);
  const projected = new Float32Array(rowSize * rowSize * 2);

  for (let i = 0; i <= resolution; i += 1) {
    const gx = i * step - fieldSize / 2;
    for (let j = 0; j <= resolution; j += 1) {
      const gz = j * step - fieldSize / 2;
      let height = 0;
      for (const source of sources) {
        const dx = gx - source.x;
        const dz = gz - source.z;
        const distance = Math.sqrt(dx * dx + dz * dz);
        height +=
          Math.sin(distance * source.freq - time * 5 + source.phase) *
          source.amp *
          Math.exp(-distance * 0.3);
      }
      const index = i * rowSize + j;
      heights[index] = height;

      const local = rotateEulerXyz(gx, height, gz, rx, ry, rz);
      const world = rotateEulerXyz(local.x, local.y + positionY, local.z, mainRotX, mainRotY, 0);
      const depth = Math.max(0.1, CAMERA_DISTANCE - world.z);
      const scale = focalLength / depth;
      const projectedIndex = index * 2;
      projected[projectedIndex] = LOGICAL_WIDTH / 2 + world.x * scale;
      projected[projectedIndex + 1] = LOGICAL_HEIGHT / 2 - world.y * scale;
    }
  }

  context.beginPath();
  for (let i = 0; i <= resolution; i += 1) {
    for (let j = 0; j <= resolution; j += 1) {
      const offset = (i * rowSize + j) * 2;
      const x = projected[offset] ?? 0;
      const y = projected[offset + 1] ?? 0;
      if (j === 0) {
        context.moveTo(x, y);
      } else {
        context.lineTo(x, y);
      }
    }
  }
  for (let j = 0; j <= resolution; j += 1) {
    for (let i = 0; i <= resolution; i += 1) {
      const offset = (i * rowSize + j) * 2;
      const x = projected[offset] ?? 0;
      const y = projected[offset + 1] ?? 0;
      if (i === 0) {
        context.moveTo(x, y);
      } else {
        context.lineTo(x, y);
      }
    }
  }
  context.stroke();
}

function renderClothFrame(
  context: CanvasRenderingContext2D,
  pixelScale: number,
  width: number,
  height: number,
  time: number,
  inkColor: string,
): void {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  context.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);

  const mainRotY = Math.sin(time * 0.3) * 0.2;
  const mainRotX = Math.cos(time * 0.2) * 0.1;
  const focalLength = LOGICAL_HEIGHT / 2 / Math.tan((75 * Math.PI) / 360);

  context.strokeStyle = inkColor;
  context.globalAlpha = HERO_LINE_OPACITY;
  context.lineWidth = HERO_LINE_WIDTH;

  const sourcesMain = createWaveSources(time, 1.28);
  drawInterferenceField(
    context,
    sourcesMain,
    1.28 * 4,
    time,
    0,
    0,
    0,
    0,
    mainRotX,
    mainRotY,
    focalLength,
  );

  const sourcesUpper = createWaveSources(time + 0.33, 0.8);
  drawInterferenceField(
    context,
    sourcesUpper,
    0.8 * 4,
    time + 0.33,
    2.45,
    Math.PI / 6,
    0,
    Math.PI / 4,
    mainRotX,
    mainRotY,
    focalLength,
  );

  const sourcesLower = createWaveSources(time + 0.66, 0.8);
  drawInterferenceField(
    context,
    sourcesLower,
    0.8 * 4,
    time + 0.66,
    -2.45,
    -Math.PI / 6,
    0,
    -Math.PI / 4,
    mainRotX,
    mainRotY,
    focalLength,
  );

  context.globalAlpha = 1;
}

export interface ClothWireframeHeroProps {
  active?: boolean;
}

/**
 * Lightweight 2D-canvas perspective projection of three layered wave-interference cloth fields.
 * Coordinates live in a fixed 680x510 intrinsic space scaled to the responsive 4:3 hero frame.
 */
export function ClothWireframeHero({ active = true }: ClothWireframeHeroProps = {}) {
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
    let disposed = false;
    let rafId = 0;
    let inView = true;
    let lastTimestamp: number | null = null;
    let pixelScale = 1;

    const resize = (): boolean => {
      const rect = canvas.getBoundingClientRect();
      const cssWidth = rect.width > 0 ? rect.width : canvas.clientWidth;
      const cssHeight = rect.height > 0 ? rect.height : canvas.clientHeight;
      if (cssWidth <= 0 || cssHeight <= 0) {
        return false;
      }
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
      const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));
      if (canvas.width !== pixelWidth) {
        canvas.width = pixelWidth;
      }
      if (canvas.height !== pixelHeight) {
        canvas.height = pixelHeight;
      }
      pixelScale = Math.min(pixelWidth / LOGICAL_WIDTH, pixelHeight / LOGICAL_HEIGHT);
      return true;
    };

    const draw = () => {
      renderClothFrame(context, pixelScale, canvas.width, canvas.height, timeRef.current, inkColor);
    };

    const handleResize = () => {
      if (resize()) {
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
      timeRef.current += (deltaMs / 1000) * TIME_SCALE;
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

    if (resize()) {
      draw();
    }
    startLoop();

    document.addEventListener("visibilitychange", handleVisibilityChange);
    reducedMotionQuery?.addEventListener("change", handleReducedMotionChange);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(canvas);
    }
    window.addEventListener("resize", handleResize);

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
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      window.removeEventListener("resize", handleResize);
    };
  }, [active, inkColor]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="cloth-wireframe-hero"
      aria-hidden="true"
      className="block h-full w-full"
    />
  );
}
