// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TAU,
  attachHeroCanvasLoop,
  createSeededRandom,
  quantize,
} from "../src/renderer/src/views/home/heroes/hero-canvas.js";

describe("hero-canvas helpers", () => {
  it("exports TAU and quantizes values to the nearest step", () => {
    expect(TAU).toBeCloseTo(Math.PI * 2, 12);
    expect(quantize(0.134, 0.02)).toBeCloseTo(0.14, 10);
    expect(quantize(0.129, 0.02)).toBeCloseTo(0.12, 10);
    expect(quantize(0, 0.05)).toBe(0);
  });

  it("produces deterministic values in (0, 1) including for non-positive seeds", () => {
    const a = createSeededRandom(4219);
    const b = createSeededRandom(4219);
    for (let i = 0; i < 10; i += 1) {
      const val = a();
      expect(val).toBe(b());
      expect(val).toBeGreaterThan(0);
      expect(val).toBeLessThan(1);
    }

    const zeroSeed = createSeededRandom(0)();
    expect(zeroSeed).toBeGreaterThan(0);
    expect(zeroSeed).toBeLessThan(1);
  });
});

describe("attachHeroCanvasLoop", () => {
  const rafQueue = new Map<number, FrameRequestCallback>();
  let nextRafId = 1;
  let reducedMotionListener: ((event: MediaQueryListEvent) => void) | null = null;
  let reducedMotionMatches = false;

  beforeEach(() => {
    rafQueue.clear();
    nextRafId = 1;
    reducedMotionListener = null;
    reducedMotionMatches = false;

    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((cb: FrameRequestCallback) => {
        const id = nextRafId;
        nextRafId += 1;
        rafQueue.set(id, cb);
        return id;
      }),
    );
    vi.stubGlobal(
      "cancelAnimationFrame",
      vi.fn((id: number) => {
        rafQueue.delete(id);
      }),
    );
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: query === "(prefers-reduced-motion: reduce)" ? reducedMotionMatches : false,
        media: query,
        addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => {
          reducedMotionListener = listener;
        },
        removeEventListener: vi.fn(),
      })),
    });
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("clamps frame deltas, skips initial draw when resize returns false, and pauses on visibility/reduced motion", () => {
    const canvas = document.createElement("canvas");
    const onResize = vi.fn(() => false);
    const onDraw = vi.fn();
    const unbind = vi.fn();
    let triggerReducedDraw: (() => void) | null = null;

    const detach = attachHeroCanvasLoop(canvas, {
      onResize,
      onDraw,
      bindEvents: (req) => {
        triggerReducedDraw = req;
        return unbind;
      },
    });

    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onDraw).not.toHaveBeenCalled();

    // First rAF frame initializes timestamp with deltaMs = 0
    const first = rafQueue.get(1);
    rafQueue.delete(1);
    first?.(100);
    expect(onDraw).toHaveBeenLastCalledWith(0, false);

    // Large jump clamps to 100ms
    const second = rafQueue.get(2);
    rafQueue.delete(2);
    second?.(900);
    expect(onDraw).toHaveBeenLastCalledWith(100, false);

    // Not in reduced motion yet: triggerReducedDraw is a no-op
    triggerReducedDraw?.();
    expect(onDraw).toHaveBeenCalledTimes(2);

    // Switch to reduced motion: pauses loop and draws once with deltaMs = 0
    reducedMotionListener?.({ matches: true } as MediaQueryListEvent);
    expect(rafQueue.size).toBe(0);
    expect(onDraw).toHaveBeenLastCalledWith(0, true);

    triggerReducedDraw?.();
    expect(onDraw).toHaveBeenCalledTimes(4);

    // Resume motion, then hide tab
    reducedMotionListener?.({ matches: false } as MediaQueryListEvent);
    expect(rafQueue.size).toBe(1);

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(rafQueue.size).toBe(0);

    detach();
    expect(unbind).toHaveBeenCalledTimes(1);
  });
});
