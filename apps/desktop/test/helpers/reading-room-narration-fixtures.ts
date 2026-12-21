import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type DesktopAppState,
  type OverlayViewState,
  type TranquilityBridge,
} from "@tranquility/shared";
import { vi } from "vitest";
import { createTestBridge } from "./bridge-factory.js";
import { TEST_BOOKS, createTestLibraryRepository } from "./library-fixtures.js";
import { createTestProviders } from "./provider-fixtures.js";

export function createBridgeMock(overrides: Partial<TranquilityBridge> = {}) {
  const providers = createTestProviders();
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
  const bridge = createTestBridge(
    {
      getSettings: vi.fn(async () => structuredClone(DEFAULT_APP_SETTINGS)),
      updateSettings: vi.fn(async () => structuredClone(DEFAULT_APP_SETTINGS)),
      getState: vi.fn(async () => structuredClone(desktopState)),
      refreshWorker: vi.fn(async () => structuredClone(desktopState)),
      listProviders: vi.fn(async () => structuredClone(providers)),
      onSettingsChanged: vi.fn(() => () => {}),
      onStateChanged: vi.fn(() => () => {}),
      onNavigate: vi.fn(() => () => {}),
      onLibraryChanged: vi.fn(() => () => {}),
      onReadAloudCommand: vi.fn(() => () => {}),
      listCustomVoices: vi.fn(async () => []),
      openSettings,
      ...overrides,
    },
    desktopState,
  );
  return { bridge, openSettings, desktopState };
}

export async function makeEpubRepository(zenMode = false) {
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
