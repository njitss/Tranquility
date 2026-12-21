// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type DesktopAppState,
  type NarrationSettings,
  type OverlayViewState,
  type ProvidersResponse,
  type ReadAloudActiveChapterRequest,
  type ReadAloudChapterBoundaryRequest,
  type ReadAloudSleepTimerSnapshot,
  SPOKEN_PLACE_RESUME_CAPTION,
  SPOKEN_PLACE_UNRESOLVED_NOTICE,
  type TranquilityBridge,
} from "@tranquility/shared";
import { forwardRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import providersFixture from "../../../packages/shared/fixtures/providers.json" with {
  type: "json",
};
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { TEST_BOOKS, createTestLibraryRepository } from "./helpers/library-fixtures.js";
import { createMockProviderSettings } from "./helpers/mock-provider-settings.js";

const controllerMocks = vi.hoisted(() => {
  const instances: Array<{
    options: {
      spokenPlace?: {
        getSpokenPlace: (bookId: string) => Promise<unknown>;
        saveSpokenPlace: (bookId: string, input: unknown) => Promise<unknown>;
        clearSpokenPlace: (bookId: string) => Promise<void>;
      };
      onChange: (snapshot: {
        status: "idle" | "loading" | "playing" | "paused" | "error";
        autoFollow: boolean;
        errorMessage: string | null;
        isUnsupportedLanguage: boolean;
        activeCfi: null;
        resumeCfi: null;
        hasSpokenPlace?: boolean;
        spokenPlaceNotice?: string | null;
      }) => void;
      resolveChapterForSection?: (sectionIndex: number) => {
        chapterKey: string;
        isFinalChapter: boolean;
      } | null;
      onActiveChapter?: (request: ReadAloudActiveChapterRequest) => void;
      onChapterBoundary?: (
        request: ReadAloudChapterBoundaryRequest,
      ) => Promise<{ stopRequested: boolean }> | { stopRequested: boolean };
    };
    handleOverlayState: ReturnType<typeof vi.fn>;
    handleReadAloudCommand: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    flushSpokenPlace?: ReturnType<typeof vi.fn>;
  }> = [];
  class MockReadingRoomReadAloudController {
    options: (typeof instances)[number]["options"];
    handleOverlayState = vi.fn();
    handleReadAloudCommand = vi.fn(async () => {});
    dispose = vi.fn();
    flushSpokenPlace = vi.fn(async () => {});
    constructor(options: (typeof instances)[number]["options"]) {
      this.options = options;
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
    return <div data-testid="mock-foliate-reader">Stable reading column</div>;
  }),
}));

function createBridgeMock(overrides: Partial<TranquilityBridge> = {}) {
  const providers = structuredClone(providersFixture) as ProvidersResponse;
  const desktopState = {
    workerConnected: true,
    workerHealth: {
      status: "ok",
      version: "0.1.0",
      pid: 1,
      mock_mode: true,
      active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
      active_tts: {
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        state: "unloaded",
        error_message: null,
      },
      playback_state: "idle",
    },
    providers,
    overlay: {
      phase: "idle",
      subtitle: null,
      sessionId: null,
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    } satisfies OverlayViewState,
    permissions: {
      microphone: "granted",
      accessibility: "granted",
      inputMonitoring: "granted",
      postEvent: "granted",
    },
    readAloudShortcut: {
      active: "Option+Fn",
      optionFnAvailable: true,
      fallbackAvailable: true,
      optionFnReason: null,
    },
    dictation: {
      engine: "mock",
      api: "mock",
      state: "ready",
      reason: null,
      requestedLanguage: "auto",
      resolvedLocale: "en-US",
      supportedLanguages: [],
      shortcut: { status: "unavailable", accelerator: "Alt+Space", unavailableReason: null },
    },
    readAloudTimer: DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
    modelDownloads: {},
  } as unknown as DesktopAppState;
  const openSettings = vi.fn(async () => {});
  const settingsListeners = new Set<(settings: typeof DEFAULT_APP_SETTINGS) => void>();
  const bridge: TranquilityBridge = {
    getSettings: vi.fn(async () => createMockProviderSettings()),
    updateSettings: vi.fn(async () => createMockProviderSettings()),
    getState: vi.fn(async () => structuredClone(desktopState)),
    refreshWorker: vi.fn(async () => structuredClone(desktopState)),
    listProviders: vi.fn(async () => structuredClone(providers)),
    loadModel: vi.fn(),
    unloadModel: vi.fn(),
    speak: vi.fn(),
    controlSpeech: vi.fn(),
    toggleOverlay: vi.fn(),
    onSettingsChanged: vi.fn((listener) => {
      settingsListeners.add(listener);
      return () => settingsListeners.delete(listener);
    }),
    onStateChanged: vi.fn(() => () => {}),
    onNavigate: vi.fn(() => () => {}),
    onLibraryChanged: vi.fn(() => () => {}),
    onReadAloudCommand: vi.fn(() => () => {}),
    listCustomVoices: vi.fn(async () => []),
    openSettings,
    ...overrides,
  };
  return { bridge, openSettings, desktopState };
}

async function makeEpubRepository(zenMode = false) {
  const seedBook = TEST_BOOKS[0];
  if (!seedBook) {
    throw new Error("Expected seed book");
  }
  const epubBook = {
    ...seedBook,
    id: "book-narration-epub",
    title: "Narration EPUB",
    epubSha256: "e".repeat(64),
  };
  const repository = createTestLibraryRepository({ books: [epubBook] });
  if (zenMode) {
    await repository.updateReaderFormatting({ zenMode: true });
  }
  return { repository, epubBook };
}

describe("Reading Room Narration settings", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    controllerMocks.instances.length = 0;
  });

  it("opens the 3-dot popover over the FAB without reflowing the reading column, persists overrides/reset, and opens Settings", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const updateSpy = vi.spyOn(repository, "updateNarrationSettings");
    const resetSpy = vi.spyOn(repository, "resetNarrationSettings");
    const { bridge, openSettings } = createBridgeMock();
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
      render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
      await screen.findByTestId("mock-foliate-reader");
      const fab = await screen.findByTestId("read-aloud-fab");
      const trigger = within(fab).getByRole("button", { name: "Narration settings" });
      expect(trigger).toHaveAttribute("title", "Narration settings");
      expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
      expect(trigger).toHaveAttribute("aria-expanded", "false");

      const speedButton = within(fab).getByRole("button", {
        name: "Read-Aloud playback speed",
      });
      expect(
        speedButton.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      const canvas = screen.getByTestId("reader-canvas");
      const canvasHtmlBefore = canvas.innerHTML;

      fireEvent.click(trigger);
      const dialog = await screen.findByRole("dialog", { name: "Narration" });
      expect(canvas.contains(dialog)).toBe(false);
      expect(canvas.innerHTML).toBe(canvasHtmlBefore);
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(within(dialog).getByText("For this book")).toBeInTheDocument();
      const providerGrid = within(dialog).getByTestId("narration-provider-grid");
      expect(providerGrid).toHaveClass("grid", "grid-cols-1", "gap-2.5", "sm:grid-cols-2");
      expect(providerGrid).toContainElement(within(dialog).getByLabelText("Speech Engine"));
      expect(providerGrid).toContainElement(within(dialog).getByLabelText("Voice"));
      expect(dialog.querySelector(".tq-nested-card")).toBeNull();
      expect(
        within(dialog).getByRole("slider", { name: "Book narration speed" }),
      ).toBeInTheDocument();
      expect(within(dialog).getByTestId("narration-sleep-timer-section")).toBeVisible();

      const voiceSelect = within(dialog).getByLabelText("Voice");
      fireEvent.change(voiceSelect, { target: { value: "alba-en" } });
      expect(updateSpy).toHaveBeenCalledWith(epubBook.id, { voiceId: "alba-en" });
      await waitFor(() => expect(voiceSelect).toHaveValue("alba-en"));
      expect(screen.getByRole("dialog", { name: "Narration" })).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeEnabled();

      fireEvent.click(within(dialog).getByRole("button", { name: "Open Read-Aloud Settings" }));
      expect(openSettings).toHaveBeenCalledWith({ section: "read-aloud" });
      expect(screen.getByRole("dialog", { name: "Narration" })).toBeInTheDocument();

      fireEvent.click(within(dialog).getByRole("button", { name: "Reset to global" }));
      expect(resetSpy).toHaveBeenCalledWith(epubBook.id);
      await waitFor(() =>
        expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeDisabled(),
      );
      expect(voiceSelect).toHaveValue("inherit");
      expect(canvas.innerHTML).toBe(canvasHtmlBefore);

      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Narration" })).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
  });

  it("cycles the FAB speed into a per-book override without mutating global Settings and restores inherited speed", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const globalSettings = createMockProviderSettings();
    globalSettings.tts.speed = 1.5;
    const updateSettings = vi.fn(async () => globalSettings);
    const updateSpy = vi.spyOn(repository, "updateNarrationSettings");
    const { bridge } = createBridgeMock({
      getSettings: vi.fn(async () => structuredClone(globalSettings)),
      updateSettings,
    });
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
      render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
      await screen.findByTestId("mock-foliate-reader");
      const fab = await screen.findByTestId("read-aloud-fab");
      const speedButton = within(fab).getByRole("button", {
        name: "Read-Aloud playback speed",
      });
      await waitFor(() => expect(speedButton).toHaveTextContent("1.5×"));

      fireEvent.click(speedButton);
      await waitFor(() => expect(updateSpy).toHaveBeenCalledWith(epubBook.id, { speed: 2.0 }));
      await waitFor(() => expect(speedButton).toHaveTextContent("2.0×"));
      expect(updateSettings).not.toHaveBeenCalled();
      expect(updateSettings).not.toHaveBeenCalledWith({ tts: { speed: expect.anything() } });

      fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
      const dialog = await screen.findByRole("dialog", { name: "Narration" });
      const slider = within(dialog).getByRole("slider", { name: "Book narration speed" });
      await waitFor(() => expect(slider).toHaveValue("2"));
      expect(within(dialog).getByRole("button", { name: "Use global" })).toBeInTheDocument();

      fireEvent.click(within(dialog).getByRole("button", { name: "Use global" }));
      await waitFor(() => expect(slider).toHaveValue("1.5"));
      expect(
        within(slider.parentElement as HTMLElement).getByText("Using global"),
      ).toBeInTheDocument();
      await waitFor(() => expect(speedButton).toHaveTextContent("1.5×"));
      expect(await repository.getNarrationSettings(epubBook.id)).toBeNull();
      expect(updateSettings).not.toHaveBeenCalled();
      expect(globalSettings.tts.speed).toBe(1.5);
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
  });

  it("keeps global Settings speed as the default for books without an override", async () => {
    const seedBook = TEST_BOOKS[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const bookA = {
      ...seedBook,
      id: "book-speed-a",
      title: "Speed Book A",
      epubSha256: "a".repeat(64),
    };
    const bookB = {
      ...seedBook,
      id: "book-speed-b",
      title: "Speed Book B",
      epubSha256: "b".repeat(64),
    };
    const repository = createTestLibraryRepository({ books: [bookA, bookB] });
    const globalSettings = createMockProviderSettings();
    globalSettings.tts.speed = 1.25;
    const updateSettings = vi.fn(async () => globalSettings);
    const { bridge } = createBridgeMock({
      getSettings: vi.fn(async () => structuredClone(globalSettings)),
      updateSettings,
    });
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
      const first = render(<ReadingRoomView repository={repository} bookId={bookA.id} />);
      await screen.findByTestId("mock-foliate-reader");
      const fabA = await screen.findByTestId("read-aloud-fab");
      const speedA = within(fabA).getByRole("button", { name: "Read-Aloud playback speed" });
      await waitFor(() => expect(speedA).toHaveTextContent("1.25×"));
      fireEvent.click(speedA);
      await waitFor(() => expect(speedA).toHaveTextContent("1.5×"));
      await waitFor(async () =>
        expect(await repository.getNarrationSettings(bookA.id)).toMatchObject({ speed: 1.5 }),
      );
      first.unmount();

      render(<ReadingRoomView repository={repository} bookId={bookB.id} />);
      await screen.findByTestId("mock-foliate-reader");
      const fabB = await screen.findByTestId("read-aloud-fab");
      const speedB = within(fabB).getByRole("button", { name: "Read-Aloud playback speed" });
      await waitFor(() => expect(speedB).toHaveTextContent("1.25×"));
      expect(await repository.getNarrationSettings(bookB.id)).toBeNull();
      expect(updateSettings).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
  });

  it("creates an explicit speed override from the Settings-style slider and clears only speed", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const globalSettings = createMockProviderSettings();
    globalSettings.tts.speed = 1.25;
    const { bridge } = createBridgeMock({
      getSettings: vi.fn(async () => structuredClone(globalSettings)),
    });
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
      render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
      await screen.findByTestId("mock-foliate-reader");
      const fab = await screen.findByTestId("read-aloud-fab");
      await waitFor(() =>
        expect(
          within(fab).getByRole("button", { name: "Read-Aloud playback speed" }),
        ).toHaveTextContent("1.25×"),
      );
      fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
      const dialog = await screen.findByRole("dialog", { name: "Narration" });
      expect(dialog.querySelector(".tq-nested-card")).toBeNull();
      const slider = within(dialog).getByRole("slider", { name: "Book narration speed" });
      expect(slider.closest('[data-testid="narration-tune-grid"]')).toHaveClass(
        "grid",
        "grid-cols-1",
        "gap-x-5",
        "gap-y-3",
        "sm:grid-cols-2",
      );
      await waitFor(() => expect(slider).toHaveValue("1.25"));
      expect(within(dialog).queryByRole("button", { name: "1.25×" })).not.toBeInTheDocument();

      fireEvent.change(slider, { target: { value: "1.5" } });
      await waitFor(async () =>
        expect(await repository.getNarrationSettings(epubBook.id)).toMatchObject({ speed: 1.5 }),
      );
      expect(within(dialog).getByRole("button", { name: "Use global" })).toBeInTheDocument();

      fireEvent.change(within(dialog).getByLabelText("Voice"), {
        target: { value: "alba-en" },
      });
      await waitFor(() => expect(within(dialog).getByLabelText("Voice")).toHaveValue("alba-en"));

      fireEvent.click(within(dialog).getByRole("button", { name: "Use global" }));
      await waitFor(async () =>
        expect(await repository.getNarrationSettings(epubBook.id)).toMatchObject({
          speed: null,
          voiceId: "alba-en",
        }),
      );
      expect(
        within(slider.parentElement as HTMLElement).getByText("Using global"),
      ).toBeInTheDocument();
      expect(within(dialog).getByLabelText("Voice")).toHaveValue("alba-en");
      expect(slider).toHaveValue("1.25");

      fireEvent.change(slider, { target: { value: "1.75" } });
      await waitFor(async () =>
        expect(await repository.getNarrationSettings(epubBook.id)).toMatchObject({
          speed: 1.75,
          voiceId: "alba-en",
        }),
      );
      await waitFor(() =>
        expect(
          within(fab).getByRole("button", { name: "Read-Aloud playback speed" }),
        ).toHaveTextContent("1.75×"),
      );
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
  });

  it("shows quiet inline readiness copy for downloading, failed load, will-load-on-play, and hides it when ready", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    let stateListener: ((state: DesktopAppState) => void) | null = null;
    const { bridge, desktopState } = createBridgeMock({
      onStateChanged: vi.fn((listener) => {
        stateListener = listener;
        return () => {};
      }),
    });
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
      render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
      await screen.findByTestId("mock-foliate-reader");
      const fab = await screen.findByTestId("read-aloud-fab");
      fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
      const dialog = await screen.findByRole("dialog", { name: "Narration" });
      const willLoadCopy = "This book’s Speech Engine will load when you press Play.";
      await waitFor(() => expect(within(dialog).getByText(willLoadCopy)).toBeInTheDocument());

      const emitState = (mutate: (state: DesktopAppState) => void) => {
        const next = structuredClone(desktopState);
        mutate(next);
        act(() => {
          stateListener?.(next);
        });
      };

      emitState((state) => {
        state.modelDownloads = {
          "mock-tts:mock-tts-qwen-warm": {
            type: "model_download_progress",
            provider_id: "mock-tts",
            model_id: "mock-tts-qwen-warm",
            downloaded_bytes: 10,
            total_bytes: 100,
            percent: 10,
            state: "downloading",
          },
        };
      });
      expect(
        within(dialog).getByText(
          "This book’s Speech Engine is downloading. Check Read-Aloud Settings.",
        ),
      ).toBeInTheDocument();

      emitState((state) => {
        state.modelDownloads = {};
        if (state.workerHealth) {
          state.workerHealth.active_tts = {
            ...state.workerHealth.active_tts,
            state: "error",
            error_message: "Simulated load failure",
          };
        }
      });
      expect(
        within(dialog).getByText(
          "This book’s Speech Engine couldn’t load. Check Read-Aloud Settings.",
        ),
      ).toBeInTheDocument();

      emitState((state) => {
        if (state.workerHealth) {
          state.workerHealth.active_tts = {
            ...state.workerHealth.active_tts,
            state: "unloaded",
            error_message: null,
          };
        }
      });
      expect(within(dialog).getByText(willLoadCopy)).toBeInTheDocument();

      emitState((state) => {
        if (state.workerHealth) {
          state.workerHealth.active_tts = {
            ...state.workerHealth.active_tts,
            state: "ready",
            error_message: null,
          };
        }
      });
      expect(within(dialog).queryByText(/This book’s Speech Engine/)).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
  });

  it("keeps Narration available in Zen Mode through the active FAB while idle Zen hides the FAB", async () => {
    const { repository, epubBook } = await makeEpubRepository(true);
    const { bridge } = createBridgeMock();
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
      render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
      await screen.findByTestId("mock-foliate-reader");
      expect(screen.queryByTestId("read-aloud-fab")).not.toBeInTheDocument();
      const controller = controllerMocks.instances.at(-1);
      if (!controller) {
        throw new Error("Expected read-aloud controller");
      }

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
      fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
      expect(await screen.findByRole("dialog", { name: "Narration" })).toBeInTheDocument();

      act(() => {
        controller.options.onChange({
          status: "idle",
          autoFollow: true,
          errorMessage: null,
          isUnsupportedLanguage: false,
          activeCfi: null,
          resumeCfi: null,
        });
      });
      await waitFor(() => expect(screen.queryByTestId("read-aloud-fab")).not.toBeInTheDocument());
      expect(screen.queryByRole("dialog", { name: "Narration" })).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
  });

  it("wires persisted Spoken Place hydration, resume cue/Play state, inline unresolved status, and close/quit flushes", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const savedPlace = await repository.saveSpokenPlace(epubBook.id, {
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "Saved spoken sentence.",
      sectionIndex: 1,
    });
    const { bridge } = createBridgeMock();
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
      const { unmount } = render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
      await screen.findByTestId("mock-foliate-reader");
      const controller = controllerMocks.instances.at(-1);
      if (!controller) {
        throw new Error("Expected read-aloud controller");
      }
      expect(controller.options.spokenPlace).toBe(repository);
      await expect(controller.options.spokenPlace?.getSpokenPlace(epubBook.id)).resolves.toEqual(
        savedPlace,
      );

      act(() => {
        controller.options.onChange({
          status: "idle",
          autoFollow: true,
          errorMessage: null,
          isUnsupportedLanguage: false,
          activeCfi: null,
          resumeCfi: savedPlace.cfi,
          hasSpokenPlace: true,
          spokenPlaceNotice: null,
        });
      });
      const fab = await screen.findByTestId("read-aloud-fab");
      const resumeButton = within(fab).getByRole("button", { name: "Resume Read-Aloud" });
      expect(resumeButton).toHaveAttribute("title", "Resume from last spoken sentence");

      fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
      let dialog = await screen.findByRole("dialog", { name: "Narration" });
      expect(within(dialog).getByText(SPOKEN_PLACE_RESUME_CAPTION)).toBeInTheDocument();
      expect(within(dialog).queryByText(SPOKEN_PLACE_UNRESOLVED_NOTICE)).not.toBeInTheDocument();

      act(() => {
        controller.options.onChange({
          status: "playing",
          autoFollow: true,
          errorMessage: null,
          isUnsupportedLanguage: false,
          activeCfi: savedPlace.cfi,
          resumeCfi: savedPlace.cfi,
          hasSpokenPlace: true,
          spokenPlaceNotice: SPOKEN_PLACE_UNRESOLVED_NOTICE,
        });
      });
      dialog = await screen.findByRole("dialog", { name: "Narration" });
      expect(within(dialog).getByText(SPOKEN_PLACE_UNRESOLVED_NOTICE)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();

      expect(controller.flushSpokenPlace).toHaveBeenCalledTimes(0);
      window.dispatchEvent(new Event("pagehide"));
      window.dispatchEvent(new Event("beforeunload"));
      expect(controller.flushSpokenPlace).toHaveBeenCalledTimes(2);

      act(() => {
        controller.options.onChange({
          status: "idle",
          autoFollow: true,
          errorMessage: null,
          isUnsupportedLanguage: false,
          activeCfi: null,
          resumeCfi: null,
          hasSpokenPlace: false,
          spokenPlaceNotice: null,
        });
      });
      expect(within(fab).getByRole("button", { name: "Play Read-Aloud" })).toHaveAttribute(
        "title",
        "Play Read-Aloud",
      );
      expect(within(dialog).queryByText(SPOKEN_PLACE_RESUME_CAPTION)).not.toBeInTheDocument();
      unmount();
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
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
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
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
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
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
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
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
      expect(
        within(fab).getByRole("button", { name: "Sleep timer: 15:00 remaining" }),
      ).toBeVisible();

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
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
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
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });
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

    try {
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
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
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
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });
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

    try {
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
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
  });

  it("hides unsupported attributes for the effective persisted engine and restores stored overrides on engine switch", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    await repository.updateNarrationSettings(epubBook.id, {
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
      expressiveness: 0.8,
    });
    const { bridge, desktopState } = createBridgeMock();
    const mockProvider = desktopState.providers.tts[0];
    const mockModel = mockProvider?.models[0];
    if (!mockProvider || !mockModel) {
      throw new Error("Expected Mock TTS provider");
    }
    const kokoroVoices = [
      { id: "af_heart", name: "Heart (US English)", language: "en", gender: "female" as const },
    ];
    const kokoroProvider = {
      ...structuredClone(mockProvider),
      id: "kokoro-tts",
      name: "Kokoro-82M",
      voices: kokoroVoices,
      capabilities: {
        ...mockProvider.capabilities,
        native_pitch: false,
        expressiveness: false,
      },
      settings_schema: {
        type: "object" as const,
        properties: {},
        required: [],
        additionalProperties: false,
      },
      models: [
        {
          ...structuredClone(mockModel),
          id: "mlx-community/Kokoro-82M-bf16",
          name: "Kokoro-82M (BF16)",
          provider_id: "kokoro-tts",
          voices: kokoroVoices,
          settings_schema: {
            type: "object" as const,
            properties: {},
            required: [],
            additionalProperties: false,
          },
        },
      ],
    };
    desktopState.providers.tts = [...desktopState.providers.tts, kokoroProvider];
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
      render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
      await screen.findByTestId("mock-foliate-reader");
      const fab = await screen.findByTestId("read-aloud-fab");
      fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
      const dialog = await screen.findByRole("dialog", { name: "Narration" });
      await waitFor(() =>
        expect(within(dialog).getByLabelText("Speech Engine")).toHaveValue(
          "kokoro-tts::mlx-community/Kokoro-82M-bf16",
        ),
      );
      expect(within(dialog).queryByRole("slider", { name: "Narration expressiveness" })).toBeNull();
      expect(
        within(dialog).getByText("Expressiveness isn’t supported by this Speech Engine."),
      ).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeEnabled();

      fireEvent.change(within(dialog).getByLabelText("Speech Engine"), {
        target: { value: "inherit" },
      });
      const restored = await within(dialog).findByRole("slider", {
        name: "Narration expressiveness",
      });
      await waitFor(() => expect(restored).toHaveValue("80"));
      expect(
        within(dialog).queryByText("Expressiveness isn’t supported by this Speech Engine."),
      ).toBeNull();
      expect(await repository.getNarrationSettings(epubBook.id)).toMatchObject({
        providerId: null,
        modelId: null,
        voiceId: null,
        expressiveness: 0.8,
      });
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
  });

  it("hydrates persisted overrides and refreshes on narration library change broadcasts", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    await repository.updateNarrationSettings(epubBook.id, {
      voiceId: "stijn-nl",
      expressiveness: 0.65,
    });
    let libraryListener: ((event: { kind: string; bookId?: string }) => void) | null = null;
    const { bridge } = createBridgeMock({
      onLibraryChanged: vi.fn((listener) => {
        libraryListener = listener;
        return () => {};
      }),
    });
    const originalBridge = window.tranquility;
    Object.defineProperty(window, "tranquility", { configurable: true, value: bridge });

    try {
      render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
      await screen.findByTestId("mock-foliate-reader");
      const fab = await screen.findByTestId("read-aloud-fab");
      fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
      const dialog = await screen.findByRole("dialog", { name: "Narration" });
      await waitFor(() => expect(within(dialog).getByLabelText("Voice")).toHaveValue("stijn-nl"));
      expect(within(dialog).getByRole("slider", { name: "Narration expressiveness" })).toHaveValue(
        "65",
      );

      const nextOverride: NarrationSettings = {
        id: epubBook.id,
        bookId: epubBook.id,
        providerId: null,
        modelId: null,
        voiceId: "alba-en",
        speed: null,
        expressiveness: null,
      };
      const originalGet = repository.getNarrationSettings.bind(repository);
      repository.getNarrationSettings = async (bookId: string) =>
        bookId === epubBook.id ? nextOverride : originalGet(bookId);
      await act(async () => {
        libraryListener?.({ kind: "narration", bookId: epubBook.id });
        await Promise.resolve();
      });
      await waitFor(() => expect(within(dialog).getByLabelText("Voice")).toHaveValue("alba-en"));
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: originalBridge });
    }
  });
});
