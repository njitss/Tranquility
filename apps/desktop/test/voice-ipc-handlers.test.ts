import {
  CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
  type CustomVoiceImportResult,
  IPC_CHANNELS,
} from "@tranquility/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

import {
  type IpcHandlerController,
  type VoiceTransferIpcPort,
  registerIpcHandlers,
} from "../src/main/ipc-handlers.js";

function invoke(channel: string, ...args: unknown[]) {
  const handler = electronMocks.handlers.get(channel);
  if (!handler) {
    throw new Error(`Missing handler for ${channel}`);
  }
  return handler({}, ...args);
}

function createFakeVoiceController() {
  return {
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    getState: vi.fn(),
    refreshWorker: vi.fn(),
    listProviders: vi.fn(),
    loadModel: vi.fn(),
    unloadModel: vi.fn(),
    cancelModelDownload: vi.fn(),
    deleteModelCache: vi.fn(),
    speak: vi.fn(),
    controlSpeech: vi.fn(),
    setReadAloudSleepTimer: vi.fn(),
    reportReadAloudActiveChapter: vi.fn(),
    reportReadAloudChapterBoundary: vi.fn(),
    subscribeToTtsAudioStream: vi.fn(() => () => {}),
    sendTtsAck: vi.fn(),
    getTtsPlaybackConfig: vi.fn(),
    reportTtsPlaybackProgress: vi.fn(),
    invalidatePronunciationLexiconCache: vi.fn(),
    refreshTtsPlaybackConfig: vi.fn(),
    onTtsPlaybackConfigChanged: vi.fn(() => () => {}),
    downloadDictationLanguage: vi.fn(),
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
    requestMicrophonePermission: vi.fn(async () => "granted"),
    requestAccessibilityPermission: vi.fn(async () => "granted"),
    requestInputMonitoringPermission: vi.fn(async () => "prompt"),
    requestSpeechRecognitionPermission: vi.fn(async () => "denied"),
    refreshPermissions: vi.fn(async () => ({ workerConnected: true, refreshed: true })),
    setAudioHostConnected: vi.fn(),
    onSettingsChanged: vi.fn(() => () => {}),
    onStateChanged: vi.fn(() => () => {}),
  } satisfies IpcHandlerController;
}

describe("Custom Voice IPC handlers", () => {
  beforeEach(() => {
    electronMocks.handlers.clear();
    electronMocks.handle.mockClear();
    electronMocks.removeHandler.mockClear();
    electronMocks.windows.length = 0;
    electronMocks.getAllWindows.mockClear();
  });

  it("validates and delegates Custom Voice CRUD, export/import, VoiceDesign preview, and audio fetch IPC", async () => {
    const controller = createFakeVoiceController();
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
      controller,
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

    await expect(invoke(IPC_CHANNELS.VOICES_DELETE, "voice-1")).resolves.toBe(true);
    expect(controller.deleteCustomVoice).toHaveBeenCalledWith("voice-1");
    controller.deleteCustomVoice.mockResolvedValueOnce(false);
    await expect(invoke(IPC_CHANNELS.VOICES_DELETE, "missing")).resolves.toBe(false);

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

    unregister();
  });

  it("delegates microphone and permission requests and rejects unavailable voice transfer", async () => {
    const controller = createFakeVoiceController();
    const unregister = registerIpcHandlers(
      controller,
      vi.fn(async () => true),
    );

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

    await expect(invoke(IPC_CHANNELS.VOICES_EXPORT, "voice-1")).rejects.toThrow(
      "Voice transfer service is unavailable.",
    );
    await expect(invoke(IPC_CHANNELS.VOICES_IMPORT)).rejects.toThrow(
      "Voice transfer service is unavailable.",
    );
    unregister();
  });

  it("broadcasts Library changes and notifies sync after create, update, true delete, and successful imports", async () => {
    const controller = createFakeVoiceController();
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
      controller,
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
    expect(onLibraryMutated).toHaveBeenCalledTimes(1);
    expect(onLibraryMutated).toHaveBeenLastCalledWith({ kind: "library" });

    await expect(
      invoke(IPC_CHANNELS.VOICES_UPDATE, { id: "voice-1", name: "Updated Voice" }),
    ).resolves.toEqual({ updated: { id: "voice-1", name: "Updated Voice" } });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });
    expect(onLibraryMutated).toHaveBeenCalledTimes(2);
    expect(onLibraryMutated).toHaveBeenLastCalledWith({ kind: "library" });

    await expect(invoke(IPC_CHANNELS.VOICES_DELETE, "voice-1")).resolves.toBe(true);
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });
    expect(onLibraryMutated).toHaveBeenCalledTimes(3);

    const sendsBeforeFalseDelete = aliveWin.webContents.send.mock.calls.length;
    controller.deleteCustomVoice.mockResolvedValueOnce(false);
    await expect(invoke(IPC_CHANNELS.VOICES_DELETE, "missing")).resolves.toBe(false);
    expect(aliveWin.webContents.send).toHaveBeenCalledTimes(sendsBeforeFalseDelete);
    expect(onLibraryMutated).toHaveBeenCalledTimes(3);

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
    const sendsBeforeCopyImport = aliveWin.webContents.send.mock.calls.length;
    await invoke(IPC_CHANNELS.VOICES_IMPORT);
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });
    expect(aliveWin.webContents.send).toHaveBeenCalledTimes(sendsBeforeCopyImport + 1);
    expect(onLibraryMutated).toHaveBeenCalledWith({ kind: "library" });
    expect(onLibraryMutated).toHaveBeenCalledTimes(callsBeforeImport + 1);

    importResult = {
      status: "completed",
      outcomes: [
        {
          status: "imported",
          fileName: "imported.zip",
          voiceId: "imported-voice",
          voiceName: "Imported Voice",
        },
      ],
    };
    const sendsBeforeImported = aliveWin.webContents.send.mock.calls.length;
    await invoke(IPC_CHANNELS.VOICES_IMPORT);
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });
    expect(aliveWin.webContents.send).toHaveBeenCalledTimes(sendsBeforeImported + 1);
    expect(onLibraryMutated).toHaveBeenLastCalledWith({ kind: "library" });
    expect(onLibraryMutated).toHaveBeenCalledTimes(callsBeforeImport + 2);
    unregister();
  });
});
