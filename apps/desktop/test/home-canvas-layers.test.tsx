// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../src/renderer/src/components/ThemeProvider.js";
import { readRootRemPx, remTokenToPx } from "../src/renderer/src/lib/canvas-surface.js";
import { InkConstellationField } from "../src/renderer/src/views/home/InkConstellationField.js";
import { AureliusHero } from "../src/renderer/src/views/home/heroes/AureliusHero.js";
import { ClothWireframeHero } from "../src/renderer/src/views/home/heroes/ClothWireframeHero.js";
import { VoiceWaveHero } from "../src/renderer/src/views/home/heroes/VoiceWaveHero.js";

function createMockContext() {
  return {
    setTransform: vi.fn(),
    transform: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    clip: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    createImageData: vi.fn((width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4),
      width,
      height,
    })),
    putImageData: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    strokeStyle: "",
    fillStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    imageSmoothingEnabled: true,
    globalCompositeOperation: "source-over",
  };
}

function createRect(width: number, height: number): DOMRect {
  return {
    x: 10,
    y: 20,
    left: 10,
    top: 20,
    width,
    height,
    right: 10 + width,
    bottom: 20 + height,
    toJSON: () => ({}),
  } as DOMRect;
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  public readonly observe = vi.fn();
  public readonly disconnect = vi.fn();

  constructor(public readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }

  unobserve = vi.fn();

  trigger() {
    this.callback([], {} as ResizeObserver);
  }
}

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  public readonly observe = vi.fn();
  public readonly disconnect = vi.fn();

  constructor(public readonly callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.instances.push(this);
  }

  unobserve = vi.fn();
  takeRecords = vi.fn(() => []);

  readonly root = null;
  readonly rootMargin = "";
  readonly thresholds = [0];

  trigger(entries: IntersectionObserverEntry[]) {
    this.callback(entries, {} as IntersectionObserver);
  }
}

let rafCallbacks: Map<number, FrameRequestCallback>;
let nextRafId: number;
let requestAnimationFrameMock: ReturnType<typeof vi.fn>;
let cancelAnimationFrameMock: ReturnType<typeof vi.fn>;

let reducedMotionListener: ((event: MediaQueryListEvent) => void) | null = null;

function setReducedMotion(reduced: boolean) {
  reducedMotionListener = null;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: reduced && query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: vi.fn((event: string, listener: (event: MediaQueryListEvent) => void) => {
        if (query.includes("prefers-reduced-motion") && event === "change") {
          reducedMotionListener = listener;
        }
      }),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function emitReducedMotion(matches: boolean) {
  reducedMotionListener?.({ matches } as MediaQueryListEvent);
}

function runNextFrame(timestamp: number) {
  const first = [...rafCallbacks.entries()][0];
  expect(first).toBeDefined();
  if (first) {
    rafCallbacks.delete(first[0]);
    first[1](timestamp);
  }
  return first?.[1] ?? null;
}

function renderWithTheme(node: JSX.Element) {
  return render(<ThemeProvider settings={DEFAULT_APP_SETTINGS}>{() => node}</ThemeProvider>);
}

describe("Home canvas layers", () => {
  beforeEach(() => {
    rafCallbacks = new Map();
    nextRafId = 1;
    requestAnimationFrameMock = vi.fn((callback: FrameRequestCallback) => {
      const id = nextRafId;
      nextRafId += 1;
      rafCallbacks.set(id, callback);
      return id;
    });
    cancelAnimationFrameMock = vi.fn((id: number) => {
      rafCallbacks.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", requestAnimationFrameMock);
    vi.stubGlobal("cancelAnimationFrame", cancelAnimationFrameMock);
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    FakeResizeObserver.instances = [];
    FakeIntersectionObserver.instances = [];
    setReducedMotion(false);
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      writable: true,
      value: 2,
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.documentElement.removeAttribute("style");
    delete document.documentElement.dataset.theme;
  });

  it("reads root font sizes and converts rem tokens with safe fallbacks", () => {
    document.documentElement.style.fontSize = "20px";
    expect(readRootRemPx()).toBe(20);
    expect(remTokenToPx("2rem", 20)).toBe(40);

    document.documentElement.style.fontSize = "";
    expect(readRootRemPx()).toBe(16);
    expect(remTokenToPx("not-a-length", 16)).toBe(0);
  });

  it("renders, animates, resizes, and pauses the cloth hero around viewport visibility", () => {
    const context = createMockContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(context as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
      createRect(640, 480),
    );

    const { unmount } = renderWithTheme(<ClothWireframeHero />);
    expect(getContextSpy).toHaveBeenCalledWith("2d");
    expect(context.clearRect).toHaveBeenCalled();
    expect(context.fill).toHaveBeenCalled();
    expect(context.arc).toHaveBeenCalled();
    expect(context.stroke).toHaveBeenCalled();
    expect(requestAnimationFrameMock).toHaveBeenCalledTimes(1);

    const first = [...rafCallbacks.entries()][0];
    expect(first).toBeDefined();
    if (first) {
      rafCallbacks.delete(first[0]);
      first[1](0);
    }
    const second = [...rafCallbacks.entries()][0];
    expect(second).toBeDefined();
    if (second) {
      rafCallbacks.delete(second[0]);
      second[1](250);
    }

    fireEvent(window, new Event("resize"));
    const resizeObserver = FakeResizeObserver.instances.at(-1);
    expect(resizeObserver).toBeDefined();
    resizeObserver?.trigger();
    expect(resizeObserver?.disconnect).not.toHaveBeenCalled();

    const intersectionObserver = FakeIntersectionObserver.instances.at(-1);
    expect(intersectionObserver).toBeDefined();
    intersectionObserver?.trigger([]);
    intersectionObserver?.trigger([{ isIntersecting: false } as IntersectionObserverEntry]);
    expect(cancelAnimationFrameMock).toHaveBeenCalled();
    intersectionObserver?.trigger([{ isIntersecting: true } as IntersectionObserverEntry]);
    expect(requestAnimationFrameMock.mock.calls.length).toBeGreaterThan(3);

    unmount();
    expect(resizeObserver?.disconnect).toHaveBeenCalled();
    expect(intersectionObserver?.disconnect).toHaveBeenCalled();
  });

  it("skips drawing the cloth hero when the layout has no visible size", () => {
    const context = createMockContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
      createRect(0, 0),
    );
    setReducedMotion(true);

    const { unmount } = renderWithTheme(<ClothWireframeHero />);
    expect(context.clearRect).not.toHaveBeenCalled();
    unmount();
  });

  it("animates the Aurelius hero with pointer proximity and full lifecycle controls", () => {
    const context = createMockContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
      createRect(420, 490),
    );

    const { getByTestId, unmount } = renderWithTheme(<AureliusHero active />);
    const canvas = getByTestId("aurelius-hero");
    expect(context.arc).toHaveBeenCalled();
    expect(context.stroke).toHaveBeenCalled();

    const staleFrame = runNextFrame(0);
    const rafBeforeNextFrame = requestAnimationFrameMock.mock.calls.length;
    runNextFrame(16);
    expect(requestAnimationFrameMock.mock.calls.length).toBeGreaterThan(rafBeforeNextFrame);

    fireEvent.mouseMove(canvas, { clientX: 227.6, clientY: 187.3 });
    runNextFrame(32);
    fireEvent.mouseLeave(canvas);

    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    const resizeObserver = FakeResizeObserver.instances.at(-1);
    const clearBeforeResize = context.clearRect.mock.calls.length;
    resizeObserver?.trigger();
    expect(context.clearRect.mock.calls.length).toBeGreaterThan(clearBeforeResize);
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
    resizeObserver?.trigger();

    const intersectionObserver = FakeIntersectionObserver.instances.at(-1);
    intersectionObserver?.trigger([]);
    const cancelBeforePause = cancelAnimationFrameMock.mock.calls.length;
    intersectionObserver?.trigger([{ isIntersecting: false } as IntersectionObserverEntry]);
    expect(cancelAnimationFrameMock.mock.calls.length).toBe(cancelBeforePause + 1);
    const rafBeforeResume = requestAnimationFrameMock.mock.calls.length;
    intersectionObserver?.trigger([{ isIntersecting: true } as IntersectionObserverEntry]);
    expect(requestAnimationFrameMock.mock.calls.length).toBe(rafBeforeResume + 1);

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    const cancelBeforeVisibility = cancelAnimationFrameMock.mock.calls.length;
    fireEvent(document, new Event("visibilitychange"));
    expect(cancelAnimationFrameMock.mock.calls.length).toBe(cancelBeforeVisibility + 1);
    staleFrame?.(48);
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    const rafBeforeVisible = requestAnimationFrameMock.mock.calls.length;
    fireEvent(document, new Event("visibilitychange"));
    expect(requestAnimationFrameMock.mock.calls.length).toBe(rafBeforeVisible + 1);

    const cancelBeforeReducedMotion = cancelAnimationFrameMock.mock.calls.length;
    emitReducedMotion(true);
    expect(cancelAnimationFrameMock.mock.calls.length).toBe(cancelBeforeReducedMotion + 1);

    context.arc.mockClear();
    fireEvent.mouseMove(canvas, { clientX: 227.6, clientY: 187.3 });
    const hoverRadii = context.arc.mock.calls.map(([, , radius]) => radius as number);
    context.arc.mockClear();
    fireEvent.mouseLeave(canvas);
    const restRadii = context.arc.mock.calls.map(([, , radius]) => radius as number);
    expect(hoverRadii.length).toBeGreaterThan(0);
    expect(hoverRadii.reduce((sum, radius) => sum + radius, 0)).toBeGreaterThan(
      restRadii.reduce((sum, radius) => sum + radius, 0),
    );

    const rafBeforeMotionRestored = requestAnimationFrameMock.mock.calls.length;
    emitReducedMotion(false);
    expect(requestAnimationFrameMock.mock.calls.length).toBe(rafBeforeMotionRestored + 1);

    unmount();
    expect(resizeObserver?.disconnect).toHaveBeenCalled();
    expect(intersectionObserver?.disconnect).toHaveBeenCalled();
  });

  it("renders the Aurelius hero with the clipped tonal wash and dark highlight mesh in dark mode", () => {
    const context = createMockContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
      createRect(420, 490),
    );

    const { unmount } = render(
      <ThemeProvider
        settings={{
          ...DEFAULT_APP_SETTINGS,
          general: { ...DEFAULT_APP_SETTINGS.general, theme: "dark" },
        }}
      >
        {() => <AureliusHero active />}
      </ThemeProvider>,
    );
    expect(context.fill).not.toHaveBeenCalledWith("evenodd");
    expect(context.arc).toHaveBeenCalled();
    expect(context.strokeStyle).not.toBe("");
    unmount();
  });

  it("pauses and resumes the cloth hero for visibility and runtime reduced-motion changes", () => {
    const context = createMockContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
      createRect(640, 480),
    );

    const { unmount } = renderWithTheme(<ClothWireframeHero />);
    const staleFrame = runNextFrame(0);
    const cancelBeforeHide = cancelAnimationFrameMock.mock.calls.length;
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    fireEvent(document, new Event("visibilitychange"));
    expect(cancelAnimationFrameMock.mock.calls.length).toBe(cancelBeforeHide + 1);
    staleFrame?.(16);
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    const rafBeforeShow = requestAnimationFrameMock.mock.calls.length;
    fireEvent(document, new Event("visibilitychange"));
    expect(requestAnimationFrameMock.mock.calls.length).toBe(rafBeforeShow + 1);

    const cancelBeforeReducedMotion = cancelAnimationFrameMock.mock.calls.length;
    const clearBeforeReducedMotion = context.clearRect.mock.calls.length;
    emitReducedMotion(true);
    expect(cancelAnimationFrameMock.mock.calls.length).toBe(cancelBeforeReducedMotion + 1);
    expect(context.clearRect.mock.calls.length).toBe(clearBeforeReducedMotion + 1);

    const rafBeforeMotionRestored = requestAnimationFrameMock.mock.calls.length;
    emitReducedMotion(false);
    expect(requestAnimationFrameMock.mock.calls.length).toBe(rafBeforeMotionRestored + 1);
    unmount();
  });

  it("animates the voice wave with resize, intersection, visibility, and reduced-motion lifecycle", () => {
    const context = createMockContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
      createRect(480, 200),
    );

    const { unmount } = renderWithTheme(<VoiceWaveHero active />);
    expect(context.stroke.mock.calls.length).toBeGreaterThanOrEqual(7);
    runNextFrame(0);
    const rafBeforeNextFrame = requestAnimationFrameMock.mock.calls.length;
    runNextFrame(16);
    expect(requestAnimationFrameMock.mock.calls.length).toBeGreaterThan(rafBeforeNextFrame);

    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    const resizeObserver = FakeResizeObserver.instances.at(-1);
    const clearBeforeResize = context.clearRect.mock.calls.length;
    resizeObserver?.trigger();
    expect(context.clearRect.mock.calls.length).toBeGreaterThan(clearBeforeResize);
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
    resizeObserver?.trigger();

    const intersectionObserver = FakeIntersectionObserver.instances.at(-1);
    intersectionObserver?.trigger([]);
    const cancelBeforePause = cancelAnimationFrameMock.mock.calls.length;
    intersectionObserver?.trigger([{ isIntersecting: false } as IntersectionObserverEntry]);
    expect(cancelAnimationFrameMock.mock.calls.length).toBe(cancelBeforePause + 1);
    const rafBeforeResume = requestAnimationFrameMock.mock.calls.length;
    intersectionObserver?.trigger([{ isIntersecting: true } as IntersectionObserverEntry]);
    expect(requestAnimationFrameMock.mock.calls.length).toBe(rafBeforeResume + 1);

    const staleFrame = runNextFrame(32);
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    const cancelBeforeHide = cancelAnimationFrameMock.mock.calls.length;
    fireEvent(document, new Event("visibilitychange"));
    expect(cancelAnimationFrameMock.mock.calls.length).toBe(cancelBeforeHide + 1);
    staleFrame?.(48);
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    const rafBeforeShow = requestAnimationFrameMock.mock.calls.length;
    fireEvent(document, new Event("visibilitychange"));
    expect(requestAnimationFrameMock.mock.calls.length).toBe(rafBeforeShow + 1);

    const cancelBeforeReducedMotion = cancelAnimationFrameMock.mock.calls.length;
    const clearBeforeReducedMotion = context.clearRect.mock.calls.length;
    emitReducedMotion(true);
    expect(cancelAnimationFrameMock.mock.calls.length).toBe(cancelBeforeReducedMotion + 1);
    expect(context.clearRect.mock.calls.length).toBe(clearBeforeReducedMotion + 1);

    const rafBeforeMotionRestored = requestAnimationFrameMock.mock.calls.length;
    emitReducedMotion(false);
    expect(requestAnimationFrameMock.mock.calls.length).toBe(rafBeforeMotionRestored + 1);

    unmount();
    expect(resizeObserver?.disconnect).toHaveBeenCalled();
    expect(intersectionObserver?.disconnect).toHaveBeenCalled();
  });

  it("renders the ink constellation field with pointer proximity and visibility updates", () => {
    const context = createMockContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
      createRect(800, 520),
    );

    const { container, unmount } = renderWithTheme(<InkConstellationField />);
    expect(context.arc).toHaveBeenCalled();
    expect(context.fill).toHaveBeenCalled();

    const first = [...rafCallbacks.entries()][0];
    expect(first).toBeDefined();
    if (first) {
      rafCallbacks.delete(first[0]);
      first[1](0);
    }

    fireEvent.mouseMove(container, { clientX: 250, clientY: 380 });
    fireEvent.mouseMove(container, { clientX: 0, clientY: -1000 });
    fireEvent.mouseLeave(container);
    fireEvent(window, new Event("resize"));
    fireEvent(window, new Event("scroll"));

    const resizeObserver = FakeResizeObserver.instances.at(-1);
    resizeObserver?.trigger();
    const intersectionObserver = FakeIntersectionObserver.instances.at(-1);
    intersectionObserver?.trigger([]);
    intersectionObserver?.trigger([{ isIntersecting: false } as IntersectionObserverEntry]);
    intersectionObserver?.trigger([{ isIntersecting: true } as IntersectionObserverEntry]);

    unmount();
    expect(resizeObserver?.disconnect).toHaveBeenCalled();
    expect(intersectionObserver?.disconnect).toHaveBeenCalled();
  });

  it("redraws the ink constellation field for pointer and scroll updates in reduced motion", () => {
    const context = createMockContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
      createRect(900, 540),
    );
    setReducedMotion(true);

    const { container, unmount } = renderWithTheme(<InkConstellationField />);
    const initialClearCount = context.clearRect.mock.calls.length;
    expect(initialClearCount).toBeGreaterThan(0);
    expect(requestAnimationFrameMock).not.toHaveBeenCalled();

    fireEvent.mouseMove(container, { clientX: 300, clientY: 400 });
    expect(context.clearRect.mock.calls.length).toBeGreaterThan(initialClearCount);
    const afterMove = context.clearRect.mock.calls.length;
    fireEvent.mouseLeave(container);
    expect(context.clearRect.mock.calls.length).toBe(afterMove + 1);
    const afterLeave = context.clearRect.mock.calls.length;
    fireEvent(window, new Event("scroll"));
    expect(context.clearRect.mock.calls.length).toBe(afterLeave + 1);
    const afterScroll = context.clearRect.mock.calls.length;
    fireEvent(window, new Event("resize"));
    expect(context.clearRect.mock.calls.length).toBeGreaterThan(afterScroll);
    unmount();
  });
});
