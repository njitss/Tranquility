// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceOrb, type VoiceOrbPaletteName } from "../src/index.js";

function installMockCanvas2d() {
  const frames: Array<{ width: number; height: number; data: Uint8ClampedArray }> = [];
  const putImageData = vi.fn((imageData: ImageData) => {
    frames.push({
      width: imageData.width,
      height: imageData.height,
      data: new Uint8ClampedArray(imageData.data),
    });
  });

  const createImageData = vi.fn(
    (width: number, height: number) =>
      ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      }) as ImageData,
  );
  const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((
    contextId: string,
  ) => {
    if (contextId !== "2d") {
      return null;
    }
    return {
      createImageData,
      putImageData,
    } as unknown as CanvasRenderingContext2D;
  }) as unknown as HTMLCanvasElement["getContext"]);

  return { frames, putImageData, createImageData, getContextSpy };
}

function mockReducedMotion(matches: boolean) {
  const spy = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)" ? matches : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  return spy;
}

describe("@tranquility/design-system VoiceOrb", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders canvas with supported backing resolutions and survives missing 2d context", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const { rerender } = render(
      <VoiceOrb palette="sage" seed={1.7} resolution={96} aria-label="Sage orb" />,
    );

    const canvas = screen.getByLabelText("Sage orb");
    expect(canvas.tagName).toBe("CANVAS");
    expect(canvas).toHaveAttribute("width", "96");
    expect(canvas).toHaveAttribute("height", "96");
    expect(canvas).toHaveAttribute("data-voice-orb", "sage");
    expect(canvas).toHaveAttribute("data-seed", "1.7");

    rerender(<VoiceOrb palette="plum" seed={3.1} resolution={240} aria-label="Sage orb" />);
    expect(canvas).toHaveAttribute("width", "240");
    expect(canvas).toHaveAttribute("height", "240");
    expect(canvas).toHaveAttribute("data-voice-orb", "plum");
    expect(canvas).toHaveAttribute("data-seed", "3.1");
  });

  it("renders deterministic spherical volumetric ImageData for all 5 palettes and seeds", () => {
    mockReducedMotion(true);
    const { frames } = installMockCanvas2d();

    const { rerender } = render(
      <VoiceOrb palette="sage" seed={1.7} resolution={96} aria-label="Orb" />,
    );
    expect(frames).toHaveLength(1);
    const frameAt = (index: number) => {
      const frame = frames[index];
      if (!frame) {
        throw new Error(`Missing frame at index ${index}`);
      }
      return frame;
    };
    const sageA = frameAt(0);
    // Corner pixel is outside d > 1.28 so remains transparent
    expect(sageA.data[3]).toBe(0);
    // Center pixel at (48, 48) is luminous
    const centerIdx = (48 * 96 + 48) * 4;
    expect(sageA.data[centerIdx + 3]).toBeGreaterThan(150);

    // Different seed changes pixel output
    rerender(<VoiceOrb palette="sage" seed={8.9} resolution={96} aria-label="Orb" />);
    expect(frameAt(1).data).not.toEqual(sageA.data);

    // Same palette & seed reproduces identical pixel buffer
    cleanup();
    render(<VoiceOrb palette="sage" seed={1.7} resolution={96} aria-label="Orb" />);
    expect(frameAt(2).data).toEqual(sageA.data);

    // Every canonical palette renders distinct color output
    const palettes: VoiceOrbPaletteName[] = ["sage", "slate", "terra", "plum", "eucalyptus"];
    const paletteSamples: Uint8ClampedArray[] = [];
    for (const palette of palettes) {
      cleanup();
      const before = frames.length;
      render(<VoiceOrb palette={palette} seed={1.7} resolution={96} aria-label="Orb" />);
      expect(frames.length).toBe(before + 1);
      paletteSamples.push(frameAt(before).data);
    }
    for (let i = 0; i < paletteSamples.length; i++) {
      for (let j = i + 1; j < paletteSamples.length; j++) {
        expect(paletteSamples[i]).not.toEqual(paletteSamples[j]);
      }
    }
  });

  it("throttles requestAnimationFrame to >= 45ms and stops on unmount", () => {
    mockReducedMotion(false);
    const { putImageData } = installMockCanvas2d();

    const rafCallbacks: FrameRequestCallback[] = [];
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        rafCallbacks.push(cb);
        return rafCallbacks.length;
      });
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const { unmount } = render(
      <VoiceOrb palette="eucalyptus" seed={2.4} resolution={128} aria-label="Animated orb" />,
    );

    // Static time = 0 frame rendered immediately on mount
    expect(putImageData).toHaveBeenCalledTimes(1);
    expect(rafSpy).toHaveBeenCalledTimes(1);

    // 16ms < 45ms -> skipped
    rafCallbacks.shift()?.(16);
    expect(putImageData).toHaveBeenCalledTimes(1);
    expect(rafSpy).toHaveBeenCalledTimes(2);

    // 45ms >= 45ms -> rendered
    rafCallbacks.shift()?.(45);
    expect(putImageData).toHaveBeenCalledTimes(2);

    // 80ms -> only 35ms since 45ms -> skipped
    rafCallbacks.shift()?.(80);
    expect(putImageData).toHaveBeenCalledTimes(2);

    // 90ms -> 45ms since 45ms -> rendered
    rafCallbacks.shift()?.(90);
    expect(putImageData).toHaveBeenCalledTimes(3);

    unmount();
    expect(cancelSpy).toHaveBeenCalled();
  });

  it("renders only the static time = 0 frame when prefers-reduced-motion: reduce matches", () => {
    mockReducedMotion(true);
    const { putImageData } = installMockCanvas2d();
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");

    render(
      <VoiceOrb palette="terra" seed={8.9} resolution={128} aria-label="Reduced motion orb" />,
    );

    expect(putImageData).toHaveBeenCalledTimes(1);
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it("reuses a single ImageData buffer and anchors animation time to the first rAF timestamp", () => {
    mockReducedMotion(false);
    const { frames, createImageData, putImageData } = installMockCanvas2d();

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    render(<VoiceOrb palette="sage" seed={1.7} resolution={96} aria-label="Smooth orb" />);

    expect(createImageData).toHaveBeenCalledTimes(1);
    expect(putImageData).toHaveBeenCalledTimes(1);

    // First rAF arrives long after page load (e.g. 50s): frame 2 starts smoothly at time = 0
    rafCallbacks.shift()?.(50_000);
    expect(putImageData).toHaveBeenCalledTimes(2);
    expect(createImageData).toHaveBeenCalledTimes(1);
    expect(frames[1]?.data).toEqual(frames[0]?.data);

    // Subsequent frame advances relative to startTime (50_000)
    rafCallbacks.shift()?.(55_000);
    expect(putImageData).toHaveBeenCalledTimes(3);
    expect(createImageData).toHaveBeenCalledTimes(1);
    expect(frames[2]?.data).not.toEqual(frames[0]?.data);
  });
});
