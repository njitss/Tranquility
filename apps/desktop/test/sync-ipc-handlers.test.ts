import { DesktopAppStateSchema, IPC_CHANNELS } from "@tranquility/shared";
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
  return { handlers, handle, removeHandler, windows, getAllWindows };
});

vi.mock("electron", () => ({
  ipcMain: {
    handle: electronMocks.handle,
    removeHandler: electronMocks.removeHandler,
  },
  BrowserWindow: { getAllWindows: electronMocks.getAllWindows },
}));

import type { AppController } from "../src/main/core/app-controller.js";
import {
  type LibraryBackupIpcPort,
  type StorageSyncIpcPort,
  registerIpcHandlers,
} from "../src/main/ipc-handlers.js";

function invoke(channel: string, ...args: unknown[]) {
  const handler = electronMocks.handlers.get(channel);
  if (!handler) {
    throw new Error(`Missing handler for ${channel}`);
  }
  return handler({}, ...args);
}

function createFakeController() {
  return {
    getSettings: vi.fn(() => ({})),
    updateSettings: vi.fn(async (patch: unknown) => patch),
    getState: vi.fn(() => ({})),
    setAudioHostConnected: vi.fn(),
    onSettingsChanged: vi.fn(() => () => {}),
    onStateChanged: vi.fn(() => () => {}),
  };
}

function createFakeSyncPort() {
  const listeners = new Set<(state: unknown) => void>();
  const phaseListeners = new Set<(phase: unknown) => void>();
  const syncedState = {
    phase: "synced",
    connectedFolderPath: "/Users/tester/Drive",
    lastSyncedAt: "2026-12-20T05:00:00.000Z",
    pendingCount: 0,
    errorReason: null,
  };
  const pausedState = {
    ...syncedState,
    phase: "paused",
  };
  const notConnectedState = {
    phase: "not-connected",
    connectedFolderPath: null,
    lastSyncedAt: null,
    pendingCount: 0,
    errorReason: null,
  };
  const port: StorageSyncIpcPort = {
    getSyncState: vi.fn(() => syncedState),
    onSyncStateChanged: vi.fn((listener: (state: unknown) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    detectSyncFolders: vi.fn(async () => [{ label: "iCloud Drive", path: "/Users/tester/iCloud" }]),
    pickSyncFolder: vi.fn(async () => ({ status: "picked" as const, path: "/Users/tester/Pick" })),
    connectSyncFolder: vi.fn(async () => ({ status: "connected" as const })),
    openICloudSettings: vi.fn(async () => undefined),
    getGoogleDriveAvailability: vi.fn(() => true),
    connectGoogleDrive: vi.fn(async () => ({ status: "connected" as const })),
    cancelGoogleDriveConnect: vi.fn(async () => undefined),
    onGoogleDriveConnectPhaseChanged: vi.fn((listener: (phase: unknown) => void) => {
      phaseListeners.add(listener);
      return () => {
        phaseListeners.delete(listener);
      };
    }),
    disconnectSyncFolder: vi.fn(async () => notConnectedState),
    setSyncPaused: vi.fn(async (paused: boolean) => (paused ? pausedState : syncedState)),
    syncNow: vi.fn(async () => syncedState),
    listGoogleDriveRemoteFiles: vi.fn(async () => ({
      status: "listed" as const,
      files: [{ path: "Tranquility/devices/device-a.json" }],
    })),
  };
  return {
    port,
    syncedState,
    pausedState,
    notConnectedState,
    emitState: (state: unknown) => {
      for (const listener of listeners) {
        listener(state);
      }
    },
    emitPhase: (phase: unknown) => {
      for (const listener of phaseListeners) {
        listener(phase);
      }
    },
    listenerCount: () => listeners.size,
    phaseListenerCount: () => phaseListeners.size,
  };
}

describe("sync IPC handlers", () => {
  beforeEach(() => {
    electronMocks.handlers.clear();
    electronMocks.handle.mockClear();
    electronMocks.removeHandler.mockClear();
    electronMocks.windows.length = 0;
  });

  it("delegates dedicated sync state and action channels to the injected sync port", async () => {
    const fake = createFakeSyncPort();
    const { port } = fake;
    registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      { sync: port },
    );

    expect(invoke(IPC_CHANNELS.SYNC_STATE_GET)).toEqual(fake.syncedState);
    expect(port.getSyncState).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.SYNC_DETECT_FOLDERS)).resolves.toEqual([
      { label: "iCloud Drive", path: "/Users/tester/iCloud" },
    ]);
    await expect(invoke(IPC_CHANNELS.SYNC_PICK_FOLDER)).resolves.toEqual({
      status: "picked",
      path: "/Users/tester/Pick",
    });

    await expect(invoke(IPC_CHANNELS.SYNC_CONNECT, "/Users/tester/Drive")).resolves.toEqual({
      status: "connected",
    });
    expect(port.connectSyncFolder).toHaveBeenCalledWith("/Users/tester/Drive");

    await expect(invoke(IPC_CHANNELS.SYNC_OPEN_ICLOUD_SETTINGS)).resolves.toBeUndefined();
    expect(port.openICloudSettings).toHaveBeenCalledTimes(1);
    await expect(
      invoke(IPC_CHANNELS.SYNC_OPEN_ICLOUD_SETTINGS, "https://example.invalid/arbitrary"),
    ).resolves.toBeUndefined();
    expect(port.openICloudSettings).toHaveBeenCalledTimes(2);

    expect(invoke(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_AVAILABILITY_GET)).toBe(true);
    expect(port.getGoogleDriveAvailability).toHaveBeenCalledTimes(1);
    await expect(invoke(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT)).resolves.toEqual({
      status: "connected",
    });
    expect(port.connectGoogleDrive).toHaveBeenCalledTimes(1);
    await expect(invoke(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CANCEL_CONNECT)).resolves.toBeUndefined();
    expect(port.cancelGoogleDriveConnect).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.SYNC_DISCONNECT)).resolves.toEqual(fake.notConnectedState);
    expect(port.disconnectSyncFolder).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.SYNC_SET_PAUSED, true)).resolves.toEqual(fake.pausedState);
    expect(port.setSyncPaused).toHaveBeenCalledWith(true);

    await expect(invoke(IPC_CHANNELS.SYNC_NOW)).resolves.toEqual(fake.syncedState);
    expect(port.syncNow).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_LIST_FILES)).resolves.toEqual({
      status: "listed",
      files: [{ path: "Tranquility/devices/device-a.json" }],
    });
    expect(port.listGoogleDriveRemoteFiles).toHaveBeenCalledTimes(1);

    expect(() => invoke(IPC_CHANNELS.SYNC_CONNECT, "")).toThrow();
    expect(port.connectSyncFolder).toHaveBeenCalledTimes(1);
    expect(() => invoke(IPC_CHANNELS.SYNC_SET_PAUSED, "yes")).toThrow();
    expect(port.setSyncPaused).toHaveBeenCalledTimes(1);
  });

  it("rejects sync IPC calls consistently when no sync service is available", async () => {
    registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
    );

    for (const [channel, args] of [
      [IPC_CHANNELS.SYNC_STATE_GET, []],
      [IPC_CHANNELS.SYNC_DETECT_FOLDERS, []],
      [IPC_CHANNELS.SYNC_PICK_FOLDER, []],
      [IPC_CHANNELS.SYNC_CONNECT, ["/Users/tester/Drive"]],
      [IPC_CHANNELS.SYNC_OPEN_ICLOUD_SETTINGS, []],
      [IPC_CHANNELS.SYNC_GOOGLE_DRIVE_AVAILABILITY_GET, []],
      [IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT, []],
      [IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CANCEL_CONNECT, []],
      [IPC_CHANNELS.SYNC_DISCONNECT, []],
      [IPC_CHANNELS.SYNC_SET_PAUSED, [false]],
      [IPC_CHANNELS.SYNC_NOW, []],
      [IPC_CHANNELS.SYNC_GOOGLE_DRIVE_LIST_FILES, []],
    ] as const) {
      await expect(Promise.resolve(invoke(channel, ...args))).rejects.toThrow(
        "Sync service is unavailable.",
      );
    }
  });

  it("broadcasts SYNC_STATE_CHANGED to live windows and unsubscribes on cleanup", () => {
    const fake = createFakeSyncPort();
    const aliveWin = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    const destroyedWin = {
      isDestroyed: () => true,
      webContents: { send: vi.fn() },
    };
    electronMocks.windows.push(aliveWin, destroyedWin);

    const unregister = registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      { sync: fake.port },
    );

    expect(fake.listenerCount()).toBe(1);
    expect(fake.phaseListenerCount()).toBe(1);
    const changedState = { ...fake.syncedState, pendingCount: 2 };
    fake.emitState(changedState);
    expect(aliveWin.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.SYNC_STATE_CHANGED,
      changedState,
    );
    fake.emitPhase("waiting");
    expect(aliveWin.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT_PHASE_CHANGED,
      "waiting",
    );
    expect(destroyedWin.webContents.send).not.toHaveBeenCalled();

    unregister();
    expect(fake.listenerCount()).toBe(0);
    expect(fake.phaseListenerCount()).toBe(0);
    for (const channel of [
      IPC_CHANNELS.SYNC_STATE_GET,
      IPC_CHANNELS.SYNC_DETECT_FOLDERS,
      IPC_CHANNELS.SYNC_PICK_FOLDER,
      IPC_CHANNELS.SYNC_CONNECT,
      IPC_CHANNELS.SYNC_OPEN_ICLOUD_SETTINGS,
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_AVAILABILITY_GET,
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT,
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CANCEL_CONNECT,
      IPC_CHANNELS.SYNC_GOOGLE_DRIVE_LIST_FILES,
      IPC_CHANNELS.SYNC_DISCONNECT,
      IPC_CHANNELS.SYNC_SET_PAUSED,
      IPC_CHANNELS.SYNC_NOW,
    ]) {
      expect(electronMocks.removeHandler).toHaveBeenCalledWith(channel);
    }

    fake.emitState({ ...changedState, pendingCount: 3 });
    expect(aliveWin.webContents.send).toHaveBeenCalledTimes(2);
  });

  it("notifies sync of syncable Library mutations but not reads or local-only formatting", async () => {
    const onLibraryMutated = vi.fn();
    registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
      createTestLibraryRepository(),
      undefined,
      { onLibraryMutated },
    );

    await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "listCollections" });
    expect(onLibraryMutated).not.toHaveBeenCalled();

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateReaderFormatting",
      patch: { fontSizePx: 21 },
    });
    expect(onLibraryMutated).not.toHaveBeenCalled();

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Syncable" },
    });
    expect(onLibraryMutated).toHaveBeenCalledWith({ kind: "library" });
  });

  it("delegates dedicated Library backup channels to the injected backup port and validates restore tokens", async () => {
    const summary = {
      createdAt: "2026-12-20T10:00:00.000Z",
      books: 2,
      collections: 1,
      annotations: 3,
    };
    const port: LibraryBackupIpcPort = {
      exportLibraryBackup: vi.fn(async () => ({ status: "exported" as const })),
      prepareLibraryRestore: vi.fn(async () => ({
        status: "ready" as const,
        restoreToken: "restore-token-1",
        summary,
      })),
      confirmLibraryRestore: vi.fn(async () => ({ status: "restored" as const })),
      cancelLibraryRestore: vi.fn(async () => undefined),
    };
    const unregister = registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      { libraryBackup: port },
    );

    await expect(invoke(IPC_CHANNELS.LIBRARY_BACKUP_EXPORT)).resolves.toEqual({
      status: "exported",
    });
    expect(port.exportLibraryBackup).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_PREPARE)).resolves.toEqual({
      status: "ready",
      restoreToken: "restore-token-1",
      summary,
    });
    expect(port.prepareLibraryRestore).toHaveBeenCalledTimes(1);

    await expect(
      invoke(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CONFIRM, "restore-token-1"),
    ).resolves.toEqual({ status: "restored" });
    expect(port.confirmLibraryRestore).toHaveBeenCalledWith("restore-token-1");

    await invoke(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CANCEL, "restore-token-1");
    expect(port.cancelLibraryRestore).toHaveBeenCalledWith("restore-token-1");

    expect(() => invoke(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CONFIRM, "")).toThrow();
    expect(() => invoke(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CONFIRM, 7)).toThrow();
    expect(() => invoke(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CANCEL, "")).toThrow();
    expect(port.confirmLibraryRestore).toHaveBeenCalledTimes(1);
    expect(port.cancelLibraryRestore).toHaveBeenCalledTimes(1);

    unregister();
    for (const channel of [
      IPC_CHANNELS.LIBRARY_BACKUP_EXPORT,
      IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_PREPARE,
      IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CONFIRM,
      IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CANCEL,
    ]) {
      expect(electronMocks.removeHandler).toHaveBeenCalledWith(channel);
    }
  });

  it("rejects Library backup IPC calls consistently when no backup service is available", async () => {
    registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
    );

    for (const [channel, args] of [
      [IPC_CHANNELS.LIBRARY_BACKUP_EXPORT, []],
      [IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_PREPARE, []],
      [IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CONFIRM, ["restore-token-1"]],
      [IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CANCEL, ["restore-token-1"]],
    ] as const) {
      await expect(Promise.resolve(invoke(channel, ...args))).rejects.toThrow(
        "Library backup service is unavailable.",
      );
    }
  });

  it("keeps the general DesktopAppState contract free of sync state fields", () => {
    const keys = Object.keys(DesktopAppStateSchema.shape);
    expect(keys).not.toContain("storage");
    expect(keys).not.toContain("sync");
    expect(keys).not.toContain("syncState");
  });
});
