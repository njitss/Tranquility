import { type CanvasHTMLAttributes, useEffect, useRef } from "react";
import { tokens } from "../generated/tokens.js";
import { cn } from "../utils/cn.js";

export type VoiceOrbPaletteName = keyof typeof tokens.voiceOrb;
export type VoiceOrbResolution = 96 | 128 | 240;

export const VOICE_ORB_PALETTES = tokens.voiceOrb;

const FRAME_INTERVAL_MS = 45;
const TIME_SCALE = 0.00028;

function hash2(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function noise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * 2 - 1;
}

function fbm(x: number, y: number): number {
  let value = 0;
  let amp = 0.55;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    value += amp * noise2(x * freq, y * freq);
    freq *= 2.04;
    amp *= 0.5;
  }
  return value;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function renderVoiceOrbFrame(
  ctx: CanvasRenderingContext2D,
  img: ImageData,
  width: number,
  height: number,
  paletteName: VoiceOrbPaletteName,
  seed: number,
  time: number,
): void {
  const pal = tokens.voiceOrb[paletteName] ?? tokens.voiceOrb.sage;
  img.data.fill(0);
  const data = img.data;

  const cx = width * 0.5;
  const cy = height * 0.5;
  const radius = width * 0.39;
  const driftX = time * 0.22;
  const driftY = time * 0.14;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = (x - cx) / radius;
      const ny = (y - cy) / radius;
      const d = Math.sqrt(nx * nx + ny * ny);
      if (d > 1.28) {
        continue;
      }

      const z = d < 1.0 ? Math.sqrt(1.0 - d * d) : 0;
      const proj = 1.0 / (0.58 + 0.62 * z);
      const su = nx * proj;
      const sv = ny * proj;

      const wx = fbm(su * 1.55 + seed + driftX, sv * 1.55 + seed * 0.7 - driftY);
      const wy = fbm(su * 1.55 + 4.7 - seed - driftY, sv * 1.55 + 1.9 + seed + driftX);
      const qu = su * 2.05 + 1.25 * wx;
      const qv = sv * 2.05 + 1.25 * wy;

      const n1 = fbm(qu + driftX * 0.5, qv - driftY * 0.5);
      const ridge1 = clamp01(1.0 - Math.abs(n1)) ** 11.5;
      const n2 = fbm(qu * 1.75 + 2.7 - driftX * 0.4, qv * 1.75 - 3.1 + driftY * 0.4);
      const ridge2 = clamp01(1.0 - Math.abs(n2)) ** 15.5;
      const glow1 = clamp01(1.0 - Math.abs(n1)) ** 4.2;

      const mistNoise = fbm(qu * 0.75 - 1.4 + driftX * 0.3, qv * 0.75 + 2.2);
      const mist = smoothstep(0.08, 0.7, mistNoise);

      const rimPos = 0.85 + 0.065 * wx;
      const rimBand = Math.exp(-(((d - rimPos) / 0.105) ** 2.0));
      const outerFade = d > rimPos ? Math.exp(-(d - rimPos) * 5.2) : 1.0;
      const rim = rimBand * (0.45 + 0.75 * (0.35 + 0.65 * mist)) * outerFade;
      const halo = (d > 0.8 ? Math.exp(-(d - 0.8) * 5.0) : 1.0) * (0.06 + 0.28 * mist);

      const dxN = nx - 0.02;
      const dyN = ny - 0.03;
      const nexusDist2 = dxN * dxN + dyN * dyN;
      const nexus = Math.exp(-nexusDist2 * 5.2);
      const nexusCore = Math.exp(-nexusDist2 * 22.0);

      const inside = smoothstep(1.01, 0.82, d);
      const mistBody = inside * (mist * 0.48 + nexus * 0.88);
      const filament =
        (ridge1 * 1.15 + ridge2 * 1.05) * (0.46 * inside + 0.85 * rimBand + 1.85 * nexus);

      const energy = clamp01(
        rim * 0.4 + glow1 * 0.2 * inside + filament * 0.96 + nexus * 0.38 + nexusCore * 0.28,
      );
      const density = clamp01(mistBody + rim * 0.76 + halo * 0.26 + filament * 0.9) * outerFade;
      if (density < 0.015) {
        continue;
      }

      const accentMix = clamp01(ridge2 * 0.85 + (wy * 0.5 + 0.5) * 0.45);
      const bR = pal.bright[0] * (1 - accentMix) + pal.accent[0] * accentMix;
      const bG = pal.bright[1] * (1 - accentMix) + pal.accent[1] * accentMix;
      const bB = pal.bright[2] * (1 - accentMix) + pal.accent[2] * accentMix;

      let r: number;
      let g: number;
      let b: number;
      if (energy < 0.34) {
        const t = energy / 0.34;
        r = pal.deep[0] * (1 - t) + pal.mid[0] * t;
        g = pal.deep[1] * (1 - t) + pal.mid[1] * t;
        b = pal.deep[2] * (1 - t) + pal.mid[2] * t;
      } else if (energy < 0.84) {
        const t = (energy - 0.34) / 0.5;
        r = pal.mid[0] * (1 - t) + bR * t;
        g = pal.mid[1] * (1 - t) + bG * t;
        b = pal.mid[2] * (1 - t) + bB * t;
      } else {
        const t = (energy - 0.84) / 0.16;
        r = bR * (1 - t) + pal.core[0] * t;
        g = bG * (1 - t) + pal.core[1] * t;
        b = bB * (1 - t) + pal.core[2] * t;
      }

      const idx = (y * width + x) * 4;
      data[idx] = Math.round(r);
      data[idx + 1] = Math.round(g);
      data[idx + 2] = Math.round(b);
      data[idx + 3] = Math.round(clamp01(density) * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
}

export interface VoiceOrbProps
  extends Omit<CanvasHTMLAttributes<HTMLCanvasElement>, "width" | "height"> {
  palette?: VoiceOrbPaletteName;
  seed?: number;
  resolution?: VoiceOrbResolution;
  animate?: boolean;
}

/**
 * Procedural 2D Canvas volumetric filament sphere seeded per voice identity.
 */
export function VoiceOrb({
  palette = "sage",
  seed = 1.7,
  resolution = 128,
  animate = true,
  className,
  ...props
}: VoiceOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      return;
    }

    const img = ctx.createImageData(resolution, resolution);
    renderVoiceOrbFrame(ctx, img, resolution, resolution, palette, seed, 0);

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animate || reducedMotion) {
      return;
    }

    let rafId = 0;
    let startTime: number | null = null;
    let lastFrame = 0;
    const tick = (now: number) => {
      startTime ??= now;
      if (now - lastFrame >= FRAME_INTERVAL_MS) {
        lastFrame = now;
        renderVoiceOrbFrame(
          ctx,
          img,
          resolution,
          resolution,
          palette,
          seed,
          (now - startTime) * TIME_SCALE,
        );
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [palette, seed, resolution, animate]);

  return (
    <canvas
      ref={canvasRef}
      width={resolution}
      height={resolution}
      data-voice-orb={palette}
      data-seed={seed}
      className={cn("block", className)}
      {...props}
    />
  );
}
