// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  DEFAULT_APP_SETTINGS,
  type OverlayViewState,
  type ReadAloudCommandMessage,
} from "@tranquility/shared";
import { forwardRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

const controllerMocks = vi.hoisted(() => {
  const instances: Array<{
    handleReadAloudCommand: ReturnType<typeof vi.fn>;
    handleOverlayState: ReturnType<typeof vi.fn>;
    getActiveSessionId: ReturnType<typeof vi.fn>;
    getErrorSessionId: ReturnType<typeof vi.fn>;
    getSnapshot: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }> = [];

  class MockReadingRoomReadAloudController {
    handleReadAloudCommand = vi.fn(async () => {});
    handleOverlayState = vi.fn();
    getActiveSessionId = vi.fn<() => string | null>(() => null);
    getErrorSessionId = vi.fn<() => string | null>(() => null);
    getSnapshot = vi.fn<() => { status: string }>(() => ({ status: "playing" }));
    stop = vi.fn(async () => {});
    dispose = vi.fn();

    constructor() {
      instances.push(this);
    }
  }

  return { instances, MockReadingRoomReadAloudController };
});

vi.mock("../src/renderer/src/views/reading-room/read-aloud-controller.js", () => ({
  ReadingRoomReadAloudController: controllerMocks.MockReadingRoomReadAloudController,
  UNSUPPORTED_LANGUAGE_MESSAGE: "unsupported",
}));

vi.mock("../src/renderer/src/views/reading-room/FoliateReaderCanvas.js", () => ({
  FoliateReaderCanvas: forwardRef(function MockFoliateReaderCanvas() {
    return null;
  }),
}));

describe("ReadingRoomView Read-Aloud command subscription", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("forwards subscribed Read-Aloud commands to the controller and cleans up when unfocused/unmounted", async () => {
    const repo = createTestLibraryRepository();
    const seedBook = (await repo.listBooks())[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const epubBook = {
      ...seedBook,
      id: "book-command-epub",
      title: "Command EPUB",
      epubSha256: "e".repeat(64),
    };
    const origGetBook = repo.getBook.bind(repo);
    repo.getBook = async (id: string) => (id === epubBook.id ? epubBook : origGetBook(id));

    const originalBridge = window.tranquility;
    let commandListener: ((message: ReadAloudCommandMessage) => void) | null = null;
    let stateListener: ((state: { overlay: OverlayViewState }) => void) | null = null;
    const unsubCommand = vi.fn();
    const unsubState = vi.fn();
    const stopReadAloud = vi.fn(async () => {});
    const onReadAloudCommand = vi.fn((listener: (message: ReadAloudCommandMessage) => void) => {
      commandListener = listener;
      return unsubCommand;
    });
    const onStateChanged = vi.fn((listener: (state: { overlay: OverlayViewState }) => void) => {
      stateListener = listener;
      return unsubState;
    });

    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
        onSettingsChanged: vi.fn(() => () => {}),
        onStateChanged,
        onReadAloudCommand,
        stopReadAloud,
      },
    });

    try {
      const { unmount } = render(<ReadingRoomView repository={repo} bookId={epubBook.id} />);
      await screen.findByRole("region", { name: /Reading Room/i });
      await vi.waitFor(() => {
        expect(controllerMocks.instances.length).toBeGreaterThan(0);
      });
      expect(onReadAloudCommand).toHaveBeenCalledTimes(1);
      const controller = controllerMocks.instances.at(-1);
      expect(controller).toBeDefined();

      const visibilitySpy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      window.dispatchEvent(new Event("blur"));
      expect(document.visibilityState).toBe("hidden");

      const message: ReadAloudCommandMessage = {
        command: "next_paragraph",
        expectedSessionId: "sess-1",
      };
      await act(async () => {
        commandListener?.(message);
        await Promise.resolve();
      });
      expect(controller?.handleReadAloudCommand).toHaveBeenCalledWith(message);

      const overlay: OverlayViewState = {
        phase: "speaking",
        subtitle: "Alpha one.",
        sessionId: "sess-1",
        ownerBookId: epubBook.id,
        sentenceIndex: 0,
        totalSentences: 1,
        activeWord: null,
        errorMessage: null,
      };
      act(() => {
        stateListener?.({ overlay });
      });
      expect(controller?.handleOverlayState).toHaveBeenCalledWith(overlay);
      visibilitySpy.mockRestore();

      // FAB Stop resets the owning controller locally and also sends the owner-aware stop request.
      const fab = await screen.findByTestId("read-aloud-fab");
      controller?.getActiveSessionId.mockReturnValue("sess-1");
      fireEvent.click(fab.querySelector('button[aria-label="Stop Read-Aloud"]') as HTMLElement);
      expect(controller?.stop).toHaveBeenCalledTimes(1);
      expect(stopReadAloud).toHaveBeenCalledWith({ expectedSessionId: "sess-1" });

      // Idle FAB Stop stays local and never sends a global stop that could cancel another book.
      controller?.getActiveSessionId.mockReturnValue(null);
      controller?.getSnapshot.mockReturnValue({ status: "idle" });
      fireEvent.click(fab.querySelector('button[aria-label="Stop Read-Aloud"]') as HTMLElement);
      expect(controller?.stop).toHaveBeenCalledTimes(2);
      expect(stopReadAloud).toHaveBeenCalledTimes(1);

      // Loading/Preparing FAB Stop resets the requester locally and sends the owner-aware stop too.
      controller?.getSnapshot.mockReturnValue({ status: "loading" });
      fireEvent.click(fab.querySelector('button[aria-label="Stop Read-Aloud"]') as HTMLElement);
      expect(controller?.stop).toHaveBeenCalledTimes(3);
      expect(stopReadAloud).toHaveBeenLastCalledWith({});

      // Error FAB Stop resets locally and routes the error session to clear shared overlay state.
      controller?.getSnapshot.mockReturnValue({ status: "error" });
      controller?.getErrorSessionId.mockReturnValue("sess-error");
      fireEvent.click(fab.querySelector('button[aria-label="Stop Read-Aloud"]') as HTMLElement);
      expect(controller?.stop).toHaveBeenCalledTimes(4);
      expect(stopReadAloud).toHaveBeenLastCalledWith({ expectedSessionId: "sess-error" });

      unmount();
      expect(unsubCommand).toHaveBeenCalledTimes(1);
      expect(unsubState).toHaveBeenCalledTimes(1);
      expect(controller?.dispose).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: originalBridge,
      });
    }
  });
});
