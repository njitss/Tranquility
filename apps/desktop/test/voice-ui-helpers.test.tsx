// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Mic } from "@tranquility/design-system";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LanguageFlag,
  VoiceCollapsibleCard,
  WaveformBars,
  formatDurationClock,
  getLanguageLabel,
} from "../src/renderer/src/views/voice-design/VoiceUiHelpers.js";

describe("Voice UI helpers", () => {
  afterEach(() => {
    cleanup();
  });

  it("normalizes language labels and durations across regions, fallback codes, and edge values", () => {
    expect(getLanguageLabel("en-US")).toBe("English");
    expect(getLanguageLabel(" DE ")).toBe("German");
    expect(getLanguageLabel("xx-YY")).toBe("XX-YY");
    expect(formatDurationClock(0)).toBe("00:00");
    expect(formatDurationClock(-5)).toBe("00:00");
    expect(formatDurationClock(Number.NaN)).toBe("00:00");
    expect(formatDurationClock(65.6)).toBe("01:06");
    expect(formatDurationClock(3661)).toBe("61:01");
  });

  it("renders a distinct decorative flag for every supported language and a globe fallback for unknown languages", () => {
    const flagMarkup = new Set<string>();
    for (const language of ["en", "de", "fr", "es", "it", "pt", "zh", "ja", "ko", "ru"]) {
      const { container, unmount } = render(<LanguageFlag language={language} />);
      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(svg?.querySelector("rect, path, circle")).not.toBeNull();
      flagMarkup.add(container.innerHTML);
      unmount();
    }
    expect(flagMarkup.size).toBe(10);

    const { container } = render(<LanguageFlag language="xx" />);
    const fallback = container.querySelector("[aria-hidden='true']");
    expect(fallback).not.toBeNull();
    expect(flagMarkup.has(container.innerHTML)).toBe(false);
  });

  it("renders decorative waveform variants with the requested bar count and state", () => {
    const { container, rerender } = render(<WaveformBars count={9} playing muted />);
    const strip = container.firstElementChild;
    expect(strip).toHaveAttribute("aria-hidden", "true");
    expect(strip?.querySelectorAll("span")).toHaveLength(9);

    rerender(<WaveformBars count={12} playing={false} muted={false} />);
    const idleStrip = container.firstElementChild;
    expect(idleStrip?.querySelectorAll("span")).toHaveLength(12);
    const idleClass = idleStrip?.getAttribute("class");

    rerender(<WaveformBars count={12} playing muted={false} />);
    expect(container.firstElementChild?.getAttribute("class")).not.toBe(idleClass);

    rerender(<WaveformBars count={12} playing={false} muted />);
    expect(container.firstElementChild?.getAttribute("class")).not.toBe(idleClass);
  });

  it("toggles a disclosure card and hides its panel when closed", () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <VoiceCollapsibleCard
        title="Clone from Audio"
        icon={Mic}
        open={false}
        onOpenChange={onOpenChange}
      >
        <p>Panel content</p>
      </VoiceCollapsibleCard>,
    );
    const trigger = screen.getByRole("button", { name: "Clone from Audio" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Panel content").closest("[hidden]")).not.toBeNull();
    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenCalledWith(true);

    rerender(
      <VoiceCollapsibleCard
        title="Clone from Audio"
        icon={Mic}
        open={true}
        onOpenChange={onOpenChange}
      >
        <p>Panel content</p>
      </VoiceCollapsibleCard>,
    );
    expect(screen.getByRole("button", { name: "Clone from Audio" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("Panel content").closest("[hidden]")).toBeNull();
  });
});
