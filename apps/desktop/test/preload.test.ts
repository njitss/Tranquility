import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TranquilityBridge } from "@tranquility/shared";
import { IPC_CHANNELS } from "@tranquility/shared/ipc-channels";
import { describe, expect, it, vi } from "vitest";

const electronPreloadMocks = vi.hoisted(() => {
  let exposedName: string | null = null;
  let exposedBridge: TranquilityBridge | null = null;
  const invoke = vi.fn(async () => undefined);
  const listeners = new Map<string, Set<(event: unknown, payload: unknown) => void>>();
  const on = vi.fn((channel: string, handler: (event: unknown, payload: unknown) => void) => {
    const set = listeners.get(channel) ?? new Set();
    set.add(handler);
    listeners.set(channel, set);
  });
  const removeListener = vi.fn(
    (channel: string, handler: (event: unknown, payload: unknown) => void) => {
      listeners.get(channel)?.delete(handler);
    },
  );

  return {
    exposeInMainWorld: vi.fn((name: string, bridge: TranquilityBridge) => {
      exposedName = name;
      exposedBridge = bridge;
    }),
    invoke,
    on,
    removeListener,
    listeners,
    getExposed: () => ({ name: exposedName, bridge: exposedBridge }),
  };
});

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: electronPreloadMocks.exposeInMainWorld,
  },
  ipcRenderer: {
    invoke: electronPreloadMocks.invoke,
    on: electronPreloadMocks.on,
    removeListener: electronPreloadMocks.removeListener,
  },
}));

import "../src/preload/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

describe("preload bridge", () => {
  it("exposes Custom Voice and microphone permission methods without importing zod", async () => {
    const preloadSource = readFileSync(join(__dirname, "../src/preload/index.ts"), "utf-8");
    expect(preloadSource).not.toMatch(/from\s+["']zod["']/);

    const { name, bridge } = electronPreloadMocks.getExposed();
    expect(name).toBe("tranquility");
    expect(bridge).not.toBeNull();
    expect(bridge?.usesNativeNowPlaying).toBe(process.platform === "darwin");

    await bridge?.libraryCall?.({
      method: "moveCollection",
      collectionId: "col-1",
      input: { parentId: "col-2" },
    });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CALL, {
      method: "moveCollection",
      collectionId: "col-1",
      input: { parentId: "col-2" },
    });

    await bridge?.libraryCall?.({
      method: "createCollection",
      input: { name: "Nested", parentId: "col-1" },
    });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Nested", parentId: "col-1" },
    });

    await bridge?.listCustomVoices?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.VOICES_LIST);

    const wavBytes = new Uint8Array([82, 73, 70, 70]);
    await bridge?.createCustomVoice?.({
      name: "Voice",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.VOICES_CREATE, {
      name: "Voice",
      language: "en",
      source: "cloned",
      wavBytes,
    });

    await bridge?.updateCustomVoice?.({ id: "v1", name: "Voice 2" });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.VOICES_UPDATE, {
      id: "v1",
      name: "Voice 2",
    });

    await bridge?.deleteCustomVoice?.("v1");
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.VOICES_DELETE, "v1");

    await bridge?.getCustomVoiceAudio?.("v1");
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.VOICES_GET_AUDIO,
      "v1",
    );

    await bridge?.previewVoiceDesign?.({ text: "Hi.", instruct: "Warm" });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.VOICE_DESIGN_PREVIEW,
      { text: "Hi.", instruct: "Warm" },
    );

    await bridge?.requestMicrophonePermission?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.PERMISSIONS_REQUEST_MIC,
    );

    await bridge?.requestAccessibilityPermission?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.PERMISSIONS_REQUEST_ACCESSIBILITY,
    );

    await bridge?.requestInputMonitoringPermission?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.PERMISSIONS_REQUEST_INPUT_MONITORING,
    );

    await bridge?.requestSpeechRecognitionPermission?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.PERMISSIONS_REQUEST_SPEECH_RECOGNITION,
    );

    await bridge?.refreshPermissions?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.PERMISSIONS_REFRESH);

    await bridge?.downloadDictationLanguage?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.DICTATION_DOWNLOAD_LANGUAGE,
    );

    await bridge?.libraryCall?.({ method: "listPronunciationEntries" });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CALL, {
      method: "listPronunciationEntries",
    });
    await bridge?.libraryCall?.({
      method: "createPronunciationEntry",
      input: { phrase: "Siobhan", respelling: "Shiv-awn" },
    });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createPronunciationEntry",
      input: { phrase: "Siobhan", respelling: "Shiv-awn" },
    });
    await bridge?.libraryCall?.({
      method: "updatePronunciationEntry",
      entryId: "pronunciation::global::siobhan",
      patch: { respelling: "Shiv-awn-n" },
    });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updatePronunciationEntry",
      entryId: "pronunciation::global::siobhan",
      patch: { respelling: "Shiv-awn-n" },
    });
    await bridge?.libraryCall?.({
      method: "deletePronunciationEntry",
      entryId: "pronunciation::global::siobhan",
    });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CALL, {
      method: "deletePronunciationEntry",
      entryId: "pronunciation::global::siobhan",
    });
    await bridge?.libraryCall?.({ method: "getSpokenPlace", bookId: "book-1" });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CALL, {
      method: "getSpokenPlace",
      bookId: "book-1",
    });
    await bridge?.libraryCall?.({
      method: "saveSpokenPlace",
      bookId: "book-1",
      input: {
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        quote: "Inhabited space transcends geometrical space.",
        sectionIndex: 2,
      },
    });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CALL, {
      method: "saveSpokenPlace",
      bookId: "book-1",
      input: {
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        quote: "Inhabited space transcends geometrical space.",
        sectionIndex: 2,
      },
    });
    await bridge?.libraryCall?.({ method: "clearSpokenPlace", bookId: "book-1" });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CALL, {
      method: "clearSpokenPlace",
      bookId: "book-1",
    });

    await bridge?.getMcpServerStatus?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.MCP_SERVER_STATUS_GET,
    );

    await bridge?.retryMcpServer?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.MCP_SERVER_RETRY);

    await bridge?.regenerateMcpServerToken?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.MCP_SERVER_REGENERATE_TOKEN,
    );

    await bridge?.openSettings?.({ section: "read-aloud" });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.WINDOW_OPEN_SETTINGS,
      { section: "read-aloud" },
    );
    const settingsFocusListener = vi.fn();
    const unsubSettingsFocus = bridge?.onSettingsFocus?.(settingsFocusListener);
    expect(unsubSettingsFocus).toBeTypeOf("function");
    expect(electronPreloadMocks.on).toHaveBeenLastCalledWith(
      IPC_CHANNELS.SETTINGS_FOCUS,
      expect.any(Function),
    );
    unsubSettingsFocus?.();
    expect(electronPreloadMocks.removeListener).toHaveBeenLastCalledWith(
      IPC_CHANNELS.SETTINGS_FOCUS,
      expect.any(Function),
    );

    const statusListener = vi.fn();
    const unsubscribe = bridge?.onMcpServerStatusChanged?.(statusListener);
    expect(electronPreloadMocks.on).toHaveBeenLastCalledWith(
      IPC_CHANNELS.MCP_SERVER_STATUS_CHANGED,
      expect.any(Function),
    );
    unsubscribe?.();
    expect(electronPreloadMocks.removeListener).toHaveBeenLastCalledWith(
      IPC_CHANNELS.MCP_SERVER_STATUS_CHANGED,
      expect.any(Function),
    );
  });

  it("retrieves and subscribes to active-book TTS playback config", async () => {
    const preloadSource = readFileSync(join(__dirname, "../src/preload/index.ts"), "utf-8");
    expect(preloadSource).not.toMatch(/from\s+["']zod["']/);

    const { bridge } = electronPreloadMocks.getExposed();
    expect(bridge).not.toBeNull();

    const config = {
      speed: 1.25,
      volume: 0.8,
      nativeSpeed: false,
      ownerBookId: "book-1",
    };
    await bridge?.getTtsPlaybackConfig?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.TTS_PLAYBACK_CONFIG_GET,
    );

    const listener = vi.fn();
    const unsubscribe = bridge?.onTtsPlaybackConfigChanged?.(listener);
    expect(unsubscribe).toBeTypeOf("function");
    expect(electronPreloadMocks.on).toHaveBeenLastCalledWith(
      IPC_CHANNELS.TTS_PLAYBACK_CONFIG_CHANGED,
      expect.any(Function),
    );
    for (const handler of electronPreloadMocks.listeners.get(
      IPC_CHANNELS.TTS_PLAYBACK_CONFIG_CHANGED,
    ) ?? []) {
      handler({}, config);
    }
    expect(listener).toHaveBeenCalledWith(config);

    unsubscribe?.();
    expect(electronPreloadMocks.removeListener).toHaveBeenLastCalledWith(
      IPC_CHANNELS.TTS_PLAYBACK_CONFIG_CHANGED,
      expect.any(Function),
    );
    for (const handler of electronPreloadMocks.listeners.get(
      IPC_CHANNELS.TTS_PLAYBACK_CONFIG_CHANGED,
    ) ?? []) {
      handler({}, config);
    }
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("maps dedicated sync bridge methods to IPC channels and unsubscribes state listeners cleanly", async () => {
    const preloadSource = readFileSync(join(__dirname, "../src/preload/index.ts"), "utf-8");
    expect(preloadSource).not.toMatch(/from\s+["']zod["']/);

    const { bridge } = electronPreloadMocks.getExposed();
    expect(bridge).not.toBeNull();
    expect(bridge?.platform).toBe(process.platform);

    await bridge?.getSyncState?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.SYNC_STATE_GET);

    await bridge?.detectSyncFolders?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.SYNC_DETECT_FOLDERS);

    await bridge?.pickSyncFolder?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.SYNC_PICK_FOLDER);

    await bridge?.connectSyncFolder?.("/Users/tester/Drive");
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.SYNC_CONNECT,
      "/Users/tester/Drive",
    );

    await bridge?.openICloudSettings?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.SYNC_OPEN_ICLOUD_SETTINGS,
    );

    await bridge?.getGoogleDriveAvailability?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_AVAILABILITY_GET,
    );

    await bridge?.connectGoogleDrive?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT,
    );

    await bridge?.cancelGoogleDriveConnect?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CANCEL_CONNECT,
    );

    const phaseListener = vi.fn();
    const unsubscribePhase = bridge?.onGoogleDriveConnectPhaseChanged?.(phaseListener);
    expect(unsubscribePhase).toBeTypeOf("function");
    expect(electronPreloadMocks.on).toHaveBeenCalledWith(
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT_PHASE_CHANGED,
      expect.any(Function),
    );
    for (const handler of electronPreloadMocks.listeners.get(
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT_PHASE_CHANGED,
    ) ?? []) {
      handler({}, "waiting");
    }
    expect(phaseListener).toHaveBeenCalledWith("waiting");
    unsubscribePhase?.();
    expect(electronPreloadMocks.removeListener).toHaveBeenLastCalledWith(
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT_PHASE_CHANGED,
      expect.any(Function),
    );

    await bridge?.disconnectSyncFolder?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.SYNC_DISCONNECT);

    await bridge?.setSyncPaused?.(true);
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.SYNC_SET_PAUSED,
      true,
    );

    await bridge?.syncNow?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.SYNC_NOW);

    await bridge?.listRemoteBooks?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.SYNC_LIST_REMOTE_BOOKS,
    );

    const listener = vi.fn();
    const unsubscribe = bridge?.onSyncStateChanged?.(listener);
    expect(unsubscribe).toBeTypeOf("function");
    expect(electronPreloadMocks.on).toHaveBeenCalledWith(
      IPC_CHANNELS.SYNC_STATE_CHANGED,
      expect.any(Function),
    );

    const state = {
      phase: "synced" as const,
      connectedFolderPath: "/Users/tester/Drive",
      lastSyncedAt: "2026-12-20T05:00:00.000Z",
      pendingCount: 1,
      errorReason: null,
    };
    for (const handler of electronPreloadMocks.listeners.get(IPC_CHANNELS.SYNC_STATE_CHANGED) ??
      []) {
      handler({}, state);
    }
    expect(listener).toHaveBeenCalledWith(state);

    unsubscribe?.();
    expect(electronPreloadMocks.removeListener).toHaveBeenCalledWith(
      IPC_CHANNELS.SYNC_STATE_CHANGED,
      expect.any(Function),
    );
    for (const handler of electronPreloadMocks.listeners.get(IPC_CHANNELS.SYNC_STATE_CHANGED) ??
      []) {
      handler({}, state);
    }
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("maps dedicated Library backup bridge methods to IPC channels and stays Zod-free", async () => {
    const preloadSource = readFileSync(join(__dirname, "../src/preload/index.ts"), "utf-8");
    expect(preloadSource).not.toMatch(/from\s+["']zod["']/);

    const { bridge } = electronPreloadMocks.getExposed();
    expect(bridge).not.toBeNull();

    await bridge?.exportLibraryBackup?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.LIBRARY_BACKUP_EXPORT,
    );

    await bridge?.prepareLibraryRestore?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_PREPARE,
    );

    await bridge?.confirmLibraryRestore?.("restore-token-1");
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CONFIRM,
      "restore-token-1",
    );

    await bridge?.cancelLibraryRestore?.("restore-token-1");
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CANCEL,
      "restore-token-1",
    );
  });

  it("invokes the validated Read-Aloud stop channel without a payload or with an expected session", async () => {
    const { bridge } = electronPreloadMocks.getExposed();
    await bridge?.stopReadAloud?.();
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.READ_ALOUD_STOP,
      undefined,
    );

    await bridge?.stopReadAloud?.({ expectedSessionId: "sess-1" });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.READ_ALOUD_STOP, {
      expectedSessionId: "sess-1",
    });
  });

  it("invokes the validated Read-Aloud sleep timer and chapter signal channels", async () => {
    const { bridge } = electronPreloadMocks.getExposed();
    await bridge?.setReadAloudSleepTimer?.({ mode: "15m" });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.READ_ALOUD_TIMER_SET,
      { mode: "15m" },
    );

    await bridge?.reportReadAloudActiveChapter?.({
      chapterKey: "ch-1",
      sectionIndex: 0,
      isFinalChapter: false,
    });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.READ_ALOUD_ACTIVE_CHAPTER,
      { chapterKey: "ch-1", sectionIndex: 0, isFinalChapter: false },
    );

    await bridge?.reportReadAloudChapterBoundary?.({
      chapterKey: "ch-1",
      sectionIndex: 0,
      isBookEnd: false,
    });
    expect(electronPreloadMocks.invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.READ_ALOUD_CHAPTER_BOUNDARY,
      { chapterKey: "ch-1", sectionIndex: 0, isBookEnd: false },
    );
  });

  it("delivers Read-Aloud commands through the IPC subscription and unsubscribes cleanly", () => {
    const preloadSource = readFileSync(join(__dirname, "../src/preload/index.ts"), "utf-8");
    expect(preloadSource).not.toMatch(/from\s+["']zod["']/);

    const { bridge } = electronPreloadMocks.getExposed();
    const listener = vi.fn();
    const unsubscribe = bridge?.onReadAloudCommand?.(listener);
    expect(unsubscribe).toBeTypeOf("function");
    expect(electronPreloadMocks.on).toHaveBeenCalledWith(
      IPC_CHANNELS.READ_ALOUD_COMMAND,
      expect.any(Function),
    );

    const message = { command: "next_paragraph" as const, expectedSessionId: "sess-1" };
    for (const handler of electronPreloadMocks.listeners.get(IPC_CHANNELS.READ_ALOUD_COMMAND) ??
      []) {
      handler({}, message);
    }
    expect(listener).toHaveBeenCalledWith(message);

    unsubscribe?.();
    expect(electronPreloadMocks.removeListener).toHaveBeenCalledWith(
      IPC_CHANNELS.READ_ALOUD_COMMAND,
      expect.any(Function),
    );
    for (const handler of electronPreloadMocks.listeners.get(IPC_CHANNELS.READ_ALOUD_COMMAND) ??
      []) {
      handler({}, message);
    }
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
