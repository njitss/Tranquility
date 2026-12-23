import { useEffect, useRef } from "react";
import { useAppTheme } from "../../../components/ThemeProvider.js";
import { TAU, attachHeroCanvasLoop, quantize } from "./hero-canvas.js";

const LOGICAL_WIDTH = 680;
const LOGICAL_HEIGHT = 510;
const CAMERA_DISTANCE = 8;
const FOV_DEG = 75;
const FOCAL_LENGTH = LOGICAL_HEIGHT / 2 / Math.tan((FOV_DEG * Math.PI) / 360);

const FIELD_RESOLUTION = 32;
const ROW_SIZE = FIELD_RESOLUTION + 1;
const VERTEX_COUNT = ROW_SIZE * ROW_SIZE;
const TIME_SCALE = 0.078; // 0.0013 rad/frame at 60 Hz

const EDGE_ALPHA_STEP = 0.02;
const DOT_ALPHA_STEP = 0.02;

const PARALLAX_MAX_ROT_Y = 0.07;
const PARALLAX_MAX_ROT_X = 0.055;
const PARALLAX_DAMPING = 4.5;

// Reusable flat scratch buffers to avoid per-frame allocations
const HEIGHTS = new Float32Array(VERTEX_COUNT);
const PROJ_X = new Float32Array(VERTEX_COUNT);
const PROJ_Y = new Float32Array(VERTEX_COUNT);
const PROJ_Z = new Float32Array(VERTEX_COUNT);
const WEIGHTS = new Float32Array(VERTEX_COUNT);
const DEPTHS = new Float32Array(VERTEX_COUNT);
const LIGHTS = new Float32Array(VERTEX_COUNT);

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

interface MotionState {
  rotX: number;
  rotY: number;
  targetRotX: number;
  targetRotY: number;
}

interface SheetConfig {
  scale: number;
  timeOffset: number;
  posY: number;
  rx: number;
  ry: number;
  rz: number;
  seedOffset: number;
}

interface EdgeBucket {
  alpha: number;
  lineWidth: number;
  coordinates: number[];
}

const SHEETS: readonly SheetConfig[] = [
  { scale: 1.28, timeOffset: 0, posY: 0, rx: 0, ry: 0, rz: 0, seedOffset: 1.1 },
  {
    scale: 0.8,
    timeOffset: 0.33,
    posY: 2.45,
    rx: Math.PI / 6,
    ry: 0,
    rz: Math.PI / 4,
    seedOffset: 2.3,
  },
  {
    scale: 0.8,
    timeOffset: 0.66,
    posY: -2.45,
    rx: -Math.PI / 6,
    ry: 0,
    rz: -Math.PI / 4,
    seedOffset: 3.7,
  },
];

/** Deterministic per-vertex luminance variance for quiet node-to-node contrast. */
function vertexLum(i: number, j: number, seedOffset: number): number {
  const n = Math.sin((i + 1) * 12.9898 + (j + 1) * 78.233 + seedOffset) * 43758.5453;
  const f = n - Math.floor(n);
  return 0.25 + f * f * 0.75;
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

/** Three.js default Euler('XYZ'): M = Rx * Ry * Rz (apply Rz, then Ry, then Rx). */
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
  sheet: SheetConfig,
  time: number,
  mainRotX: number,
  mainRotY: number,
  isDark: boolean,
): void {
  const fieldTime = time + sheet.timeOffset;
  const fieldSize = sheet.scale * 4;
  const step = fieldSize / FIELD_RESOLUTION;
  const sources = createWaveSources(fieldTime, sheet.scale);

  for (let i = 0; i <= FIELD_RESOLUTION; i += 1) {
    const gx = i * step - fieldSize / 2;
    const rowOffset = i * ROW_SIZE;
    for (let j = 0; j <= FIELD_RESOLUTION; j += 1) {
      const gz = j * step - fieldSize / 2;
      let heightVal = 0;
      for (const src of sources) {
        const dx = gx - src.x;
        const dz = gz - src.z;
        const distance = Math.sqrt(dx * dx + dz * dz);
        heightVal +=
          Math.sin(distance * src.freq - fieldTime * 5 + src.phase) *
          src.amp *
          Math.exp(-distance * 0.3);
      }
      const idx = rowOffset + j;
      HEIGHTS[idx] = heightVal;

      const local = rotateEulerXyz(gx, heightVal, gz, sheet.rx, sheet.ry, sheet.rz);
      const world = rotateEulerXyz(local.x, local.y + sheet.posY, local.z, mainRotX, mainRotY, 0);
      const perspective = FOCAL_LENGTH / Math.max(0.1, CAMERA_DISTANCE - world.z);
      PROJ_X[idx] = LOGICAL_WIDTH / 2 + world.x * perspective;
      PROJ_Y[idx] = LOGICAL_HEIGHT / 2 - world.y * perspective;
      PROJ_Z[idx] = world.z;
    }
  }

  // Normalized curvature, rim importance, depth factor, and directional light per vertex
  const invStepSq = 1 / (step * step);
  const invTwoStep = 1 / (2 * step);
  for (let i = 0; i <= FIELD_RESOLUTION; i += 1) {
    const rowOffset = i * ROW_SIZE;
    const rowPrev = Math.max(0, i - 1) * ROW_SIZE;
    const rowNext = Math.min(FIELD_RESOLUTION, i + 1) * ROW_SIZE;
    const absU = Math.abs((i / FIELD_RESOLUTION) * 2 - 1);
    const rimU = absU ** 4.5;

    for (let j = 0; j <= FIELD_RESOLUTION; j += 1) {
      const idx = rowOffset + j;
      const jPrev = Math.max(0, j - 1);
      const jNext = Math.min(FIELD_RESOLUTION, j + 1);
      const h = HEIGHTS[idx] ?? 0;
      const hL = HEIGHTS[rowPrev + j] ?? 0;
      const hR = HEIGHTS[rowNext + j] ?? 0;
      const hU = HEIGHTS[rowOffset + jPrev] ?? 0;
      const hD = HEIGHTS[rowOffset + jNext] ?? 0;

      const lap = Math.abs(hL + hR + hU + hD - 4 * h) * invStepSq;
      const ridge = Math.min(1, lap * 0.22) ** 2.1;
      const rimV = Math.abs((j / FIELD_RESOLUTION) * 2 - 1) ** 4.5;
      WEIGHTS[idx] = Math.min(1, ridge * 0.85 + Math.max(rimU, rimV) * 0.55);

      const pz = PROJ_Z[idx] ?? 0;
      DEPTHS[idx] = Math.max(0.52, Math.min(1.12, 0.84 + pz * 0.11));

      const dxSlope = (hR - hL) * invTwoStep;
      const dzSlope = (hD - hU) * invTwoStep;
      LIGHTS[idx] = Math.max(0, Math.min(1, 0.48 + (-dxSlope * 0.38 + dzSlope * 0.28)));
    }
  }

  // 1. Quiet base paper fill + slope-weighted chiaroscuro tonal shading (drawn per quad to avoid
  //    nonzero winding-rule cancellation where folded surfaces overlap)
  context.globalAlpha = isDark ? 0.014 : 0.01;
  context.beginPath();
  for (let i = 0; i <= FIELD_RESOLUTION; i += 1) {
    const idx = i * ROW_SIZE;
    if (i === 0) {
      context.moveTo(PROJ_X[idx] ?? 0, PROJ_Y[idx] ?? 0);
    } else {
      context.lineTo(PROJ_X[idx] ?? 0, PROJ_Y[idx] ?? 0);
    }
  }
  const lastRow = FIELD_RESOLUTION * ROW_SIZE;
  for (let j = 1; j <= FIELD_RESOLUTION; j += 1) {
    context.lineTo(PROJ_X[lastRow + j] ?? 0, PROJ_Y[lastRow + j] ?? 0);
  }
  for (let i = FIELD_RESOLUTION - 1; i >= 0; i -= 1) {
    const idx = i * ROW_SIZE + FIELD_RESOLUTION;
    context.lineTo(PROJ_X[idx] ?? 0, PROJ_Y[idx] ?? 0);
  }
  for (let j = FIELD_RESOLUTION - 1; j > 0; j -= 1) {
    context.lineTo(PROJ_X[j] ?? 0, PROJ_Y[j] ?? 0);
  }
  context.closePath();
  context.fill();

  const maxSlopeFill = isDark ? 0.028 : 0.02;
  const minSlopeFill = isDark ? 0.003 : 0.002;
  for (let i = 0; i < FIELD_RESOLUTION; i += 1) {
    const r0 = i * ROW_SIZE;
    const r1 = r0 + ROW_SIZE;
    for (let j = 0; j < FIELD_RESOLUTION; j += 1) {
      const i00 = r0 + j;
      const i10 = r1 + j;
      const i11 = i10 + 1;
      const i01 = i00 + 1;
      const avgLight =
        ((LIGHTS[i00] ?? 0) + (LIGHTS[i10] ?? 0) + (LIGHTS[i11] ?? 0) + (LIGHTS[i01] ?? 0)) * 0.25;
      const avgDepth =
        ((DEPTHS[i00] ?? 0) + (DEPTHS[i10] ?? 0) + (DEPTHS[i11] ?? 0) + (DEPTHS[i01] ?? 0)) * 0.25;
      const fillAlpha = (minSlopeFill + avgLight ** 1.35 * maxSlopeFill) * avgDepth;
      if (fillAlpha < 0.004) {
        continue;
      }
      context.globalAlpha = fillAlpha;
      context.beginPath();
      context.moveTo(PROJ_X[i00] ?? 0, PROJ_Y[i00] ?? 0);
      context.lineTo(PROJ_X[i10] ?? 0, PROJ_Y[i10] ?? 0);
      context.lineTo(PROJ_X[i11] ?? 0, PROJ_Y[i11] ?? 0);
      context.lineTo(PROJ_X[i01] ?? 0, PROJ_Y[i01] ?? 0);
      context.closePath();
      context.fill();
    }
  }

  // 2. Curvature- & depth-weighted grid strokes (batched by quantized line width and alpha)
  const baseLine = isDark ? 0.022 : 0.03;
  const peakLine = isDark ? 0.36 : 0.42;
  const edgeAlpha = isDark ? 0.22 : 0.26;
  const edgeBuckets = new Map<number, EdgeBucket>();

  const pushSegment = (a: number, b: number, isEdge: boolean) => {
    const segW = ((WEIGHTS[a] ?? 0) + (WEIGHTS[b] ?? 0)) * 0.5;
    const segD = ((DEPTHS[a] ?? 0) + (DEPTHS[b] ?? 0)) * 0.5;
    const rawAlpha = isEdge
      ? edgeAlpha
      : Math.min(peakLine, baseLine + segW ** 1.8 * (peakLine - baseLine));
    const alpha = Math.min(0.44, rawAlpha * segD);
    const bucketAlpha = quantize(alpha, EDGE_ALPHA_STEP);
    if (bucketAlpha <= 0) {
      return;
    }
    const isThick = isEdge || segW > 0.38;
    const lineWidth = isThick ? 0.42 : 0.26;
    const key = (isThick ? 1000 : 0) + Math.round(bucketAlpha * 100);
    let bucket = edgeBuckets.get(key);
    if (!bucket) {
      bucket = { alpha: bucketAlpha, lineWidth, coordinates: [] };
      edgeBuckets.set(key, bucket);
    }
    bucket.coordinates.push(PROJ_X[a] ?? 0, PROJ_Y[a] ?? 0, PROJ_X[b] ?? 0, PROJ_Y[b] ?? 0);
  };

  for (let i = 0; i <= FIELD_RESOLUTION; i += 1) {
    const rowOffset = i * ROW_SIZE;
    const isOuterRow = i === 0 || i === FIELD_RESOLUTION;
    for (let j = 0; j <= FIELD_RESOLUTION; j += 1) {
      const idx = rowOffset + j;
      if (j < FIELD_RESOLUTION) {
        pushSegment(idx, idx + 1, isOuterRow);
      }
      if (i < FIELD_RESOLUTION) {
        pushSegment(idx, idx + ROW_SIZE, j === 0 || j === FIELD_RESOLUTION);
      }
    }
  }

  for (const bucket of edgeBuckets.values()) {
    context.globalAlpha = bucket.alpha;
    context.lineWidth = bucket.lineWidth;
    context.beginPath();
    const coords = bucket.coordinates;
    for (let k = 0; k < coords.length; k += 4) {
      context.moveTo(coords[k] ?? 0, coords[k + 1] ?? 0);
      context.lineTo(coords[k + 2] ?? 0, coords[k + 3] ?? 0);
    }
    context.stroke();
  }

  // 3. Selective dotwork + organic crest micro-specks (batched by quantized alpha)
  const maxDotAlpha = isDark ? 0.62 : 0.72;
  const dotGain = isDark ? 0.56 : 0.66;
  const dotBuckets = new Map<number, number[]>();

  const pushDot = (x: number, y: number, radius: number, alpha: number) => {
    const bucketAlpha = quantize(alpha, DOT_ALPHA_STEP);
    if (bucketAlpha <= 0) {
      return;
    }
    const key = Math.round(bucketAlpha * 100);
    let list = dotBuckets.get(key);
    if (!list) {
      list = [];
      dotBuckets.set(key, list);
    }
    list.push(x, y, radius);
  };

  for (let i = 0; i <= FIELD_RESOLUTION; i += 1) {
    const rowOffset = i * ROW_SIZE;
    const isOuterRow = i === 0 || i === FIELD_RESOLUTION;
    for (let j = 0; j <= FIELD_RESOLUTION; j += 1) {
      const idx = rowOffset + j;
      const w = WEIGHTS[idx] ?? 0;
      if (w < 0.2) {
        continue;
      }
      const lum = vertexLum(i, j, sheet.seedOffset);
      const isRim = isOuterRow || j === 0 || j === FIELD_RESOLUTION;
      if (isRim && lum < 0.52) {
        continue;
      }
      const intensity = w ** 1.45 * lum * (DEPTHS[idx] ?? 0);
      if (intensity < 0.08) {
        continue;
      }
      const px = PROJ_X[idx] ?? 0;
      const py = PROJ_Y[idx] ?? 0;
      const alpha = Math.min(maxDotAlpha, 0.05 + intensity * dotGain);
      pushDot(px, py, 0.32 + intensity * 0.58, alpha);

      if (w > 0.56 && lum > 0.62) {
        const s1 = vertexLum(i + 7, j + 13, sheet.seedOffset + 9.1);
        const s2 = vertexLum(i + 19, j + 3, sheet.seedOffset + 4.7);
        pushDot(
          px + (s1 - 0.62) * 14,
          py + (s2 - 0.62) * 14,
          0.24 + (s1 - 0.25) * 0.26,
          Math.min(0.38, alpha * 0.55),
        );
      }
    }
  }

  for (const [key, list] of dotBuckets.entries()) {
    context.globalAlpha = key / 100;
    context.beginPath();
    for (let k = 0; k < list.length; k += 3) {
      const x = list[k] ?? 0;
      const y = list[k + 1] ?? 0;
      const r = list[k + 2] ?? 0;
      context.moveTo(x + r, y);
      context.arc(x, y, r, 0, TAU);
    }
    context.fill();
  }
}

function renderClothFrame(
  context: CanvasRenderingContext2D,
  pixelScale: number,
  width: number,
  height: number,
  time: number,
  deltaSec: number,
  motion: MotionState,
  reducedMotion: boolean,
  inkColor: string,
  isDark: boolean,
): void {
  if (reducedMotion) {
    motion.rotX = 0;
    motion.rotY = 0;
  } else {
    const damp = Math.min(1, deltaSec * PARALLAX_DAMPING);
    motion.rotX += (motion.targetRotX - motion.rotX) * damp;
    motion.rotY += (motion.targetRotY - motion.rotY) * damp;
  }

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  context.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);

  context.fillStyle = inkColor;
  context.strokeStyle = inkColor;
  context.lineCap = "round";
  context.lineJoin = "round";

  const mainRotY = Math.sin(time * 0.3) * 0.2 + motion.rotY;
  const mainRotX = Math.cos(time * 0.2) * 0.1 + motion.rotX;

  for (const sheet of SHEETS) {
    drawInterferenceField(context, sheet, time, mainRotX, mainRotY, isDark);
  }
  context.globalAlpha = 1;
}

export interface ClothWireframeHeroProps {
  active?: boolean;
}

/**
 * 2D-canvas perspective projection of three layered paper sheets driven by wave-interference
 * fields, rendered in Aurelius-style chiaroscuro: quiet base fill, slope-weighted tonal shading,
 * curvature- and depth-weighted hairline strokes, and selective crest dotwork.
 */
export function ClothWireframeHero({ active = true }: ClothWireframeHeroProps = {}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef(0);
  const { resolvedAppTheme } = useAppTheme();
  const isDark = resolvedAppTheme.scheme === "dark";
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

    const motion: MotionState = {
      rotX: 0,
      rotY: 0,
      targetRotX: 0,
      targetRotY: 0,
    };
    let pixelScale = 1;

    return attachHeroCanvasLoop(canvas, {
      onResize: () => {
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
      },
      onDraw: (deltaMs, reducedMotion) => {
        const deltaSec = deltaMs / 1000;
        if (deltaMs > 0) {
          timeRef.current += deltaSec * TIME_SCALE;
        }
        renderClothFrame(
          context,
          pixelScale,
          canvas.width,
          canvas.height,
          timeRef.current,
          deltaSec,
          motion,
          reducedMotion,
          inkColor,
          isDark,
        );
      },
      bindEvents: (requestReducedMotionDraw) => {
        const handleWindowMouseMove = (event: MouseEvent) => {
          const vw = window.innerWidth || LOGICAL_WIDTH;
          const vh = window.innerHeight || LOGICAL_HEIGHT;
          const nx = Math.max(-1, Math.min(1, (event.clientX / vw) * 2 - 1));
          const ny = Math.max(-1, Math.min(1, (event.clientY / vh) * 2 - 1));
          motion.targetRotY = nx * PARALLAX_MAX_ROT_Y;
          motion.targetRotX = -ny * PARALLAX_MAX_ROT_X;
          requestReducedMotionDraw();
        };
        const handleWindowLeave = () => {
          motion.targetRotX = 0;
          motion.targetRotY = 0;
          requestReducedMotionDraw();
        };
        window.addEventListener("mousemove", handleWindowMouseMove);
        document.addEventListener("mouseleave", handleWindowLeave);
        window.addEventListener("blur", handleWindowLeave);
        return () => {
          window.removeEventListener("mousemove", handleWindowMouseMove);
          document.removeEventListener("mouseleave", handleWindowLeave);
          window.removeEventListener("blur", handleWindowLeave);
        };
      },
    });
  }, [active, inkColor, isDark]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="cloth-wireframe-hero"
      aria-hidden="true"
      className="block h-full w-full"
    />
  );
}
