import { withAlpha } from "@tranquility/shared";
import { useEffect, useRef } from "react";
import { useAppTheme } from "../../../components/ThemeProvider.js";
import { TAU, attachHeroCanvasLoop, createSeededRandom, quantize } from "./hero-canvas.js";

const LOGICAL_WIDTH = 480;
const LOGICAL_HEIGHT = 200;
const PAD_X = 6;
const WAVE_COUNT = 7;
const SAMPLE_COUNT = 120;
const LOOP_DURATION_MS = 9000;
const WAVE_AMPLITUDE = 44;
const WAVE_SPREAD = 22;
const WAVE_CYCLES = 1.35;
const PHASE_SPREAD = 0.65;
const FLOAT_AMP_Y = 4.5;

// Scaled for the 270/480 (0.5625) CSS downscale to match AureliusHero and ClothWireframeHero weight
const LIGHT_PRIMARY_WIDTH = 0.88;
const DARK_PRIMARY_WIDTH = 0.78;
const LIGHT_SECONDARY_WIDTH = 0.56;
const DARK_SECONDARY_WIDTH = 0.48;
const CHORD_WIDTH = 0.48;

const DOT_COUNT = 120;
const FIELD_SEED = 7919;
const DOT_BASE_RADIUS = 0.72;
const DOT_SPAN_RADIUS = 1.08;
const LIGHT_DOT_SCALE = 1.04;
const DARK_DOT_SCALE = 0.88;
const CHORD_DISTANCE = 24;
const CHORD_DIST_SQ = CHORD_DISTANCE * CHORD_DISTANCE;

const HOVER_RADIUS = 100;
const PROX_ATTACK = 10;
const PROX_DECAY = 3.5;
const ALPHA_STEP = 0.02;

interface SeededDot {
  line: number;
  progress: number;
  radiusFactor: number;
  phase: number;
  speed: number;
}

interface PlacedDot {
  line: number;
  x: number;
  y: number;
  envelope: number;
  centrality: number;
  prox: number;
  radius: number;
  alpha: number;
}

interface PointerState {
  x: number;
  y: number;
  active: boolean;
}

// Reusable scratch buffers to avoid per-frame allocations
const STRAND_Y: readonly Float32Array[] = Array.from(
  { length: WAVE_COUNT },
  () => new Float32Array(SAMPLE_COUNT + 1),
);
const PLACED_BY_LINE: readonly PlacedDot[][] = Array.from({ length: WAVE_COUNT }, () => []);

function createSeededDots(): SeededDot[] {
  const rand = createSeededRandom(FIELD_SEED);
  const dots: SeededDot[] = [];
  const maxDepth = (WAVE_COUNT - 1) / 2;

  // Weight toward center strands and middle span without collapsing into a grid
  const lineWeights: number[] = [];
  let weightSum = 0;
  for (let line = 0; line < WAVE_COUNT; line += 1) {
    const depth = (line - maxDepth) / maxDepth;
    const w = 0.45 + 0.55 * (1 - Math.abs(depth));
    lineWeights.push(w);
    weightSum += w;
  }

  for (let index = 0; index < DOT_COUNT; index += 1) {
    let pick = rand() * weightSum;
    let line = 0;
    for (let i = 0; i < WAVE_COUNT; i += 1) {
      pick -= lineWeights[i]!;
      if (pick <= 0) {
        line = i;
        break;
      }
    }

    // Softly bias progress toward the middle (0.5) using averaged uniforms
    const raw = (rand() + rand() + 0.35 * rand()) / 2.35;
    const progress = 0.03 + raw * 0.94;

    dots.push({
      line,
      progress,
      radiusFactor: rand(),
      phase: (index * 0.6180339887) % TAU,
      speed: 0.45 + rand() * 0.5,
    });
  }

  return dots;
}

const SEEDED_DOTS = createSeededDots();

function createStrandGradient(
  context: CanvasRenderingContext2D,
  inkColor: string,
): CanvasGradient | string {
  if (typeof context.createLinearGradient !== "function") {
    return inkColor;
  }
  const gradient = context.createLinearGradient(PAD_X, 0, LOGICAL_WIDTH - PAD_X, 0);
  const edge = withAlpha(inkColor, 0);
  gradient.addColorStop(0, edge);
  gradient.addColorStop(0.14, inkColor);
  gradient.addColorStop(0.86, inkColor);
  gradient.addColorStop(1, edge);
  return gradient;
}

function evaluateStrandY(
  line: number,
  progress: number,
  phase: number,
  centerY: number,
  reducedMotion: boolean,
): { y: number; envelope: number; centrality: number; waveNorm: number } {
  const maxDepth = (WAVE_COUNT - 1) / 2;
  const depth = (line - maxDepth) / maxDepth;
  const centrality = 1 - Math.min(1, Math.abs(depth));
  const amplitudeScale = 0.72 + 0.28 * Math.cos(depth * Math.PI * 0.5);
  const phaseOffset = depth * PHASE_SPREAD;
  const breath = reducedMotion ? 1 : 0.92 + 0.08 * Math.sin(phase + depth * 0.8);
  const envelope = Math.sin(Math.PI * progress) ** 1.15;
  const waveNorm = Math.sin(progress * TAU * WAVE_CYCLES - phase + phaseOffset);
  const wave = waveNorm * WAVE_AMPLITUDE * amplitudeScale * breath * envelope;
  const spread = depth * WAVE_SPREAD * envelope;
  return {
    y: centerY + spread + wave,
    envelope,
    centrality,
    waveNorm,
  };
}

function renderVoiceWaveFrame(
  context: CanvasRenderingContext2D,
  elapsedMs: number,
  deltaSec: number,
  pointer: PointerState,
  proxBuffer: Float32Array,
  reducedMotion: boolean,
  inkColor: string,
  strandStroke: CanvasGradient | string,
  isDark: boolean,
): void {
  context.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
  context.strokeStyle = strandStroke;
  context.fillStyle = inkColor;
  context.lineCap = "round";
  context.lineJoin = "round";

  const phase = (elapsedMs / LOOP_DURATION_MS) * TAU;
  const timeSec = elapsedMs / 1000;
  const floatY = reducedMotion ? 0 : Math.sin(phase + 0.4) * FLOAT_AMP_Y;
  const centerY = LOGICAL_HEIGHT / 2 + floatY;
  const maxDepth = (WAVE_COUNT - 1) / 2;
  const spanX = LOGICAL_WIDTH - PAD_X * 2;
  const primaryWidth = isDark ? DARK_PRIMARY_WIDTH : LIGHT_PRIMARY_WIDTH;
  const secondaryWidth = isDark ? DARK_SECONDARY_WIDTH : LIGHT_SECONDARY_WIDTH;

  // 0. Subtle translucent vellum ribbon wash between adjacent strands for tonal cohesion
  for (let line = 0; line < WAVE_COUNT; line += 1) {
    const ys = STRAND_Y[line];
    if (!ys) {
      continue;
    }
    for (let sample = 0; sample <= SAMPLE_COUNT; sample += 1) {
      ys[sample] = evaluateStrandY(line, sample / SAMPLE_COUNT, phase, centerY, reducedMotion).y;
    }
  }

  context.fillStyle = strandStroke;
  for (let line = 0; line < WAVE_COUNT - 1; line += 1) {
    const midDepth = (line + 0.5 - maxDepth) / maxDepth;
    const centrality = 1 - Math.min(1, Math.abs(midDepth));
    const washAlpha = (isDark ? 0.014 : 0.012) + centrality * (isDark ? 0.024 : 0.02);
    const upper = STRAND_Y[line];
    const lower = STRAND_Y[line + 1];
    if (!upper || !lower) {
      continue;
    }
    context.globalAlpha = washAlpha;
    context.beginPath();
    context.moveTo(PAD_X, upper[0] ?? centerY);
    for (let sample = 1; sample <= SAMPLE_COUNT; sample += 2) {
      context.lineTo(PAD_X + (sample / SAMPLE_COUNT) * spanX, upper[sample] ?? centerY);
    }
    context.lineTo(PAD_X + spanX, upper[SAMPLE_COUNT] ?? centerY);
    for (let sample = SAMPLE_COUNT; sample >= 0; sample -= 2) {
      context.lineTo(PAD_X + (sample / SAMPLE_COUNT) * spanX, lower[sample] ?? centerY);
    }
    context.closePath();
    context.fill();
  }
  context.fillStyle = inkColor;

  // 1. Seven whisper-faint smooth hairline strands fading into the background at both tips
  for (let line = 0; line < WAVE_COUNT; line += 1) {
    const depth = (line - maxDepth) / maxDepth;
    const centrality = 1 - Math.min(1, Math.abs(depth));
    const isPrimary = Math.abs(depth) < 0.01;
    const depthFade = isDark ? 0.72 + 0.28 * centrality : 1;
    const baseAlpha = isDark ? 0.09 : 0.1;
    const spanAlpha = isDark ? 0.15 : 0.14;
    const lineAlpha = (baseAlpha + spanAlpha * centrality ** 1.35) * depthFade;
    const ys = STRAND_Y[line];
    if (!ys) {
      continue;
    }

    context.globalAlpha = lineAlpha;
    context.lineWidth = isPrimary ? primaryWidth : secondaryWidth + centrality * 0.14;
    context.beginPath();

    for (let sample = 0; sample <= SAMPLE_COUNT; sample += 1) {
      const progress = sample / SAMPLE_COUNT;
      const x = PAD_X + progress * spanX;
      const y = ys[sample] ?? centerY;
      if (sample === 0) {
        context.moveTo(x, y);
      } else {
        context.lineTo(x, y);
      }
    }
    context.stroke();
  }

  // 2. Evaluate seeded constellation dots with damped hover proximity and per-dot pulse
  const dotRadiusScale = isDark ? DARK_DOT_SCALE : LIGHT_DOT_SCALE;
  for (const bucket of PLACED_BY_LINE) {
    bucket.length = 0;
  }

  for (let index = 0; index < SEEDED_DOTS.length; index += 1) {
    const dot = SEEDED_DOTS[index];
    if (!dot) {
      continue;
    }
    const x = PAD_X + dot.progress * spanX;
    const { y, envelope, centrality, waveNorm } = evaluateStrandY(
      dot.line,
      dot.progress,
      phase,
      centerY,
      reducedMotion,
    );

    const tipFade = Math.min(1, Math.max(0, (envelope - 0.06) / 0.18));
    if (tipFade <= 0.02) {
      proxBuffer[index] = 0;
      continue;
    }

    let targetProx = 0;
    if (pointer.active) {
      const dist = Math.hypot(x - pointer.x, y - pointer.y);
      if (dist < HOVER_RADIUS) {
        const linear = 1 - dist / HOVER_RADIUS;
        targetProx = linear * linear;
      }
    }
    let prox = proxBuffer[index] ?? 0;
    if (reducedMotion) {
      prox = targetProx;
    } else {
      const rate = targetProx > prox ? PROX_ATTACK : PROX_DECAY;
      prox += (targetProx - prox) * Math.min(1, deltaSec * rate);
      if (prox < 0.001 && targetProx === 0) {
        prox = 0;
      }
    }
    proxBuffer[index] = prox;

    const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(timeSec * dot.speed + dot.phase);
    const crestBoost = 0.78 + 0.22 * Math.abs(waveNorm);
    const weight = Math.min(1, envelope * (0.35 + 0.45 * centrality + 0.2 * dot.radiusFactor));
    const depthFade = isDark ? 0.76 + 0.24 * centrality : 1;
    const radius = (DOT_BASE_RADIUS + weight * DOT_SPAN_RADIUS + prox * 0.6) * dotRadiusScale;
    const baseAlpha = isDark ? 0.24 + weight ** 1.15 * 0.56 : 0.26 + weight * 0.54;
    const alpha = Math.min(
      isDark ? 0.86 : 0.88,
      ((baseAlpha + pulse * 0.1) * crestBoost * depthFade + prox * 0.22) * tipFade,
    );

    PLACED_BY_LINE[dot.line]?.push({
      line: dot.line,
      x,
      y,
      envelope,
      centrality,
      prox,
      radius,
      alpha,
    });
  }

  // 3. Sparse, distance-gated cross-strand chords batched by quantized alpha
  context.strokeStyle = inkColor;
  context.lineWidth = CHORD_WIDTH;
  const chordBuckets = new Map<number, number[]>();
  const baseChord = isDark ? 0.14 : 0.15;

  for (let line = 0; line < WAVE_COUNT - 1; line += 1) {
    const groupA = PLACED_BY_LINE[line];
    const groupB = PLACED_BY_LINE[line + 1];
    if (!groupA || !groupB) {
      continue;
    }
    for (const a of groupA) {
      for (const b of groupB) {
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distSq = dx * dx + dy * dy;
        if (distSq >= CHORD_DIST_SQ) {
          continue;
        }
        const proximity = 1 - Math.sqrt(distSq) / CHORD_DISTANCE;
        const envGate = Math.min(a.envelope, b.envelope);
        const depthFade = isDark ? 0.75 + 0.25 * Math.min(a.centrality, b.centrality) : 1;
        const boost = Math.max(a.prox, b.prox) * 0.2;
        const chordAlpha = Math.min(0.32, (proximity * baseChord * envGate + boost) * depthFade);
        if (chordAlpha <= 0.02) {
          continue;
        }
        const bucketAlpha = Math.min(0.32, quantize(chordAlpha, ALPHA_STEP));
        if (bucketAlpha < 0.02) {
          continue;
        }
        const key = Math.round(bucketAlpha * 100);
        let coords = chordBuckets.get(key);
        if (!coords) {
          coords = [];
          chordBuckets.set(key, coords);
        }
        coords.push(a.x, a.y, b.x, b.y);
      }
    }
  }

  for (const [key, coords] of chordBuckets.entries()) {
    context.globalAlpha = key / 100;
    context.beginPath();
    for (let k = 0; k < coords.length; k += 4) {
      context.moveTo(coords[k] ?? 0, coords[k + 1] ?? 0);
      context.lineTo(coords[k + 2] ?? 0, coords[k + 3] ?? 0);
    }
    context.stroke();
  }

  // 4. Crisp ink dots sitting above the hairline strands and chords, batched by quantized alpha
  const dotBuckets = new Map<number, number[]>();
  for (const group of PLACED_BY_LINE) {
    for (const dot of group) {
      const bucketAlpha = quantize(dot.alpha, ALPHA_STEP);
      if (bucketAlpha <= 0) {
        continue;
      }
      const key = Math.round(bucketAlpha * 100);
      let list = dotBuckets.get(key);
      if (!list) {
        list = [];
        dotBuckets.set(key, list);
      }
      list.push(dot.x, dot.y, dot.radius);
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
  context.globalAlpha = 1;
}

export interface VoiceWaveHeroProps {
  active?: boolean;
}

/**
 * Voice Design Home hero: a calm monochrome ribbon of seven voice-line waves styled with
 * the Tranquility ink hierarchy—gradient-faded hairline strands, seeded pulsing constellation dots,
 * sparse adjacent-strand chords, and damped pointer proximity.
 */
export function VoiceWaveHero({ active = true }: VoiceWaveHeroProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const elapsedRef = useRef(0);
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

    const pointer: PointerState = { x: -9999, y: -9999, active: false };
    const proxBuffer = new Float32Array(SEEDED_DOTS.length);
    const strandStroke = createStrandGradient(context, inkColor);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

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
        if (deltaMs > 0) {
          elapsedRef.current = (elapsedRef.current + deltaMs) % LOOP_DURATION_MS;
        }
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderVoiceWaveFrame(
          context,
          elapsedRef.current,
          deltaMs / 1000,
          pointer,
          proxBuffer,
          reducedMotion,
          inkColor,
          strandStroke,
          isDark,
        );
      },
      bindEvents: (requestReducedMotionDraw) => {
        const handleMouseMove = (event: MouseEvent) => {
          const rect = canvas.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) {
            return;
          }
          pointer.x = ((event.clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
          pointer.y = ((event.clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
          pointer.active = true;
          requestReducedMotionDraw();
        };
        const handleMouseLeave = () => {
          pointer.active = false;
          requestReducedMotionDraw();
        };
        canvas.addEventListener("mousemove", handleMouseMove);
        canvas.addEventListener("mouseleave", handleMouseLeave);
        return () => {
          canvas.removeEventListener("mousemove", handleMouseMove);
          canvas.removeEventListener("mouseleave", handleMouseLeave);
        };
      },
    });
  }, [active, inkColor, isDark]);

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
