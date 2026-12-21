import {
  CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
  type CustomVoiceImportResult,
  IPC_CHANNELS,
} from "@tranquility/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

const electronMocks = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const handle = vi.fn(
    (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, handler);
    },
  );
  const removeHandler = vi.fn((channel: string) => {
    handlers.delete(channel);
  });
  const windows: Array<{
    isDestroyed: () => boolean;
    webContents: { send: ReturnType<typeof vi.fn> };
  }> = [];
  const getAllWindows = vi.fn(() => windows);

  return {
    handlers,
    handle,
    removeHandler,
    windows,
    getAllWindows,
  };
});

vi.mock("electron", () => ({
  ipcMain: {
    handle: electronMocks.handle,
    removeHandler: electronMocks.removeHandler,
  },
  BrowserWindow: {
    getAllWindows: electronMocks.getAllWindows,
  },
}));

import type { AppController } from "../src/main/core/app-controller.js";
import { type VoiceTransferIpcPort, registerIpcHandlers } from "../src/main/ipc-handlers.js";

function createFakeController() {
  const settingsListeners = new Set<(settings: unknown) => void>();
  const stateListeners = new Set<(state: unknown) => void>();
  const audioListeners = new Set<(frame: unknown) => void>();
  const playbackConfigListeners = new Set<(config: unknown) => void>();
  const unsubSettings = vi.fn((listener: (settings: unknown) => void) => {
    settingsListeners.delete(listener);
  });
  const unsubState = vi.fn((listener: (state: unknown) => void) => {
    stateListeners.delete(listener);
  });
  const unsubPlaybackConfig = vi.fn((listener: (config: unknown) => void) => {
    playbackConfigListeners.delete(listener);
  });

  const controller = {
    getSettings: vi.fn(() => ({ general: { theme: "system" } })),
    updateSettings: vi.fn(async (patch: unknown) => ({ updated: patch })),
    getState: vi.fn(() => ({ workerConnected: true })),
    refreshWorker: vi.fn(async () => ({ workerConnected: true })),
    listProviders: vi.fn(async () => ({ stt: [], tts: [] })),
    loadModel: vi.fn(async (req: unknown) => ({ loaded: req })),
    unloadModel: vi.fn(async (req: unknown) => ({ unloaded: req })),
    cancelModelDownload: vi.fn(async (req: unknown) => ({ cancelled: true, req })),
    deleteModelCache: vi.fn(async (req: unknown) => ({ deleted: true, freed_bytes: 1024, req })),
    speak: vi.fn(async (req: unknown) => ({ session_id: "s1", req })),
    controlSpeech: vi.fn(async (req: unknown) => ({ status: "paused", req })),
    subscribeToTtsAudioStream: vi.fn((listener: (frame: unknown) => void) => {
      audioListeners.add(listener);
      return () => {
        audioListeners.delete(listener);
      };
    }),
    sendTtsAck: vi.fn(),
    setAudioHostConnected: vi.fn(),
    reportTtsPlaybackProgress: vi.fn(),
    getTtsPlaybackConfig: vi.fn(async () => ({
      speed: 1,
      volume: 1,
      nativeSpeed: true,
      ownerBookId: null,
    })),
    refreshTtsPlaybackConfig: vi.fn(),
    onTtsPlaybackConfigChanged: vi.fn((listener: (config: unknown) => void) => {
      playbackConfigListeners.add(listener);
      return () => unsubPlaybackConfig(listener);
    }),
    listCustomVoices: vi.fn(() => []),
    createCustomVoice: vi.fn(async (req: unknown) => ({ id: "voice-1", req })),
    updateCustomVoice: vi.fn(async (req: unknown) => ({ updated: req })),
    deleteCustomVoice: vi.fn(async (_id: string) => true),
    getCustomVoiceAudio: vi.fn((_id: string) => new Uint8Array([82, 73, 70, 70])),
    previewVoiceDesign: vi.fn(async (req: unknown) => ({
      audio_base64: "UklGRg==",
      sample_rate: 24000,
      channels: 1,
      duration_sec: 3.5,
      req,
    })),
    invalidatePronunciationLexiconCache: vi.fn(),
    requestMicrophonePermission: vi.fn(async () => "granted"),
    requestAccessibilityPermission: vi.fn(async () => "granted"),
    requestInputMonitoringPermission: vi.fn(async () => "prompt"),
    requestSpeechRecognitionPermission: vi.fn(async () => "denied"),
    downloadDictationLanguage: vi.fn(async () => ({
      state: "unavailable",
      reason: "assets-downloading",
    })),
    refreshPermissions: vi.fn(async () => ({ workerConnected: true, refreshed: true })),
    onSettingsChanged: vi.fn((listener: (settings: unknown) => void) => {
      settingsListeners.add(listener);
      return () => unsubSettings(listener);
    }),
    onStateChanged: vi.fn((listener: (state: unknown) => void) => {
      stateListeners.add(listener);
      return () => unsubState(listener);
    }),
  };

  return {
    controller,
    emitSettings: (settings: unknown) => {
      for (const listener of settingsListeners) {
        listener(settings);
      }
    },
    emitState: (state: unknown) => {
      for (const listener of stateListeners) {
        listener(state);
      }
    },
    emitAudioFrame: (frame: unknown) => {
      for (const listener of audioListeners) {
        listener(frame);
      }
    },
    emitPlaybackConfig: (config: unknown) => {
      for (const listener of playbackConfigListeners) {
        listener(config);
      }
    },
    unsubSettings,
    unsubState,
    unsubPlaybackConfig,
  };
}

function invoke(channel: string, ...args: unknown[]) {
  const handler = electronMocks.handlers.get(channel);
  if (!handler) {
    throw new Error(`Missing handler for ${channel}`);
  }
  return handler({}, ...args);
}

describe("registerIpcHandlers", () => {
  beforeEach(() => {
    electronMocks.handlers.clear();
    electronMocks.handle.mockClear();
    electronMocks.removeHandler.mockClear();
    electronMocks.windows.length = 0;
    electronMocks.getAllWindows.mockClear();
  });

  it("rejects invalid payloads via Zod validation before delegating", () => {
    const { controller } = createFakeController();
    const onToggleOverlay = vi.fn(async () => true);

    registerIpcHandlers(controller as unknown as AppController, onToggleOverlay);

    expect(() => invoke(IPC_CHANNELS.SETTINGS_UPDATE, { tts: { speed: 99 } })).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.SETTINGS_UPDATE, {
        appearance: {
          appTheme: {
            activeCustomThemeId: null,
            customThemes: [{ id: "bad", name: "Bad", colors: { accent: "#ABCDEF" } }],
          },
        },
      }),
    ).toThrow();
    expect(controller.updateSettings).not.toHaveBeenCalled();

    expect(() =>
      invoke(IPC_CHANNELS.MODEL_LOAD, { kind: "stt", provider_id: "", model_id: "m1" }),
    ).toThrow();
    expect(controller.loadModel).not.toHaveBeenCalled();

    expect(() => invoke(IPC_CHANNELS.MODEL_UNLOAD, { kind: "invalid-kind" })).toThrow();
    expect(controller.unloadModel).not.toHaveBeenCalled();

    expect(() =>
      invoke(IPC_CHANNELS.MODEL_DOWNLOAD_CANCEL, { provider_id: "", model_id: "m1" }),
    ).toThrow();
    expect(controller.cancelModelDownload).not.toHaveBeenCalled();

    expect(() =>
      invoke(IPC_CHANNELS.MODEL_CACHE_DELETE, { provider_id: "kokoro-tts", model_id: "" }),
    ).toThrow();
    expect(controller.deleteModelCache).not.toHaveBeenCalled();

    expect(() => invoke(IPC_CHANNELS.TTS_SPEAK, { text: "   " })).toThrow();
    expect(controller.speak).not.toHaveBeenCalled();

    expect(() => invoke(IPC_CHANNELS.TTS_CONTROL, { action: "unknown-action" })).toThrow();
    expect(controller.controlSpeech).not.toHaveBeenCalled();

    const stopReadAloud = vi.fn(async () => {});
    registerIpcHandlers(
      controller as unknown as AppController,
      onToggleOverlay,
      undefined,
      undefined,
      {
        stopReadAloud,
      },
    );
    expect(() => invoke(IPC_CHANNELS.READ_ALOUD_STOP, { expectedSessionId: "" })).toThrow();
    expect(() => invoke(IPC_CHANNELS.READ_ALOUD_STOP, { ownerBookId: "book-1" })).toThrow();
    expect(stopReadAloud).not.toHaveBeenCalled();

    expect(() => invoke(IPC_CHANNELS.OVERLAY_TOGGLE, "not-a-boolean")).toThrow();
    expect(onToggleOverlay).not.toHaveBeenCalled();
  });

  it("delegates valid IPC handler invocations to AppController and onToggleOverlay", async () => {
    const { controller } = createFakeController();
    const onToggleOverlay = vi.fn(async (visible?: boolean) => visible ?? true);

    registerIpcHandlers(controller as unknown as AppController, onToggleOverlay);

    expect(invoke(IPC_CHANNELS.SETTINGS_GET)).toEqual({ general: { theme: "system" } });
    expect(controller.getSettings).toHaveBeenCalledTimes(1);

    await expect(
      invoke(IPC_CHANNELS.SETTINGS_UPDATE, { general: { theme: "dark" } }),
    ).resolves.toEqual({ updated: { general: { theme: "dark" } } });
    expect(controller.updateSettings).toHaveBeenCalledWith({ general: { theme: "dark" } });

    expect(invoke(IPC_CHANNELS.STATE_GET)).toEqual({ workerConnected: true });
    expect(controller.getState).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.WORKER_REFRESH)).resolves.toEqual({ workerConnected: true });
    expect(controller.refreshWorker).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.PROVIDERS_LIST)).resolves.toEqual({ stt: [], tts: [] });
    expect(controller.listProviders).toHaveBeenCalledTimes(1);

    await expect(
      invoke(IPC_CHANNELS.MODEL_LOAD, { kind: "stt", provider_id: "p1", model_id: "m1" }),
    ).resolves.toEqual({
      loaded: { kind: "stt", provider_id: "p1", model_id: "m1", config: {} },
    });
    expect(controller.loadModel).toHaveBeenCalledWith({
      kind: "stt",
      provider_id: "p1",
      model_id: "m1",
      config: {},
    });

    await expect(invoke(IPC_CHANNELS.MODEL_UNLOAD, { kind: "tts" })).resolves.toEqual({
      unloaded: { kind: "tts" },
    });

    await expect(
      invoke(IPC_CHANNELS.MODEL_DOWNLOAD_CANCEL, { provider_id: "kokoro-tts", model_id: "m1" }),
    ).resolves.toEqual({
      cancelled: true,
      req: { provider_id: "kokoro-tts", model_id: "m1" },
    });

    await expect(
      invoke(IPC_CHANNELS.MODEL_CACHE_DELETE, { provider_id: "kokoro-tts", model_id: "m1" }),
    ).resolves.toEqual({
      deleted: true,
      freed_bytes: 1024,
      req: { provider_id: "kokoro-tts", model_id: "m1" },
    });
    expect(controller.unloadModel).toHaveBeenCalledWith({ kind: "tts" });

    await expect(invoke(IPC_CHANNELS.TTS_SPEAK, { text: "Hello world" })).resolves.toEqual({
      session_id: "s1",
      req: { text: "Hello world" },
    });
    expect(controller.speak).toHaveBeenCalledWith({ text: "Hello world" });

    await expect(invoke(IPC_CHANNELS.TTS_CONTROL, { action: "pause" })).resolves.toEqual({
      status: "paused",
      req: { action: "pause" },
    });
    expect(controller.controlSpeech).toHaveBeenCalledWith({ action: "pause" });

    await expect(invoke(IPC_CHANNELS.OVERLAY_TOGGLE, false)).resolves.toBe(false);
    await expect(invoke(IPC_CHANNELS.OVERLAY_TOGGLE)).resolves.toBe(true);
    expect(onToggleOverlay).toHaveBeenNthCalledWith(1, false);
    expect(onToggleOverlay).toHaveBeenNthCalledWith(2, undefined);
  });

  it("validates and delegates owner-aware Read-Aloud stop requests", async () => {
    const { controller } = createFakeController();
    const stopReadAloud = vi.fn(async () => {});
    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      { stopReadAloud },
    );

    await expect(invoke(IPC_CHANNELS.READ_ALOUD_STOP)).resolves.toBeUndefined();
    expect(stopReadAloud).toHaveBeenLastCalledWith({});

    await expect(
      invoke(IPC_CHANNELS.READ_ALOUD_STOP, { expectedSessionId: " sess-9 " }),
    ).resolves.toBeUndefined();
    expect(stopReadAloud).toHaveBeenLastCalledWith({ expectedSessionId: "sess-9" });
    expect(controller.controlSpeech).not.toHaveBeenCalled();
  });

  it("broadcasts settings and state changes only to non-destroyed windows", () => {
    const { controller, emitSettings, emitState } = createFakeController();
    const aliveWin = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    const destroyedWin = {
      isDestroyed: () => true,
      webContents: { send: vi.fn() },
    };
    electronMocks.windows.push(aliveWin, destroyedWin);

    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
    );

    const newSettings = {
      general: { theme: "dark" },
      appearance: {
        appTheme: {
          activeCustomThemeId: "theme-1",
          customThemes: [
            { id: "theme-1", name: "Cozy", baseMode: "standard", colors: { accent: "#123456" } },
          ],
        },
        readerTheme: { activeCustomThemeId: null, customThemes: [] },
      },
    };
    emitSettings(newSettings);
    expect(aliveWin.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.SETTINGS_CHANGED,
      newSettings,
    );
    expect(destroyedWin.webContents.send).not.toHaveBeenCalled();

    const newState = { workerConnected: false };
    emitState(newState);
    expect(aliveWin.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.STATE_CHANGED, newState);
    expect(destroyedWin.webContents.send).not.toHaveBeenCalled();
  });

  it("unsubscribes listeners and removes all IPC_CHANNELS handlers on unregister", () => {
    const { controller, emitSettings, emitState, unsubSettings, unsubState } =
      createFakeController();
    const aliveWin = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    electronMocks.windows.push(aliveWin);

    const unregister = registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
    );

    unregister();

    expect(unsubSettings).toHaveBeenCalledTimes(1);
    expect(unsubState).toHaveBeenCalledTimes(1);
    for (const channel of Object.values(IPC_CHANNELS)) {
      expect(electronMocks.removeHandler).toHaveBeenCalledWith(channel);
    }
    expect(electronMocks.handlers.size).toBe(0);

    emitSettings({ general: { theme: "light" } });
    emitState({ workerConnected: true });
    expect(aliveWin.webContents.send).not.toHaveBeenCalled();
  });

  it("validates LIBRARY_CALL requests, delegates to LibraryRepository, and broadcasts LIBRARY_CHANGED on mutations", async () => {
    const { controller } = createFakeController();
    const libraryRepository = createTestLibraryRepository();
    const aliveWin = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    const destroyedWin = {
      isDestroyed: () => true,
      webContents: { send: vi.fn() },
    };
    electronMocks.windows.push(aliveWin, destroyedWin);

    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      libraryRepository,
    );

    expect(() => invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "unknownMethod" })).toThrow();
    expect(() => invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "getBook", bookId: "" })).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "updateReaderFormatting",
        patch: { brightness: 10 },
      }),
    ).toThrow();

    // Read operations do not broadcast LIBRARY_CHANGED
    const books = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "listBooks",
      query: { sortBy: "recent" },
    })) as Array<{ id: string }>;
    expect(books.length).toBeGreaterThanOrEqual(4);
    expect(aliveWin.webContents.send).not.toHaveBeenCalled();

    const formatting = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateReaderFormatting",
      patch: { fontSizePx: 21 },
    })) as { fontSizePx: number };
    expect(formatting.fontSizePx).toBe(21);
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "formatting",
    });
    expect(destroyedWin.webContents.send).not.toHaveBeenCalled();

    const bookId = books[0]?.id ?? "book-sample-1";
    const updatedBook = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateReadingProgress",
      bookId,
      progress: { currentPage: 12 },
    })) as { currentPage: number };
    expect(updatedBook.currentPage).toBe(12);
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
      bookId,
    });

    const editedBook = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateBook",
      bookId,
      patch: { title: "Edited in handler" },
    })) as { title: string };
    expect(editedBook.title).toBe("Edited in handler");
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
      bookId,
    });

    expect(
      await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "getSpokenPlace", bookId }),
    ).toBeNull();
    const savedSpokenPlace = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "saveSpokenPlace",
      bookId,
      input: {
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        quote: "Inhabited space.",
        sectionIndex: 1,
      },
    })) as Record<string, unknown>;
    expect(savedSpokenPlace).toEqual({
      id: bookId,
      bookId,
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "Inhabited space.",
      sectionIndex: 1,
    });
    expect(Object.keys(savedSpokenPlace).sort()).toEqual([
      "bookId",
      "cfi",
      "id",
      "quote",
      "sectionIndex",
    ]);
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "spokenPlace",
      bookId,
    });
    expect(await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "getSpokenPlace", bookId })).toEqual(
      savedSpokenPlace,
    );
    await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "clearSpokenPlace", bookId });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "spokenPlace",
      bookId,
    });
    expect(
      await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "getSpokenPlace", bookId }),
    ).toBeNull();

    const createdHighlight = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createHighlight",
      input: {
        bookId,
        color: "botanical-sage",
        anchor: {
          cfi: "epubcfi(/6/4!/4/10,/1:0,/1:5)",
          chapterId: "sample-1-ch-01",
          pageNumber: 12,
          quote: "quiet",
        },
      },
    })) as { id: string; bookId: string };
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "annotations",
      bookId,
    });

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateHighlight",
      highlightId: createdHighlight.id,
      patch: { color: "cerulean" },
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "annotations",
      bookId,
    });

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "deleteHighlight",
      highlightId: createdHighlight.id,
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "annotations",
    });

    expect(() =>
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "createPronunciationEntry",
        input: { phrase: "Bad.", respelling: "Okay" },
      }),
    ).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "createPronunciationEntry",
        input: { phrase: "Good", respelling: "Bad1" },
      }),
    ).toThrow();
    const createdPronunciation = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createPronunciationEntry",
      input: { phrase: "Siobhan", respelling: "Shiv-awn" },
    })) as {
      id: string;
      phrase: string;
      respelling: string;
    };
    expect(createdPronunciation).toMatchObject({
      id: "pronunciation::global::siobhan",
      phrase: "Siobhan",
      respelling: "Shiv-awn",
    });
    expect("deviceId" in createdPronunciation).toBe(false);
    expect("deletedAt" in createdPronunciation).toBe(false);
    expect(controller.invalidatePronunciationLexiconCache).toHaveBeenCalled();
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "pronunciation",
    });
    expect(await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "listPronunciationEntries" })).toEqual(
      [createdPronunciation],
    );
    const updatedPronunciation = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updatePronunciationEntry",
      entryId: createdPronunciation.id,
      patch: { respelling: "Shiv-awn-n" },
    })) as { respelling: string };
    expect(updatedPronunciation.respelling).toBe("Shiv-awn-n");
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "pronunciation",
    });
    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "deletePronunciationEntry",
      entryId: createdPronunciation.id,
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "pronunciation",
    });

    const renamedCollection = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateCollection",
      collectionId: "col-alpha",
      input: {
        name: "Renamed Notes",
        icon: { kind: "lucide", name: "book-open", color: null },
      },
    })) as { name: string; icon: unknown };
    expect(renamedCollection.name).toBe("Renamed Notes");
    expect(renamedCollection.icon).toEqual({ kind: "lucide", name: "book-open", color: null });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });

    const childCollection = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: {
        name: "Nested Notes",
        parentId: "col-alpha",
        icon: { kind: "emoji", emoji: "📚" },
      },
    })) as { id: string; parentId: string | null; icon: unknown };
    expect(childCollection.parentId).toBe("col-alpha");
    expect(childCollection.icon).toEqual({ kind: "emoji", emoji: "📚" });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });

    const movedCollection = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "moveCollection",
      collectionId: childCollection.id,
      input: { parentId: null },
    })) as { id: string; parentId: string | null };
    expect(movedCollection.parentId).toBeNull();
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "unassignBookFromCollection",
      bookId: "book-sample-1",
      collectionId: "col-alpha",
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
      bookId: "book-sample-1",
    });

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "deleteCollection",
      collectionId: "col-alpha",
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });

    const createdPaletteEntry = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createHighlightPaletteEntry",
      input: { name: "Study Blue", color: "#3a7d44" },
    })) as { id: string };
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "palette",
    });
    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateHighlightPaletteEntry",
      id: createdPaletteEntry.id,
      patch: { name: "Ocean" },
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "palette",
    });
    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "deleteHighlightPaletteEntry",
      id: createdPaletteEntry.id,
      options: {},
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "palette",
    });

    const depthRoot = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Depth Root" },
    })) as { id: string };
    const depthChild = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Depth Child", parentId: depthRoot.id },
    })) as { id: string };
    const depthGrandchild = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Depth Grandchild", parentId: depthChild.id },
    })) as { id: string };
    const depthOtherRoot = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Depth Other Root" },
    })) as { id: string };
    const depthOtherChild = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Depth Other Child", parentId: depthOtherRoot.id },
    })) as { id: string };

    // Failed mutations do not broadcast LIBRARY_CHANGED
    aliveWin.webContents.send.mockClear();
    await expect(
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "updateReadingProgress",
        bookId: "missing-book",
        progress: { currentPage: 1 },
      }),
    ).rejects.toThrow();
    await expect(
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "moveCollection",
        collectionId: "missing-col",
        input: { parentId: null },
      }),
    ).rejects.toThrow();
    await expect(
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "createCollection",
        input: { name: "Depth Too Deep", parentId: depthGrandchild.id },
      }),
    ).rejects.toThrow(/3 levels/i);
    await expect(
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "moveCollection",
        collectionId: depthChild.id,
        input: { parentId: depthOtherChild.id },
      }),
    ).rejects.toThrow(/3 levels/i);
    expect(aliveWin.webContents.send).not.toHaveBeenCalled();
  });

  it("validates WINDOW_OPEN_BOOK payloads and delegates to onOpenBookWindow", async () => {
    const { controller } = createFakeController();
    const onOpenBookWindow = vi.fn(async () => undefined);

    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      createTestLibraryRepository(),
      onOpenBookWindow,
    );

    expect(() => invoke(IPC_CHANNELS.WINDOW_OPEN_BOOK, "")).toThrow();
    expect(() => invoke(IPC_CHANNELS.WINDOW_OPEN_BOOK, "   ")).toThrow();
    expect(() => invoke(IPC_CHANNELS.WINDOW_OPEN_BOOK, 42)).toThrow();
    expect(onOpenBookWindow).not.toHaveBeenCalled();

    await expect(
      invoke(IPC_CHANNELS.WINDOW_OPEN_BOOK, "  book-sample-1  "),
    ).resolves.toBeUndefined();
    expect(onOpenBookWindow).toHaveBeenCalledWith("book-sample-1");
  });

  it("routes TTS audio stream frames only to the subscribed audio host sender and validates acks", async () => {
    const { controller, emitAudioFrame } = createFakeController();
    const audioHostSender = {
      isDestroyed: () => false,
      send: vi.fn(),
    };
    const otherWindow = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    electronMocks.windows.push(otherWindow);

    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
    );

    const subscribeHandler = electronMocks.handlers.get(IPC_CHANNELS.TTS_AUDIO_SUBSCRIBE);
    const unsubscribeHandler = electronMocks.handlers.get(IPC_CHANNELS.TTS_AUDIO_UNSUBSCRIBE);
    expect(subscribeHandler).toBeDefined();
    expect(unsubscribeHandler).toBeDefined();

    await subscribeHandler?.({ sender: audioHostSender });
    const frame = {
      event: { type: "started", session_id: "sess-1", total_sentences: 1, timestamp_ms: 10 },
    };
    emitAudioFrame(frame);

    expect(audioHostSender.send).toHaveBeenCalledWith(IPC_CHANNELS.TTS_AUDIO_FRAME, frame);
    expect(otherWindow.webContents.send).not.toHaveBeenCalled();

    expect(() => invoke(IPC_CHANNELS.TTS_AUDIO_ACK, { type: "ack", session_id: "" })).toThrow();
    await invoke(IPC_CHANNELS.TTS_AUDIO_ACK, {
      type: "ack",
      session_id: "sess-1",
      sentence_index: 0,
    });
    expect(controller.sendTtsAck).toHaveBeenCalledWith({
      type: "ack",
      session_id: "sess-1",
      sentence_index: 0,
    });

    await unsubscribeHandler?.({ sender: audioHostSender });
    audioHostSender.send.mockClear();
    emitAudioFrame(frame);
    expect(audioHostSender.send).not.toHaveBeenCalled();
  });

  it("detaches the audio host subscription when the subscribed renderer is destroyed", async () => {
    const { controller, emitAudioFrame } = createFakeController();
    const listeners = new Map<string, Set<() => void>>();
    let destroyed = false;
    const audioHostSender = {
      isDestroyed: () => destroyed,
      send: vi.fn(),
      once: vi.fn((event: string, fn: () => void) => {
        const set = listeners.get(event) ?? new Set();
        set.add(fn);
        listeners.set(event, set);
      }),
      removeListener: vi.fn((event: string, fn: () => void) => {
        listeners.get(event)?.delete(fn);
      }),
    };

    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
    );

    const subscribeHandler = electronMocks.handlers.get(IPC_CHANNELS.TTS_AUDIO_SUBSCRIBE);
    await subscribeHandler?.({ sender: audioHostSender });

    destroyed = true;
    for (const fn of listeners.get("destroyed") ?? []) {
      fn();
    }

    const frame = {
      event: { type: "started", session_id: "sess-d", total_sentences: 1, timestamp_ms: 10 },
    };
    emitAudioFrame(frame);
    expect(audioHostSender.send).not.toHaveBeenCalled();
    expect(audioHostSender.removeListener).toHaveBeenCalledWith(
      "render-process-gone",
      expect.any(Function),
    );
  });

  it("resolves Reading Room ownerBookId on TTS_SPEAK and owner-attributed Stop, and opens Settings on WINDOW_OPEN_SETTINGS", async () => {
    const { controller } = createFakeController();
    const onOpenSettings = vi.fn(async () => {});
    const stopReadAloud = vi.fn(async () => {});

    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      {
        onOpenSettings,
        stopReadAloud,
        resolveOwnerBookId: (webContentsId) => (webContentsId === 42 ? "book-epub-1" : null),
      },
    );

    const speakHandler = electronMocks.handlers.get(IPC_CHANNELS.TTS_SPEAK);
    await speakHandler?.({ sender: { id: 42 } }, { text: "Hello chapter." });
    expect(controller.speak).toHaveBeenCalledWith({ text: "Hello chapter." }, "book-epub-1");

    const stopHandler = electronMocks.handlers.get(IPC_CHANNELS.READ_ALOUD_STOP);
    await stopHandler?.({ sender: { id: 42 } }, {});
    expect(stopReadAloud).toHaveBeenLastCalledWith({}, "book-epub-1");
    await stopHandler?.({ sender: { id: 99 } }, {});
    expect(stopReadAloud).toHaveBeenLastCalledWith({});

    await invoke(IPC_CHANNELS.WINDOW_OPEN_SETTINGS);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    await invoke(IPC_CHANNELS.WINDOW_OPEN_SETTINGS, { section: "read-aloud" });
    expect(onOpenSettings).toHaveBeenLastCalledWith({ section: "read-aloud" });
    expect(() => invoke(IPC_CHANNELS.WINDOW_OPEN_SETTINGS, { section: "pitch" })).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.WINDOW_OPEN_SETTINGS, { section: "read-aloud", focus: "sleep-timer" }),
    ).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.WINDOW_OPEN_SETTINGS, { section: "read-aloud", focus: "pitch" }),
    ).toThrow();
  });

  it("validates and delegates Read-Aloud sleep timer actions and owner-attributed chapter signals", async () => {
    const { controller } = createFakeController();
    const timerSnapshot = {
      mode: "15m",
      remainingMs: 900000,
      ownerBookId: "book-epub-1",
      ownerSessionId: "sess-1",
      endOfChapter: null,
      playback: "speaking",
      available: true,
      lastChange: "armed",
    };
    Object.assign(controller, {
      setReadAloudSleepTimer: vi.fn(() => timerSnapshot),
      reportReadAloudActiveChapter: vi.fn(),
      reportReadAloudChapterBoundary: vi.fn(async () => ({ stopRequested: true })),
    });

    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      {
        resolveOwnerBookId: (webContentsId) => (webContentsId === 42 ? "book-epub-1" : null),
      },
    );

    expect(() => invoke(IPC_CHANNELS.READ_ALOUD_TIMER_SET, { mode: "10m" })).toThrow();
    expect(() => invoke(IPC_CHANNELS.READ_ALOUD_TIMER_SET, { mode: "15m", extra: true })).toThrow();
    expect(controller.setReadAloudSleepTimer).not.toHaveBeenCalled();

    const setHandler = electronMocks.handlers.get(IPC_CHANNELS.READ_ALOUD_TIMER_SET);
    expect(await setHandler?.({ sender: { id: 42 } }, { mode: "15m" })).toEqual(timerSnapshot);
    expect(controller.setReadAloudSleepTimer).toHaveBeenLastCalledWith(
      { mode: "15m" },
      "book-epub-1",
    );

    expect(() => invoke(IPC_CHANNELS.READ_ALOUD_ACTIVE_CHAPTER, { chapterKey: "" })).toThrow();
    const activeHandler = electronMocks.handlers.get(IPC_CHANNELS.READ_ALOUD_ACTIVE_CHAPTER);
    const activeRequest = { chapterKey: "ch-1", sectionIndex: 0, isFinalChapter: false };
    await activeHandler?.({ sender: { id: 42 } }, activeRequest);
    expect(controller.reportReadAloudActiveChapter).toHaveBeenLastCalledWith(
      activeRequest,
      "book-epub-1",
    );

    expect(() =>
      invoke(IPC_CHANNELS.READ_ALOUD_CHAPTER_BOUNDARY, {
        chapterKey: "ch-1",
        sectionIndex: 0,
        isBookEnd: "yes",
      }),
    ).toThrow();
    const boundaryHandler = electronMocks.handlers.get(IPC_CHANNELS.READ_ALOUD_CHAPTER_BOUNDARY);
    const boundaryRequest = { chapterKey: "ch-1", sectionIndex: 0, isBookEnd: false };
    await expect(boundaryHandler?.({ sender: { id: 42 } }, boundaryRequest)).resolves.toEqual({
      stopRequested: true,
    });
    expect(controller.reportReadAloudChapterBoundary).toHaveBeenLastCalledWith(
      boundaryRequest,
      "book-epub-1",
    );
  });

  it("retrieves and broadcasts active-book playback config and refreshes after narration mutations", async () => {
    const { controller, emitPlaybackConfig, unsubPlaybackConfig } = createFakeController();
    const config = {
      speed: 1.5,
      volume: 0.9,
      nativeSpeed: false,
      ownerBookId: "book-sample-1",
    };
    controller.getTtsPlaybackConfig.mockResolvedValue(config);
    const aliveWin = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    const destroyedWin = {
      isDestroyed: () => true,
      webContents: { send: vi.fn() },
    };
    electronMocks.windows.push(aliveWin, destroyedWin);
    const libraryRepository = createTestLibraryRepository();

    const unregister = registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      libraryRepository,
    );

    await expect(invoke(IPC_CHANNELS.TTS_PLAYBACK_CONFIG_GET)).resolves.toEqual(config);
    expect(controller.getTtsPlaybackConfig).toHaveBeenCalledTimes(1);

    emitPlaybackConfig(config);
    expect(aliveWin.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.TTS_PLAYBACK_CONFIG_CHANGED,
      config,
    );
    expect(destroyedWin.webContents.send).not.toHaveBeenCalled();

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateNarrationSettings",
      bookId: "book-sample-1",
      patch: { speed: 1.5 },
    });
    expect(controller.refreshTtsPlaybackConfig).toHaveBeenCalled();
    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "clearNarrationSetting",
      bookId: "book-sample-1",
      field: "speed",
    });
    expect(controller.refreshTtsPlaybackConfig).toHaveBeenCalledTimes(2);
    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "resetNarrationSettings",
      bookId: "book-sample-1",
    });
    expect(controller.refreshTtsPlaybackConfig).toHaveBeenCalledTimes(3);

    aliveWin.webContents.send.mockClear();
    unregister();
    expect(unsubPlaybackConfig).toHaveBeenCalledTimes(1);
    emitPlaybackConfig(config);
    expect(aliveWin.webContents.send).not.toHaveBeenCalled();
  });

  it("toggles audioHostConnected on subscribe/detach and validates TTS_PLAYBACK_PROGRESS payloads", async () => {
    const { controller } = createFakeController();
    const listeners = new Map<string, Set<() => void>>();
    let destroyed = false;
    const audioHostSender = {
      isDestroyed: () => destroyed,
      send: vi.fn(),
      once: vi.fn((event: string, fn: () => void) => {
        const set = listeners.get(event) ?? new Set();
        set.add(fn);
        listeners.set(event, set);
      }),
      removeListener: vi.fn((event: string, fn: () => void) => {
        listeners.get(event)?.delete(fn);
      }),
    };

    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
    );

    const subscribeHandler = electronMocks.handlers.get(IPC_CHANNELS.TTS_AUDIO_SUBSCRIBE);
    const unsubscribeHandler = electronMocks.handlers.get(IPC_CHANNELS.TTS_AUDIO_UNSUBSCRIBE);

    await subscribeHandler?.({ sender: audioHostSender });
    expect(controller.setAudioHostConnected).toHaveBeenLastCalledWith(true);

    expect(() =>
      invoke(IPC_CHANNELS.TTS_PLAYBACK_PROGRESS, {
        session_id: "",
        sentence_index: 0,
        text: "Bad",
        total_sentences: 1,
      }),
    ).toThrow();
    expect(controller.reportTtsPlaybackProgress).not.toHaveBeenCalled();

    const validProgress = {
      session_id: "sess-1",
      sentence_index: 1,
      text: "Second sentence.",
      total_sentences: 3,
    };
    await invoke(IPC_CHANNELS.TTS_PLAYBACK_PROGRESS, validProgress);
    expect(controller.reportTtsPlaybackProgress).toHaveBeenCalledWith(validProgress);

    await unsubscribeHandler?.({ sender: audioHostSender });
    expect(controller.setAudioHostConnected).toHaveBeenLastCalledWith(false);

    await subscribeHandler?.({ sender: audioHostSender });
    expect(controller.setAudioHostConnected).toHaveBeenLastCalledWith(true);

    destroyed = true;
    for (const fn of listeners.get("destroyed") ?? []) {
      fn();
    }
    expect(controller.setAudioHostConnected).toHaveBeenLastCalledWith(false);
  });

  it("exposes MCP server status, retry, and status broadcasts through IPC", async () => {
    const { controller } = createFakeController();
    const aliveWin = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    const destroyedWin = {
      isDestroyed: () => true,
      webContents: { send: vi.fn() },
    };
    electronMocks.windows.push(aliveWin, destroyedWin);

    const statusListeners = new Set<(status: unknown) => void>();
    const initialStatus = { status: "stopped", url: null, token: null, error: null };
    const runningStatus = {
      status: "running",
      url: "http://127.0.0.1:38471/mcp",
      token: "a".repeat(64),
      error: null,
    };
    const rotatedStatus = {
      status: "running",
      url: "http://127.0.0.1:38471/mcp",
      token: "b".repeat(64),
      error: null,
    };
    const onStatusChanged = vi.fn((listener: (status: unknown) => void) => {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    });
    const mcpServer = {
      getStatus: vi.fn(() => initialStatus),
      retry: vi.fn(async () => runningStatus),
      regenerateToken: vi.fn(async () => rotatedStatus),
      onStatusChanged,
    };

    const unregister = registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      { mcpServer },
    );

    expect(invoke(IPC_CHANNELS.MCP_SERVER_STATUS_GET)).toEqual(initialStatus);
    expect(mcpServer.getStatus).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.MCP_SERVER_RETRY)).resolves.toEqual(runningStatus);
    expect(mcpServer.retry).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.MCP_SERVER_REGENERATE_TOKEN)).resolves.toEqual(rotatedStatus);
    expect(mcpServer.regenerateToken).toHaveBeenCalledTimes(1);

    for (const listener of statusListeners) {
      listener(runningStatus);
    }
    expect(aliveWin.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.MCP_SERVER_STATUS_CHANGED,
      runningStatus,
    );
    expect(destroyedWin.webContents.send).not.toHaveBeenCalled();

    unregister();
    expect(statusListeners.size).toBe(0);
  });

  it("validates and delegates Custom Voice CRUD, VoiceDesign preview, audio fetch, and mic permission IPC", async () => {
    const { controller } = createFakeController();
    const onLibraryMutated = vi.fn();
    const exportCustomVoice = vi.fn(async (voiceId: string) =>
      voiceId === "voice-1"
        ? ({ status: "exported" } as const)
        : ({ status: "error", message: CUSTOM_VOICE_EXPORT_FAILED_MESSAGE } as const),
    );
    const importCustomVoices = vi.fn(
      async (): Promise<CustomVoiceImportResult> => ({
        status: "completed",
        outcomes: [
          {
            status: "imported" as const,
            fileName: "Shared Voice.zip",
            voiceId: "shared-voice",
            voiceName: "Shared Voice",
          },
          {
            status: "rejected" as const,
            fileName: "Broken.zip",
            message: "This archive is invalid.",
          },
        ],
      }),
    );
    const voiceTransfer: VoiceTransferIpcPort = { exportCustomVoice, importCustomVoices };
    const unregister = registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      { onLibraryMutated, voiceTransfer },
    );

    expect(() => invoke(IPC_CHANNELS.VOICES_CREATE, { name: "" })).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.VOICES_CREATE, {
        name: "Injected Provenance",
        language: "en",
        source: "cloned",
        wavBytes: new Uint8Array([82, 73, 70, 70]),
        createdWith: {
          providerId: "qwen3-tts-base",
          modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
        },
      }),
    ).toThrow();
    expect(() => invoke(IPC_CHANNELS.VOICES_UPDATE, { id: "../bad" })).toThrow();
    expect(() => invoke(IPC_CHANNELS.VOICES_DELETE, "../bad")).toThrow();
    expect(() => invoke(IPC_CHANNELS.VOICES_GET_AUDIO, "a/b")).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.VOICE_DESIGN_PREVIEW, { text: "   ", instruct: "Warm" }),
    ).toThrow();
    expect(controller.createCustomVoice).not.toHaveBeenCalled();

    expect(invoke(IPC_CHANNELS.VOICES_LIST)).toEqual([]);
    expect(controller.listCustomVoices).toHaveBeenCalledTimes(1);

    const wavBytes = new Uint8Array([82, 73, 70, 70]);
    await invoke(IPC_CHANNELS.VOICES_CREATE, {
      name: "  Narrator  ",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    expect(controller.createCustomVoice).toHaveBeenCalledWith({
      name: "Narrator",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    expect(onLibraryMutated).toHaveBeenLastCalledWith({ kind: "library" });

    await invoke(IPC_CHANNELS.VOICES_UPDATE, {
      id: "voice-1",
      name: "Updated",
      orbPalette: "sage",
    });
    expect(controller.updateCustomVoice).toHaveBeenCalledWith({
      id: "voice-1",
      name: "Updated",
      orbPalette: "sage",
    });
    expect(onLibraryMutated).toHaveBeenLastCalledWith({ kind: "library" });

    onLibraryMutated.mockClear();
    await expect(invoke(IPC_CHANNELS.VOICES_DELETE, "voice-1")).resolves.toBe(true);
    expect(controller.deleteCustomVoice).toHaveBeenCalledWith("voice-1");
    expect(onLibraryMutated).toHaveBeenCalledTimes(1);
    expect(onLibraryMutated).toHaveBeenLastCalledWith({ kind: "library" });

    controller.deleteCustomVoice.mockResolvedValueOnce(false);
    await expect(invoke(IPC_CHANNELS.VOICES_DELETE, "missing")).resolves.toBe(false);
    expect(onLibraryMutated).toHaveBeenCalledTimes(1);

    expect(invoke(IPC_CHANNELS.VOICES_GET_AUDIO, "voice-1")).toEqual(
      new Uint8Array([82, 73, 70, 70]),
    );
    expect(controller.getCustomVoiceAudio).toHaveBeenCalledWith("voice-1");

    expect(() => invoke(IPC_CHANNELS.VOICES_EXPORT, "../bad")).toThrow();
    expect(exportCustomVoice).not.toHaveBeenCalled();
    await expect(invoke(IPC_CHANNELS.VOICES_EXPORT, "voice-1")).resolves.toEqual({
      status: "exported",
    });
    expect(exportCustomVoice).toHaveBeenCalledWith("voice-1");
    await expect(invoke(IPC_CHANNELS.VOICES_EXPORT, "missing-voice")).resolves.toEqual({
      status: "error",
      message: CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
    });

    await expect(invoke(IPC_CHANNELS.VOICES_IMPORT)).resolves.toEqual({
      status: "completed",
      outcomes: [
        {
          status: "imported",
          fileName: "Shared Voice.zip",
          voiceId: "shared-voice",
          voiceName: "Shared Voice",
        },
        {
          status: "rejected",
          fileName: "Broken.zip",
          message: "This archive is invalid.",
        },
      ],
    });
    expect(importCustomVoices).toHaveBeenCalledTimes(1);

    await invoke(IPC_CHANNELS.VOICE_DESIGN_PREVIEW, {
      text: "Preview line.",
      instruct: "Warm voice",
      language: "en",
      expressiveness: 0.35,
    });
    expect(controller.previewVoiceDesign).toHaveBeenCalledWith({
      text: "Preview line.",
      instruct: "Warm voice",
      language: "en",
      expressiveness: 0.35,
    });

    await expect(invoke(IPC_CHANNELS.PERMISSIONS_REQUEST_MIC)).resolves.toBe("granted");
    expect(controller.requestMicrophonePermission).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.PERMISSIONS_REQUEST_ACCESSIBILITY)).resolves.toBe("granted");
    expect(controller.requestAccessibilityPermission).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.PERMISSIONS_REQUEST_INPUT_MONITORING)).resolves.toBe("prompt");
    expect(controller.requestInputMonitoringPermission).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.PERMISSIONS_REQUEST_SPEECH_RECOGNITION)).resolves.toBe(
      "denied",
    );
    expect(controller.requestSpeechRecognitionPermission).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.PERMISSIONS_REFRESH)).resolves.toEqual({
      workerConnected: true,
      refreshed: true,
    });
    expect(controller.refreshPermissions).toHaveBeenCalledTimes(1);

    expect(electronMocks.handlers.has(IPC_CHANNELS.DICTATION_DOWNLOAD_LANGUAGE)).toBe(false);
    expect(() => invoke(IPC_CHANNELS.DICTATION_DOWNLOAD_LANGUAGE)).toThrow(
      `Missing handler for ${IPC_CHANNELS.DICTATION_DOWNLOAD_LANGUAGE}`,
    );
    expect(controller.downloadDictationLanguage).not.toHaveBeenCalled();

    unregister();
    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
    );
    await expect(invoke(IPC_CHANNELS.VOICES_EXPORT, "voice-1")).rejects.toThrow(
      "Voice transfer service is unavailable.",
    );
    await expect(invoke(IPC_CHANNELS.VOICES_IMPORT)).rejects.toThrow(
      "Voice transfer service is unavailable.",
    );
  });

  it("broadcasts Library changes and notifies sync after Custom Voice mutations and successful imports", async () => {
    const { controller } = createFakeController();
    const aliveWin = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    electronMocks.windows.push(aliveWin);
    const onLibraryMutated = vi.fn();
    let importResult: CustomVoiceImportResult = { status: "cancelled" };
    const voiceTransfer: VoiceTransferIpcPort = {
      exportCustomVoice: vi.fn(async () => ({ status: "exported" as const })),
      importCustomVoices: vi.fn(async () => importResult),
    };
    const unregister = registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      { voiceTransfer, onLibraryMutated },
    );

    const wavBytes = new Uint8Array([82, 73, 70, 70]);
    await invoke(IPC_CHANNELS.VOICES_CREATE, {
      name: "Created Voice",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });
    expect(onLibraryMutated).toHaveBeenLastCalledWith({ kind: "library" });

    const callsBeforeImport = onLibraryMutated.mock.calls.length;
    await invoke(IPC_CHANNELS.VOICES_IMPORT);
    expect(onLibraryMutated).toHaveBeenCalledTimes(callsBeforeImport);

    for (const outcomes of [
      [],
      [{ status: "rejected" as const, fileName: "bad.zip", message: "Invalid." }],
      [{ status: "skipped-identical" as const, fileName: "same.zip", voiceName: "Same" }],
    ]) {
      importResult = { status: "completed", outcomes };
      await invoke(IPC_CHANNELS.VOICES_IMPORT);
      expect(onLibraryMutated).toHaveBeenCalledTimes(callsBeforeImport);
    }

    importResult = {
      status: "completed",
      outcomes: [
        {
          status: "imported-copy",
          fileName: "copy.zip",
          voiceId: "copy-voice",
          voiceName: "Copy Voice",
        },
      ],
    };
    await invoke(IPC_CHANNELS.VOICES_IMPORT);
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });
    expect(onLibraryMutated).toHaveBeenCalledWith({ kind: "library" });
    expect(onLibraryMutated).toHaveBeenCalledTimes(callsBeforeImport + 1);
    unregister();
  });

  it("validates preview_book_id against active books and rejects owned or append preview requests", async () => {
    const repo = createTestLibraryRepository();
    const { controller } = createFakeController();
    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      repo,
      undefined,
      {
        resolveOwnerBookId: (webContentsId) => (webContentsId === 42 ? "book-sample-1" : null),
      },
    );
    const speakHandler = electronMocks.handlers.get(IPC_CHANNELS.TTS_SPEAK);

    await speakHandler?.(
      { sender: { id: 99 } },
      { text: "Hello preview.", preview_book_id: "book-sample-1" },
    );
    expect(controller.speak).toHaveBeenLastCalledWith({
      text: "Hello preview.",
      preview_book_id: "book-sample-1",
    });

    await expect(
      speakHandler?.(
        { sender: { id: 99 } },
        { text: "Hello preview.", preview_book_id: "missing-book" },
      ),
    ).rejects.toThrow(/Preview book not found/i);
    expect(controller.speak).toHaveBeenCalledTimes(1);

    expect(() =>
      speakHandler?.(
        { sender: { id: 42 } },
        { text: "Hello preview.", preview_book_id: "book-sample-1" },
      ),
    ).toThrow(/owned Reading Room request/i);
    expect(() =>
      speakHandler?.(
        { sender: { id: 99 } },
        {
          text: "Hello preview.",
          policy: "append",
          session_id: "sess-1",
          preview_book_id: "book-sample-1",
        },
      ),
    ).toThrow(/append speech/i);
    expect(controller.speak).toHaveBeenCalledTimes(1);
  });
});
