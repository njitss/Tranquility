import { tokens } from "@tranquility/design-system";
import { useEffect, useRef } from "react";
import { useAppTheme } from "../../components/ThemeProvider.js";
import { prepareCanvasSurface, readRootRemPx, remTokenToPx } from "../../lib/canvas-surface.js";

const GRID_RESOLUTION = 32;
const FRAME_INTERVAL_MS = 33;
const TIME_SCALE = 0.085;
const INITIAL_TIME = 1.4;
const FOCAL_WIDTH_RATIO = 0.72;
const FOCAL_HEIGHT_RATIO = 0.92;
const CAMERA_DISTANCE = 6;
const CELL_FOLD_THRESHOLD = 0.2;
const WAVE_SOURCE_COUNT = 5;

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface WaveSource {
  x: number;
  z: number;
  frequency: number;
  amplitude: number;
  phase: number;
}

interface ClothField {
  scale: number;
  resolution: number;
  heightOffset: number;
  rotationX: number;
  rotationZ: number;
  alphaScale: number;
}

const MAIN_FIELD: ClothField = {
  scale: 1.5,
  resolution: GRID_RESOLUTION,
  heightOffset: 0,
  rotationX: 0,
  rotationZ: 0,
  alphaScale: 1,
};

const UPPER_FIELD: ClothField = {
  scale: 0.8,
  resolution: GRID_RESOLUTION,
  heightOffset: 1.5,
  rotationX: Math.PI / 6,
  rotationZ: Math.PI / 4,
  alphaScale: 0.86,
};

const LOWER_FIELD: ClothField = {
  scale: 0.8,
  resolution: GRID_RESOLUTION,
  heightOffset: -1.5,
  rotationX: -Math.PI / 6,
  rotationZ: -Math.PI / 4,
  alphaScale: 0.86,
};

function rotateX(point: Vec3, angle: number): Vec3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: point.x,
    y: point.y * cos - point.z * sin,
    z: point.y * sin + point.z * cos,
  };
}

function rotateY(point: Vec3, angle: number): Vec3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: point.x * cos + point.z * sin,
    y: point.y,
    z: -point.x * sin + point.z * cos,
  };
}

function rotateZ(point: Vec3, angle: number): Vec3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: point.x * cos - point.y * sin,
    y: point.x * sin + point.y * cos,
    z: point.z,
  };
}

function createWaveSources(time: number, scale: number): WaveSource[] {
  const sources: WaveSource[] = [];
  for (let index = 0; index < WAVE_SOURCE_COUNT; index += 1) {
    const angle = (index / WAVE_SOURCE_COUNT) * Math.PI * 2;
    const radius = scale * (1 + Math.sin(angle * 3) * 0.2);
    sources.push({
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
      frequency: 2 + Math.sin(angle * 2),
      amplitude: 0.3 + Math.cos(angle) * 0.1,
      phase: time * 3 + angle,
    });
  }
  sources.push({
    x: 0,
    z: 0,
    frequency: 3,
    amplitude: 0.4,
    phase: time * 4,
  });
  return sources;
}

function buildHeightMap(
  sources: readonly WaveSource[],
  size: number,
  resolution: number,
  time: number,
): Float32Array {
  const step = size / resolution;
  const rowSize = resolution + 1;
  const heights = new Float32Array(rowSize * rowSize);
  for (let i = 0; i <= resolution; i += 1) {
    const x = i * step - size / 2;
    for (let j = 0; j <= resolution; j += 1) {
      const z = j * step - size / 2;
      let height = 0;
      for (const source of sources) {
        const dx = x - source.x;
        const dz = z - source.z;
        const distance = Math.sqrt(dx * dx + dz * dz);
        height +=
          Math.sin(distance * source.frequency - time * 5 + source.phase) *
          source.amplitude *
          Math.exp(-distance * 0.3);
      }
      heights[i * rowSize + j] = height;
    }
  }
  return heights;
}

function projectPoint(
  point: Vec3,
  centerX: number,
  centerY: number,
  focal: number,
): { x: number; y: number } {
  const depth = Math.max(0.5, CAMERA_DISTANCE - point.z);
  return {
    x: centerX + (point.x * focal) / depth,
    y: centerY - (point.y * focal) / depth,
  };
}

function fieldPointToWorld(
  point: Vec3,
  field: ClothField,
  mainRotationX: number,
  mainRotationY: number,
): Vec3 {
  let transformed = point;
  if (field.rotationX !== 0) {
    transformed = rotateX(transformed, field.rotationX);
  }
  if (field.rotationZ !== 0) {
    transformed = rotateZ(transformed, field.rotationZ);
  }
  transformed = {
    x: transformed.x,
    y: transformed.y + field.heightOffset,
    z: transformed.z,
  };
  transformed = rotateX(transformed, mainRotationX);
  return rotateY(transformed, mainRotationY);
}

function drawClothField(
  context: CanvasRenderingContext2D,
  field: ClothField,
  fieldTime: number,
  centerX: number,
  centerY: number,
  focal: number,
  mainRotationX: number,
  mainRotationY: number,
  lineWidth: number,
  lineOpacity: number,
): void {
  const resolution = field.resolution;
  const size = field.scale * 4;
  const step = size / resolution;
  const rowSize = resolution + 1;
  const sources = createWaveSources(fieldTime, field.scale);
  const heights = buildHeightMap(sources, size, resolution, fieldTime);
  const projected = new Float32Array(rowSize * rowSize * 2);

  for (let i = 0; i <= resolution; i += 1) {
    const x = i * step - size / 2;
    for (let j = 0; j <= resolution; j += 1) {
      const z = j * step - size / 2;
      const height = heights[i * rowSize + j] ?? 0;
      const world = fieldPointToWorld({ x, y: height, z }, field, mainRotationX, mainRotationY);
      const screen = projectPoint(world, centerX, centerY, focal);
      const offset = (i * rowSize + j) * 2;
      projected[offset] = screen.x;
      projected[offset + 1] = screen.y;
    }
  }

  context.lineWidth = lineWidth;
  context.lineJoin = "round";
  context.lineCap = "round";
  context.globalAlpha = lineOpacity * field.alphaScale;

  for (let i = 0; i <= resolution; i += 1) {
    context.beginPath();
    for (let j = 0; j <= resolution; j += 1) {
      const offset = (i * rowSize + j) * 2;
      const screenX = projected[offset] ?? 0;
      const screenY = projected[offset + 1] ?? 0;
      if (j === 0) {
        context.moveTo(screenX, screenY);
      } else {
        context.lineTo(screenX, screenY);
      }
    }
    context.stroke();
  }

  for (let j = 0; j <= resolution; j += 1) {
    context.beginPath();
    for (let i = 0; i <= resolution; i += 1) {
      const offset = (i * rowSize + j) * 2;
      const screenX = projected[offset] ?? 0;
      const screenY = projected[offset + 1] ?? 0;
      if (i === 0) {
        context.moveTo(screenX, screenY);
      } else {
        context.lineTo(screenX, screenY);
      }
    }
    context.stroke();
  }

  context.beginPath();
  for (let i = 1; i < resolution; i += 1) {
    const x = i * step - size / 2;
    for (let j = 1; j < resolution; j += 1) {
      const z = j * step - size / 2;
      const height = heights[i * rowSize + j] ?? 0;
      const averageNeighborHeight =
        ((heights[(i - 1) * rowSize + j] ?? 0) +
          (heights[(i + 1) * rowSize + j] ?? 0) +
          (heights[i * rowSize + (j - 1)] ?? 0) +
          (heights[i * rowSize + (j + 1)] ?? 0)) /
        4;
      if (Math.abs(height - averageNeighborHeight) <= CELL_FOLD_THRESHOLD) {
        continue;
      }
      const corners: Vec3[] = [
        { x: x - step / 2, y: height, z: z - step / 2 },
        { x: x + step / 2, y: height, z: z + step / 2 },
        { x: x - step / 2, y: height, z: z + step / 2 },
        { x: x + step / 2, y: height, z: z - step / 2 },
      ];
      for (const [fromIndex, toIndex] of [
        [0, 1],
        [2, 3],
      ] as const) {
        const from = corners[fromIndex];
        const to = corners[toIndex];
        if (!from || !to) {
          continue;
        }
        const projectedFrom = projectPoint(
          fieldPointToWorld(from, field, mainRotationX, mainRotationY),
          centerX,
          centerY,
          focal,
        );
        const projectedTo = projectPoint(
          fieldPointToWorld(to, field, mainRotationX, mainRotationY),
          centerX,
          centerY,
          focal,
        );
        context.moveTo(projectedFrom.x, projectedFrom.y);
        context.lineTo(projectedTo.x, projectedTo.y);
      }
    }
  }
  context.globalAlpha = lineOpacity * field.alphaScale * 0.8;
  context.stroke();
}

function renderClothFrame(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  inkColor: string,
): void {
  const centerX = width / 2;
  const centerY = height / 2;
  const focal = Math.min(width * FOCAL_WIDTH_RATIO, height * FOCAL_HEIGHT_RATIO);
  const mainRotationX = Math.cos(time * 0.2) * 0.1;
  const mainRotationY = Math.sin(time * 0.3) * 0.2;
  const rootRem = readRootRemPx();
  const lineWidth = remTokenToPx(tokens.layout.home["hero-line-width"], rootRem) || rootRem / 16;
  const lineOpacity = Number.parseFloat(tokens.layout.home["hero-line-opacity"]) || 0.42;

  context.clearRect(0, 0, width, height);
  context.strokeStyle = inkColor;

  drawClothField(
    context,
    UPPER_FIELD,
    time + 0.33,
    centerX,
    centerY,
    focal,
    mainRotationX,
    mainRotationY,
    lineWidth,
    lineOpacity,
  );
  drawClothField(
    context,
    LOWER_FIELD,
    time + 0.66,
    centerX,
    centerY,
    focal,
    mainRotationX,
    mainRotationY,
    lineWidth,
    lineOpacity,
  );
  drawClothField(
    context,
    MAIN_FIELD,
    time,
    centerX,
    centerY,
    focal,
    mainRotationX,
    mainRotationY,
    lineWidth,
    lineOpacity,
  );
  context.globalAlpha = 1;
}

/**
 * Lightweight 2D-canvas perspective projection of three layered wireframe wave fields, evoking
 * hankies drifting in a low, slow wind without adding a WebGL dependency.
 */
export function ClothWireframeHero() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { resolvedAppTheme } = useAppTheme();
  const inkColor = resolvedAppTheme.colors.primaryText;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      return;
    }

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let disposed = false;
    let rafId = 0;
    let inView = true;
    let elapsed = INITIAL_TIME;
    let lastDrawTime = 0;

    const draw = (time: number) => {
      const surface = prepareCanvasSurface(canvas, context);
      if (!surface) {
        return;
      }
      renderClothFrame(context, surface.width, surface.height, time, inkColor);
    };

    const tick = (now: number) => {
      rafId = 0;
      if (disposed || reducedMotion || !inView) {
        return;
      }
      if (lastDrawTime === 0) {
        lastDrawTime = now;
      }
      if (now - lastDrawTime >= FRAME_INTERVAL_MS) {
        elapsed += ((now - lastDrawTime) / 1000) * TIME_SCALE;
        lastDrawTime = now;
        draw(elapsed);
      }
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (disposed || reducedMotion || !inView || rafId !== 0) {
        return;
      }
      lastDrawTime = 0;
      rafId = requestAnimationFrame(tick);
    };

    const handleResize = () => {
      draw(elapsed);
    };

    draw(elapsed);
    startLoop();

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
    };
  }, [inkColor]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="cloth-wireframe-hero"
      aria-hidden="true"
      className="block h-full w-full"
    />
  );
}
