import {
  IPC_CHANNELS,
  InMemoryLibraryRepository,
  type LibraryRepository,
  LoadModelRequestSchema,
  PartialAppSettingsSchema,
  TTSControlRequestSchema,
  TTSSpeakRequestSchema,
  UnloadModelRequestSchema,
} from "@tranquility/shared";
import { BrowserWindow, ipcMain } from "electron";
import { z } from "zod";
import type { AppController } from "./core/app-controller.js";
import { dispatchLibraryRpc } from "./core/library-ipc.js";

const OverlayToggleVisibleSchema = z.boolean().optional();

export function registerIpcHandlers(
  controller: AppController,
  onToggleOverlay: (visible?: boolean) => Promise<boolean>,
  libraryRepository: LibraryRepository = new InMemoryLibraryRepository(),
): () => void {
  const broadcast = (channel: string, payload: unknown): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, payload);
      }
    }
  };

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => controller.getSettings());
  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (_event, rawPatch: unknown) => {
    const patch = PartialAppSettingsSchema.parse(rawPatch);
    return controller.updateSettings(patch);
  });

  ipcMain.handle(IPC_CHANNELS.STATE_GET, () => controller.getState());
  ipcMain.handle(IPC_CHANNELS.WORKER_REFRESH, () => controller.refreshWorker());
  ipcMain.handle(IPC_CHANNELS.PROVIDERS_LIST, () => controller.listProviders());

  ipcMain.handle(IPC_CHANNELS.MODEL_LOAD, (_event, rawRequest: unknown) => {
    const req = LoadModelRequestSchema.parse(rawRequest);
    return controller.loadModel(req);
  });

  ipcMain.handle(IPC_CHANNELS.MODEL_UNLOAD, (_event, rawRequest: unknown) => {
    const req = UnloadModelRequestSchema.parse(rawRequest);
    return controller.unloadModel(req);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_SPEAK, (_event, rawRequest: unknown) => {
    const req = TTSSpeakRequestSchema.parse(rawRequest);
    return controller.speak(req);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_CONTROL, (_event, rawRequest: unknown) => {
    const req = TTSControlRequestSchema.parse(rawRequest);
    return controller.controlSpeech(req);
  });

  ipcMain.handle(IPC_CHANNELS.OVERLAY_TOGGLE, (_event, rawVisible?: unknown) => {
    const visible = OverlayToggleVisibleSchema.parse(rawVisible);
    return onToggleOverlay(visible);
  });

  ipcMain.handle(IPC_CHANNELS.LIBRARY_CALL, (_event, rawRequest: unknown) =>
    dispatchLibraryRpc(libraryRepository, rawRequest, (changeEvent) => {
      broadcast(IPC_CHANNELS.LIBRARY_CHANGED, changeEvent);
    }),
  );

  const unsubSettings = controller.onSettingsChanged((settings) => {
    broadcast(IPC_CHANNELS.SETTINGS_CHANGED, settings);
  });

  const unsubState = controller.onStateChanged((state) => {
    broadcast(IPC_CHANNELS.STATE_CHANGED, state);
  });

  return () => {
    unsubSettings();
    unsubState();
    for (const channel of Object.values(IPC_CHANNELS)) {
      ipcMain.removeHandler(channel);
    }
  };
}
