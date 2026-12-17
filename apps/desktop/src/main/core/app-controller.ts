import type {
  AppSettings,
  AppTheme,
  CancelModelDownloadRequest,
  CancelModelDownloadResponse,
  DeleteModelCacheRequest,
  DeleteModelCacheResponse,
  DesktopAppState,
  DockMode,
  LoadModelRequest,
  ModelEvent,
  ModelStateResponse,
  OverlayViewState,
  PartialAppSettings,
  ProvidersResponse,
  TTSAudioStreamFrame,
  TTSControlRequest,
  TTSControlResponse,
  TTSPlaybackProgress,
  TTSSpeakRequest,
  TTSSpeakResponse,
  TTSStreamAck,
  UnloadModelRequest,
} from "@tranquility/shared";
import type { PlatformAdapterSet } from "../adapters/interfaces.js";
import { DictationCoordinator } from "./dictation-coordinator.js";
import type { SettingsStore } from "./settings-store.js";
import { TTSQueueCoordinator } from "./tts-coordinator.js";
import type { InferenceWorkerClientPort } from "./worker-client.js";

export interface AppControllerDeps {
  settingsStore: SettingsStore;
  workerClient: InferenceWorkerClientPort;
  adapters: PlatformAdapterSet;
  onOverlayVisibilityChange?: (visible: boolean) => void;
  onDockModeChange?: (mode: DockMode) => void;
  onThemeChange?: (theme: AppTheme) => void;
}

const INITIAL_OVERLAY_STATE: OverlayViewState = {
  phase: "idle",
  subtitle: null,
  sessionId: null,
  ownerBookId: null,
  sentenceIndex: null,
  totalSentences: null,
  activeWord: null,
  errorMessage: null,
};

export class AppController {
  private readonly settingsStore: SettingsStore;
  private readonly workerClient: InferenceWorkerClientPort;
  private readonly adapters: PlatformAdapterSet;
  private readonly onOverlayVisibilityChange?: (visible: boolean) => void;
  private readonly onDockModeChange?: (mode: DockMode) => void;
  private readonly onThemeChange?: (theme: AppTheme) => void;
  public readonly dictation: DictationCoordinator;
  public readonly tts: TTSQueueCoordinator;

  private state: DesktopAppState = {
    workerConnected: false,
    workerHealth: null,
    providers: { stt: [], tts: [] },
    overlay: { ...INITIAL_OVERLAY_STATE },
    permissions: { microphone: "prompt", accessibility: "prompt" },
    modelDownloads: {},
  };

  private readonly stateListeners = new Set<(state: DesktopAppState) => void>();
  private readonly settingsListeners = new Set<(settings: AppSettings) => void>();
  private unsubSettingsStore: (() => void) | null = null;
  private unsubModelEvents: (() => void) | null = null;

  constructor(deps: AppControllerDeps) {
    this.settingsStore = deps.settingsStore;
    this.workerClient = deps.workerClient;
    this.adapters = deps.adapters;
    this.onOverlayVisibilityChange = deps.onOverlayVisibilityChange;
    this.onDockModeChange = deps.onDockModeChange;
    this.onThemeChange = deps.onThemeChange;

    const updateOverlay = (overlay: OverlayViewState): void => {
      this.setState({ overlay });
    };

    this.dictation = new DictationCoordinator({
      settingsStore: this.settingsStore,
      workerClient: this.workerClient,
      hotkeys: this.adapters.hotkeys,
      audioCapture: this.adapters.audioCapture,
      textInjector: this.adapters.textInjector,
      onOverlayUpdate: updateOverlay,
    });

    this.tts = new TTSQueueCoordinator({
      settingsStore: this.settingsStore,
      workerClient: this.workerClient,
      hotkeys: this.adapters.hotkeys,
      selectionCapture: this.adapters.selectionCapture,
      onOverlayUpdate: updateOverlay,
    });
  }

  private setState(partial: Partial<DesktopAppState>): void {
    this.state = {
      ...this.state,
      ...partial,
    };
    const snapshot = this.getState();
    for (const listener of this.stateListeners) {
      listener(snapshot);
    }
  }

  async initialize(): Promise<DesktopAppState> {
    this.unsubSettingsStore = this.settingsStore.subscribe((settings) => {
      for (const listener of this.settingsListeners) {
        listener(settings);
      }
    });

    await this.adapters.hotkeys.register([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
      { id: "speak-selection", accelerator: "Alt+S", action: "speak_selection" },
    ]);

    this.dictation.start();
    this.tts.start();
    this.unsubModelEvents =
      this.workerClient.subscribeToModelEvents?.((event) => {
        this.handleModelEvent(event);
      }) ?? null;
    return this.refreshWorker();
  }

  private handleModelEvent(event: ModelEvent): void {
    if (event.type === "model_download_progress") {
      const key = `${event.provider_id}:${event.model_id}`;
      const nextDownloads = { ...(this.state.modelDownloads ?? {}) };
      if (event.state === "downloading" || event.state === "loading") {
        nextDownloads[key] = event;
      } else {
        delete nextDownloads[key];
      }
      this.setState({ modelDownloads: nextDownloads });
      return;
    }

    const slot = {
      provider_id: event.provider_id,
      model_id: event.model_id,
      state: event.state,
      error_message: event.error_message,
    };
    const nextHealth = this.state.workerHealth
      ? {
          ...this.state.workerHealth,
          active_stt: event.kind === "stt" ? slot : this.state.workerHealth.active_stt,
          active_tts: event.kind === "tts" ? slot : this.state.workerHealth.active_tts,
        }
      : this.state.workerHealth;

    const nextDownloads = { ...(this.state.modelDownloads ?? {}) };
    if (
      (event.state === "ready" || event.state === "unloaded" || event.state === "error") &&
      event.provider_id &&
      event.model_id
    ) {
      delete nextDownloads[`${event.provider_id}:${event.model_id}`];
    }

    this.setState({
      workerHealth: nextHealth,
      modelDownloads: nextDownloads,
    });

    if (event.state === "ready" || event.state === "unloaded" || event.state === "error") {
      void this.refreshWorker();
    }
  }

  getSettings(): AppSettings {
    return this.settingsStore.get();
  }

  async updateSettings(patch: PartialAppSettings): Promise<AppSettings> {
    const previous = this.settingsStore.get();
    const updated = this.settingsStore.update(patch);

    if (previous.general.launchAtLogin !== updated.general.launchAtLogin) {
      await this.adapters.autostart.setEnabled(updated.general.launchAtLogin);
    }
    if (previous.general.showOverlay !== updated.general.showOverlay) {
      this.onOverlayVisibilityChange?.(updated.general.showOverlay);
    }
    if (previous.general.dockMode !== updated.general.dockMode) {
      this.onDockModeChange?.(updated.general.dockMode);
    }
    if (previous.general.theme !== updated.general.theme) {
      this.onThemeChange?.(updated.general.theme);
    }
    return updated;
  }

  getState(): DesktopAppState {
    return structuredClone(this.state);
  }

  async refreshWorker(): Promise<DesktopAppState> {
    const permissions = await this.adapters.permissions.checkPermissions();
    try {
      const [health, providers] = await Promise.all([
        this.workerClient.health(),
        this.workerClient.listProviders(),
      ]);
      this.setState({
        workerConnected: true,
        workerHealth: health,
        providers,
        permissions,
      });
    } catch {
      this.setState({
        workerConnected: false,
        workerHealth: null,
        permissions,
      });
    }
    return this.getState();
  }

  async listProviders(): Promise<ProvidersResponse> {
    const providers = await this.workerClient.listProviders();
    this.setState({ providers });
    return providers;
  }

  async loadModel(request: LoadModelRequest): Promise<ModelStateResponse> {
    const result = await this.workerClient.loadModel(request);
    await this.refreshWorker();
    return result;
  }

  async unloadModel(request: UnloadModelRequest): Promise<ModelStateResponse> {
    const result = await this.workerClient.unloadModel(request);
    await this.refreshWorker();
    return result;
  }

  async cancelModelDownload(
    request: CancelModelDownloadRequest,
  ): Promise<CancelModelDownloadResponse> {
    if (!this.workerClient.cancelModelDownload) {
      return { ...request, cancelled: false };
    }
    const result = await this.workerClient.cancelModelDownload(request);
    await this.refreshWorker();
    return result;
  }

  async deleteModelCache(request: DeleteModelCacheRequest): Promise<DeleteModelCacheResponse> {
    if (!this.workerClient.deleteModelCache) {
      return { ...request, deleted: false, freed_bytes: 0 };
    }
    const result = await this.workerClient.deleteModelCache(request);
    await this.refreshWorker();
    return result;
  }

  async speak(request: TTSSpeakRequest, ownerBookId?: string | null): Promise<TTSSpeakResponse> {
    return this.tts.speakText(request, ownerBookId);
  }

  getActiveOwnerBookId(): string | null {
    return this.tts.getActiveOwnerBookId();
  }

  async handleReaderWindowClosed(bookId: string): Promise<void> {
    await this.tts.stopIfOwnedByBook(bookId);
  }

  async controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse> {
    return this.tts.control(request);
  }

  subscribeToTtsAudioStream(listener: (frame: TTSAudioStreamFrame) => void): () => void {
    return this.workerClient.subscribeToTtsAudioStream?.(listener) ?? (() => {});
  }

  sendTtsAck(ack: TTSStreamAck): void {
    this.workerClient.sendTtsAck?.(ack);
  }

  setAudioHostConnected(connected: boolean): void {
    this.tts.setAudioHostConnected(connected);
  }

  reportTtsPlaybackProgress(progress: TTSPlaybackProgress): void {
    this.tts.handleAudioSentenceStarted(progress);
  }

  onStateChanged(listener: (state: DesktopAppState) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  onSettingsChanged(listener: (settings: AppSettings) => void): () => void {
    this.settingsListeners.add(listener);
    return () => {
      this.settingsListeners.delete(listener);
    };
  }

  async dispose(): Promise<void> {
    this.dictation.dispose();
    this.tts.dispose();
    this.unsubSettingsStore?.();
    this.unsubSettingsStore = null;
    this.unsubModelEvents?.();
    this.unsubModelEvents = null;
    await this.adapters.hotkeys.dispose();
    this.workerClient.close();
    this.stateListeners.clear();
    this.settingsListeners.clear();
  }
}
