// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type ReadAloudSleepTimerSnapshot,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TextSelectionPopover } from "../src/renderer/src/components/TextSelectionPopover.js";
import {
  READ_ALOUD_SPEEDS,
  ReadAloudFab,
} from "../src/renderer/src/views/reading-room/ReadAloudFab.js";
import { UNSUPPORTED_LANGUAGE_MESSAGE } from "../src/renderer/src/views/reading-room/read-aloud-controller.js";

describe("ReadAloudFab", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("exposes the six Stitch speed presets and cycles through them", () => {
    expect(READ_ALOUD_SPEEDS).toEqual([0.75, 1.0, 1.25, 1.5, 2.0, 2.5]);
  });

  it("renders Idle, Loading, Playing, and Paused states and invokes Prev, Play/Pause, Next, Stop, and Speed controls", () => {
    const onPlay = vi.fn();
    const onPause = vi.fn();
    const onStop = vi.fn();
    const onPrev = vi.fn();
    const onNext = vi.fn();
    const onPrevParagraph = vi.fn();
    const onNextParagraph = vi.fn();
    const onSpeedChange = vi.fn();

    const { rerender } = render(
      <ReadAloudFab
        status="idle"
        autoFollow={true}
        speed={1.0}
        errorMessage={null}
        isUnsupportedLanguage={false}
        onPlay={onPlay}
        onPause={onPause}
        onStop={onStop}
        onPrev={onPrev}
        onNext={onNext}
        onPrevParagraph={onPrevParagraph}
        onNextParagraph={onNextParagraph}
        onSpeedChange={onSpeedChange}
        onReturnToAudio={vi.fn()}
        onOpenSettings={vi.fn()}
        onDismissError={vi.fn()}
        narrationSettingsOpen={false}
        onOpenNarrationSettings={vi.fn()}
      />,
    );

    const region = screen.getByRole("region", { name: /Read-Aloud playback controls/i });
    expect(region).toBeInTheDocument();
    expect(region).toHaveClass("tq-fab-pill", "tq-glass", "rounded-pill");
    expect(region.querySelector(".tq-fab-rest-icon")).toHaveAttribute("aria-hidden", "true");
    expect(region.querySelector(".tq-fab-expanded-bar")).toContainElement(
      screen.getByRole("button", { name: /Play Read-Aloud/i }),
    );
    const expandedButtons = Array.from(region.querySelectorAll(".tq-fab-expanded-bar button"));
    expect(
      expandedButtons.map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual([
      "Previous paragraph",
      "Previous sentence",
      "Play Read-Aloud",
      "Next sentence",
      "Next paragraph",
      "Stop Read-Aloud",
      "Read-Aloud playback speed",
      "Narration settings",
    ]);
    expect(screen.getByRole("button", { name: "Previous paragraph" })).toHaveAttribute(
      "title",
      "Previous paragraph",
    );
    expect(screen.getByRole("button", { name: "Next paragraph" })).toHaveAttribute(
      "title",
      "Next paragraph",
    );
    expect(screen.getByRole("button", { name: "Previous sentence" })).toHaveAttribute(
      "title",
      "Previous sentence",
    );
    expect(screen.getByRole("button", { name: "Next sentence" })).toHaveAttribute(
      "title",
      "Next sentence",
    );
    expect(screen.getByRole("button", { name: "Previous paragraph" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next paragraph" })).toBeDisabled();
    const fabRoot = screen.getByTestId("read-aloud-fab");
    expect(region).not.toHaveAttribute("data-expanded");
    fireEvent.mouseEnter(fabRoot);
    expect(region).toHaveAttribute("data-expanded", "true");
    fireEvent.mouseLeave(fabRoot);
    expect(region).not.toHaveAttribute("data-expanded");

    fireEvent.click(screen.getByRole("button", { name: /Play Read-Aloud/i }));
    expect(onPlay).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Previous sentence/i }));
    expect(onPrev).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Next sentence/i }));
    expect(onNext).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Stop Read-Aloud/i }));
    expect(onStop).toHaveBeenCalledTimes(1);

    const speedBtn = screen.getByRole("button", { name: /Read-Aloud playback speed/i });
    expect(speedBtn).toHaveTextContent("1.0×");
    fireEvent.click(speedBtn);
    expect(onSpeedChange).toHaveBeenCalledWith(1.25);

    // Loading state shows loading label and disables play/pause click
    rerender(
      <ReadAloudFab
        status="loading"
        autoFollow={true}
        speed={1.25}
        errorMessage={null}
        isUnsupportedLanguage={false}
        onPlay={onPlay}
        onPause={onPause}
        onStop={onStop}
        onPrev={onPrev}
        onNext={onNext}
        onPrevParagraph={onPrevParagraph}
        onNextParagraph={onNextParagraph}
        onSpeedChange={onSpeedChange}
        onReturnToAudio={vi.fn()}
        onOpenSettings={vi.fn()}
        onDismissError={vi.fn()}
        narrationSettingsOpen={false}
        onOpenNarrationSettings={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /Loading Read-Aloud/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Previous paragraph" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next paragraph" })).toBeDisabled();

    // Playing state toggles Pause and enables Paragraph navigation.
    rerender(
      <ReadAloudFab
        status="playing"
        autoFollow={true}
        speed={2.0}
        errorMessage={null}
        isUnsupportedLanguage={false}
        onPlay={onPlay}
        onPause={onPause}
        onStop={onStop}
        onPrev={onPrev}
        onNext={onNext}
        onPrevParagraph={onPrevParagraph}
        onNextParagraph={onNextParagraph}
        onSpeedChange={onSpeedChange}
        onReturnToAudio={vi.fn()}
        onOpenSettings={vi.fn()}
        onDismissError={vi.fn()}
        narrationSettingsOpen={false}
        onOpenNarrationSettings={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Pause Read-Aloud/i }));
    expect(onPause).toHaveBeenCalledTimes(1);

    const prevParagraph = screen.getByRole("button", { name: "Previous paragraph" });
    const nextParagraph = screen.getByRole("button", { name: "Next paragraph" });
    expect(prevParagraph).toBeEnabled();
    expect(nextParagraph).toBeEnabled();
    fireEvent.click(prevParagraph);
    expect(onPrevParagraph).toHaveBeenCalledTimes(1);
    fireEvent.click(nextParagraph);
    expect(onNextParagraph).toHaveBeenCalledTimes(1);

    // Speed cycles from 2.0× to 2.5×, then wraps back to 0.75×.
    const playingSpeedBtn = screen.getByRole("button", { name: /Read-Aloud playback speed/i });
    fireEvent.click(playingSpeedBtn);
    expect(onSpeedChange).toHaveBeenLastCalledWith(2.5);
    rerender(
      <ReadAloudFab
        status="playing"
        autoFollow={true}
        speed={2.5}
        errorMessage={null}
        isUnsupportedLanguage={false}
        onPlay={onPlay}
        onPause={onPause}
        onStop={onStop}
        onPrev={onPrev}
        onNext={onNext}
        onPrevParagraph={onPrevParagraph}
        onNextParagraph={onNextParagraph}
        onSpeedChange={onSpeedChange}
        onReturnToAudio={vi.fn()}
        onOpenSettings={vi.fn()}
        onDismissError={vi.fn()}
        narrationSettingsOpen={false}
        onOpenNarrationSettings={vi.fn()}
      />,
    );
    const wrappedSpeedBtn = screen.getByRole("button", { name: /Read-Aloud playback speed/i });
    expect(wrappedSpeedBtn).toHaveTextContent("2.5×");
    fireEvent.click(wrappedSpeedBtn);
    expect(onSpeedChange).toHaveBeenLastCalledWith(READ_ALOUD_SPEEDS[0]);
  });

  it("dims after inactivity and restores full opacity on hover or focus", () => {
    vi.useFakeTimers();
    render(
      <ReadAloudFab
        status="playing"
        autoFollow={true}
        speed={1.0}
        errorMessage={null}
        isUnsupportedLanguage={false}
        inactivityDimMs={3000}
        onPlay={vi.fn()}
        onPause={vi.fn()}
        onStop={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onPrevParagraph={vi.fn()}
        onNextParagraph={vi.fn()}
        onSpeedChange={vi.fn()}
        onReturnToAudio={vi.fn()}
        onOpenSettings={vi.fn()}
        onDismissError={vi.fn()}
        narrationSettingsOpen={false}
        onOpenNarrationSettings={vi.fn()}
      />,
    );

    const root = screen.getByTestId("read-aloud-fab");
    expect(root).toHaveAttribute("data-dimmed", "false");

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(root).toHaveAttribute("data-dimmed", "true");

    fireEvent.mouseEnter(root);
    expect(root).toHaveAttribute("data-dimmed", "false");

    fireEvent.mouseLeave(root);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(root).toHaveAttribute("data-dimmed", "true");

    fireEvent.focus(screen.getByRole("button", { name: /Pause Read-Aloud/i }));
    expect(root).toHaveAttribute("data-dimmed", "false");
  });

  it("shows Return to audio when detached, and shows 422 unsupported_language toast with Open Settings button", () => {
    const onReturnToAudio = vi.fn();
    const onOpenSettings = vi.fn();
    const onDismissError = vi.fn();

    const { rerender } = render(
      <ReadAloudFab
        status="playing"
        autoFollow={false}
        speed={1.0}
        errorMessage={null}
        isUnsupportedLanguage={false}
        onPlay={vi.fn()}
        onPause={vi.fn()}
        onStop={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onPrevParagraph={vi.fn()}
        onNextParagraph={vi.fn()}
        onSpeedChange={vi.fn()}
        onReturnToAudio={onReturnToAudio}
        onOpenSettings={onOpenSettings}
        onDismissError={onDismissError}
        narrationSettingsOpen={false}
        onOpenNarrationSettings={vi.fn()}
      />,
    );

    const returnBtn = screen.getByRole("button", { name: /Return to audio/i });
    fireEvent.click(returnBtn);
    expect(onReturnToAudio).toHaveBeenCalledTimes(1);

    rerender(
      <ReadAloudFab
        status="error"
        autoFollow={true}
        speed={1.0}
        errorMessage={UNSUPPORTED_LANGUAGE_MESSAGE}
        isUnsupportedLanguage={true}
        onPlay={vi.fn()}
        onPause={vi.fn()}
        onStop={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onPrevParagraph={vi.fn()}
        onNextParagraph={vi.fn()}
        onSpeedChange={vi.fn()}
        onReturnToAudio={onReturnToAudio}
        onOpenSettings={onOpenSettings}
        onDismissError={onDismissError}
        narrationSettingsOpen={false}
        onOpenNarrationSettings={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Previous paragraph" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next paragraph" })).toBeDisabled();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(UNSUPPORTED_LANGUAGE_MESSAGE);
    fireEvent.click(screen.getByRole("button", { name: /Open Settings/i }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Dismiss Read-Aloud error/i }));
    expect(onDismissError).toHaveBeenCalledTimes(1);
  });

  it("renders Start dictation from here inside TextSelectionPopover when handler is provided", () => {
    const onReadAloudFromHere = vi.fn();
    render(
      <TextSelectionPopover
        open={true}
        onOpenChange={vi.fn()}
        passageQuote="It was a quiet morning."
        highlight={null}
        note={null}
        onSelectColor={vi.fn()}
        onSaveNote={vi.fn()}
        onRemoveHighlight={vi.fn()}
        onReadAloudFromHere={onReadAloudFromHere}
      />,
    );

    const readAloudButton = screen.getByRole("button", { name: /^Start dictation from here$/i });
    expect(readAloudButton).toHaveTextContent("");
    fireEvent.mouseEnter(readAloudButton);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Start dictation from here");
    fireEvent.mouseLeave(readAloudButton);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    const copyButton = screen.getByRole("button", { name: /Copy passage/i });
    expect(copyButton).toHaveTextContent("");
    fireEvent.click(readAloudButton);
    expect(onReadAloudFromHere).toHaveBeenCalledTimes(1);
  });

  it("adds the 3-dot Narration settings trigger after the speed button with dialog ARIA and stays expanded while open", () => {
    const onOpenNarrationSettings = vi.fn();
    const { rerender } = render(
      <ReadAloudFab
        status="playing"
        autoFollow={true}
        speed={1.0}
        errorMessage={null}
        isUnsupportedLanguage={false}
        onPlay={vi.fn()}
        onPause={vi.fn()}
        onStop={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onPrevParagraph={vi.fn()}
        onNextParagraph={vi.fn()}
        onSpeedChange={vi.fn()}
        onReturnToAudio={vi.fn()}
        onOpenSettings={vi.fn()}
        onDismissError={vi.fn()}
        narrationSettingsOpen={false}
        onOpenNarrationSettings={onOpenNarrationSettings}
      />,
    );

    const speedButton = screen.getByRole("button", { name: /Read-Aloud playback speed/i });
    const trigger = screen.getByRole("button", { name: "Narration settings" });
    expect(trigger).toHaveAttribute("title", "Narration settings");
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(
      speedButton.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(trigger);
    expect(onOpenNarrationSettings).toHaveBeenCalledTimes(1);

    rerender(
      <ReadAloudFab
        status="playing"
        autoFollow={true}
        speed={1.0}
        errorMessage={null}
        isUnsupportedLanguage={false}
        onPlay={vi.fn()}
        onPause={vi.fn()}
        onStop={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onPrevParagraph={vi.fn()}
        onNextParagraph={vi.fn()}
        onSpeedChange={vi.fn()}
        onReturnToAudio={vi.fn()}
        onOpenSettings={vi.fn()}
        onDismissError={vi.fn()}
        narrationSettingsOpen={true}
        onOpenNarrationSettings={onOpenNarrationSettings}
      />,
    );
    expect(screen.getByRole("button", { name: "Narration settings" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("region", { name: /Read-Aloud playback controls/i })).toHaveAttribute(
      "data-expanded",
      "true",
    );
  });

  it("hides the sleep timer clock when Off, shows a compact active readout when armed, and keeps consistent non-shrinking FAB spacing", () => {
    const onOpenNarrationSettings = vi.fn();
    const onOpenSleepTimer = vi.fn();
    const baseProps = {
      status: "playing" as const,
      autoFollow: true,
      speed: 1.25,
      errorMessage: null,
      isUnsupportedLanguage: false,
      onPlay: vi.fn(),
      onPause: vi.fn(),
      onStop: vi.fn(),
      onPrev: vi.fn(),
      onNext: vi.fn(),
      onPrevParagraph: vi.fn(),
      onNextParagraph: vi.fn(),
      onSpeedChange: vi.fn(),
      onReturnToAudio: vi.fn(),
      onOpenSettings: vi.fn(),
      onDismissError: vi.fn(),
      narrationSettingsOpen: false,
      onOpenNarrationSettings,
      onOpenSleepTimer,
    };
    const armedMinute: ReadAloudSleepTimerSnapshot = {
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      mode: "15m",
      remainingMs: 14 * 60 * 1000 + 52 * 1000,
      ownerBookId: "book-1",
      ownerSessionId: "sess-1",
      playback: "speaking",
      available: true,
      lastChange: "armed",
    };
    const { rerender } = render(
      <ReadAloudFab {...baseProps} sleepTimer={DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT} />,
    );

    const region = screen.getByRole("region", { name: /Read-Aloud playback controls/i });
    expect(region.style.getPropertyValue("--tq-fab-open-width")).toBe(
      "var(--tq-fab-open-width-wide)",
    );
    const expandedBar = region.querySelector(".tq-fab-expanded-bar");
    expect(expandedBar).not.toBeNull();
    expect(expandedBar).toHaveClass("gap-1");
    for (const button of Array.from(expandedBar?.querySelectorAll("button") ?? [])) {
      expect(button).toHaveClass("shrink-0");
    }
    const speedButton = screen.getByRole("button", { name: /Read-Aloud playback speed/i });
    expect(speedButton).toHaveClass("px-2", "py-1", "text-mono-sm");
    expect(screen.queryByRole("button", { name: /Sleep timer/i })).not.toBeInTheDocument();
    expect(
      Array.from(expandedBar?.querySelectorAll("button") ?? []).map(
        (button) => button.getAttribute("aria-label") ?? button.textContent,
      ),
    ).toEqual([
      "Previous paragraph",
      "Previous sentence",
      "Pause Read-Aloud",
      "Next sentence",
      "Next paragraph",
      "Stop Read-Aloud",
      "Read-Aloud playback speed",
      "Narration settings",
    ]);

    rerender(<ReadAloudFab {...baseProps} sleepTimer={armedMinute} />);
    expect(
      screen
        .getByRole("region", { name: /Read-Aloud playback controls/i })
        .style.getPropertyValue("--tq-fab-open-width"),
    ).toBe("var(--tq-fab-open-width-widest)");
    const timerButton = screen.getByRole("button", {
      name: "Sleep timer: 14:52 remaining",
    });
    expect(timerButton).toHaveAttribute("title", "Sleep timer: 14:52 remaining");
    expect(timerButton).toHaveTextContent("14:52");
    expect(timerButton).toHaveAttribute("aria-haspopup", "dialog");
    expect(timerButton).toHaveAttribute("aria-expanded", "false");
    expect(timerButton).toHaveClass("shrink-0");
    expect(timerButton.querySelector("svg")).toBeInTheDocument();
    const narrationButton = screen.getByRole("button", { name: "Narration settings" });
    expect(
      speedButton.compareDocumentPosition(timerButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      timerButton.compareDocumentPosition(narrationButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(timerButton);
    expect(onOpenSleepTimer).toHaveBeenCalledTimes(1);

    rerender(<ReadAloudFab {...baseProps} sleepTimer={armedMinute} narrationSettingsOpen />);
    expect(screen.getByRole("button", { name: "Sleep timer: 14:52 remaining" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    rerender(
      <ReadAloudFab
        {...baseProps}
        sleepTimer={{
          ...armedMinute,
          mode: "end-of-chapter",
          remainingMs: null,
          endOfChapter: { chapterKey: "ch-2", isFinalChapter: false },
        }}
      />,
    );
    expect(
      screen
        .getByRole("region", { name: /Read-Aloud playback controls/i })
        .style.getPropertyValue("--tq-fab-open-width"),
    ).toBe("var(--tq-fab-open-width-wider)");
    const chapterTimer = screen.getByRole("button", {
      name: "Sleep timer: stops at the end of this chapter",
    });
    expect(chapterTimer).toHaveAttribute("title", "Sleep timer: stops at the end of this chapter");
    expect(chapterTimer).toHaveTextContent("");
    expect(chapterTimer.querySelector("svg")).toBeInTheDocument();
    fireEvent.click(chapterTimer);
    expect(onOpenSleepTimer).toHaveBeenCalledTimes(2);
  });

  it("changes Play to Resume Read-Aloud with resume tooltip when a saved spoken place exists and reverts when cleared", () => {
    const onPlay = vi.fn();
    const baseProps = {
      autoFollow: true,
      speed: 1.0,
      errorMessage: null,
      isUnsupportedLanguage: false,
      onPlay,
      onPause: vi.fn(),
      onStop: vi.fn(),
      onPrev: vi.fn(),
      onNext: vi.fn(),
      onPrevParagraph: vi.fn(),
      onNextParagraph: vi.fn(),
      onSpeedChange: vi.fn(),
      onReturnToAudio: vi.fn(),
      onOpenSettings: vi.fn(),
      onDismissError: vi.fn(),
      narrationSettingsOpen: false,
      onOpenNarrationSettings: vi.fn(),
    };
    const { rerender } = render(
      <ReadAloudFab status="idle" {...baseProps} hasSpokenPlace={true} />,
    );
    const resumeButton = screen.getByRole("button", { name: "Resume Read-Aloud" });
    expect(resumeButton).toHaveAttribute("title", "Resume from last spoken sentence");
    fireEvent.click(resumeButton);
    expect(onPlay).toHaveBeenCalledTimes(1);

    rerender(<ReadAloudFab status="idle" {...baseProps} hasSpokenPlace={false} />);
    const playButton = screen.getByRole("button", { name: "Play Read-Aloud" });
    expect(playButton).toHaveAttribute("title", "Play Read-Aloud");
    expect(screen.queryByRole("button", { name: "Resume Read-Aloud" })).not.toBeInTheDocument();

    rerender(<ReadAloudFab status="playing" {...baseProps} hasSpokenPlace={true} />);
    expect(screen.getByRole("button", { name: "Pause Read-Aloud" })).toBeInTheDocument();
  });

  it("opens the color palette from focused Annotate and supports arrow-key navigation", () => {
    render(
      <TextSelectionPopover
        open={true}
        onOpenChange={vi.fn()}
        passageQuote="It was a quiet morning."
        highlight={null}
        note={null}
        onSelectColor={vi.fn()}
        onSaveNote={vi.fn()}
        onRemoveHighlight={vi.fn()}
      />,
    );

    const annotateButton = screen.getByRole("button", { name: /^Annotate with .* highlight$/i });
    fireEvent.focus(annotateButton);
    const palette = screen.getByRole("group", { name: "Highlight colors" });
    fireEvent.keyDown(annotateButton, { key: "ArrowDown" });
    const firstSwatch = within(palette).getByRole("button", { name: /Seafoam Teal/i });
    expect(firstSwatch).toHaveFocus();
    fireEvent.keyDown(firstSwatch, { key: "ArrowRight" });
    const secondSwatch = within(palette).getByRole("button", { name: /Cerulean/i });
    expect(secondSwatch).toHaveFocus();
    fireEvent.keyDown(secondSwatch, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Highlight colors" })).not.toBeInTheDocument();
    expect(annotateButton).toHaveFocus();
  });
});
