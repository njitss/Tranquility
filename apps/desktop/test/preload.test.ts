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
  const on = vi.fn();
  const removeListener = vi.fn();

  return {
    exposeInMainWorld: vi.fn((name: string, bridge: TranquilityBridge) => {
      exposedName = name;
      exposedBridge = bridge;
    }),
    invoke,
    on,
    removeListener,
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
});
