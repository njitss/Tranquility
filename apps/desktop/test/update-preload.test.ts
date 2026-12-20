import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TranquilityBridge } from "@tranquility/shared";
import { IPC_CHANNELS } from "@tranquility/shared/ipc-channels";
import { describe, expect, it, vi } from "vitest";

const preloadMocks = vi.hoisted(() => {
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
    exposeInMainWorld: vi.fn((_name: string, bridge: TranquilityBridge) => {
      exposedBridge = bridge;
    }),
    invoke,
    on,
    removeListener,
    listeners,
    getBridge: () => exposedBridge,
  };
});

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: preloadMocks.exposeInMainWorld },
  ipcRenderer: {
    invoke: preloadMocks.invoke,
    on: preloadMocks.on,
    removeListener: preloadMocks.removeListener,
  },
}));

import "../src/preload/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SNAPSHOT = {
  phase: "idle",
  currentVersion: "0.1.0",
  checkingTrigger: null,
  release: null,
  failure: null,
  disabledReason: null,
} as const;

describe("update preload bridge", () => {
  it("maps update methods to dedicated channels and stays Zod-free", async () => {
    const preloadSource = readFileSync(join(__dirname, "../src/preload/index.ts"), "utf-8");
    expect(preloadSource).not.toMatch(/from\s+["']zod["']/);

    const bridge = preloadMocks.getBridge();
    expect(bridge).not.toBeNull();

    await bridge?.getUpdateState?.();
    expect(preloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.UPDATE_STATE_GET);

    await bridge?.checkForUpdates?.();
    expect(preloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.UPDATE_CHECK);

    await (bridge?.openUpdateRelease as (() => Promise<void>) | undefined)?.();
    expect(preloadMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.UPDATE_OPEN_RELEASE);
  });

  it("subscribes and unsubscribes update state changes cleanly", () => {
    const bridge = preloadMocks.getBridge();
    const listener = vi.fn();
    const unsubscribe = bridge?.onUpdateStateChanged?.(listener);
    expect(unsubscribe).toBeTypeOf("function");
    expect(preloadMocks.on).toHaveBeenCalledWith(
      IPC_CHANNELS.UPDATE_STATE_CHANGED,
      expect.any(Function),
    );

    for (const handler of preloadMocks.listeners.get(IPC_CHANNELS.UPDATE_STATE_CHANGED) ?? []) {
      handler({}, SNAPSHOT);
    }
    expect(listener).toHaveBeenCalledWith(SNAPSHOT);

    unsubscribe?.();
    expect(preloadMocks.removeListener).toHaveBeenCalledWith(
      IPC_CHANNELS.UPDATE_STATE_CHANGED,
      expect.any(Function),
    );
    for (const handler of preloadMocks.listeners.get(IPC_CHANNELS.UPDATE_STATE_CHANGED) ?? []) {
      handler({}, SNAPSHOT);
    }
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
