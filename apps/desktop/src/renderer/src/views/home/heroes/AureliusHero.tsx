import { useEffect, useRef } from "react";
import { useAppTheme } from "../../../components/ThemeProvider.js";
import {
  type BlinkState,
  DARK_SCULPTURE,
  DARK_SHADE_ALPHA_MAP,
  type DarkToneAdaptation,
  EYE_ROLE_IRIS,
  EYE_ROLE_LOWER_LID,
  EYE_ROLE_SKIN,
  EYE_ROLE_UPPER_LID,
  LIGHT_SCULPTURE,
  LIGHT_SHADE_ALPHA,
  LIGHT_SHADE_ALPHA_MAP,
  SHADE_DATA,
  createBlinkState,
  createTintedShadeCanvas,
  resolveDarkToneAdaptation,
  smoothstep,
  stepBlink,
} from "./aurelius-geometry.js";
import { TAU, attachHeroCanvasLoop, quantize } from "./hero-canvas.js";

const LOGICAL_WIDTH = 420;
const LOGICAL_HEIGHT = 490;
const CAMERA_Z = 3.15;
const FOV_DEG = 44;
const OUTLINE_WIDTH = 0.36;
const LIGHT_OUTLINE_ALPHA = 0.22;
const DARK_OUTLINE_ALPHA = 0.12;
const LIGHT_DOT_RADIUS_SCALE = 1.04;
const DARK_DOT_RADIUS_SCALE = 0.86;
const DARK_DOT_ALPHA_SCALE = 0.85;
const DARK_EDGE_ALPHA_SCALE = 0.9;
const DARK_EDGE_BASE_ALPHA = 0.12;
const DARK_EDGE_FEATURE_ALPHA = 0.88;
const DARK_EDGE_FEATURE_EXP = 2;
const DARK_EDGE_ALPHA_MAX = 0.7;
const LIGHT_EDGE_BASE_ALPHA = 0.16;
const LIGHT_EDGE_FEATURE_ALPHA = 0.62;
const LIGHT_EDGE_FEATURE_EXP = 1.45;
const LIGHT_EDGE_ALPHA_MAX = 0.68;
const EDGE_ALPHA_MIN = 0.02;
const DEPTH_MIN_Z = 0.065;
const DEPTH_MAX_Z = 0.163;
const DEPTH_FADE_MIN = 0.88;
const DOT_BASE = 0.42;
const DOT_SPAN = 0.64;
const HOVER_RADIUS = 110;
const HOVER_Z_LIFT = 0.032;
const PROX_ATTACK = 10;
const PROX_DECAY = 3.5;
const PARALLAX_MAX_ROT_Y = 0.07;
const PARALLAX_MAX_ROT_X = 0.055;
const PARALLAX_DAMPING = 4.5;
const BREATH_FREQ = 0.82;
const BREATH_Z_AMP = 0.008;
const DRIFT_XY_AMP = 0.002;
const FLOAT_FREQ = 0.92;
const FLOAT_Y_AMP = 0.055;
const BLINK_Z_ARC = 0.004;
const TIME_STEP = 0.012;
const EDGE_ALPHA_STEP = 0.02;
const EDGE_WIDTH_STEP = 0.05;
const DOT_ALPHA_STEP = 0.05;
const FOCAL_LENGTH = LOGICAL_HEIGHT / 2 / Math.tan((FOV_DEG * Math.PI) / 360);

interface ProjectedPoint {
  x: number;
  y: number;
  w: number;
  depth: number;
  phase: number;
  speed: number;
  prox: number;
  vis: number;
}

interface PointerState {
  x: number;
  y: number;
  active: boolean;
}

interface MotionState {
  rotX: number;
  rotY: number;
  targetRotX: number;
  targetRotY: number;
  prox: Float32Array;
  blink: BlinkState;
}

interface EdgeBucket {
  alpha: number;
  lineWidth: number;
  coordinates: number[];
}

interface DotBucket {
  alpha: number;
  dots: number[];
}

function traceOutlines(context: CanvasRenderingContext2D, outlines: number[][]): void {
  context.beginPath();
  for (const coordinates of outlines) {
    for (let index = 0; index < coordinates.length; index += 2) {
      const x = coordinates[index] ?? 0;
      const y = coordinates[index + 1] ?? 0;
      if (index === 0) {
        context.moveTo(x, y);
      } else {
        context.lineTo(x, y);
      }
    }
    context.closePath();
  }
}

function renderSculptureFrame(
  context: CanvasRenderingContext2D,
  time: number,
  pointer: PointerState,
  motion: MotionState,
  deltaSec: number,
  reducedMotion: boolean,
  inkColor: string,
  isDark: boolean,
  shadeCanvas: HTMLCanvasElement | null,
  darkTone: DarkToneAdaptation,
): void {
  const sculpture = isDark ? DARK_SCULPTURE : LIGHT_SCULPTURE;
  if (reducedMotion) {
    motion.rotX = 0;
    motion.rotY = 0;
  } else {
    const blend = Math.min(1, deltaSec * PARALLAX_DAMPING);
    motion.rotX += (motion.targetRotX - motion.rotX) * blend;
    motion.rotY += (motion.targetRotY - motion.rotY) * blend;
  }
  const mainRotY = Math.sin(time * 0.35) * 0.11 + motion.rotY;
  const mainRotX = Math.cos(time * 0.25) * 0.05 + motion.rotX;
  const floatY = reducedMotion ? 0 : Math.sin(time * FLOAT_FREQ + 1.1) * FLOAT_Y_AMP;
  const cosY = Math.cos(mainRotY);
  const sinY = Math.sin(mainRotY);
  const cosX = Math.cos(mainRotX);
  const sinX = Math.sin(mainRotX);
  const project = (x: number, y: number, z: number) => {
    const x1 = x * cosY + z * sinY;
    const z1 = -x * sinY + z * cosY;
    const y2 = y * cosX - z1 * sinX + floatY;
    const z2 = y * sinX + z1 * cosX;
    const scale = FOCAL_LENGTH / Math.max(0.1, CAMERA_Z - z2);
    return {
      x: LOGICAL_WIDTH / 2 + x1 * scale,
      y: LOGICAL_HEIGHT / 2 - y2 * scale,
      z: z2,
    };
  };
  const points: ProjectedPoint[] = [];

  if (motion.prox.length !== sculpture.nodes.length) {
    motion.prox = new Float32Array(sculpture.nodes.length);
  }

  context.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
  context.lineCap = "round";
  context.lineJoin = "round";

  const globalBreath = Math.sin(time * BREATH_FREQ);
  const blink = stepBlink(motion.blink, deltaSec, reducedMotion);
  const { roles, lowerY, openLidY, seamY, taper } = sculpture.eyeRig;
  const blinkActive = blink > 0.0001;

  for (let index = 0; index < sculpture.nodes.length; index += 1) {
    const node = sculpture.nodes[index]!;
    const localWave = Math.sin(time * node.speed + node.phase);
    const driftX = reducedMotion
      ? 0
      : Math.cos(time * node.speed * 0.7 + node.phase) * DRIFT_XY_AMP;
    const driftY = reducedMotion
      ? 0
      : Math.sin(time * node.speed * 0.6 + node.phase * 1.3) * DRIFT_XY_AMP;
    const breath = reducedMotion ? 0 : (globalBreath * 0.65 + localWave * 0.35) * BREATH_Z_AMP;
    let nodeY = node.y + driftY;
    let baseZ = node.z + breath;
    let vis = 1;
    if (blinkActive) {
      const role = roles[index]!;
      if (role === EYE_ROLE_UPPER_LID) {
        const m = taper[index]!;
        const targetY = Math.min(node.y, seamY[index]!);
        nodeY = node.y + (targetY - node.y) * blink * m + driftY;
        baseZ += BLINK_Z_ARC * blink * m;
      } else if (role === EYE_ROLE_LOWER_LID) {
        const m = taper[index]!;
        const targetY = Math.max(node.y, seamY[index]!);
        nodeY = node.y + (targetY - node.y) * blink * m + driftY;
      } else if (role === EYE_ROLE_IRIS) {
        const uy = openLidY[index]!;
        const ly = lowerY[index]!;
        const sy = seamY[index]!;
        const curUpper = uy + (sy - uy) * blink;
        const curLower = ly + (sy - ly) * blink;
        const upperVis = smoothstep(curUpper + 0.008, curUpper - 0.01, node.y);
        const lowerVis = smoothstep(curLower - 0.008, curLower + 0.01, node.y);
        vis = upperVis * lowerVis * (1 - smoothstep(0.82, 0.98, blink));
      }
    }
    const baseProjected = project(node.x + driftX, nodeY, baseZ);
    let targetProx = 0;
    if (pointer.active) {
      const distance = Math.hypot(baseProjected.x - pointer.x, baseProjected.y - pointer.y);
      if (distance < HOVER_RADIUS) {
        const linear = 1 - distance / HOVER_RADIUS;
        targetProx = linear * linear;
      }
    }
    let prox = motion.prox[index] ?? 0;
    if (reducedMotion) {
      prox = targetProx;
    } else {
      const rate = targetProx > prox ? PROX_ATTACK : PROX_DECAY;
      prox += (targetProx - prox) * Math.min(1, deltaSec * rate);
      if (prox < 0.001 && targetProx === 0) {
        prox = 0;
      }
    }
    motion.prox[index] = prox;
    const z = baseZ + prox * HOVER_Z_LIFT;
    const projected = prox > 0 ? project(node.x + driftX, nodeY, z) : baseProjected;
    const baseDepth = Math.min(
      1,
      Math.max(0, (node.z - DEPTH_MIN_Z) / (DEPTH_MAX_Z - DEPTH_MIN_Z)),
    );
    const swayDepth = 0.5 + (projected.z - z) * 3.5;
    const depth = Math.min(1, Math.max(0, 0.75 * swayDepth + 0.25 * baseDepth));
    points.push({
      x: projected.x,
      y: projected.y,
      w: node.w,
      depth,
      phase: node.phase,
      speed: node.speed,
      prox,
      vis,
    });
  }

  context.strokeStyle = inkColor;
  context.fillStyle = inkColor;

  const projectedOutlines: number[][] = [];
  for (const outline of sculpture.outlines) {
    const coordinates: number[] = [];
    for (const point of outline) {
      const projected = project(point[0] ?? 0, point[1] ?? 0, point[2] ?? 0);
      coordinates.push(projected.x, projected.y);
    }
    if (coordinates.length > 0) {
      projectedOutlines.push(coordinates);
    }
  }

  const shadeAlpha = isDark ? darkTone.shadeAlpha : LIGHT_SHADE_ALPHA;
  if (
    SHADE_DATA &&
    shadeCanvas &&
    shadeAlpha > 0 &&
    projectedOutlines.length > 0 &&
    typeof context.save === "function" &&
    typeof context.clip === "function" &&
    typeof context.transform === "function" &&
    typeof context.drawImage === "function" &&
    typeof context.restore === "function"
  ) {
    const { width, height, bounds, zMean } = SHADE_DATA;
    const xMin = bounds[0] ?? 0;
    const xMax = bounds[1] ?? 0;
    const yMin = bounds[2] ?? 0;
    const yMax = bounds[3] ?? 0;
    const topLeft = project(xMin, yMax, zMean);
    const topRight = project(xMax, yMax, zMean);
    const bottomLeft = project(xMin, yMin, zMean);

    context.save();
    traceOutlines(context, projectedOutlines);
    context.clip("evenodd");
    context.transform(
      (topRight.x - topLeft.x) / width,
      (topRight.y - topLeft.y) / width,
      (bottomLeft.x - topLeft.x) / height,
      (bottomLeft.y - topLeft.y) / height,
      topLeft.x,
      topLeft.y,
    );
    context.imageSmoothingEnabled = true;
    context.globalAlpha = shadeAlpha;
    context.drawImage(shadeCanvas, 0, 0, width, height);
    context.restore();
  }

  const edgeAlphaScale = isDark ? DARK_EDGE_ALPHA_SCALE : 1;
  const darkEdgeBase = Math.min(0.28, DARK_EDGE_BASE_ALPHA * darkTone.floorScale);
  const darkEdgePeak = DARK_EDGE_BASE_ALPHA + DARK_EDGE_FEATURE_ALPHA;
  const edgeBaseAlpha = isDark ? darkEdgeBase : LIGHT_EDGE_BASE_ALPHA;
  const edgeFeatureAlpha = isDark
    ? Math.max(0.5, darkEdgePeak - darkEdgeBase)
    : LIGHT_EDGE_FEATURE_ALPHA;
  const edgeFeatureExp = isDark ? DARK_EDGE_FEATURE_EXP : LIGHT_EDGE_FEATURE_EXP;
  const edgeAlphaMax = isDark ? DARK_EDGE_ALPHA_MAX : LIGHT_EDGE_ALPHA_MAX;
  const edgeWidthThreshold = isDark ? 0.48 : 0.45;
  const edgeHairlineWidth = isDark ? 0.3 : 0.36;
  const edgePrimaryBase = isDark ? 0.38 : 0.42;
  const edgePrimarySpan = isDark ? 0.52 : 0.48;
  const edgeBuckets = new Map<string, EdgeBucket>();
  for (const edge of sculpture.edges) {
    const u = edge[0]!;
    const v = edge[1]!;
    const a = points[u]!;
    const b = points[v]!;
    let edgeVis = 1;
    if (blinkActive) {
      const ru = roles[u]!;
      const rv = roles[v]!;
      if (ru === EYE_ROLE_IRIS || rv === EYE_ROLE_IRIS) {
        edgeVis = Math.min(a.vis, b.vis);
      } else if (
        ((ru === EYE_ROLE_UPPER_LID || ru === EYE_ROLE_LOWER_LID) && rv === EYE_ROLE_SKIN) ||
        ((rv === EYE_ROLE_UPPER_LID || rv === EYE_ROLE_LOWER_LID) && ru === EYE_ROLE_SKIN)
      ) {
        const lidIdx = ru === EYE_ROLE_SKIN ? v : u;
        edgeVis = 1 - blink * 0.85 * (taper[lidIdx]! > 0.05 ? 1 : 0);
      } else if (ru === EYE_ROLE_UPPER_LID && rv === EYE_ROLE_UPPER_LID) {
        edgeVis = 1 - blink * 0.45;
      }
      if (edgeVis <= 0.02) {
        continue;
      }
    }
    const alpha = Number(edge[2] ?? 0);
    const feature = Number(edge[3] ?? 0);
    const depthFactor = isDark
      ? DEPTH_FADE_MIN + (1 - DEPTH_FADE_MIN) * 0.5 * (a.depth + b.depth)
      : 1;
    const featureCurve = edgeBaseAlpha + feature ** edgeFeatureExp * edgeFeatureAlpha;
    const boost = Math.max(a.prox, b.prox) * 0.22;
    const combinedAlpha =
      Math.min(edgeAlphaMax, (alpha * featureCurve * depthFactor + boost) * edgeAlphaScale) *
      edgeVis;
    if (combinedAlpha > EDGE_ALPHA_MIN) {
      const bucketAlpha = Math.min(
        edgeAlphaMax,
        Math.max(EDGE_ALPHA_MIN, quantize(combinedAlpha, EDGE_ALPHA_STEP)),
      );
      const rawWidth =
        feature > edgeWidthThreshold
          ? edgePrimaryBase + feature * edgePrimarySpan
          : edgeHairlineWidth;
      const bucketWidth = quantize(rawWidth, EDGE_WIDTH_STEP);
      const key = `${bucketWidth.toFixed(2)}:${bucketAlpha.toFixed(2)}`;
      let bucket = edgeBuckets.get(key);
      if (!bucket) {
        bucket = { alpha: bucketAlpha, lineWidth: bucketWidth, coordinates: [] };
        edgeBuckets.set(key, bucket);
      }
      bucket.coordinates.push(a.x, a.y, b.x, b.y);
    }
  }

  for (const bucket of edgeBuckets.values()) {
    context.globalAlpha = bucket.alpha;
    context.lineWidth = bucket.lineWidth;
    context.beginPath();
    for (let index = 0; index < bucket.coordinates.length; index += 4) {
      context.moveTo(bucket.coordinates[index] ?? 0, bucket.coordinates[index + 1] ?? 0);
      context.lineTo(bucket.coordinates[index + 2] ?? 0, bucket.coordinates[index + 3] ?? 0);
    }
    context.stroke();
  }

  if (projectedOutlines.length > 0) {
    context.globalAlpha = isDark
      ? Math.min(0.22, DARK_OUTLINE_ALPHA * darkTone.floorScale)
      : LIGHT_OUTLINE_ALPHA;
    context.lineWidth = OUTLINE_WIDTH;
    traceOutlines(context, projectedOutlines);
    context.stroke();
  }

  const dotRadiusScale = isDark ? DARK_DOT_RADIUS_SCALE : LIGHT_DOT_RADIUS_SCALE;
  const dotAlphaScale = isDark ? DARK_DOT_ALPHA_SCALE : 1;
  const dotAlphaMin = isDark ? 0.1 : 0.18;
  const dotAlphaMax = isDark ? 0.86 : 0.9;
  const dotBuckets = new Map<number, DotBucket>();
  for (const point of points) {
    if (point.vis <= 0.02) {
      continue;
    }
    const pulse = 0.5 + 0.5 * Math.sin(time * point.speed + point.phase);
    const depthFactor = isDark ? DEPTH_FADE_MIN + (1 - DEPTH_FADE_MIN) * point.depth : 1;
    const radius = (DOT_BASE + point.w * DOT_SPAN + point.prox * 0.55) * dotRadiusScale;
    const baseAlpha = isDark ? 0.14 + point.w ** 1.35 * 0.62 : 0.2 + point.w * 0.58;
    const rawAlpha = ((baseAlpha + pulse * 0.08) * depthFactor + point.prox * 0.2) * dotAlphaScale;
    const baseClamped = Math.min(
      dotAlphaMax,
      Math.max(dotAlphaMin, quantize(rawAlpha, DOT_ALPHA_STEP)),
    );
    const alpha = point.vis < 1 ? quantize(baseClamped * point.vis, DOT_ALPHA_STEP) : baseClamped;
    if (alpha <= 0) {
      continue;
    }
    let bucket = dotBuckets.get(alpha);
    if (!bucket) {
      bucket = { alpha, dots: [] };
      dotBuckets.set(alpha, bucket);
    }
    bucket.dots.push(point.x, point.y, radius);
  }

  for (const bucket of dotBuckets.values()) {
    context.globalAlpha = bucket.alpha;
    context.beginPath();
    for (let index = 0; index < bucket.dots.length; index += 3) {
      const x = bucket.dots[index] ?? 0;
      const y = bucket.dots[index + 1] ?? 0;
      const radius = bucket.dots[index + 2] ?? 0;
      context.moveTo(x + radius, y);
      context.arc(x, y, radius, 0, TAU);
    }
    context.fill();
  }
  context.globalAlpha = 1;
}

export interface AureliusHeroProps {
  active?: boolean;
}

/**
 * Stitch Aurelius Landing Page constellation sculpture, faithfully ported into its own canvas layer.
 * The artwork renders at 300x350 (18.75rem x 21.875rem) to stay balanced with the other Home
 * heroes and uses the shared hero ink.
 */
export function AureliusHero({ active = true }: AureliusHeroProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef(0);
  const { resolvedAppTheme } = useAppTheme();
  const isDark = resolvedAppTheme.scheme === "dark";
  const inkColor = resolvedAppTheme.colors.primaryText;
  const backgroundColor = resolvedAppTheme.colors.background;

  useEffect(() => {
    if (!active) {
      return;
    }
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      return;
    }

    const pointer: PointerState = { x: -9999, y: -9999, active: false };
    const motion: MotionState = {
      rotX: 0,
      rotY: 0,
      targetRotX: 0,
      targetRotY: 0,
      prox: new Float32Array(0),
      blink: createBlinkState(),
    };
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const darkTone = isDark
      ? resolveDarkToneAdaptation(backgroundColor, inkColor)
      : { shadeAlpha: LIGHT_SHADE_ALPHA, floorScale: 1 };
    const shadeAlpha = isDark ? darkTone.shadeAlpha : LIGHT_SHADE_ALPHA;
    const shadeCanvas =
      SHADE_DATA && shadeAlpha > 0
        ? createTintedShadeCanvas(
            SHADE_DATA.width,
            SHADE_DATA.height,
            isDark ? DARK_SHADE_ALPHA_MAP : LIGHT_SHADE_ALPHA_MAP,
            inkColor,
            shadeAlpha,
          )
        : null;

    return attachHeroCanvasLoop(canvas, {
      onResize: () => {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        const pixelWidth = LOGICAL_WIDTH * dpr;
        const pixelHeight = LOGICAL_HEIGHT * dpr;
        if (canvas.width !== pixelWidth) {
          canvas.width = pixelWidth;
        }
        if (canvas.height !== pixelHeight) {
          canvas.height = pixelHeight;
        }
        return true;
      },
      onDraw: (deltaMs, reducedMotion) => {
        const deltaSec = deltaMs / 1000;
        if (deltaMs > 0) {
          timeRef.current += deltaSec * (TIME_STEP * 60);
        }
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderSculptureFrame(
          context,
          timeRef.current,
          pointer,
          motion,
          deltaSec,
          reducedMotion,
          inkColor,
          isDark,
          shadeCanvas,
          darkTone,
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

          const rect = canvas.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) {
            return;
          }
          const lx = ((event.clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
          const ly = ((event.clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
          pointer.x = lx;
          pointer.y = ly;
          pointer.active =
            lx >= -HOVER_RADIUS &&
            lx <= LOGICAL_WIDTH + HOVER_RADIUS &&
            ly >= -HOVER_RADIUS &&
            ly <= LOGICAL_HEIGHT + HOVER_RADIUS;
          requestReducedMotionDraw();
        };
        const handleCanvasMouseLeave = () => {
          pointer.active = false;
          requestReducedMotionDraw();
        };
        const handleWindowLeave = () => {
          pointer.active = false;
          motion.targetRotX = 0;
          motion.targetRotY = 0;
          requestReducedMotionDraw();
        };
        window.addEventListener("mousemove", handleWindowMouseMove);
        canvas.addEventListener("mouseleave", handleCanvasMouseLeave);
        document.addEventListener("mouseleave", handleWindowLeave);
        window.addEventListener("blur", handleWindowLeave);
        return () => {
          window.removeEventListener("mousemove", handleWindowMouseMove);
          canvas.removeEventListener("mouseleave", handleCanvasMouseLeave);
          document.removeEventListener("mouseleave", handleWindowLeave);
          window.removeEventListener("blur", handleWindowLeave);
        };
      },
    });
  }, [active, backgroundColor, inkColor, isDark]);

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
