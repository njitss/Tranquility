import { IPC_CHANNELS } from "@tranquility/shared";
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
import { registerIpcHandlers } from "../src/main/ipc-handlers.js";

function invoke(channel: string, ...args: unknown[]) {
  const handler = electronMocks.handlers.get(channel);
  if (!handler) {
    throw new Error(`Missing handler for ${channel}`);
  }
  return handler({}, ...args);
}

function createFakeController() {
  return {
    setAudioHostConnected: vi.fn(),
    onSettingsChanged: vi.fn(() => () => {}),
    onStateChanged: vi.fn(() => () => {}),
  };
}

function createFakeUpdateService() {
  const listeners = new Set<(state: unknown) => void>();
  const idleSnapshot = {
    phase: "idle",
    currentVersion: "0.1.0",
    checkingTrigger: null,
    release: null,
    failure: null,
    disabledReason: null,
  };
  const checkedSnapshot = { ...idleSnapshot, phase: "up-to-date" };
  const service = {
    getSnapshot: vi.fn(() => idleSnapshot),
    checkForUpdates: vi.fn(async () => checkedSnapshot),
    openUpdateRelease: vi.fn(async () => {}),
    onStateChanged: vi.fn((listener: (state: unknown) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
  };
  return {
    service,
    idleSnapshot,
    checkedSnapshot,
    emitState: (state: unknown) => {
      for (const listener of listeners) {
        listener(state);
      }
    },
    listenerCount: () => listeners.size,
  };
}

describe("update IPC handlers", () => {
  beforeEach(() => {
    electronMocks.handlers.clear();
    electronMocks.handle.mockClear();
    electronMocks.removeHandler.mockClear();
    electronMocks.windows.length = 0;
  });

  it("delegates UPDATE_STATE_GET, UPDATE_CHECK, and UPDATE_OPEN_RELEASE to the update service port", async () => {
    const { service, idleSnapshot, checkedSnapshot } = createFakeUpdateService();
    registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      { updateService: service },
    );

    expect(invoke(IPC_CHANNELS.UPDATE_STATE_GET)).toEqual(idleSnapshot);
    expect(service.getSnapshot).toHaveBeenCalledTimes(1);

    await expect(invoke(IPC_CHANNELS.UPDATE_CHECK)).resolves.toEqual(checkedSnapshot);
    expect(service.checkForUpdates).toHaveBeenCalledTimes(1);

    await expect(
      invoke(IPC_CHANNELS.UPDATE_OPEN_RELEASE, "https://evil.example/release"),
    ).resolves.toBeUndefined();
    expect(service.openUpdateRelease).toHaveBeenCalledTimes(1);
    expect(service.openUpdateRelease).toHaveBeenCalledWith();
  });

  it("rejects update IPC calls consistently when the update service is unavailable", async () => {
    registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
    );

    await expect(invoke(IPC_CHANNELS.UPDATE_STATE_GET)).rejects.toThrow(
      "Update service is unavailable.",
    );
    await expect(invoke(IPC_CHANNELS.UPDATE_CHECK)).rejects.toThrow(
      "Update service is unavailable.",
    );
    await expect(invoke(IPC_CHANNELS.UPDATE_OPEN_RELEASE)).rejects.toThrow(
      "Update service is unavailable.",
    );
  });

  it("broadcasts UPDATE_STATE_CHANGED to live windows and unregisters listeners and handlers on cleanup", () => {
    const { service, emitState, listenerCount } = createFakeUpdateService();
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
      { updateService: service },
    );

    expect(listenerCount()).toBe(1);
    const changedState = {
      phase: "update-available",
      currentVersion: "0.1.0",
      checkingTrigger: null,
      release: null,
      failure: null,
      disabledReason: null,
    };
    emitState(changedState);
    expect(aliveWin.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.UPDATE_STATE_CHANGED,
      changedState,
    );
    expect(destroyedWin.webContents.send).not.toHaveBeenCalled();

    unregister();
    expect(listenerCount()).toBe(0);
    expect(electronMocks.removeHandler).toHaveBeenCalledWith(IPC_CHANNELS.UPDATE_STATE_GET);
    expect(electronMocks.removeHandler).toHaveBeenCalledWith(IPC_CHANNELS.UPDATE_CHECK);
    expect(electronMocks.removeHandler).toHaveBeenCalledWith(IPC_CHANNELS.UPDATE_OPEN_RELEASE);

    emitState({ ...changedState, phase: "up-to-date" });
    expect(aliveWin.webContents.send).toHaveBeenCalledTimes(1);
  });
});
