import { CUSTOM_VOICE_EXPORT_FAILED_MESSAGE, IPC_CHANNELS } from "@tranquility/shared";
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
  const getAllWindows = vi.fn(() => []);
  return { handlers, handle, removeHandler, getAllWindows };
});

vi.mock("electron", () => ({
  ipcMain: {
    handle: electronMocks.handle,
    removeHandler: electronMocks.removeHandler,
  },
  BrowserWindow: { getAllWindows: electronMocks.getAllWindows },
}));

import type { AppController } from "../src/main/core/app-controller.js";
import { type VoiceTransferIpcPort, registerIpcHandlers } from "../src/main/ipc-handlers.js";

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

describe("voice transfer IPC handlers", () => {
  beforeEach(() => {
    electronMocks.handlers.clear();
    electronMocks.handle.mockClear();
    electronMocks.removeHandler.mockClear();
  });

  it("validates the voice ID and delegates Custom Voice export to the transfer port", async () => {
    const port: VoiceTransferIpcPort = {
      exportCustomVoice: vi.fn(async () => ({ status: "exported" as const })),
    };
    registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      { voiceTransfer: port },
    );

    expect(() => invoke(IPC_CHANNELS.VOICES_EXPORT, "../escape")).toThrow();
    expect(port.exportCustomVoice).not.toHaveBeenCalled();

    await expect(invoke(IPC_CHANNELS.VOICES_EXPORT, "voice-1")).resolves.toEqual({
      status: "exported",
    });
    expect(port.exportCustomVoice).toHaveBeenCalledWith("voice-1");

    await expect(invoke(IPC_CHANNELS.VOICES_EXPORT, "missing-voice")).resolves.toEqual({
      status: "exported",
    });
  });

  it("rejects export calls consistently when the voice transfer service is unavailable", async () => {
    registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
    );

    await expect(invoke(IPC_CHANNELS.VOICES_EXPORT, "voice-1")).rejects.toThrow(
      "Voice transfer service is unavailable.",
    );
  });

  it("surfaces the port's calm error result and unregisters the export handler", async () => {
    const port: VoiceTransferIpcPort = {
      exportCustomVoice: vi.fn(async () => ({
        status: "error" as const,
        message: CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
      })),
    };
    const unregister = registerIpcHandlers(
      createFakeController() as unknown as AppController,
      vi.fn(async () => true),
      undefined,
      undefined,
      { voiceTransfer: port },
    );

    await expect(invoke(IPC_CHANNELS.VOICES_EXPORT, "voice-1")).resolves.toEqual({
      status: "error",
      message: CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
    });
    unregister();
    expect(electronMocks.removeHandler).toHaveBeenCalledWith(IPC_CHANNELS.VOICES_EXPORT);
    expect(() => invoke(IPC_CHANNELS.VOICES_EXPORT, "voice-1")).toThrow(
      `Missing handler for ${IPC_CHANNELS.VOICES_EXPORT}`,
    );
  });
});
