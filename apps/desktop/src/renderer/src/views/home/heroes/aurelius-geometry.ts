import darkSculptureData from "../../../vendor/aurelius-sculpture-dark.json";
import lightSculptureData from "../../../vendor/aurelius-sculpture.json";
import { TAU } from "./hero-canvas.js";

export const LIGHT_SHADE_ALPHA = 0;
export const DARK_SHADE_ALPHA = 0.035;
const DARK_SHADE_ALPHA_MIN = 0.02;
const DARK_SHADE_ALPHA_MAX = 0.065;
const DARK_FLOOR_SCALE_DAMPING = 0.55;
const AMBIENT_FLARE_Y = 0.004;
const BASELINE_DARK_BG_RGB: readonly [number, number, number] = [24, 25, 24];
const BASELINE_DARK_INK_RGB: readonly [number, number, number] = [244, 240, 230];
const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const BLINK_CLOSE_SEC = 0.095;
const BLINK_HOLD_SEC = 0.04;
const BLINK_OPEN_SEC = 0.185;
const BLINK_WAIT_MIN_SEC = 2.4;
const BLINK_WAIT_SPAN_SEC = 2.8;
const BLINK_DOUBLE_CHANCE = 0.12;
const BLINK_DOUBLE_GAP_SEC = 0.22;

export const EYE_ROLE_SKIN = 0;
export const EYE_ROLE_IRIS = 1;
export const EYE_ROLE_LOWER_LID = 2;
export const EYE_ROLE_UPPER_LID = 3;
export const EYE_ROLE_CORNER = 4;

export interface AureliusShadeData {
  width: number;
  height: number;
  bounds: number[];
  zMean: number;
  light: string;
  dark: string;
}

export interface AureliusSculptureData {
  outlines: number[][][];
  nodes: number[][];
  edges: number[][];
}

export interface AureliusDarkSculptureData extends AureliusSculptureData {
  shade?: AureliusShadeData;
}

export interface SculptureNode {
  x: number;
  y: number;
  z: number;
  w: number;
  phase: number;
  speed: number;
}

export interface BlinkState {
  phase: "idle" | "closing" | "hold" | "opening";
  elapsed: number;
  wait: number;
  doublePending: boolean;
}

export interface EyeBlinkRig {
  roles: Uint8Array;
  lowerY: Float32Array;
  openLidY: Float32Array;
  seamY: Float32Array;
  taper: Float32Array;
}

export interface SculptureModel {
  outlines: number[][][];
  nodes: SculptureNode[];
  edges: number[][];
  eyeRig: EyeBlinkRig;
}

export interface DarkToneAdaptation {
  shadeAlpha: number;
  floorScale: number;
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  const span = edge1 - edge0;
  if (Math.abs(span) < 1e-6) {
    return value < edge0 ? 0 : 1;
  }
  const t = Math.max(0, Math.min(1, (value - edge0) / span));
  return t * t * (3 - 2 * t);
}

function samplePolylineY(points: readonly (readonly [number, number])[], x: number): number {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) {
    return 0.37;
  }
  if (x <= first[0]) {
    return first[1];
  }
  if (x >= last[0]) {
    return last[1];
  }
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    if (x >= a[0] && x <= b[0]) {
      const span = b[0] - a[0];
      const t = span > 1e-6 ? (x - a[0]) / span : 0;
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return last[1];
}

export function buildEyeBlinkRig(nodes: readonly SculptureNode[], isDark: boolean): EyeBlinkRig {
  const count = nodes.length;
  const roles = new Uint8Array(count);
  const lowerY = new Float32Array(count);
  const openLidY = new Float32Array(count);
  const seamY = new Float32Array(count);
  const taper = new Float32Array(count);
  const minLidWeight = isDark ? 0.3 : 0.55;

  const lowerCurve: [number, number][] = [
    [-0.145, 0.378],
    [0.095, 0.362],
  ];
  const upperCandidates: [number, number][] = [];

  for (let index = 0; index < count; index += 1) {
    const node = nodes[index]!;
    if (index < 16) {
      roles[index] = EYE_ROLE_IRIS;
    } else if (index < 22) {
      roles[index] = EYE_ROLE_LOWER_LID;
      lowerCurve.push([node.x, node.y]);
    } else {
      const inEyeBox = isDark
        ? index < 48
        : node.x >= -0.18 &&
          node.x <= 0.14 &&
          node.y >= 0.33 &&
          node.y <= 0.43 &&
          node.w >= minLidWeight;
      if (inEyeBox) {
        if (node.x >= -0.138 && node.x <= 0.07 && node.y > 0.382) {
          roles[index] = EYE_ROLE_UPPER_LID;
          upperCandidates.push([node.x, node.y]);
        } else {
          roles[index] = EYE_ROLE_CORNER;
        }
      }
    }
  }

  lowerCurve.sort((a, b) => a[0] - b[0]);
  upperCandidates.sort((a, b) => a[0] - b[0]);

  const upperCurve: [number, number][] = [[-0.145, 0.378]];
  for (const [x, y] of upperCandidates) {
    const prev = upperCurve[upperCurve.length - 1];
    if (prev && prev[0] > -0.144 && Math.abs(x - prev[0]) < 0.012) {
      if (y > prev[1]) {
        prev[1] = y;
      }
    } else {
      upperCurve.push([x, y]);
    }
  }
  upperCurve.push([0.095, 0.362]);

  for (let index = 0; index < count; index += 1) {
    const role = roles[index]!;
    if (role === EYE_ROLE_SKIN) {
      continue;
    }
    const { x } = nodes[index]!;
    const ly = samplePolylineY(lowerCurve, x);
    const uy = Math.max(ly, samplePolylineY(upperCurve, x));
    lowerY[index] = ly;
    openLidY[index] = uy;
    seamY[index] = ly + (uy - ly) * 0.18;
    if (role === EYE_ROLE_UPPER_LID || role === EYE_ROLE_LOWER_LID) {
      taper[index] = smoothstep(-0.145, -0.095, x) * (1 - smoothstep(0.035, 0.082, x));
    }
  }

  return { roles, lowerY, openLidY, seamY, taper };
}

export function createBlinkState(): BlinkState {
  return {
    phase: "idle",
    elapsed: 0,
    wait: BLINK_WAIT_MIN_SEC + Math.random() * BLINK_WAIT_SPAN_SEC,
    doublePending: false,
  };
}

function evalBlinkAmount(blink: BlinkState): number {
  if (blink.phase === "idle") {
    return 0;
  }
  if (blink.phase === "closing") {
    const t = Math.max(0, Math.min(1, blink.elapsed / BLINK_CLOSE_SEC));
    return t * t * t;
  }
  if (blink.phase === "hold") {
    return 1;
  }
  const t = Math.max(0, Math.min(1, blink.elapsed / BLINK_OPEN_SEC));
  const inv = 1 - t;
  return inv * inv * inv;
}

export function stepBlink(blink: BlinkState, deltaSec: number, reducedMotion: boolean): number {
  if (reducedMotion) {
    blink.phase = "idle";
    blink.elapsed = 0;
    blink.doublePending = false;
    return 0;
  }
  let remaining = Math.max(0, deltaSec);
  while (remaining > 0) {
    if (blink.phase === "idle") {
      const left = blink.wait - blink.elapsed;
      if (remaining < left) {
        blink.elapsed += remaining;
        remaining = 0;
      } else {
        remaining -= Math.max(0, left);
        blink.phase = "closing";
        blink.elapsed = 0;
      }
    } else if (blink.phase === "closing") {
      const left = BLINK_CLOSE_SEC - blink.elapsed;
      if (remaining < left) {
        blink.elapsed += remaining;
        remaining = 0;
      } else {
        remaining -= Math.max(0, left);
        blink.phase = "hold";
        blink.elapsed = 0;
      }
    } else if (blink.phase === "hold") {
      const left = BLINK_HOLD_SEC - blink.elapsed;
      if (remaining < left) {
        blink.elapsed += remaining;
        remaining = 0;
      } else {
        remaining -= Math.max(0, left);
        blink.phase = "opening";
        blink.elapsed = 0;
      }
    } else {
      const left = BLINK_OPEN_SEC - blink.elapsed;
      if (remaining < left) {
        blink.elapsed += remaining;
        remaining = 0;
      } else {
        remaining -= Math.max(0, left);
        blink.phase = "idle";
        blink.elapsed = 0;
        if (blink.doublePending) {
          blink.doublePending = false;
          blink.wait = BLINK_DOUBLE_GAP_SEC;
        } else {
          blink.doublePending = Math.random() < BLINK_DOUBLE_CHANCE;
          blink.wait = BLINK_WAIT_MIN_SEC + Math.random() * BLINK_WAIT_SPAN_SEC;
        }
      }
    }
  }
  return evalBlinkAmount(blink);
}

function decodeAlphaMap(encoded: string): Uint8Array {
  if (typeof atob !== "function") {
    return new Uint8Array(0);
  }
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function buildSculptureModel(data: AureliusSculptureData, isDark: boolean): SculptureModel {
  const nodes: SculptureNode[] = data.nodes.map((node, index) => {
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
  return {
    outlines: data.outlines,
    edges: data.edges,
    nodes,
    eyeRig: buildEyeBlinkRig(nodes, isDark),
  };
}

const DARK_SCULPTURE_ASSET: AureliusDarkSculptureData = darkSculptureData;
export const LIGHT_SCULPTURE = buildSculptureModel(lightSculptureData, false);
export const DARK_SCULPTURE = buildSculptureModel(DARK_SCULPTURE_ASSET, true);
export const SHADE_DATA = DARK_SCULPTURE_ASSET.shade ?? null;
export const LIGHT_SHADE_ALPHA_MAP = SHADE_DATA
  ? decodeAlphaMap(SHADE_DATA.light)
  : new Uint8Array(0);
export const DARK_SHADE_ALPHA_MAP = SHADE_DATA
  ? decodeAlphaMap(SHADE_DATA.dark)
  : new Uint8Array(0);

export function parseCssRgb(color: string | undefined): readonly [number, number, number] | null {
  if (!color) {
    return null;
  }
  const trimmed = color.trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    const hex = hexMatch[1]!;
    if (hex.length === 3) {
      return [
        Number.parseInt(hex[0]! + hex[0]!, 16),
        Number.parseInt(hex[1]! + hex[1]!, 16),
        Number.parseInt(hex[2]! + hex[2]!, 16),
      ];
    }
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(trimmed);
  if (rgbMatch) {
    return [
      Math.min(255, Math.max(0, Number(rgbMatch[1]))),
      Math.min(255, Math.max(0, Number(rgbMatch[2]))),
      Math.min(255, Math.max(0, Number(rgbMatch[3]))),
    ];
  }
  return null;
}

function srgbChannelToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function rgbLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function luminanceToLightness(y: number): number {
  const epsilon = 216 / 24389;
  const kappa = 24389 / 27;
  return y > epsilon ? 116 * Math.cbrt(y) - 16 : kappa * y;
}

function srgbBlendDeltaL(
  bg: readonly [number, number, number],
  ink: readonly [number, number, number],
  alpha: number,
): number {
  const yBg = rgbLuminance(bg[0], bg[1], bg[2]) + AMBIENT_FLARE_Y;
  const rOut = bg[0] + (ink[0] - bg[0]) * alpha;
  const gOut = bg[1] + (ink[1] - bg[1]) * alpha;
  const bOut = bg[2] + (ink[2] - bg[2]) * alpha;
  const yOut = rgbLuminance(rOut, gOut, bOut) + AMBIENT_FLARE_Y;
  return luminanceToLightness(yOut) - luminanceToLightness(yBg);
}

const BASELINE_DARK_DELTA_L = srgbBlendDeltaL(
  BASELINE_DARK_BG_RGB,
  BASELINE_DARK_INK_RGB,
  DARK_SHADE_ALPHA,
);

export function resolveDarkToneAdaptation(
  backgroundColor: string | undefined,
  inkColor: string,
): DarkToneAdaptation {
  const bg = parseCssRgb(backgroundColor);
  const ink = parseCssRgb(inkColor);
  if (!bg || !ink) {
    return { shadeAlpha: DARK_SHADE_ALPHA, floorScale: 1 };
  }
  if (srgbBlendDeltaL(bg, ink, DARK_SHADE_ALPHA_MAX) <= 0) {
    return { shadeAlpha: DARK_SHADE_ALPHA, floorScale: 1 };
  }
  let lo = DARK_SHADE_ALPHA_MIN;
  let hi = DARK_SHADE_ALPHA_MAX;
  for (let iter = 0; iter < 20; iter += 1) {
    const mid = 0.5 * (lo + hi);
    if (srgbBlendDeltaL(bg, ink, mid) < BASELINE_DARK_DELTA_L) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const shadeAlpha = 0.5 * (lo + hi);
  const ratio = shadeAlpha / DARK_SHADE_ALPHA;
  const floorScale = Math.min(1.6, Math.max(0.65, 1 + (ratio - 1) * DARK_FLOOR_SCALE_DAMPING));
  return { shadeAlpha, floorScale };
}

export function createTintedShadeCanvas(
  width: number,
  height: number,
  alphaMap: Uint8Array,
  inkColor: string,
  shadeAlpha: number,
): HTMLCanvasElement | null {
  if (typeof document === "undefined" || alphaMap.length !== width * height) {
    return null;
  }
  const offscreen = document.createElement("canvas");
  offscreen.width = width;
  offscreen.height = height;
  const offscreenContext = offscreen.getContext("2d");
  if (
    !offscreenContext ||
    typeof offscreenContext.createImageData !== "function" ||
    typeof offscreenContext.putImageData !== "function" ||
    typeof offscreenContext.fillRect !== "function"
  ) {
    return null;
  }
  const imageData = offscreenContext.createImageData(width, height);
  const pixels = imageData.data;
  // Zero-mean 4x4 Bayer ordered dithering (±0.5 final output LSB) to remove 8-bit banding near black
  const ditherAmplitude = shadeAlpha > 0 ? Math.min(12, 0.5 / shadeAlpha) : 0;
  for (let index = 0; index < alphaMap.length; index += 1) {
    const rawAlpha = alphaMap[index] ?? 0;
    let dithered = rawAlpha;
    if (rawAlpha > 0 && ditherAmplitude > 0) {
      const x = index % width;
      const y = (index - x) / width;
      const bayer = ((BAYER_4X4[((y & 3) << 2) | (x & 3)] ?? 0) + 0.5) / 16 - 0.5;
      dithered = Math.min(255, Math.max(1, Math.round(rawAlpha + bayer * ditherAmplitude)));
    }
    const offset = index * 4;
    pixels[offset] = 255;
    pixels[offset + 1] = 255;
    pixels[offset + 2] = 255;
    pixels[offset + 3] = dithered;
  }
  offscreenContext.putImageData(imageData, 0, 0);
  offscreenContext.globalCompositeOperation = "source-in";
  offscreenContext.fillStyle = inkColor;
  offscreenContext.fillRect(0, 0, width, height);
  offscreenContext.globalCompositeOperation = "source-over";
  return offscreen;
}
