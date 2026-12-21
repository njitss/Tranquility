// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type DesktopAppState,
  type ReadAloudSleepTimerSnapshot,
} from "@tranquility/shared";
import { forwardRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { installTestBridge } from "./helpers/bridge-factory.js";

import { controllerMocks } from "./helpers/read-aloud-controller-mock.js";
import { createBridgeMock, makeEpubRepository } from "./helpers/reading-room-narration-fixtures.js";

vi.mock("../src/renderer/src/views/reading-room/read-aloud-controller.js", async () => {
  const { MockReadingRoomReadAloudController } = await import(
    "./helpers/read-aloud-controller-mock.js"
  );
  return {
    ReadingRoomReadAloudController: MockReadingRoomReadAloudController,
    UNSUPPORTED_LANGUAGE_MESSAGE: "unsupported",
  };
});

vi.mock("../src/renderer/src/views/reading-room/FoliateReaderCanvas.js", () => ({
  FoliateReaderCanvas: forwardRef(function MockFoliateReaderCanvas() {
    return <div data-testid="mock-foliate-reader">Stable reading column</div>;
  }),
}));

describe("Reading Room Narration sleep timer", () => {
  afterEach(() => {
    controllerMocks.instances.length = 0;
  });

  it("renders broadcast sleep timer state, hides the clock when Off, opens the in-room Narration modal from the active clock, and forwards active chapter/boundary signals", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const armed: ReadAloudSleepTimerSnapshot = {
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      mode: "15m",
      remainingMs: 14 * 60 * 1000 + 52 * 1000,
      ownerBookId: epubBook.id,
      ownerSessionId: "sess-1",
      playback: "speaking",
      available: true,
      lastChange: "armed",
    };
    let stateListener: ((state: DesktopAppState) => void) | null = null;
    const reportReadAloudActiveChapter = vi.fn(async () => {});
    const reportReadAloudChapterBoundary = vi.fn(async () => ({ stopRequested: true }));
    const { bridge, desktopState, openSettings } = createBridgeMock({
      reportReadAloudActiveChapter,
      reportReadAloudChapterBoundary,
      onStateChanged: vi.fn((listener) => {
        stateListener = listener;
        return () => {};
      }),
    });
    installTestBridge(bridge);

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const controller = controllerMocks.instances.at(-1);
    if (!controller) {
      throw new Error("Expected read-aloud controller");
    }
    expect(controller.options.onActiveChapter).toBeTypeOf("function");
    expect(controller.options.onChapterBoundary).toBeTypeOf("function");
    const activeSignal = {
      chapterKey: "ch-1",
      sectionIndex: 0,
      isFinalChapter: false,
    };
    controller.options.onActiveChapter?.(activeSignal);
    expect(reportReadAloudActiveChapter).toHaveBeenCalledWith(activeSignal);
    await expect(
      controller.options.onChapterBoundary?.({
        chapterKey: "ch-1",
        sectionIndex: 0,
        isBookEnd: false,
      }),
    ).resolves.toEqual({ stopRequested: true });
    expect(reportReadAloudChapterBoundary).toHaveBeenCalledWith({
      chapterKey: "ch-1",
      sectionIndex: 0,
      isBookEnd: false,
    });

    act(() => {
      controller.options.onChange({
        status: "playing",
        autoFollow: true,
        errorMessage: null,
        isUnsupportedLanguage: false,
        activeCfi: null,
        resumeCfi: null,
      });
    });
    const fab = await screen.findByTestId("read-aloud-fab");
    expect(within(fab).queryByRole("button", { name: /Sleep timer/i })).not.toBeInTheDocument();

    const next = structuredClone(desktopState);
    next.readAloudTimer = armed;
    act(() => {
      stateListener?.(next);
    });
    const timerButton = await within(fab).findByRole("button", {
      name: "Sleep timer: 14:52 remaining",
    });
    expect(timerButton).toHaveTextContent("14:52");
    fireEvent.click(timerButton);
    const dialog = await screen.findByRole("dialog", { name: "Narration" });
    const section = within(dialog).getByTestId("narration-sleep-timer-section");
    expect(within(section).getByRole("timer")).toHaveTextContent("Stops in 14:52.");
    expect(openSettings).not.toHaveBeenCalled();
  });

  it("renders the always-visible Sleep timer section in the Narration modal and dispatches selections through the bridge", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const offAvailable: ReadAloudSleepTimerSnapshot = {
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      mode: "off",
      ownerBookId: epubBook.id,
      ownerSessionId: "sess-1",
      playback: "speaking",
      available: true,
    };
    const setReadAloudSleepTimer = vi.fn(async (request: { mode: string }) => ({
      ...offAvailable,
      mode: request.mode as ReadAloudSleepTimerSnapshot["mode"],
      remainingMs:
        request.mode === "15m"
          ? 15 * 60 * 1000
          : request.mode === "30m"
            ? 30 * 60 * 1000
            : request.mode === "45m"
              ? 45 * 60 * 1000
              : request.mode === "60m"
                ? 60 * 60 * 1000
                : null,
      endOfChapter:
        request.mode === "end-of-chapter" ? { chapterKey: "ch-1", isFinalChapter: false } : null,
      lastChange: request.mode === "off" ? "cancelled" : "changed",
    }));
    const { bridge, desktopState } = createBridgeMock({ setReadAloudSleepTimer });
    desktopState.readAloudTimer = offAvailable;
    installTestBridge(bridge);

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const fab = await screen.findByTestId("read-aloud-fab");
    expect(within(fab).queryByRole("button", { name: /Sleep timer/i })).not.toBeInTheDocument();
    fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Narration" });
    const section = within(dialog).getByTestId("narration-sleep-timer-section");
    expect(within(section).getByText("Sleep timer")).toBeInTheDocument();
    const offButton = within(section).getByRole("button", { name: "Off" });
    await waitFor(() => expect(offButton).toBeEnabled());
    expect(offButton).toHaveAttribute("aria-pressed", "true");
    expect(within(section).queryByRole("timer")).not.toBeInTheDocument();

    const fifteenMinutes = within(section).getByRole("button", { name: "15m — 15 minutes" });
    fireEvent.click(fifteenMinutes);
    expect(setReadAloudSleepTimer).toHaveBeenCalledWith({ mode: "15m" });
    await waitFor(() =>
      expect(within(section).getByRole("timer")).toHaveTextContent("Stops in 15:00."),
    );
    expect(fifteenMinutes).toHaveAttribute("aria-pressed", "true");
    expect(within(fab).getByRole("button", { name: "Sleep timer: 15:00 remaining" })).toBeVisible();

    fireEvent.click(within(section).getByRole("button", { name: "End of chapter" }));
    expect(setReadAloudSleepTimer).toHaveBeenLastCalledWith({ mode: "end-of-chapter" });
    await waitFor(() =>
      expect(within(section).getByRole("timer")).toHaveTextContent(
        "Stops at the end of this chapter.",
      ),
    );

    fireEvent.click(offButton);
    expect(setReadAloudSleepTimer).toHaveBeenLastCalledWith({ mode: "off" });
    await waitFor(() => expect(within(section).queryByRole("timer")).not.toBeInTheDocument());
    expect(offButton).toHaveAttribute("aria-pressed", "true");
    expect(within(fab).queryByRole("button", { name: /Sleep timer/i })).not.toBeInTheDocument();
  });

  it("announces arm/change/cancel/expiry in a persistent polite live region while the popover is closed and never on seconds ticks", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    let stateListener: ((state: DesktopAppState) => void) | null = null;
    const { bridge, desktopState } = createBridgeMock({
      onStateChanged: vi.fn((listener) => {
        stateListener = listener;
        return () => {};
      }),
    });
    installTestBridge(bridge);
    const armed: ReadAloudSleepTimerSnapshot = {
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      mode: "15m",
      remainingMs: 15 * 60 * 1000,
      ownerBookId: epubBook.id,
      ownerSessionId: "sess-1",
      playback: "speaking",
      available: true,
      lastChange: "armed",
    };
    const emitTimer = (timer: ReadAloudSleepTimerSnapshot) => {
      const next = structuredClone(desktopState);
      next.readAloudTimer = timer;
      act(() => {
        stateListener?.(next);
      });
    };

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const announcer = screen.getByTestId("read-aloud-announcement");
    expect(announcer).toHaveAttribute("aria-live", "polite");
    expect(announcer).toHaveTextContent("");
    expect(screen.queryByRole("dialog", { name: "Narration" })).not.toBeInTheDocument();

    emitTimer(armed);
    expect(announcer).toHaveTextContent("Sleep timer set to 15 minutes.");
    emitTimer({ ...armed, remainingMs: 14 * 60 * 1000 + 59 * 1000 });
    expect(announcer).toHaveTextContent("Sleep timer set to 15 minutes.");
    emitTimer({
      ...armed,
      mode: "30m",
      remainingMs: 30 * 60 * 1000,
      lastChange: "changed",
    });
    expect(announcer).toHaveTextContent("Sleep timer set to 30 minutes.");
    emitTimer({
      ...armed,
      mode: "off",
      remainingMs: null,
      lastChange: "cancelled",
    });
    expect(announcer).toHaveTextContent("Sleep timer off.");
    emitTimer(armed);
    expect(announcer).toHaveTextContent("Sleep timer set to 15 minutes.");
    emitTimer({
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      lastChange: "expired",
    });
    expect(announcer).toHaveTextContent("Sleep timer ended.");
    expect(screen.queryByRole("dialog", { name: "Narration" })).not.toBeInTheDocument();
  });

  it("keeps the polite sleep timer announcement mounted on timer expiry in idle Zen Mode", async () => {
    const { repository, epubBook } = await makeEpubRepository(true);
    let stateListener: ((state: DesktopAppState) => void) | null = null;
    const { bridge, desktopState } = createBridgeMock({
      onStateChanged: vi.fn((listener) => {
        stateListener = listener;
        return () => {};
      }),
    });
    installTestBridge(bridge);
    const armed: ReadAloudSleepTimerSnapshot = {
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      mode: "end-of-chapter",
      remainingMs: null,
      endOfChapter: { chapterKey: "ch-1", isFinalChapter: false },
      ownerBookId: epubBook.id,
      ownerSessionId: "sess-1",
      playback: "paused",
      available: true,
      lastChange: "armed",
    };
    const emitTimer = (timer: ReadAloudSleepTimerSnapshot) => {
      const next = structuredClone(desktopState);
      next.readAloudTimer = timer;
      act(() => {
        stateListener?.(next);
      });
    };

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    expect(screen.queryByTestId("read-aloud-fab")).not.toBeInTheDocument();
    const announcer = screen.getByTestId("read-aloud-announcement");
    emitTimer(armed);
    expect(announcer).toHaveTextContent("Sleep timer set to end of chapter.");
    emitTimer({
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      lastChange: "expired",
    });
    expect(announcer).toHaveTextContent("Sleep timer ended.");
    expect(screen.queryByTestId("read-aloud-fab")).not.toBeInTheDocument();
  });
});
