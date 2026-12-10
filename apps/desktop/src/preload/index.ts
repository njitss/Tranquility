import type {
  AppRoute,
  AppSettings,
  DesktopAppState,
  LoadModelRequest,
  PartialAppSettings,
  TTSControlRequest,
  TTSSpeakRequest,
  TranquilityBridge,
  UnloadModelRequest,
} from "@tranquility/shared";
import { IPC_CHANNELS } from "@tranquility/shared/ipc-channels";
import { contextBridge, ipcRenderer } from "electron";

const bridge: TranquilityBridge = {
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  updateSettings: (patch: PartialAppSettings) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch),
  getState: () => ipcRenderer.invoke(IPC_CHANNELS.STATE_GET),
  refreshWorker: () => ipcRenderer.invoke(IPC_CHANNELS.WORKER_REFRESH),
  listProviders: () => ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_LIST),
  loadModel: (request: LoadModelRequest) => ipcRenderer.invoke(IPC_CHANNELS.MODEL_LOAD, request),
  unloadModel: (request: UnloadModelRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.MODEL_UNLOAD, request),
  speak: (request: TTSSpeakRequest) => ipcRenderer.invoke(IPC_CHANNELS.TTS_SPEAK, request),
  controlSpeech: (request: TTSControlRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_CONTROL, request),
  toggleOverlay: (visible?: boolean) => ipcRenderer.invoke(IPC_CHANNELS.OVERLAY_TOGGLE, visible),
  onSettingsChanged: (listener: (settings: AppSettings) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, settings: AppSettings) => {
      listener(settings);
    };
    ipcRenderer.on(IPC_CHANNELS.SETTINGS_CHANGED, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.SETTINGS_CHANGED, handler);
  },
  onStateChanged: (listener: (state: DesktopAppState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: DesktopAppState) => {
      listener(state);
    };
    ipcRenderer.on(IPC_CHANNELS.STATE_CHANGED, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.STATE_CHANGED, handler);
  },
  onNavigate: (listener: (route: AppRoute) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, route: AppRoute) => {
      listener(route);
    };
    ipcRenderer.on(IPC_CHANNELS.NAVIGATE, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.NAVIGATE, handler);
  },
};

contextBridge.exposeInMainWorld("tranquility", bridge);
