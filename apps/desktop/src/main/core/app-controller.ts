import {
  type AppSettings,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  type CancelModelDownloadRequest,
  type CancelModelDownloadResponse,
  type CreateCustomVoiceRequest,
  type CustomVoice,
  DEFAULT_DICTATION_ENGINE_STATUS,
  DEFAULT_DICTATION_STATUS,
  DEFAULT_READ_ALOUD_SHORTCUT_STATE,
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  DICTATION_AVAILABLE,
  type DeleteModelCacheRequest,
  type DeleteModelCacheResponse,
  type DesktopAppState,
  type DictationEngine,
  type DictationEngineStatus,
  type DictationShortcutState,
  type DictationStatus,
  DictationStatusSchema,
  type DockMode,
  type LoadModelRequest,
  type ModelEvent,
  type ModelStateResponse,
  type NativeThemeSource,
  type OverlayViewState,
  type PartialAppSettings,
  type PermissionStatus,
  type PronunciationEntry,
  type ProvidersResponse,
  type ReadAloudActiveChapterRequest,
  type ReadAloudChapterBoundaryRequest,
  type ReadAloudChapterBoundaryResult,
  type ReadAloudCommand,
  type ReadAloudShortcutState,
  type ReadAloudSleepTimerSnapshot,
  type SetReadAloudSleepTimerRequest,
  type TTSAudioStreamFrame,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSPlaybackConfig,
  type TTSPlaybackProgress,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  type TTSStreamAck,
  type UnloadModelRequest,
  type UpdateCustomVoiceRequest,
  type VoiceDesignPreviewRequest,
  type VoiceDesignPreviewResponse,
  resolveEffectiveNarrationSettings,
  resolveNativeThemeSource,
} from "@tranquility/shared";
import type {
  HotkeyBinding,
  HotkeyRegistrationResult,
  PlatformAdapterSet,
  ReadAloudNowPlayingAdapter,
} from "../adapters/interfaces.js";
import {
  type DeletedCustomVoiceFallbackOptions,
  applyDeletedCustomVoiceFallback,
  reconcileSyncedCustomVoices,
} from "./custom-voice-reconciliation.js";
import type { CustomVoiceStore } from "./custom-voice-store.js";
import {
  type DictationClock,
  DictationCoordinator,
  type DictationTimers,
} from "./dictation-coordinator.js";
import { MockDictationEngine } from "./dictation-engine.js";
import { ReadAloudNowPlayingController } from "./read-aloud-now-playing.js";
import {
  type ReadAloudSleepTimerClock,
  ReadAloudSleepTimerCoordinator,
  type ReadAloudSleepTimerStopRequest,
  type ReadAloudSleepTimerTimers,
} from "./read-aloud-sleep-timer.js";
import type { SettingsStore } from "./settings-store.js";
import {
  type NarrationSettingsReader,
  type PreviewBookReader,
  TTSQueueCoordinator,
} from "./tts-coordinator.js";
import type { InferenceWorkerClientPort } from "./worker-client.js";

const MODEL_UNLOAD_TIMEOUT_MS = 1_500;

export interface AppControllerDeps {
  settingsStore: SettingsStore;
  customVoiceStore?: CustomVoiceStore;
  narrationSettingsReader?: NarrationSettingsReader;
  previewBookReader?: PreviewBookReader;
  workerClient: InferenceWorkerClientPort;
  adapters: PlatformAdapterSet;
  dictationEngine?: DictationEngine;
  dictationTimers?: DictationTimers;
  dictationClock?: DictationClock;
  sleepTimerTimers?: ReadAloudSleepTimerTimers;
  sleepTimerClock?: ReadAloudSleepTimerClock;
  onOverlayVisibilityChange?: (visible: boolean) => void;
  onDockModeChange?: (mode: DockMode) => void;
  onThemeChange?: (theme: NativeThemeSource) => void;
  onMcpServerEnabledChange?: (enabled: boolean) => Promise<void> | void;
  nowPlaying?: ReadAloudNowPlayingAdapter;
  getPronunciationEntries?: (
    bookId?: string | null,
  ) => Promise<readonly PronunciationEntry[]> | readonly PronunciationEntry[];
}

function deriveDictationShortcutState(
  results: readonly HotkeyRegistrationResult[],
): DictationShortcutState {
  const dictate = results.find((result) => result.id === "dictate" || result.action === "dictate");
  if (dictate?.status === "registered") {
    return {
      status: "registered",
      accelerator: "Alt+Space",
      unavailableReason: null,
    };
  }
  return {
    status: "unavailable",
    accelerator: "Alt+Space",
    unavailableReason: dictate?.reason ?? null,
  };
}

function deriveReadAloudShortcutState(
  results: readonly HotkeyRegistrationResult[],
): ReadAloudShortcutState {
  const optionFn = results.find(
    (result) => result.accelerator === "Option+Fn" && result.action === "speak_selection",
  );
  const fallback = results.find(
    (result) => result.accelerator === "Alt+S" && result.action === "speak_selection",
  );
  const optionFnAvailable = optionFn?.status === "registered";
  const fallbackAvailable = fallback?.status === "registered";
  return {
    active: optionFnAvailable ? "Option+Fn" : fallbackAvailable ? "Option+S" : "unavailable",
    optionFnAvailable,
    fallbackAvailable,
    optionFnReason: optionFn?.reason ?? null,
  };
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
  private readonly customVoiceStore?: CustomVoiceStore;
  private readonly workerClient: InferenceWorkerClientPort;
  private readonly adapters: PlatformAdapterSet;
  private readonly dictationEngine: DictationEngine;
  private readonly onOverlayVisibilityChange?: (visible: boolean) => void;
  private readonly onDockModeChange?: (mode: DockMode) => void;
  private readonly onThemeChange?: (theme: NativeThemeSource) => void;
  private readonly onMcpServerEnabledChange?: (enabled: boolean) => Promise<void> | void;
  public readonly dictation: DictationCoordinator;
  public readonly tts: TTSQueueCoordinator;
  public readonly sleepTimer: ReadAloudSleepTimerCoordinator;
  public readonly nowPlaying: ReadAloudNowPlayingController;
  private sleepTimerStopHandler:
    | ((request: ReadAloudSleepTimerStopRequest) => Promise<void> | void)
    | null = null;
  private readAloudCommandHandler: ((command: ReadAloudCommand) => Promise<void> | void) | null =
    null;

  private state: DesktopAppState = {
    workerConnected: false,
    workerHealth: null,
    providers: { stt: [], tts: [] },
    overlay: { ...INITIAL_OVERLAY_STATE },
    permissions: {
      microphone: "prompt",
      accessibility: "prompt",
      speechRecognition: "prompt",
      inputMonitoring: "prompt",
      postEvent: "prompt",
    },
    readAloudShortcut: { ...DEFAULT_READ_ALOUD_SHORTCUT_STATE },
    dictation: { ...DEFAULT_DICTATION_STATUS },
    modelDownloads: {},
    readAloudTimer: { ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT },
    nativeNowPlayingAvailable: false,
  };

  private readonly stateListeners = new Set<(state: DesktopAppState) => void>();
  private readonly settingsListeners = new Set<(settings: AppSettings) => void>();
  private readonly playbackConfigListeners = new Set<(config: TTSPlaybackConfig) => void>();
  private playbackConfigSeq = 0;
  private lastPlaybackConfigKey: string | null = null;
  private unsubSettingsStore: (() => void) | null = null;
  private unsubModelEvents: (() => void) | null = null;
  private unsubDictationStatus: (() => void) | null = null;
  private unsubHotkeyResults: (() => void) | null = null;
  private unsubNowPlayingAvailability: (() => void) | null = null;
  private nativeNowPlayingAvailable = false;
  private dictationDownloadGeneration = 0;
  private dictationDownloadInFlight = false;
  private hotkeyResults: HotkeyRegistrationResult[] = [];
  private providersSeq = 0;
  private disposePromise: Promise<void> | null = null;

  constructor(deps: AppControllerDeps) {
    this.settingsStore = deps.settingsStore;
    this.customVoiceStore = deps.customVoiceStore;
    this.workerClient = deps.workerClient;
    this.adapters = deps.adapters;
    this.dictationEngine =
      deps.dictationEngine ??
      new MockDictationEngine({
        getLanguage: () => this.settingsStore.get().stt.language,
      });
    this.onOverlayVisibilityChange = deps.onOverlayVisibilityChange;
    this.onDockModeChange = deps.onDockModeChange;
    this.onThemeChange = deps.onThemeChange;
    this.onMcpServerEnabledChange = deps.onMcpServerEnabledChange;

    let ttsCoordinator: TTSQueueCoordinator | null = null;
    const updateDictationOverlay = (overlay: OverlayViewState): void => {
      ttsCoordinator?.cancelTransientOverlayError();
      this.setState({ overlay });
    };
    const updateTtsOverlay = (overlay: OverlayViewState): void => {
      if (this.dictation.isOverlayActive()) {
        return;
      }
      this.dictation.cancelTransientOverlayError();
      ttsCoordinator?.cancelTransientOverlayError();
      this.setState({ overlay });
    };

    this.dictation = new DictationCoordinator({
      settingsStore: this.settingsStore,
      hotkeys: this.adapters.hotkeys,
      engine: this.dictationEngine,
      textInjector: this.adapters.textInjector,
      onOverlayUpdate: updateDictationOverlay,
      timers: deps.dictationTimers,
      clock: deps.dictationClock,
      isReadAloudActive: () => this.tts?.isActivelySpeakingOrPaused() ?? false,
    });

    this.sleepTimer = new ReadAloudSleepTimerCoordinator({
      clock: deps.sleepTimerClock,
      timers: deps.sleepTimerTimers,
      getPlaybackState: () => this.tts.getSleepTimerPlaybackState(),
      onSnapshotChange: (snapshot) => {
        this.setState({ readAloudTimer: snapshot });
      },
      onStopPlayback: (request) => this.sleepTimerStopHandler?.(request),
    });

    const nowPlayingAdapter = deps.nowPlaying ?? null;
    this.nativeNowPlayingAvailable = nowPlayingAdapter?.isAvailable?.() ?? false;
    if (this.nativeNowPlayingAvailable) {
      this.state = { ...this.state, nativeNowPlayingAvailable: true };
    }
    this.unsubNowPlayingAvailability =
      nowPlayingAdapter?.subscribeAvailability?.((available) => {
        if (this.nativeNowPlayingAvailable === available) {
          return;
        }
        this.nativeNowPlayingAvailable = available;
        this.setState({ nativeNowPlayingAvailable: available });
      }) ?? null;
    this.nowPlaying = new ReadAloudNowPlayingController({
      bridge: nowPlayingAdapter,
      dispatchCommand: async (command) => {
        try {
          if (this.readAloudCommandHandler) {
            await this.readAloudCommandHandler(command);
          } else {
            await this.dispatchGenericReadAloudCommand(command);
          }
        } finally {
          if (command === "stop") {
            this.clearReadAloudSleepTimer();
          }
        }
      },
    });

    this.tts = new TTSQueueCoordinator({
      settingsStore: this.settingsStore,
      workerClient: this.workerClient,
      hotkeys: this.adapters.hotkeys,
      selectionCapture: this.adapters.selectionCapture,
      onOverlayUpdate: updateTtsOverlay,
      cancelDictation: () =>
        this.dictation.isActive() ? this.dictation.cancelActive() : undefined,
      getPronunciationEntries: deps.getPronunciationEntries,
      narrationSettingsReader: deps.narrationSettingsReader,
      previewBookReader: deps.previewBookReader,
      getTtsProviders: () => this.state.providers.tts,
      playbackObserver: {
        onSpeechStart: (ownerBookId) => this.sleepTimer.handleSpeechStart(ownerBookId),
        onPlaybackState: (playback) => this.sleepTimer.syncPlayback(playback),
        onPlaybackError: () => this.sleepTimer.handlePlaybackError(),
      },
      onActiveOwnerChanged: () => {
        this.refreshTtsPlaybackConfig();
      },
      onEffectivePlaybackConfig: (config) => {
        this.applyTtsPlaybackConfig(config);
      },
      onReadAloudPresentationChanged: (presentation) => {
        this.nowPlaying.update(presentation);
      },
    });
    ttsCoordinator = this.tts;
    this.state.readAloudTimer = this.sleepTimer.getSnapshot();
  }

  private getDictationShortcutState(): DictationShortcutState {
    return deriveDictationShortcutState(this.hotkeyResults);
  }

  private applyEngineDictationStatus(status: DictationEngineStatus): void {
    this.setState({
      dictation: DictationStatusSchema.parse({
        ...DEFAULT_DICTATION_ENGINE_STATUS,
        ...status,
        requestedLanguage: this.settingsStore.get().stt.language,
        shortcut: this.getDictationShortcutState(),
      }),
    });
  }

  private invalidateDictationDownload(): void {
    this.dictationDownloadGeneration += 1;
    const wasInFlight = this.dictationDownloadInFlight;
    this.dictationDownloadInFlight = false;
    if (wasInFlight) {
      try {
        this.dictationEngine.cancelPrepareLanguage?.();
      } catch {
        // Cancellation is best-effort cleanup.
      }
    }
  }

  private clearDictationDownloadState(): void {
    if (this.state.dictation.downloadProgress === null && !this.state.dictation.downloadError) {
      return;
    }
    this.setState({
      dictation: DictationStatusSchema.parse({
        ...this.state.dictation,
        downloadProgress: null,
        downloadError: false,
      }),
    });
  }

  async downloadDictationLanguage(): Promise<DictationStatus> {
    if (this.dictationDownloadInFlight) {
      return this.getState().dictation;
    }
    const settingsLanguage = this.settingsStore.get().stt.language;
    const current = this.state.dictation;
    const prepare = this.dictationEngine.prepareLanguage;
    if (
      current.engine !== "apple-speech" ||
      current.state !== "unavailable" ||
      current.reason !== "assets-missing" ||
      current.requestedLanguage !== settingsLanguage ||
      typeof prepare !== "function"
    ) {
      return this.getState().dictation;
    }
    const locale = current.resolvedLocale ?? settingsLanguage;
    const generation = ++this.dictationDownloadGeneration;
    this.dictationDownloadInFlight = true;
    this.setState({
      dictation: DictationStatusSchema.parse({
        ...current,
        state: "unavailable",
        reason: "assets-downloading",
        requestedLanguage: settingsLanguage,
        downloadProgress: 0,
        downloadError: false,
        shortcut: this.getDictationShortcutState(),
      }),
    });
    try {
      await prepare.call(this.dictationEngine, {
        language: locale,
        onProgress: (progress) => {
          if (!this.dictationDownloadInFlight || generation !== this.dictationDownloadGeneration) {
            return;
          }
          const bounded = Number.isFinite(progress) ? Math.min(100, Math.max(0, progress)) : 0;
          const previous = this.state.dictation.downloadProgress ?? 0;
          this.setState({
            dictation: DictationStatusSchema.parse({
              ...this.state.dictation,
              state: "unavailable",
              reason: "assets-downloading",
              downloadProgress: Math.max(previous, bounded),
              downloadError: false,
            }),
          });
        },
      });
      if (!this.dictationDownloadInFlight || generation !== this.dictationDownloadGeneration) {
        return this.getState().dictation;
      }
      this.dictationDownloadInFlight = false;
      await this.refreshDictationStatus();
      return this.getState().dictation;
    } catch {
      if (!this.dictationDownloadInFlight || generation !== this.dictationDownloadGeneration) {
        return this.getState().dictation;
      }
      this.dictationDownloadInFlight = false;
      await this.refreshDictationStatus();
      const refreshed = this.state.dictation;
      if (
        refreshed.engine === "apple-speech" &&
        refreshed.api === "speech-analyzer" &&
        refreshed.state === "unavailable" &&
        refreshed.reason === "assets-missing" &&
        refreshed.requestedLanguage === this.settingsStore.get().stt.language
      ) {
        this.setState({
          dictation: DictationStatusSchema.parse({
            ...refreshed,
            downloadProgress: null,
            downloadError: true,
          }),
        });
      }
      return this.getState().dictation;
    }
  }

  private async refreshDictationStatus(): Promise<void> {
    if (this.dictationDownloadInFlight) {
      return;
    }
    try {
      const status = await this.dictationEngine.getStatus();
      this.applyEngineDictationStatus(status);
    } catch {
      this.applyEngineDictationStatus({
        ...DEFAULT_DICTATION_ENGINE_STATUS,
        engine: "mock",
        api: "mock",
        state: "unavailable",
        reason: "helper-unavailable",
      });
    }
  }

  private buildHotkeyBindings(): HotkeyBinding[] {
    const bindings: HotkeyBinding[] = [];
    if (DICTATION_AVAILABLE) {
      const activationMode = this.settingsStore.get().stt.activationMode;
      bindings.push(
        activationMode === "toggle"
          ? { id: "dictate", accelerator: "Alt+Space", action: "dictate", requiresRelease: false }
          : { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
      );
    }
    bindings.push(
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
    );
    return bindings;
  }

  private applyHotkeyRegistrationResults(results: HotkeyRegistrationResult[]): void {
    this.hotkeyResults = results;
    this.setState({
      readAloudShortcut: deriveReadAloudShortcutState(results),
      dictation: DictationStatusSchema.parse({
        ...this.state.dictation,
        shortcut: deriveDictationShortcutState(results),
      }),
    });
  }

  private async registerHotkeys(): Promise<void> {
    const results = await this.adapters.hotkeys.register(this.buildHotkeyBindings());
    this.applyHotkeyRegistrationResults(results);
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
      this.refreshTtsPlaybackConfig();
    });

    await this.registerHotkeys();
    if (typeof this.adapters.hotkeys.subscribeToRegistrationResults === "function") {
      this.unsubHotkeyResults =
        this.adapters.hotkeys.subscribeToRegistrationResults((results) => {
          this.applyHotkeyRegistrationResults(results);
        }) ?? null;
    }
    if (typeof this.dictationEngine.subscribeToStatus === "function") {
      this.unsubDictationStatus =
        this.dictationEngine.subscribeToStatus((status) => {
          this.applyEngineDictationStatus(status);
        }) ?? null;
    }
    await this.refreshDictationStatus();

    if (DICTATION_AVAILABLE) {
      this.dictation.start();
    }
    this.nowPlaying.start();
    this.tts.start();
    this.unsubModelEvents =
      this.workerClient.subscribeToModelEvents?.((event) => {
        this.handleModelEvent(event);
      }) ?? null;
    const state = await this.refreshWorker();
    if (this.settingsStore.get().general.preloadReadAloudModel) {
      void this.tts.preloadSelectedModel();
    }
    return state;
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
      if (event.state === "ready") {
        void this.refreshWorker();
      }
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
    this.tts.invalidatePronunciationLexiconCache();

    if (previous.general.launchAtLogin !== updated.general.launchAtLogin) {
      await this.adapters.autostart.setEnabled(updated.general.launchAtLogin);
    }
    if (previous.general.showOverlay !== updated.general.showOverlay) {
      this.onOverlayVisibilityChange?.(updated.general.showOverlay);
    }
    if (previous.general.dockMode !== updated.general.dockMode) {
      this.onDockModeChange?.(updated.general.dockMode);
    }
    const previousThemeSource = resolveNativeThemeSource(previous);
    const updatedThemeSource = resolveNativeThemeSource(updated);
    if (previousThemeSource !== updatedThemeSource) {
      this.onThemeChange?.(updatedThemeSource);
    }
    if (!previous.general.preloadReadAloudModel && updated.general.preloadReadAloudModel) {
      void this.tts.preloadSelectedModel();
    }
    if (previous.general.mcpServerEnabled !== updated.general.mcpServerEnabled) {
      await this.onMcpServerEnabledChange?.(updated.general.mcpServerEnabled);
    }
    const languageChanged = previous.stt.language !== updated.stt.language;
    const activationModeChanged = previous.stt.activationMode !== updated.stt.activationMode;
    if (languageChanged) {
      this.invalidateDictationDownload();
      this.clearDictationDownloadState();
    }
    if (activationModeChanged) {
      await this.registerHotkeys();
    }
    if (languageChanged || activationModeChanged) {
      await this.refreshDictationStatus();
    }
    return updated;
  }

  getState(): DesktopAppState {
    return structuredClone(this.state);
  }

  async refreshPermissions(): Promise<DesktopAppState> {
    const permissions = await this.adapters.permissions.checkPermissions();
    const latestResults = this.adapters.hotkeys.getRegistrationResults?.();
    if (latestResults) {
      this.hotkeyResults = latestResults;
    }
    this.setState({
      permissions,
      readAloudShortcut: deriveReadAloudShortcutState(this.hotkeyResults),
      dictation: DictationStatusSchema.parse({
        ...this.state.dictation,
        shortcut: this.getDictationShortcutState(),
      }),
    });
    await this.refreshDictationStatus();
    return this.getState();
  }

  private async migrateLegacyMockTtsSettings(providers: ProvidersResponse): Promise<void> {
    if (
      providers.tts.length === 0 ||
      providers.tts.some((provider) => provider.id === "mock-tts")
    ) {
      return;
    }
    const current = this.settingsStore.get().tts;
    if (current.providerId !== "mock-tts") {
      return;
    }
    const resolved = resolveEffectiveNarrationSettings({
      override: null,
      global: current,
      providers: providers.tts,
    });
    await this.updateSettings({
      tts: {
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        voiceId: resolved.voiceId,
      },
    });
  }

  async refreshWorker(): Promise<DesktopAppState> {
    const permissions = await this.adapters.permissions.checkPermissions();
    const seq = ++this.providersSeq;
    try {
      const [health, providers] = await Promise.all([
        this.workerClient.health(),
        this.workerClient.listProviders(),
      ]);
      this.setState({
        workerConnected: true,
        workerHealth: health,
        ...(seq === this.providersSeq ? { providers } : {}),
        permissions,
      });
      if (seq === this.providersSeq) {
        await this.migrateLegacyMockTtsSettings(providers);
      }
    } catch {
      this.setState({
        workerConnected: false,
        workerHealth: null,
        permissions,
      });
    }
    this.refreshTtsPlaybackConfig();
    return this.getState();
  }

  async listProviders(): Promise<ProvidersResponse> {
    const seq = ++this.providersSeq;
    const providers = await this.workerClient.listProviders();
    if (seq === this.providersSeq) {
      this.setState({ providers });
      await this.migrateLegacyMockTtsSettings(providers);
    }
    this.refreshTtsPlaybackConfig();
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

  private requireCustomVoiceStore(): CustomVoiceStore {
    if (!this.customVoiceStore) {
      throw new Error("CustomVoiceStore is unavailable.");
    }
    return this.customVoiceStore;
  }

  private async syncWorkerVoices(): Promise<void> {
    await this.listProviders().catch(() => undefined);
  }

  listCustomVoices(): CustomVoice[] {
    return this.customVoiceStore?.list() ?? [];
  }

  async createCustomVoice(request: CreateCustomVoiceRequest): Promise<CustomVoice> {
    const activeTts = this.settingsStore.get().tts;
    const createdWith =
      request.source === "cloned" && activeTts.providerId === CUSTOM_VOICE_BASE_PROVIDER_ID
        ? { providerId: CUSTOM_VOICE_BASE_PROVIDER_ID, modelId: activeTts.modelId }
        : null;
    const created = this.requireCustomVoiceStore().create(request, { createdWith });
    await this.syncWorkerVoices();
    return created;
  }

  async updateCustomVoice(request: UpdateCustomVoiceRequest): Promise<CustomVoice> {
    const updated = this.requireCustomVoiceStore().update(request);
    await this.syncWorkerVoices();
    return updated;
  }

  private customVoiceFallbackOptions(): DeletedCustomVoiceFallbackOptions {
    return {
      getCurrentTts: () => this.settingsStore.get().tts,
      getRuntimeState: () => ({
        workerHealth: this.state.workerHealth,
        providers: this.state.providers,
      }),
      updateSettings: (patch) => this.updateSettings(patch),
    };
  }

  async deleteCustomVoice(voiceId: string): Promise<boolean> {
    const deleted = this.requireCustomVoiceStore().delete(voiceId);
    if (!deleted) {
      return false;
    }

    try {
      await applyDeletedCustomVoiceFallback([voiceId], this.customVoiceFallbackOptions());
    } finally {
      await this.syncWorkerVoices();
    }
    return true;
  }

  async handleSyncedCustomVoiceChanges(): Promise<void> {
    try {
      if (this.customVoiceStore) {
        await reconcileSyncedCustomVoices({
          customVoiceStore: this.customVoiceStore,
          ...this.customVoiceFallbackOptions(),
        });
      }
    } finally {
      await this.refreshWorker();
    }
  }

  getCustomVoiceAudio(voiceId: string): Uint8Array {
    return this.requireCustomVoiceStore().getAudio(voiceId);
  }

  async previewVoiceDesign(
    request: VoiceDesignPreviewRequest,
  ): Promise<VoiceDesignPreviewResponse> {
    if (!this.workerClient.previewVoiceDesign) {
      throw new Error("Voice Design preview is unavailable on the current worker client.");
    }
    return this.workerClient.previewVoiceDesign(request);
  }

  private async applyPermissionRequestResult(
    status: PermissionStatus,
    key: keyof DesktopAppState["permissions"],
  ): Promise<PermissionStatus> {
    const permissions = await this.adapters.permissions.checkPermissions();
    this.setState({
      permissions: {
        ...permissions,
        [key]: status,
      },
    });
    await this.refreshDictationStatus();
    return status;
  }

  async requestMicrophonePermission(): Promise<PermissionStatus> {
    const microphone = await this.adapters.permissions.requestMicrophonePermission();
    return this.applyPermissionRequestResult(microphone, "microphone");
  }

  async requestAccessibilityPermission(): Promise<PermissionStatus> {
    const accessibility = await this.adapters.permissions.requestAccessibilityPermission();
    return this.applyPermissionRequestResult(accessibility, "accessibility");
  }

  async requestInputMonitoringPermission(): Promise<PermissionStatus> {
    const inputMonitoring = await this.adapters.permissions.requestInputMonitoringPermission();
    return this.applyPermissionRequestResult(inputMonitoring, "inputMonitoring");
  }

  async requestSpeechRecognitionPermission(): Promise<PermissionStatus> {
    const speechRecognition = await this.adapters.permissions.requestSpeechRecognitionPermission();
    return this.applyPermissionRequestResult(speechRecognition, "speechRecognition");
  }

  async speak(request: TTSSpeakRequest, ownerBookId?: string | null): Promise<TTSSpeakResponse> {
    return this.tts.speakText(request, ownerBookId);
  }

  invalidatePronunciationLexiconCache(): void {
    this.tts.invalidatePronunciationLexiconCache();
  }

  async speakAndWait(
    request: TTSSpeakRequest,
    timeoutMs?: number,
    onSessionCreated?: (sessionId: string) => void,
  ): Promise<Awaited<ReturnType<TTSQueueCoordinator["speakTextAndWait"]>>> {
    return this.tts.speakTextAndWait(request, undefined, timeoutMs, onSessionCreated);
  }

  getActiveOwnerBookId(): string | null {
    return this.tts.getActiveOwnerBookId();
  }

  getActivePlayback(): { sessionId: string | null; ownerBookId: string | null } {
    return this.tts.getActivePlayback();
  }

  getLastOwnerPlayback(): { sessionId: string; ownerBookId: string } | null {
    return this.tts.getLastOwnerPlayback();
  }

  getTerminalErrorPlayback(): { sessionId: string; ownerBookId: string } | null {
    return this.tts.getTerminalErrorPlayback();
  }

  getActiveSpeechSessionId(): string | null {
    return this.tts.getActiveSessionId();
  }

  setReadAloudSleepTimerStopHandler(
    handler: (request: ReadAloudSleepTimerStopRequest) => Promise<void> | void,
  ): void {
    this.sleepTimerStopHandler = handler;
  }

  setReadAloudCommandHandler(handler: (command: ReadAloudCommand) => Promise<void> | void): void {
    this.readAloudCommandHandler = handler;
  }

  getReadAloudSleepTimer(): ReadAloudSleepTimerSnapshot {
    return this.sleepTimer.getSnapshot();
  }

  setReadAloudSleepTimer(
    request: SetReadAloudSleepTimerRequest,
    requesterBookId?: string | null,
  ): ReadAloudSleepTimerSnapshot {
    return this.sleepTimer.setMode(request.mode, requesterBookId ?? null);
  }

  reportReadAloudActiveChapter(
    request: ReadAloudActiveChapterRequest,
    requesterBookId?: string | null,
  ): void {
    this.sleepTimer.reportActiveChapter(requesterBookId ?? null, request);
  }

  async reportReadAloudChapterBoundary(
    request: ReadAloudChapterBoundaryRequest,
    requesterBookId?: string | null,
  ): Promise<ReadAloudChapterBoundaryResult> {
    const result = await this.sleepTimer.handleChapterBoundary(requesterBookId ?? null, request);
    if ((request.isBookEnd || result.stopRequested) && requesterBookId) {
      this.tts.clearCompletedOwnerPlayback(requesterBookId);
    }
    return result;
  }

  clearReadAloudSleepTimer(): void {
    this.sleepTimer.clear("cancelled");
  }

  handleSystemWake(): void {
    this.sleepTimer.handleSystemWake();
  }

  async dispatchGenericReadAloudCommand(
    command: ReadAloudCommand,
    expectedSessionId?: string,
    requesterBookId?: string,
  ): Promise<void> {
    if (command === "stop") {
      this.tts.clearCompletedOwnerPlayback(requesterBookId);
      this.sleepTimer.clear("cancelled");
    }
    await this.tts.handleReadAloudCommand(command, expectedSessionId, requesterBookId);
  }

  async handleReaderWindowClosed(bookId: string): Promise<void> {
    await this.tts.stopIfOwnedByBook(bookId);
    this.sleepTimer.clearForOwner(bookId);
  }

  async controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse> {
    return this.tts.control(request);
  }

  subscribeToTtsAudioStream(listener: (frame: TTSAudioStreamFrame) => void): () => void {
    return this.tts.subscribeToTtsAudioStream(listener);
  }

  sendTtsAck(ack: TTSStreamAck): void {
    this.workerClient.sendTtsAck?.(ack);
  }

  setAudioHostConnected(connected: boolean): void {
    this.tts.setAudioHostConnected(connected);
  }

  async getTtsPlaybackConfig(): Promise<TTSPlaybackConfig> {
    return this.tts.getEffectivePlaybackConfig();
  }

  private applyTtsPlaybackConfig(config: TTSPlaybackConfig): void {
    const key = JSON.stringify(config);
    if (key === this.lastPlaybackConfigKey) {
      return;
    }
    this.lastPlaybackConfigKey = key;
    for (const listener of this.playbackConfigListeners) {
      listener(config);
    }
  }

  refreshTtsPlaybackConfig(): void {
    const seq = ++this.playbackConfigSeq;
    void this.tts
      .getEffectivePlaybackConfig()
      .then((config) => {
        if (seq !== this.playbackConfigSeq) {
          return;
        }
        this.applyTtsPlaybackConfig(config);
      })
      .catch(() => {});
  }

  onTtsPlaybackConfigChanged(listener: (config: TTSPlaybackConfig) => void): () => void {
    this.playbackConfigListeners.add(listener);
    return () => {
      this.playbackConfigListeners.delete(listener);
    };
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

  dispose(): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise;
    }
    this.disposePromise = this.disposeInternal();
    return this.disposePromise;
  }

  private async disposeAdapter(adapter: {
    dispose?: () => Promise<void> | void;
  }): Promise<void> {
    if (typeof adapter.dispose !== "function") {
      return;
    }
    try {
      await adapter.dispose();
    } catch {
      // Adapter cleanup is best-effort during shutdown.
    }
  }

  private async unloadModelForShutdown(kind: "stt" | "tts"): Promise<void> {
    try {
      await this.workerClient.unloadModel({ kind });
    } catch {
      // Unloading is best-effort when the worker is unavailable or shutting down.
    }
  }

  private async unloadModelsForShutdown(): Promise<void> {
    const unloads = Promise.allSettled([
      this.unloadModelForShutdown("stt"),
      this.unloadModelForShutdown("tts"),
    ]);
    await new Promise<void>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve();
      };
      timer = setTimeout(finish, MODEL_UNLOAD_TIMEOUT_MS);
      void unloads.then(finish, finish);
    });
  }

  private async disposeInternal(): Promise<void> {
    this.invalidateDictationDownload();
    this.unsubNowPlayingAvailability?.();
    this.unsubNowPlayingAvailability = null;
    this.sleepTimer.dispose();
    const sessionCleanups: Array<Promise<void>> = [];
    try {
      sessionCleanups.push(Promise.resolve(this.dictation.dispose()));
    } catch {
      // Coordinator disposal is best-effort during shutdown.
    }
    try {
      sessionCleanups.push(Promise.resolve(this.tts.dispose()));
    } catch {
      // Coordinator disposal is best-effort during shutdown.
    }
    try {
      sessionCleanups.push(Promise.resolve(this.nowPlaying.dispose()));
    } catch {
      // Now Playing teardown is best-effort during shutdown.
    }
    await Promise.allSettled(sessionCleanups);
    await this.unloadModelsForShutdown();
    this.unsubSettingsStore?.();
    this.unsubSettingsStore = null;
    this.unsubModelEvents?.();
    this.unsubModelEvents = null;
    this.unsubDictationStatus?.();
    this.unsubDictationStatus = null;
    this.unsubHotkeyResults?.();
    this.unsubHotkeyResults = null;
    await Promise.allSettled([
      this.disposeAdapter(this.adapters.hotkeys),
      this.disposeAdapter(this.adapters.selectionCapture),
      this.disposeAdapter(this.adapters.textInjector),
      this.disposeAdapter(this.adapters.audioCapture),
      this.disposeAdapter(this.adapters.permissions),
    ]);
    this.workerClient.close();
    this.stateListeners.clear();
    this.settingsListeners.clear();
    this.playbackConfigListeners.clear();
  }
}
