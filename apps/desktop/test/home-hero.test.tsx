// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { tokens } from "@tranquility/design-system";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../src/renderer/src/components/ThemeProvider.js";
import { AureliusHero } from "../src/renderer/src/views/home/heroes/AureliusHero.js";
import { ClothWireframeHero } from "../src/renderer/src/views/home/heroes/ClothWireframeHero.js";
import { VoiceWaveHero } from "../src/renderer/src/views/home/heroes/VoiceWaveHero.js";

interface CanvasContextStub {
  clearRect: ReturnType<typeof vi.fn>;
  setTransform: ReturnType<typeof vi.fn>;
  beginPath: ReturnType<typeof vi.fn>;
  arc: ReturnType<typeof vi.fn>;
  fill: ReturnType<typeof vi.fn>;
  stroke: ReturnType<typeof vi.fn>;
  moveTo: ReturnType<typeof vi.fn>;
  lineTo: ReturnType<typeof vi.fn>;
  closePath: ReturnType<typeof vi.fn>;
  roundRect: ReturnType<typeof vi.fn>;
  globalAlpha: number;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  strokeStyle: string;
  fillStyle: string;
}

function createContextStub(): CanvasContextStub {
  return {
    clearRect: vi.fn(),
    setTransform: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    roundRect: vi.fn(),
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    strokeStyle: "",
    fillStyle: "",
  };
}

function stubReducedMotion(reduced: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: reduced && query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function renderWithTheme(node: React.ReactNode) {
  return render(<ThemeProvider settings={DEFAULT_APP_SETTINGS}>{() => node}</ThemeProvider>);
}

describe("Home hero artwork components", () => {
  let context: CanvasContextStub;
  let getContextSpy: ReturnType<typeof vi.spyOn>;
  let requestAnimationFrameSpy: ReturnType<typeof vi.fn>;
  let cancelAnimationFrameSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    context = createContextStub();
    getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(context as unknown as CanvasRenderingContext2D);
    requestAnimationFrameSpy = vi.fn(() => 7);
    cancelAnimationFrameSpy = vi.fn();
    vi.stubGlobal("requestAnimationFrame", requestAnimationFrameSpy);
    vi.stubGlobal("cancelAnimationFrame", cancelAnimationFrameSpy);
    stubReducedMotion(false);
  });

  afterEach(() => {
    cleanup();
    getContextSpy.mockRestore();
    vi.unstubAllGlobals();
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    delete document.documentElement.dataset.theme;
    document.documentElement.removeAttribute("style");
  });

  it("draws the Stitch Aurelius constellation while active and cancels its loop on unmount", () => {
    const { unmount } = renderWithTheme(<AureliusHero active />);

    const canvas = screen.getByTestId("aurelius-hero");
    expect(canvas.tagName).toBe("CANVAS");
    expect(canvas).toHaveAttribute("aria-hidden", "true");
    expect(tokens.layout.home["hero-aurelius-width"]).toBe("18.75rem");
    expect(tokens.layout.home["hero-aurelius-height"]).toBe("21.875rem");
    expect(context.arc).toHaveBeenCalled();
    expect(context.stroke).toHaveBeenCalled();
    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(1);

    unmount();
    expect(cancelAnimationFrameSpy).toHaveBeenCalledWith(7);
  });

  it("keeps batched Aurelius stroke and dot opacity within Stitch bounds", () => {
    const strokeAlphas: number[] = [];
    const fillAlphas: number[] = [];
    context.stroke = vi.fn(() => {
      strokeAlphas.push(context.globalAlpha);
    });
    context.fill = vi.fn(() => {
      fillAlphas.push(context.globalAlpha);
    });

    renderWithTheme(<AureliusHero active />);

    expect(strokeAlphas.length).toBeGreaterThan(0);
    expect(fillAlphas.length).toBeGreaterThan(0);
    expect(Math.min(...strokeAlphas)).toBeGreaterThanOrEqual(0.02);
    expect(Math.max(...strokeAlphas)).toBeLessThanOrEqual(0.68);
    expect(Math.min(...fillAlphas)).toBeGreaterThanOrEqual(0.2);
    expect(Math.max(...fillAlphas)).toBeLessThanOrEqual(0.86);
  });

  it("pauses the Aurelius constellation when active changes to false", () => {
    const { rerender } = renderWithTheme(<AureliusHero active />);
    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(1);

    rerender(
      <ThemeProvider settings={DEFAULT_APP_SETTINGS}>
        {() => <AureliusHero active={false} />}
      </ThemeProvider>,
    );
    expect(cancelAnimationFrameSpy).toHaveBeenCalledWith(7);
  });

  it("renders the Aurelius constellation statically when reduced motion is requested", () => {
    stubReducedMotion(true);
    renderWithTheme(<AureliusHero active />);
    expect(context.arc).toHaveBeenCalled();
    expect(requestAnimationFrameSpy).not.toHaveBeenCalled();
  });

  it("pauses an active hero animation while the document is hidden and resumes when visible", () => {
    const { unmount } = renderWithTheme(<AureliusHero active />);
    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(cancelAnimationFrameSpy).toHaveBeenCalledWith(7);

    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(2);

    unmount();
  });

  it("pauses the Hankies cloth animation when active changes to false", () => {
    const { rerender } = renderWithTheme(<ClothWireframeHero active />);
    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(1);

    rerender(
      <ThemeProvider settings={DEFAULT_APP_SETTINGS}>
        {() => <ClothWireframeHero active={false} />}
      </ThemeProvider>,
    );
    expect(cancelAnimationFrameSpy).toHaveBeenCalledWith(7);
  });

  it("advances the Aurelius constellation by elapsed time rather than frame count", () => {
    let queue: FrameRequestCallback[] = [];
    let nextRafId = 1;
    requestAnimationFrameSpy.mockImplementation((callback: FrameRequestCallback) => {
      queue.push(callback);
      return nextRafId++;
    });

    const runForDuration = (stepMs: number, durationMs: number) => {
      cleanup();
      context = createContextStub();
      getContextSpy.mockReturnValue(context as unknown as CanvasRenderingContext2D);
      queue = [];
      nextRafId = 1;
      renderWithTheme(<AureliusHero active />);

      const steps = Math.round(durationMs / stepMs);
      for (let index = 0; index <= steps; index += 1) {
        const frame = queue.shift();
        if (!frame) {
          throw new Error("Expected a queued animation frame");
        }
        if (index === steps) {
          context.arc.mockClear();
        }
        frame(index * stepMs);
      }
      return context.arc.mock.calls.map(([x, y]) => [x, y]);
    };

    const framesAt60Hz = runForDuration(1000 / 60, 200);
    const framesAt120Hz = runForDuration(1000 / 120, 200);
    cleanup();

    expect(framesAt60Hz.length).toBeGreaterThan(0);
    expect(framesAt120Hz).toHaveLength(framesAt60Hz.length);
    framesAt60Hz.forEach(([x, y], index) => {
      const other = framesAt120Hz[index];
      expect(x).toBeCloseTo(other?.[0] ?? Number.NaN, 6);
      expect(y).toBeCloseTo(other?.[1] ?? Number.NaN, 6);
    });
  });

  it("draws the seven monochrome voice-line waves, loops while active, and pauses when inactive or reduced motion", () => {
    const strokeAlphas: number[] = [];
    context.stroke = vi.fn(() => {
      strokeAlphas.push(context.globalAlpha);
    });

    const { rerender } = renderWithTheme(<VoiceWaveHero active />);

    const canvas = screen.getByTestId("voice-wave-hero");
    expect(canvas.tagName).toBe("CANVAS");
    expect(canvas).toHaveAttribute("aria-hidden", "true");
    expect(tokens.layout.home["hero-voice-wave-max-width"]).toBe("16.875rem");
    expect(context.strokeStyle).toBe(tokens.light["on-surface"]);
    expect(context.fillStyle).toBe(tokens.light["on-surface"]);
    expect(context.stroke.mock.calls.length).toBeGreaterThanOrEqual(7);
    expect(context.moveTo.mock.calls.length).toBeGreaterThanOrEqual(7);
    expect(context.lineTo.mock.calls.length).toBeGreaterThan(35);
    expect(context.arc).toHaveBeenCalled();
    expect(context.fill).toHaveBeenCalled();
    expect(context.roundRect).not.toHaveBeenCalled();
    expect(Math.min(...strokeAlphas)).toBeGreaterThanOrEqual(0.02);
    expect(Math.max(...strokeAlphas)).toBeLessThanOrEqual(0.32);
    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(1);

    rerender(
      <ThemeProvider settings={DEFAULT_APP_SETTINGS}>
        {() => <VoiceWaveHero active={false} />}
      </ThemeProvider>,
    );
    expect(cancelAnimationFrameSpy).toHaveBeenCalledWith(7);

    cleanup();
    context = createContextStub();
    getContextSpy.mockReturnValue(context as unknown as CanvasRenderingContext2D);
    requestAnimationFrameSpy.mockClear();
    cancelAnimationFrameSpy.mockClear();

    renderWithTheme(<VoiceWaveHero active={false} />);
    expect(requestAnimationFrameSpy).not.toHaveBeenCalled();

    cleanup();
    stubReducedMotion(true);
    renderWithTheme(<VoiceWaveHero active />);
    expect(context.stroke.mock.calls.length).toBeGreaterThanOrEqual(7);
    expect(requestAnimationFrameSpy).not.toHaveBeenCalled();
  });

  it("pauses the Voice Wave for visibility changes and runtime reduced-motion changes", () => {
    let reducedMotionListener: ((event: MediaQueryListEvent) => void) | null = null;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn((event: string, listener: (event: MediaQueryListEvent) => void) => {
          if (query === "(prefers-reduced-motion: reduce)" && event === "change") {
            reducedMotionListener = listener;
          }
        }),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    const { unmount } = renderWithTheme(<VoiceWaveHero active />);
    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(cancelAnimationFrameSpy).toHaveBeenCalledWith(7);

    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(2);

    reducedMotionListener?.({ matches: true } as MediaQueryListEvent);
    expect(cancelAnimationFrameSpy).toHaveBeenCalledTimes(2);

    unmount();
  });
});
