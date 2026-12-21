import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CancelModelDownloadRequest,
  type CancelModelDownloadResponse,
  DEFAULT_APP_SETTINGS,
  type DeleteModelCacheRequest,
  type DeleteModelCacheResponse,
  type DictationEngine,
  type DictationEngineStartRequest,
  type DictationEngineStatus,
  type DictationStopResult,
  type HealthResponse,
  type LoadModelRequest,
  type ModelEvent,
  type ModelStateResponse,
  type NarrationSettings,
  type ProvidersResponse,
  type ReadAloudCommandMessage,
  type STTTranscribeRequest,
  type STTTranscribeResponse,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  type TTSStreamEvent,
  type UnloadModelRequest,
  type VoiceDesignPreviewRequest,
  type VoiceDesignPreviewResponse,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ReadAloudNowPlayingAdapter,
  ReadAloudNowPlayingPresentation,
  ReadAloudNowPlayingRemoteCommand,
} from "../src/main/adapters/interfaces.js";
import { MockPermissionAdapter, createMockAdapters } from "../src/main/adapters/mocks.js";
import { AppController } from "../src/main/core/app-controller.js";
import { CustomVoiceStore } from "../src/main/core/custom-voice-store.js";
import { MockDictationEngine } from "../src/main/core/dictation-engine.js";
import { ReadAloudCommandDispatcher } from "../src/main/core/read-aloud-command-dispatcher.js";
import { SettingsStore } from "../src/main/core/settings-store.js";
import {
  type NarrationSettingsReader,
  TRANSIENT_OVERLAY_ERROR_MS,
  TTS_MODEL_DOWNLOADING_MESSAGE,
} from "../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";

async function flushAsyncWork(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

class FakeWorkerClient implements InferenceWorkerClientPort {
  public sttState: "unloaded" | "ready" = "unloaded";
  public ttsState: "unloaded" | "downloading" | "loading" | "ready" = "unloaded";
  public healthCalls = 0;
  public listProvidersCalls = 0;
  public loadCalls: LoadModelRequest[] = [];
  public unloadCalls: UnloadModelRequest[] = [];
  public speakCalls: TTSSpeakRequest[] = [];
  public controlCalls: TTSControlRequest[] = [];
  public failTranscribe = false;
  public speakHook?: (request: TTSSpeakRequest) => Promise<TTSSpeakResponse>;
  private streamListeners = new Set<(event: TTSStreamEvent) => void>();
  private modelEventListeners = new Set<(event: ModelEvent) => void>();
  public cancelDownloadCalls: CancelModelDownloadRequest[] = [];
  public deleteCacheCalls: DeleteModelCacheRequest[] = [];
  public previewCalls: VoiceDesignPreviewRequest[] = [];

  async health(): Promise<HealthResponse> {
    this.healthCalls += 1;
    return {
      status: "ok",
      version: "0.1.0",
      pid: 4242,
      mock_mode: true,
      active_stt: {
        provider_id: this.sttState === "ready" ? "mock-stt" : null,
        model_id: this.sttState === "ready" ? "mock-stt-base" : null,
        state: this.sttState,
        error_message: null,
      },
      active_tts: {
        provider_id: this.ttsState === "unloaded" ? null : "mock-tts",
        model_id: this.ttsState === "unloaded" ? null : "mock-tts-qwen-warm",
        state: this.ttsState,
        error_message: null,
      },
      playback_state: "idle",
    };
  }

  async listProviders(): Promise<ProvidersResponse> {
    this.listProvidersCalls += 1;
    return { stt: [], tts: [] };
  }

  async loadModel(request: LoadModelRequest): Promise<ModelStateResponse> {
    this.loadCalls.push(request);
    if (request.kind === "stt") {
      this.sttState = "ready";
    } else {
      this.ttsState = "ready";
    }
    return {
      kind: request.kind,
      provider_id: request.provider_id,
      model_id: request.model_id,
      state: "ready",
      error_message: null,
    };
  }

  async unloadModel(request: UnloadModelRequest): Promise<ModelStateResponse> {
    this.unloadCalls.push(request);
    if (request.kind === "stt") {
      this.sttState = "unloaded";
    } else {
      this.ttsState = "unloaded";
    }
    return {
      kind: request.kind,
      provider_id: null,
      model_id: null,
      state: "unloaded",
      error_message: null,
    };
  }

  async cancelModelDownload(
    request: CancelModelDownloadRequest,
  ): Promise<CancelModelDownloadResponse> {
    this.cancelDownloadCalls.push(request);
    return { ...request, cancelled: true };
  }

  async deleteModelCache(request: DeleteModelCacheRequest): Promise<DeleteModelCacheResponse> {
    this.deleteCacheCalls.push(request);
    return { ...request, deleted: true, freed_bytes: 2048 };
  }

  async previewVoiceDesign(
    request: VoiceDesignPreviewRequest,
  ): Promise<VoiceDesignPreviewResponse> {
    this.previewCalls.push(request);
    return {
      audio_base64: "UklGRg==",
      sample_rate: 24000,
      channels: 1,
      duration_sec: 3.5,
    };
  }

  subscribeToModelEvents(listener: (event: ModelEvent) => void): () => void {
    this.modelEventListeners.add(listener);
    return () => {
      this.modelEventListeners.delete(listener);
    };
  }

  hasModelEventSubscribers(): boolean {
    return this.modelEventListeners.size > 0;
  }

  emitModelEvent(event: ModelEvent): void {
    for (const listener of this.modelEventListeners) {
      listener(event);
    }
  }

  async transcribe(_request: STTTranscribeRequest): Promise<STTTranscribeResponse> {
    if (this.failTranscribe) {
      throw new Error("Simulated STT error");
    }
    return {
      text: "Injected dictation transcript",
      language: "en",
      duration_ms: 20,
      provider_id: "mock-stt",
      model_id: "mock-stt-base",
    };
  }

  async speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
    this.speakCalls.push(request);
    if (this.speakHook) {
      return this.speakHook(request);
    }
    return {
      session_id: "sess-1",
      sentence_count: 2,
      status: "started",
    };
  }

  async controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse> {
    this.controlCalls.push(request);
    const statusMap = {
      pause: "paused",
      resume: "speaking",
      cancel: "cancelled",
      skip_next: "speaking",
      seek_sentence: "speaking",
    } as const;
    return {
      session_id: request.session_id ?? "sess-1",
      status: statusMap[request.action],
      sentence_index: request.sentence_index ?? 0,
    };
  }

  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void {
    this.streamListeners.add(listener);
    return () => this.streamListeners.delete(listener);
  }

  emitStreamEvent(event: TTSStreamEvent): void {
    for (const listener of this.streamListeners) {
      listener(event);
    }
  }

  close(): void {
    this.streamListeners.clear();
  }
}

class FakeNowPlayingAdapter implements ReadAloudNowPlayingAdapter {
  public started = false;
  public disposed = false;
  public available = true;
  public records: Array<
    { type: "update"; presentation: ReadAloudNowPlayingPresentation } | { type: "clear" }
  > = [];
  private remoteListener: ((command: ReadAloudNowPlayingRemoteCommand) => void) | null = null;
  private readonly availabilityListeners = new Set<(available: boolean) => void>();

  start(onRemoteCommand: (command: ReadAloudNowPlayingRemoteCommand) => void): void {
    this.started = true;
    this.remoteListener = onRemoteCommand;
  }

  update(presentation: ReadAloudNowPlayingPresentation): void {
    this.records.push({ type: "update", presentation: { ...presentation } });
  }

  clear(): void {
    this.records.push({ type: "clear" });
  }

  isAvailable(): boolean {
    return this.available;
  }

  subscribeAvailability(listener: (available: boolean) => void): () => void {
    this.availabilityListeners.add(listener);
    return () => {
      this.availabilityListeners.delete(listener);
    };
  }

  setAvailable(available: boolean): void {
    if (this.available === available) {
      return;
    }
    this.available = available;
    for (const listener of [...this.availabilityListeners]) {
      listener(available);
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
  }

  emitRemote(command: ReadAloudNowPlayingRemoteCommand): void {
    this.remoteListener?.(command);
  }
}

describe("AppController & Coordinators", () => {
  const dirs: string[] = [];

  const createHarness = async (
    configureAdaptersOrOptions?:
      | ((adapters: ReturnType<typeof createMockAdapters>) => void)
      | {
          onMcpServerEnabledChange?: (enabled: boolean) => Promise<void> | void;
          preloadReadAloudModel?: boolean;
          configureWorker?: (workerClient: FakeWorkerClient) => void;
          dictationEngine?: DictationEngine;
          narrationSettingsReader?: NarrationSettingsReader;
          nowPlaying?: ReadAloudNowPlayingAdapter;
        },
    options?: {
      preloadReadAloudModel?: boolean;
      configureWorker?: (workerClient: FakeWorkerClient) => void;
      dictationEngine?: DictationEngine;
      narrationSettingsReader?: NarrationSettingsReader;
      nowPlaying?: ReadAloudNowPlayingAdapter;
    },
  ) => {
    const configureAdapters =
      typeof configureAdaptersOrOptions === "function" ? configureAdaptersOrOptions : undefined;
    const baseOptions =
      typeof configureAdaptersOrOptions === "function" ? undefined : configureAdaptersOrOptions;
    const resolvedOptions = { ...(baseOptions ?? {}), ...options };
    const dir = mkdtempSync(join(tmpdir(), "tranquility-coord-"));
    dirs.push(dir);
    const settingsStore = new SettingsStore({ storageDir: dir });
    settingsStore.update({
      tts: {
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: "alba-en",
      },
      stt: {
        providerId: "mock-stt",
        modelId: "mock-stt-base",
      },
    });
    if (resolvedOptions.preloadReadAloudModel) {
      settingsStore.update({ general: { preloadReadAloudModel: true } });
    }
    const workerClient = new FakeWorkerClient();
    resolvedOptions.configureWorker?.(workerClient);
    const adapters = createMockAdapters();
    configureAdapters?.(adapters);
    const overlayVisibilitySpy = vi.fn();
    const themeChangeSpy = vi.fn();

    const customVoiceStore = new CustomVoiceStore({ voicesDir: join(dir, "voices") });

    const controller = new AppController({
      settingsStore,
      customVoiceStore,
      workerClient,
      adapters,
      dictationEngine: resolvedOptions.dictationEngine,
      onOverlayVisibilityChange: overlayVisibilitySpy,
      onThemeChange: themeChangeSpy,
      onMcpServerEnabledChange: resolvedOptions.onMcpServerEnabledChange,
      narrationSettingsReader: resolvedOptions.narrationSettingsReader,
      nowPlaying: resolvedOptions.nowPlaying,
    });
    await controller.initialize();
    // Exercise the underlying Dictation coordinator directly; production AppController keeps it gated off.
    controller.dictation.start();
    return {
      controller,
      settingsStore,
      customVoiceStore,
      workerClient,
      adapters,
      overlayVisibilitySpy,
      themeChangeSpy,
    };
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("migrates legacy mock TTS settings to the first available real provider when the worker exposes no mock provider", async () => {
    const kokoroProvider = {
      id: "kokoro-tts",
      name: "Kokoro-82M",
      kind: "tts",
      version: "1.0.0",
      description: "Local Kokoro speech",
      capabilities: {
        streaming_input: false,
        streaming_output: true,
        native_speed: true,
        voice_cloning: false,
        offline: true,
        native_pitch: false,
        expressiveness: false,
      },
      supported_languages: ["en"],
      voices: [{ id: "af_heart", name: "Heart", language: "en", gender: "female" }],
      settings_schema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      models: [
        {
          id: "mlx-community/Kokoro-82M-bf16",
          name: "Kokoro-82M (BF16)",
          provider_id: "kokoro-tts",
          kind: "tts",
          installed: true,
          size_bytes: null,
          state: "unloaded",
          supported_languages: ["en"],
          voices: [{ id: "af_heart", name: "Heart", language: "en", gender: "female" }],
          hardware: {
            cpu: true,
            cuda: false,
            mps: true,
            estimated_ram_mb: 100,
            compatible: true,
            reason: null,
          },
          settings_schema: {
            type: "object",
            properties: {},
            required: [],
            additionalProperties: false,
          },
        },
      ],
      active_model_id: null,
      state: "unloaded",
      error_message: null,
    } satisfies ProvidersResponse["tts"][number];

    const { controller } = await createHarness({
      configureWorker: (worker) => {
        worker.listProviders = async () => ({ stt: [], tts: [kokoroProvider] });
      },
    });

    expect(controller.getSettings().tts).toMatchObject({
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
    });
    await controller.dispose();
  });

  it("cancels active Read-Aloud, disposes adapters, unloads STT/TTS models, and closes the worker on dispose", async () => {
    const { controller, workerClient, adapters } = await createHarness();
    const hotkeyDispose = vi.spyOn(adapters.hotkeys, "dispose");
    const selectionDispose = vi.fn(async () => {});
    const injectorDispose = vi.fn(async () => {});
    const audioDispose = vi.fn(async () => {});
    (adapters.selectionCapture as { dispose?: () => Promise<void> }).dispose = selectionDispose;
    (adapters.textInjector as { dispose?: () => Promise<void> }).dispose = injectorDispose;
    (adapters.audioCapture as { dispose?: () => Promise<void> }).dispose = audioDispose;
    const closeSpy = vi.spyOn(workerClient, "close");

    await controller.speak({ text: "Active playback before quit." });
    await controller.dispose();

    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(hotkeyDispose).toHaveBeenCalledTimes(1);
    expect(selectionDispose).toHaveBeenCalledTimes(1);
    expect(injectorDispose).toHaveBeenCalledTimes(1);
    expect(audioDispose).toHaveBeenCalledTimes(1);
    expect(workerClient.unloadCalls.map((request) => request.kind).sort()).toEqual(["stt", "tts"]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("bounds hung model unload requests and still closes the worker during dispose", async () => {
    vi.useFakeTimers();
    try {
      const { controller, workerClient } = await createHarness();
      const closeSpy = vi.spyOn(workerClient, "close");
      workerClient.unloadModel = vi.fn(() => new Promise<ModelStateResponse>(() => {}));
      controller.tts.dispose = vi.fn(async () => {}) as typeof controller.tts.dispose;
      const disposePromise = controller.dispose();
      await vi.advanceTimersByTimeAsync(1499);
      expect(closeSpy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(disposePromise).resolves.toBeUndefined();
      expect(closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("registers Option+Fn for speak-selection with Option+S fallback and clears bindings on dispose", async () => {
    const { controller, adapters } = await createHarness();
    expect(adapters.hotkeys.registeredBindings).toEqual([
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
    ]);
    await controller.dispose();
    expect(adapters.hotkeys.registeredBindings).toEqual([]);
  });

  it("uses the Option+S fallback without Input Monitoring while selection capture still follows Accessibility", async () => {
    const { controller, adapters, workerClient } = await createHarness((mockAdapters) => {
      mockAdapters.hotkeys.unavailableReasons["speak-selection"] = "input-monitoring";
      mockAdapters.permissions.inputMonitoring = "prompt";
      mockAdapters.permissions.accessibility = "granted";
    });
    workerClient.ttsState = "ready";

    expect(adapters.hotkeys.registeredBindings).toContainEqual({
      id: "speak-selection-fallback",
      accelerator: "Alt+S",
      action: "speak_selection",
    });
    expect(controller.getState().readAloudShortcut).toEqual({
      active: "Option+S",
      optionFnAvailable: false,
      fallbackAvailable: true,
      optionFnReason: "input-monitoring",
    });
    expect(controller.getState().permissions).toMatchObject({
      accessibility: "granted",
      inputMonitoring: "prompt",
    });

    adapters.selectionCapture.nextSelection = "Fallback selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(workerClient.speakCalls[0]?.text).toBe("Fallback selection.");
    await controller.dispose();
  });

  it("performs silent permission checks on initialize and focus refresh without calling request actions", async () => {
    const requestMic = vi.spyOn(MockPermissionAdapter.prototype, "requestMicrophonePermission");
    const requestAccessibility = vi.spyOn(
      MockPermissionAdapter.prototype,
      "requestAccessibilityPermission",
    );
    const requestInput = vi.spyOn(
      MockPermissionAdapter.prototype,
      "requestInputMonitoringPermission",
    );
    try {
      const { controller, adapters } = await createHarness((mockAdapters) => {
        mockAdapters.permissions.inputMonitoring = "prompt";
        mockAdapters.permissions.postEvent = "prompt";
      });

      expect(requestMic).not.toHaveBeenCalled();
      expect(requestAccessibility).not.toHaveBeenCalled();
      expect(requestInput).not.toHaveBeenCalled();
      expect(controller.getState().permissions).toEqual({
        microphone: "granted",
        accessibility: "granted",
        speechRecognition: "granted",
        inputMonitoring: "prompt",
        postEvent: "prompt",
      });

      adapters.permissions.inputMonitoring = "granted";
      adapters.hotkeys.setRegistrationResults([
        { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
        {
          id: "speak-selection",
          accelerator: "Option+Fn",
          action: "speak_selection",
          status: "unavailable",
          reason: "input-monitoring",
        },
        {
          id: "speak-selection-fallback",
          accelerator: "Alt+S",
          action: "speak_selection",
          status: "registered",
        },
      ]);

      const refreshed = await controller.refreshPermissions();
      expect(refreshed.permissions.inputMonitoring).toBe("granted");
      expect(refreshed.readAloudShortcut).toEqual({
        active: "Option+S",
        optionFnAvailable: false,
        fallbackAvailable: true,
        optionFnReason: "input-monitoring",
      });
      expect(requestMic).not.toHaveBeenCalled();
      expect(requestAccessibility).not.toHaveBeenCalled();
      expect(requestInput).not.toHaveBeenCalled();
      await controller.dispose();
    } finally {
      requestMic.mockRestore();
      requestAccessibility.mockRestore();
      requestInput.mockRestore();
    }
  });

  it("updates permission state through explicit Accessibility and Input Monitoring requests", async () => {
    const { controller } = await createHarness((mockAdapters) => {
      mockAdapters.permissions.accessibility = "prompt";
      mockAdapters.permissions.inputMonitoring = "prompt";
      mockAdapters.permissions.nextRequestedAccessibility = "granted";
      mockAdapters.permissions.nextRequestedInputMonitoring = "denied";
    });

    await expect(controller.requestAccessibilityPermission()).resolves.toBe("granted");
    expect(controller.getState().permissions.accessibility).toBe("granted");
    await expect(controller.requestInputMonitoringPermission()).resolves.toBe("denied");
    expect(controller.getState().permissions.inputMonitoring).toBe("denied");
    await controller.dispose();
  });

  it("speaks selected text via hotkey, interrupts paused Read-Aloud, and resets overlay to speaking", async () => {
    const { controller, adapters, workerClient } = await createHarness();
    workerClient.ttsState = "ready";

    adapters.selectionCapture.nextSelection = " First selection. ";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(workerClient.speakCalls[0]?.text).toBe("First selection.");

    workerClient.emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 1,
    });
    await controller.controlSpeech({ action: "pause" });
    expect(controller.getState().overlay.phase).toBe("paused");

    adapters.selectionCapture.nextSelection = "Second selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(2));
    expect(workerClient.speakCalls[1]?.text).toBe("Second selection.");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("speaking"));
    expect(controller.getState().overlay.subtitle).toBe("Second selection.");

    await controller.dispose();
  });

  it("broadcasts effective playback config on owner changes and global Settings edits while preserving per-book overrides", async () => {
    const overrides: Record<string, NarrationSettings> = {
      "book-a": {
        id: "book-a",
        bookId: "book-a",
        providerId: null,
        modelId: null,
        voiceId: null,
        speed: 2.0,
        expressiveness: null,
      },
    };
    const { controller } = await createHarness({
      narrationSettingsReader: {
        getNarrationSettings: async (bookId) => overrides[bookId] ?? null,
      },
    });
    const configs: Array<{
      speed: number;
      volume: number;
      nativeSpeed: boolean;
      ownerBookId: string | null;
    }> = [];
    const unsubscribe = controller.onTtsPlaybackConfigChanged((config) => configs.push(config));

    await expect(controller.getTtsPlaybackConfig()).resolves.toEqual({
      speed: 1,
      volume: 1,
      nativeSpeed: true,
      ownerBookId: null,
    });

    await controller.speak({ text: "Book speech." }, "book-a");
    await vi.waitFor(() =>
      expect(configs).toContainEqual({
        speed: 2,
        volume: 1,
        nativeSpeed: true,
        ownerBookId: "book-a",
      }),
    );
    await expect(controller.getTtsPlaybackConfig()).resolves.toEqual({
      speed: 2,
      volume: 1,
      nativeSpeed: true,
      ownerBookId: "book-a",
    });

    const emittedBeforeSettings = configs.length;
    await controller.updateSettings({ tts: { speed: 1.5, volume: 0.7 } });
    await vi.waitFor(() =>
      expect(configs.at(-1)).toEqual({
        speed: 2,
        volume: 0.7,
        nativeSpeed: true,
        ownerBookId: "book-a",
      }),
    );
    expect(configs.length).toBe(emittedBeforeSettings + 1);

    await controller.controlSpeech({ action: "cancel" });
    await vi.waitFor(() =>
      expect(configs.at(-1)).toEqual({
        speed: 1.5,
        volume: 0.7,
        nativeSpeed: true,
        ownerBookId: null,
      }),
    );

    await controller.updateSettings({ tts: { speed: 1.75 } });
    await vi.waitFor(() =>
      expect(configs.at(-1)).toEqual({
        speed: 1.75,
        volume: 0.7,
        nativeSpeed: true,
        ownerBookId: null,
      }),
    );

    unsubscribe();
    await controller.dispose();
  });

  it("handles hold-to-talk and toggle dictation through the mock engine without worker STT", async () => {
    const { controller, adapters, workerClient } = await createHarness();
    const phases: string[] = [];
    controller.onStateChanged((st) => phases.push(st.overlay.phase));

    // Hold mode: down starts recording, up transcribes & injects
    await controller.dictation.beginRecording();
    expect(controller.getState().overlay.phase).toBe("recording");
    const transcript = await controller.dictation.finishRecordingAndTranscribe();
    expect(transcript).toBe("Injected dictation transcript");
    expect(adapters.textInjector.injectedTexts).toEqual(["Injected dictation transcript"]);
    expect(workerClient.loadCalls.some((c) => c.kind === "stt")).toBe(false);
    expect(phases).toContain("transcribing");
    expect(controller.getState().overlay.phase).toBe("idle");

    // Toggle mode via hotkey adapter
    await controller.updateSettings({ stt: { activationMode: "toggle" } });
    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => {
      expect(controller.getState().overlay.phase).toBe("recording");
    });
    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => {
      expect(adapters.textInjector.injectedTexts).toHaveLength(2);
    });
    expect(controller.getState().overlay.phase).toBe("idle");

    await controller.dispose();
  });

  it("tracks selection TTS playback stream events, pause/resume, and cancel", async () => {
    const { controller, workerClient } = await createHarness();

    const speakRes = await controller.tts.speakSelection();
    expect(speakRes?.session_id).toBe("sess-1");
    expect(workerClient.loadCalls.some((c) => c.kind === "tts")).toBe(true);
    expect(controller.getState().overlay.phase).toBe("speaking");

    workerClient.emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 0,
      total_sentences: 2,
      text: "First sentence.",
      timestamp_ms: 1000,
    });
    expect(controller.getState().overlay.subtitle).toBe("First sentence.");

    await controller.controlSpeech({ action: "pause" });
    expect(controller.getState().overlay.phase).toBe("paused");

    await controller.controlSpeech({ action: "resume" });
    expect(controller.getState().overlay.phase).toBe("speaking");

    workerClient.emitStreamEvent({
      type: "completed",
      session_id: "sess-1",
      total_sentences: 2,
      timestamp_ms: 1020,
    });
    expect(controller.getState().overlay.phase).toBe("idle");
    expect(controller.getState().overlay.subtitle).toBeNull();

    await controller.dispose();
  });

  it("syncs autostart, overlay visibility, and theme when general settings change", async () => {
    const { controller, adapters, overlayVisibilitySpy, themeChangeSpy } = await createHarness();
    await controller.updateSettings({
      general: { launchAtLogin: true, showOverlay: false, theme: "dark" },
    });
    expect(await adapters.autostart.isEnabled()).toBe(true);
    expect(overlayVisibilitySpy).toHaveBeenCalledWith(false);
    expect(themeChangeSpy).toHaveBeenCalledWith("dark");
    await controller.dispose();
  });

  it("derives native theme changes from resolved custom App Theme bases, never raw custom modes", async () => {
    const { controller, themeChangeSpy } = await createHarness();
    const standardTheme = {
      id: "theme-standard",
      name: "Standard",
      baseMode: "standard" as const,
      colors: { accent: "#123456" },
    };
    await controller.updateSettings({
      appearance: {
        appTheme: { activeCustomThemeId: standardTheme.id, customThemes: [standardTheme] },
      },
    });
    expect(themeChangeSpy).toHaveBeenLastCalledWith("light");

    const darkTheme = {
      id: "theme-dark",
      name: "Night",
      baseMode: "dark" as const,
      colors: {},
    };
    await controller.updateSettings({
      appearance: {
        appTheme: { activeCustomThemeId: darkTheme.id, customThemes: [darkTheme] },
      },
    });
    expect(themeChangeSpy).toHaveBeenLastCalledWith("dark");

    await controller.updateSettings({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: standardTheme.id,
          darkCustomThemeId: darkTheme.id,
          customThemes: [standardTheme, darkTheme],
        },
      },
    });
    expect(themeChangeSpy).toHaveBeenLastCalledWith("system");

    await controller.updateSettings({
      appearance: { appTheme: { activeCustomThemeId: null, customThemes: [darkTheme] } },
      general: { theme: "system" },
    });
    expect(themeChangeSpy).toHaveBeenLastCalledWith("system");
    await controller.dispose();
  });

  it("notifies the MCP server lifecycle callback when general.mcpServerEnabled changes", async () => {
    const mcpEnabledChanges = vi.fn(async (_enabled: boolean) => {});
    const { controller } = await createHarness({
      onMcpServerEnabledChange: mcpEnabledChanges,
    });

    await controller.updateSettings({ general: { mcpServerEnabled: true } });
    expect(mcpEnabledChanges).toHaveBeenLastCalledWith(true);
    expect(controller.getSettings().general.mcpServerEnabled).toBe(true);

    await controller.updateSettings({ general: { mcpServerEnabled: true } });
    expect(mcpEnabledChanges).toHaveBeenCalledTimes(1);

    await controller.updateSettings({ general: { mcpServerEnabled: false } });
    expect(mcpEnabledChanges).toHaveBeenLastCalledWith(false);
    expect(mcpEnabledChanges).toHaveBeenCalledTimes(2);

    await controller.dispose();
  });

  it("does not overwrite early terminal TTS stream events back to speaking when speak() resolves", async () => {
    const { controller, workerClient } = await createHarness();
    workerClient.ttsState = "ready";
    workerClient.speakHook = async () => {
      workerClient.emitStreamEvent({
        type: "started",
        session_id: "sess-fast",
        total_sentences: 1,
        timestamp_ms: 100,
      });
      workerClient.emitStreamEvent({
        type: "completed",
        session_id: "sess-fast",
        total_sentences: 1,
        timestamp_ms: 105,
      });
      return {
        session_id: "sess-fast",
        sentence_count: 1,
        status: "started",
      };
    };

    await controller.speak({ text: "Hi." });
    expect(controller.getState().overlay.phase).toBe("idle");
    expect(controller.getState().overlay.sessionId).toBeNull();
    expect(controller.getState().overlay.subtitle).toBeNull();

    await controller.dispose();
  });

  it("clears cached subtitle and sentence indices on error and cancel", async () => {
    const { controller, workerClient } = await createHarness();
    workerClient.ttsState = "ready";

    await controller.speak({ text: "First sentence. Second sentence." });
    workerClient.emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      text: "Second sentence.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 1000,
    });

    workerClient.emitStreamEvent({
      type: "error",
      session_id: "sess-1",
      message: "Synthesis failed",
      recoverable: false,
      timestamp_ms: 1005,
    });
    expect(controller.getState().overlay).toMatchObject({
      phase: "error",
      subtitle: null,
      sentenceIndex: null,
      totalSentences: null,
      errorMessage: "Synthesis failed",
    });

    // Next session must not flash leftover subtitle from previous session
    workerClient.emitStreamEvent({
      type: "started",
      session_id: "sess-2",
      total_sentences: 1,
      timestamp_ms: 1010,
    });
    expect(controller.getState().overlay.subtitle).toBe("Preparing speech…");

    await controller.controlSpeech({ action: "cancel", session_id: "sess-2" });
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      subtitle: null,
      sentenceIndex: null,
      totalSentences: null,
    });

    await controller.dispose();
  });

  it("completes hold-to-talk dictation cleanly when key-up fires while engine start is pending", async () => {
    let resolveStart!: () => void;
    const engine: DictationEngine = {
      getStatus: async (): Promise<DictationEngineStatus> => ({
        engine: "mock",
        api: "mock",
        state: "ready",
        reason: null,
        requestedLanguage: "auto",
        resolvedLocale: "en-US",
        supportedLanguages: [],
      }),
      start: (_request: DictationEngineStartRequest) =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        }),
      stop: async (): Promise<DictationStopResult> => ({ text: "Injected dictation transcript" }),
      cancel: () => {},
      dispose: () => {},
    };
    const { controller, adapters } = await createHarness({ dictationEngine: engine });

    adapters.hotkeys.triggerDown("dictate");
    // Release before engine start resolves
    adapters.hotkeys.triggerUp("dictate");
    resolveStart();

    await vi.waitFor(() => {
      expect(adapters.textInjector.injectedTexts).toEqual(["Injected dictation transcript"]);
    });
    expect(controller.getState().overlay.phase).toBe("idle");

    await controller.dispose();
  });

  it("keeps Dictation overlay state when a transient No text selected timer was pending", async () => {
    const { controller, adapters } = await createHarness();
    vi.useFakeTimers();
    try {
      adapters.selectionCapture.nextSelection = "   ";
      await expect(controller.tts.speakSelection()).resolves.toBeNull();
      expect(controller.getState().overlay).toMatchObject({
        phase: "error",
        errorMessage: "No text selected.",
        sessionId: null,
      });

      await controller.dictation.beginRecording();
      expect(controller.getState().overlay).toMatchObject({
        phase: "recording",
        subtitle: "Listening...",
      });

      await vi.advanceTimersByTimeAsync(TRANSIENT_OVERLAY_ERROR_MS + 100);
      expect(controller.getState().overlay).toMatchObject({
        phase: "recording",
        subtitle: "Listening...",
      });
    } finally {
      vi.useRealTimers();
      await controller.dispose();
    }
  });

  it("cancels active Read-Aloud before surfacing a selection capture failure", async () => {
    const { controller, adapters, workerClient } = await createHarness();
    workerClient.ttsState = "ready";

    adapters.selectionCapture.nextSelection = "Currently speaking.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(controller.getState().overlay.phase).toBe("speaking");

    vi.spyOn(adapters.selectionCapture, "captureSelectedText").mockRejectedValueOnce(
      Object.assign(new Error("Selection capture permission denied"), {
        code: "permission-denied",
      }),
    );
    adapters.hotkeys.triggerDown("speak_selection");

    await vi.waitFor(() => {
      expect(controller.getState().overlay.phase).toBe("error");
    });
    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(controller.getState().overlay.errorMessage).toBe(
      "Couldn't read the selected text. Check Accessibility permissions in Settings.",
    );
    expect(controller.getState().overlay.sessionId).toBeNull();

    // Stale stream events from the cancelled session must not overwrite the error overlay.
    workerClient.emitStreamEvent({
      type: "paused",
      session_id: "sess-1",
      sentence_index: 0,
      timestamp_ms: 2,
    });
    expect(controller.getState().overlay.phase).toBe("error");

    await controller.dispose();
  });

  it("finalizes hold-to-talk dictation when the hotkey is released", async () => {
    const { controller, adapters } = await createHarness();

    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("recording"));
    expect(controller.getState().overlay).toMatchObject({
      phase: "recording",
      subtitle: "Listening...",
      sessionId: null,
    });

    adapters.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => {
      expect(adapters.textInjector.injectedTexts).toEqual(["Injected dictation transcript"]);
    });
    expect(controller.getState().overlay.phase).toBe("idle");

    await controller.dispose();
  });

  it("catches hotkey errors in Dictation and TTS without unhandled rejections", async () => {
    const { controller, adapters, workerClient } = await createHarness({
      dictationEngine: new MockDictationEngine({ stopError: "recognition-failed" }),
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      adapters.hotkeys.triggerDown("dictate");
      await vi.waitFor(() => {
        expect(controller.getState().overlay.phase).toBe("recording");
      });
      adapters.hotkeys.triggerUp("dictate");
      await vi.waitFor(() => {
        expect(controller.getState().overlay.phase).toBe("error");
      });
      expect(controller.getState().overlay.errorMessage).toBe(
        "Couldn’t transcribe that dictation. Try again.",
      );

      const capture = vi.spyOn(adapters.selectionCapture, "captureSelectedText");
      capture.mockRejectedValueOnce(new Error("Selection capture denied"));
      adapters.hotkeys.triggerDown("speak_selection");
      await vi.waitFor(() => {
        expect(controller.getState().overlay).toMatchObject({
          phase: "error",
          errorMessage: "Couldn't read the selected text.",
          sessionId: null,
        });
      });

      capture.mockRejectedValueOnce(
        Object.assign(new Error("Selection capture permission denied"), {
          code: "permission-denied",
        }),
      );
      adapters.hotkeys.triggerDown("speak_selection");
      await vi.waitFor(() => {
        expect(controller.getState().overlay).toMatchObject({
          phase: "error",
          errorMessage:
            "Couldn't read the selected text. Check Accessibility permissions in Settings.",
          sessionId: null,
        });
      });
      expect(workerClient.speakCalls).toHaveLength(0);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await controller.dispose();
    }
  });

  it("does not leak unhandled rejections from hotkey loading and downloading failure paths", async () => {
    const { controller, adapters, workerClient } = await createHarness();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      workerClient.ttsState = "loading";
      adapters.selectionCapture.nextSelection = "Loading selection.";
      adapters.hotkeys.triggerDown("speak_selection");
      await vi.waitFor(() => {
        expect(controller.getState().overlay).toMatchObject({
          phase: "speaking",
          subtitle: "Preparing speech…",
          sessionId: null,
        });
      });
      workerClient.emitModelEvent({
        type: "model_state",
        kind: "tts",
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        state: "error",
        error_message: "TTS failed to load.",
      });
      await vi.waitFor(() => {
        expect(controller.getState().overlay).toMatchObject({
          phase: "error",
          errorMessage: "TTS failed to load.",
          sessionId: null,
        });
      });

      workerClient.ttsState = "unloaded";
      workerClient.loadModel = async (request) => {
        workerClient.loadCalls.push(request);
        if (request.kind === "tts") {
          workerClient.ttsState = "downloading";
          return {
            kind: "tts",
            provider_id: request.provider_id,
            model_id: request.model_id,
            state: "downloading",
            error_message: null,
          };
        }
        workerClient.sttState = "ready";
        return {
          kind: "stt",
          provider_id: request.provider_id,
          model_id: request.model_id,
          state: "ready",
          error_message: null,
        };
      };
      adapters.selectionCapture.nextSelection = "Downloading selection.";
      adapters.hotkeys.triggerDown("speak_selection");
      await vi.waitFor(() => {
        expect(controller.getState().overlay).toMatchObject({
          phase: "error",
          errorMessage: "Read-Aloud Model is downloading. Wait for it to finish in Settings.",
          sessionId: null,
        });
      });
      await flushAsyncWork();

      expect(workerClient.speakCalls).toHaveLength(0);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await controller.dispose();
    }
  });

  it("keeps Option+Fn Input Monitoring/helper unavailability as a Settings warning while Option+S fallback still speaks", async () => {
    for (const reason of ["input-monitoring", "helper-unavailable"] as const) {
      const { controller, adapters, workerClient } = await createHarness((mockAdapters) => {
        mockAdapters.hotkeys.unavailableReasons["speak-selection"] = reason;
      });

      expect(controller.getState().overlay).toMatchObject({
        phase: "idle",
        errorMessage: null,
      });
      expect(adapters.hotkeys.getRegistrationResults()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "speak-selection", status: "unavailable", reason }),
          expect.objectContaining({ id: "speak-selection-fallback", status: "registered" }),
        ]),
      );

      adapters.selectionCapture.nextSelection = "Fallback selection.";
      adapters.hotkeys.triggerDown("speak_selection");
      await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
      expect(workerClient.speakCalls[0]?.text).toBe("Fallback selection.");
      expect(controller.getState().overlay.errorMessage).toBeNull();

      await controller.dispose();
    }
  });

  it("shows Preparing speech while the selected Model is loading and speaks the latest selection once ready", async () => {
    const { controller, adapters, workerClient } = await createHarness();
    workerClient.ttsState = "loading";

    adapters.selectionCapture.nextSelection = "First selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => {
      expect(controller.getState().overlay).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
      });
    });
    expect(workerClient.speakCalls).toHaveLength(0);

    adapters.selectionCapture.nextSelection = "Latest selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await flushAsyncWork();
    workerClient.ttsState = "ready";
    workerClient.emitModelEvent({
      type: "model_state",
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      state: "ready",
      error_message: null,
    });

    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    await flushAsyncWork();
    expect(workerClient.speakCalls).toHaveLength(1);
    expect(workerClient.speakCalls[0]?.text).toBe("Latest selection.");
    await vi.waitFor(() => {
      expect(controller.getState().overlay).toMatchObject({
        phase: "speaking",
        subtitle: "Latest selection.",
        errorMessage: null,
      });
    });

    await controller.dispose();
  });

  it("shows the downloading error for a selected Model, queues no stale text, and retries cleanly after ready", async () => {
    const { controller, adapters, workerClient } = await createHarness();
    workerClient.loadModel = async (request) => {
      workerClient.loadCalls.push(request);
      if (request.kind === "tts") {
        workerClient.ttsState = "downloading";
        return {
          kind: "tts",
          provider_id: request.provider_id,
          model_id: request.model_id,
          state: "downloading",
          error_message: null,
        };
      }
      workerClient.sttState = "ready";
      return {
        kind: "stt",
        provider_id: request.provider_id,
        model_id: request.model_id,
        state: "ready",
        error_message: null,
      };
    };

    adapters.selectionCapture.nextSelection = "Stale selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => {
      expect(controller.getState().overlay).toMatchObject({
        phase: "error",
        errorMessage: "Read-Aloud Model is downloading. Wait for it to finish in Settings.",
        sessionId: null,
      });
    });
    expect(workerClient.speakCalls).toHaveLength(0);

    await flushAsyncWork();
    expect(workerClient.speakCalls).toHaveLength(0);

    adapters.selectionCapture.nextSelection = "Still downloading.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() =>
      expect(controller.getState().overlay.errorMessage).toBe(
        "Read-Aloud Model is downloading. Wait for it to finish in Settings.",
      ),
    );
    await flushAsyncWork();
    expect(workerClient.speakCalls).toHaveLength(0);
    expect(workerClient.loadCalls.filter((call) => call.kind === "tts")).toHaveLength(1);

    workerClient.ttsState = "ready";
    adapters.selectionCapture.nextSelection = "Ready selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(workerClient.speakCalls[0]?.text).toBe("Ready selection.");

    await controller.dispose();
  });

  it("does not run redundant refreshWorker() calls on speak() or controlSpeech()", async () => {
    const { controller, workerClient } = await createHarness();
    workerClient.ttsState = "ready";
    const providersBefore = workerClient.listProvidersCalls;

    await controller.speak({ text: "Hello." });
    await controller.controlSpeech({ action: "pause" });
    await controller.controlSpeech({ action: "resume" });

    expect(workerClient.listProvidersCalls).toBe(providersBefore);
    await controller.dispose();
  });

  it("tracks live SSE model download progress, refreshes on completion, and forwards Qwen3 instruct on speak", async () => {
    const { controller, workerClient } = await createHarness();
    workerClient.ttsState = "ready";

    const providersBefore = workerClient.listProvidersCalls;
    workerClient.emitModelEvent({
      type: "model_download_progress",
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
      downloaded_bytes: 512,
      total_bytes: 1024,
      percent: 50,
      state: "downloading",
    });

    expect(
      controller.getState().modelDownloads?.["kokoro-tts:mlx-community/Kokoro-82M-bf16"]?.percent,
    ).toBe(50);

    workerClient.emitModelEvent({
      type: "model_state",
      kind: "tts",
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
      state: "ready",
      error_message: null,
    });

    await vi.waitFor(() => {
      expect(workerClient.listProvidersCalls).toBeGreaterThan(providersBefore);
    });
    expect(
      controller.getState().modelDownloads?.["kokoro-tts:mlx-community/Kokoro-82M-bf16"],
    ).toBeUndefined();

    await controller.updateSettings({
      tts: {
        providerId: "qwen3-tts",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit",
        expressiveness: 0.75,
        providerConfig: {
          "qwen3-tts": { instruct: "Speak calmly and warmly" },
        },
      },
    });
    await controller.speak({ text: "Hello Qwen." });
    expect(workerClient.speakCalls.at(-1)?.instruct).toBe("Speak calmly and warmly");
    expect(workerClient.speakCalls.at(-1)?.options).toEqual({
      instruct: "Speak calmly and warmly",
      expressiveness: 0.75,
    });

    await controller.dispose();
  });

  it("tracks Reading Room ownerBookId, enforces latest-request-wins, and stops playback only when the owning window closes", async () => {
    const { controller, workerClient } = await createHarness();
    workerClient.ttsState = "ready";

    await controller.speak({ text: "Book A sentence 1." }, "book-a");
    expect(controller.getActiveOwnerBookId()).toBe("book-a");
    expect(controller.getState().overlay.ownerBookId).toBe("book-a");

    // Closing a non-owning book window does not cancel Book A's Read-Aloud
    await controller.handleReaderWindowClosed("book-b");
    expect(workerClient.controlCalls).toHaveLength(0);
    expect(controller.getActiveOwnerBookId()).toBe("book-a");

    // Latest-request-wins: Book B takes ownership from Book A
    await controller.speak({ text: "Book B sentence 1." }, "book-b");
    expect(controller.getActiveOwnerBookId()).toBe("book-b");
    expect(controller.getState().overlay.ownerBookId).toBe("book-b");

    // Closing Book A now does not cancel Book B
    await controller.handleReaderWindowClosed("book-a");
    expect(workerClient.controlCalls).toHaveLength(0);

    // Closing Book B cancels its active Read-Aloud session
    await controller.handleReaderWindowClosed("book-b");
    expect(workerClient.controlCalls).toHaveLength(1);
    expect(workerClient.controlCalls[0]?.action).toBe("cancel");
    expect(controller.getActiveOwnerBookId()).toBeNull();
    expect(controller.getState().overlay.ownerBookId).toBeNull();

    // External (MCP) session starting on the stream has null ownerBookId
    workerClient.emitStreamEvent({
      type: "started",
      session_id: "mcp-session-1",
      total_sentences: 1,
      timestamp_ms: Date.now(),
    });
    expect(controller.getActiveOwnerBookId()).toBeNull();
    expect(controller.getState().overlay.ownerBookId).toBeNull();

    await controller.dispose();
  });

  it("clears last-owner routing on manual Stop, owner window close, and dispose while keeping completed-session routing", async () => {
    const { controller, workerClient } = await createHarness();
    workerClient.ttsState = "ready";

    await controller.speak({ text: "Book A sentence 1." }, "book-a");
    workerClient.emitStreamEvent({
      type: "completed",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 100,
    });
    expect(controller.getLastOwnerPlayback()).toEqual({
      sessionId: "sess-1",
      ownerBookId: "book-a",
    });

    // Closing an unrelated book window leaves the completed owner routing intact.
    await controller.handleReaderWindowClosed("book-b");
    expect(controller.getLastOwnerPlayback()).toEqual({
      sessionId: "sess-1",
      ownerBookId: "book-a",
    });

    // Closing the owner window clears stale late-stop routing.
    await controller.handleReaderWindowClosed("book-a");
    expect(controller.getLastOwnerPlayback()).toBeNull();

    // Normal manual Stop clears last-owner routing once active playback cancels.
    workerClient.speakHook = async () => ({
      session_id: "sess-stop",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Book B sentence 1." }, "book-b");
    await controller.controlSpeech({ action: "cancel", session_id: "sess-stop" });
    expect(controller.getLastOwnerPlayback()).toBeNull();

    // Dispose clears any remaining completed-session routing.
    workerClient.speakHook = async () => ({
      session_id: "sess-dispose",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Book C sentence 1." }, "book-c");
    workerClient.emitStreamEvent({
      type: "completed",
      session_id: "sess-dispose",
      total_sentences: 1,
      timestamp_ms: 200,
    });
    expect(controller.getLastOwnerPlayback()).toEqual({
      sessionId: "sess-dispose",
      ownerBookId: "book-c",
    });
    await controller.dispose();
    expect(controller.getLastOwnerPlayback()).toBeNull();
  });

  it("handles concurrent speakText calls without stale overwrite and cancels ghost audio when owning window closes mid-load", async () => {
    const { controller, workerClient } = await createHarness();
    workerClient.ttsState = "ready";

    // 1. Concurrent speakText: Book A starts, Book B starts before Book A resolves -> Book B stays owner
    let resolveBookA: ((res: TTSSpeakResponse) => void) | undefined;
    let callCount = 0;
    workerClient.speakHook = (req) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveBookA = resolve;
        });
      }
      return Promise.resolve({
        session_id: req.text.includes("Book B") ? "sess-b" : "sess-c",
        sentence_count: 1,
        status: "started",
      });
    };

    const bookAPromise = controller.speak({ text: "Book A sentence." }, "book-a");
    await vi.waitFor(() => expect(resolveBookA).toBeDefined());

    await controller.speak({ text: "Book B sentence." }, "book-b");
    expect(controller.getActiveOwnerBookId()).toBe("book-b");

    // Stale Book A resolves later -> must NOT overwrite Book B ownership
    resolveBookA?.({ session_id: "sess-a", sentence_count: 1, status: "started" });
    await bookAPromise;
    expect(controller.getActiveOwnerBookId()).toBe("book-b");
    expect(controller.getState().overlay.sessionId).toBe("sess-b");

    // 2. Window closes while speak() is in flight -> cancels ghost session on resolve
    let resolveBookC: ((res: TTSSpeakResponse) => void) | undefined;
    workerClient.speakHook = () =>
      new Promise((resolve) => {
        resolveBookC = resolve;
      });
    workerClient.controlCalls.length = 0;

    const bookCPromise = controller.speak({ text: "Book C sentence." }, "book-c");
    await vi.waitFor(() => expect(resolveBookC).toBeDefined());

    await controller.handleReaderWindowClosed("book-c");
    resolveBookC?.({ session_id: "sess-c-ghost", sentence_count: 1, status: "started" });
    await bookCPromise;

    expect(
      workerClient.controlCalls.some(
        (c) => c.action === "cancel" && c.session_id === "sess-c-ghost",
      ),
    ).toBe(true);
    expect(controller.getActiveOwnerBookId()).toBeNull();

    await controller.dispose();
  });

  it("resets overlay to idle on cancel when worker reports error status or throws", async () => {
    const { controller, workerClient } = await createHarness();
    workerClient.ttsState = "ready";

    // Case 1: errored session dismissed via cancel when worker returns status: "error"
    await controller.speak({ text: "Sentence one." });
    workerClient.emitStreamEvent({
      type: "error",
      session_id: "sess-1",
      message: "Read-Aloud failed",
      recoverable: false,
      timestamp_ms: 1000,
    });
    expect(controller.getState().overlay.phase).toBe("error");

    const origControl = workerClient.controlSpeech.bind(workerClient);
    workerClient.controlSpeech = async (req) => ({
      session_id: req.session_id ?? "sess-1",
      status: "error",
      sentence_index: 0,
    });

    await controller.controlSpeech({ action: "cancel", session_id: "sess-1" });
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      sessionId: null,
      errorMessage: null,
    });

    // Case 2: worker throws during cancel -> still clears session cache and resets overlay to idle
    workerClient.controlSpeech = origControl;
    workerClient.speakHook = async () => ({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Sentence two." }, "book-err");
    expect(controller.getState().overlay.phase).toBe("speaking");
    expect(controller.getActiveOwnerBookId()).toBe("book-err");

    workerClient.controlSpeech = async () => {
      throw new Error("Worker disconnected");
    };

    await expect(controller.controlSpeech({ action: "cancel" })).rejects.toThrow(
      "Worker disconnected",
    );
    expect(controller.getActiveOwnerBookId()).toBeNull();
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      sessionId: null,
      ownerBookId: null,
      errorMessage: null,
    });

    await controller.dispose();
  });

  it("manages Custom Voices, refreshes worker providers, falls back to Kokoro on active deletion, and requests mic permission", async () => {
    const buildWav = (durationSec = 3.5) => {
      const dataSize = Math.round(24000 * durationSec) * 2;
      const buf = new ArrayBuffer(44 + dataSize);
      const view = new DataView(buf);
      const bytes = new Uint8Array(buf);
      const writeAscii = (off: number, s: string) => {
        for (let i = 0; i < s.length; i += 1) bytes[off + i] = s.charCodeAt(i);
      };
      writeAscii(0, "RIFF");
      view.setUint32(4, 36 + dataSize, true);
      writeAscii(8, "WAVE");
      writeAscii(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, 24000, true);
      view.setUint32(28, 48000, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeAscii(36, "data");
      view.setUint32(40, dataSize, true);
      return bytes;
    };

    const { controller, workerClient, adapters } = await createHarness();
    const initialListCalls = workerClient.listProvidersCalls;

    const preview = await controller.previewVoiceDesign({
      text: "Testing preview.",
      instruct: "Warm voice",
      language: "en",
      expressiveness: 0.35,
    });
    expect(preview.sample_rate).toBe(24000);
    expect(workerClient.previewCalls).toHaveLength(1);

    const wav = buildWav(3.5);
    const createdA = await controller.createCustomVoice({
      name: "Voice A",
      language: "en",
      source: "designed",
      refText: "Testing preview.",
      wavBytes: wav,
    });
    const createdB = await controller.createCustomVoice({
      name: "Voice B",
      language: "en",
      source: "cloned",
      wavBytes: wav,
    });
    expect(workerClient.listProvidersCalls).toBe(initialListCalls + 2);
    expect(controller.listCustomVoices().map((v) => v.id)).toEqual([createdA.id, createdB.id]);
    expect(Buffer.from(controller.getCustomVoiceAudio(createdA.id))).toEqual(Buffer.from(wav));

    const updatedA = await controller.updateCustomVoice({
      id: createdA.id,
      name: "Voice A Updated",
    });
    expect(updatedA.name).toBe("Voice A Updated");
    expect(workerClient.listProvidersCalls).toBe(initialListCalls + 3);

    // Select Voice A on qwen3-tts-base; deleting Voice B keeps settings intact
    await controller.updateSettings({
      tts: {
        providerId: "qwen3-tts-base",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
        voiceId: createdA.id,
      },
    });
    await expect(controller.deleteCustomVoice(createdB.id)).resolves.toBe(true);
    expect(controller.getSettings().tts.voiceId).toBe(createdA.id);
    expect(controller.getSettings().tts.providerId).toBe("qwen3-tts-base");

    // Deleting active Voice A under qwen3-tts-base falls back to Kokoro
    await expect(controller.deleteCustomVoice(createdA.id)).resolves.toBe(true);
    expect(controller.getSettings().tts).toMatchObject({
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
    });
    expect(workerClient.listProvidersCalls).toBe(initialListCalls + 5);

    // Deleting active Custom Voice under mock-tts falls back to mock-tts built-in voice (not kokoro)
    const createdC = await controller.createCustomVoice({
      name: "Voice C",
      language: "en",
      source: "cloned",
      wavBytes: wav,
    });
    await controller.updateSettings({
      tts: {
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: createdC.id,
      },
    });
    await expect(controller.deleteCustomVoice(createdC.id)).resolves.toBe(true);
    expect(controller.getSettings().tts).toMatchObject({
      providerId: "mock-tts",
      modelId: "mock-tts-qwen-warm",
      voiceId: "alba-en",
    });

    // Stale listProviders response must not overwrite newer state.providers
    let resolveStale!: (value: Awaited<ReturnType<typeof workerClient.listProviders>>) => void;
    const stalePromise = new Promise<Awaited<ReturnType<typeof workerClient.listProviders>>>(
      (resolve) => {
        resolveStale = resolve;
      },
    );
    const origListProviders = workerClient.listProviders.bind(workerClient);
    let call = 0;
    workerClient.listProviders = () => {
      call += 1;
      if (call === 1) {
        return stalePromise;
      }
      return Promise.resolve({ stt: [], tts: [] });
    };
    const p1 = controller.listProviders();
    const p2 = controller.listProviders();
    await p2;
    resolveStale({
      stt: [],
      tts: [
        {
          id: "stale-engine",
          name: "Stale Engine",
          kind: "tts",
          installed: true,
          capabilities: {
            streaming_input: false,
            streaming_output: true,
            native_speed: true,
            native_pitch: false,
            expressiveness: false,
            voice_cloning: false,
            offline: true,
          },
          supported_languages: ["en"],
          voices: [],
          models: [],
        },
      ],
    });
    await p1;
    workerClient.listProviders = origListProviders;
    expect(controller.getState().providers.tts).toEqual([]);

    // Microphone permission request updates AppController state
    adapters.permissions.microphone = "prompt";
    adapters.permissions.nextRequestedMicrophone = "granted";
    const micStatus = await controller.requestMicrophonePermission();
    expect(micStatus).toBe("granted");
    expect(controller.getState().permissions.microphone).toBe("granted");

    await controller.dispose();
  });

  it("starts Read-Aloud Model preload after model-event subscription without blocking initialization when enabled at launch", async () => {
    let resolveLoad!: (response: ModelStateResponse) => void;
    let loadStarted = false;
    let modelEventsSubscribedAtLoad = false;
    const { controller, workerClient, adapters } = await createHarness(undefined, {
      preloadReadAloudModel: true,
      configureWorker: (worker) => {
        worker.loadModel = (request) => {
          worker.loadCalls.push(request);
          loadStarted = true;
          modelEventsSubscribedAtLoad = worker.hasModelEventSubscribers();
          return new Promise<ModelStateResponse>((resolve) => {
            resolveLoad = resolve;
          });
        };
      },
    });

    // initialize() resolved while the Model load promise is still pending.
    await vi.waitFor(() => expect(loadStarted).toBe(true));
    expect(resolveLoad).toBeTypeOf("function");
    expect(modelEventsSubscribedAtLoad).toBe(true);
    expect(workerClient.loadCalls).toEqual([
      {
        kind: "tts",
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        config: { expressiveness: DEFAULT_APP_SETTINGS.tts.expressiveness },
      },
    ]);
    expect(adapters.hotkeys.registeredBindings).toHaveLength(2);
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      errorMessage: null,
    });

    resolveLoad({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      state: "ready",
      error_message: null,
    });
    await flushAsyncWork();
    expect(controller.getState().overlay.errorMessage).toBeNull();

    await controller.dispose();
  });

  it("triggers immediate preload when toggled on while running and toggle-off never unloads or interrupts a loaded or speaking Model", async () => {
    const { controller, workerClient } = await createHarness();
    await controller.updateSettings({
      tts: {
        expressiveness: 0.7,
        providerConfig: { "mock-tts": { instruct: "Warm narration" } },
      },
    });
    expect(workerClient.loadCalls).toHaveLength(0);

    await controller.updateSettings({ general: { preloadReadAloudModel: true } });
    await vi.waitFor(() => expect(workerClient.loadCalls).toHaveLength(1));
    expect(workerClient.loadCalls[0]).toEqual({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      config: { instruct: "Warm narration", expressiveness: 0.7 },
    });
    expect(workerClient.ttsState).toBe("ready");

    await controller.speak({ text: "Keep speaking." });
    expect(controller.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Keep speaking.",
    });
    const controlCallsBefore = workerClient.controlCalls.length;

    await controller.updateSettings({ general: { preloadReadAloudModel: false } });
    await flushAsyncWork();
    expect(workerClient.unloadCalls).toHaveLength(0);
    expect(workerClient.controlCalls).toHaveLength(controlCallsBefore);
    expect(workerClient.ttsState).toBe("ready");
    expect(controller.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Keep speaking.",
    });

    await controller.dispose();
  });

  it("does not start a preload when toggled on while the selected Model is already ready", async () => {
    const { controller, workerClient } = await createHarness(undefined, {
      configureWorker: (worker) => {
        worker.ttsState = "ready";
      },
    });
    const healthCallsBefore = workerClient.healthCalls;

    await controller.updateSettings({ general: { preloadReadAloudModel: true } });
    await vi.waitFor(() => expect(workerClient.healthCalls).toBeGreaterThan(healthCallsBefore));
    expect(workerClient.loadCalls).toHaveLength(0);

    await controller.dispose();
  });

  it("keeps background preload failures out of the Overlay Pill and retries on later speech", async () => {
    let ttsLoadAttempts = 0;
    const { controller, workerClient, adapters } = await createHarness(undefined, {
      preloadReadAloudModel: true,
      configureWorker: (worker) => {
        worker.loadModel = (request) => {
          worker.loadCalls.push(request);
          if (request.kind === "tts") {
            ttsLoadAttempts += 1;
            if (ttsLoadAttempts === 1) {
              return Promise.reject(new Error("Preload failed"));
            }
            worker.ttsState = "ready";
            return Promise.resolve({
              kind: "tts",
              provider_id: request.provider_id,
              model_id: request.model_id,
              state: "ready",
              error_message: null,
            });
          }
          worker.sttState = "ready";
          return Promise.resolve({
            kind: "stt",
            provider_id: request.provider_id,
            model_id: request.model_id,
            state: "ready",
            error_message: null,
          });
        };
      },
    });

    await vi.waitFor(() => expect(ttsLoadAttempts).toBe(1));
    await flushAsyncWork();
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      errorMessage: null,
    });

    adapters.selectionCapture.nextSelection = "Speech retry.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(ttsLoadAttempts).toBe(2);
    expect(workerClient.speakCalls[0]?.text).toBe("Speech retry.");
    expect(controller.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Speech retry.",
    });

    await controller.dispose();
  });

  it("starts a background download for an uninstalled Model during launch preload and shows existing Settings progress without blocking", async () => {
    const { controller, workerClient, adapters } = await createHarness(undefined, {
      preloadReadAloudModel: true,
      configureWorker: (worker) => {
        worker.loadModel = (request) => {
          worker.loadCalls.push(request);
          if (request.kind === "tts") {
            worker.ttsState = "downloading";
            return Promise.resolve({
              kind: "tts",
              provider_id: request.provider_id,
              model_id: request.model_id,
              state: "downloading",
              error_message: null,
            });
          }
          return Promise.resolve({
            kind: "stt",
            provider_id: request.provider_id,
            model_id: request.model_id,
            state: "ready",
            error_message: null,
          });
        };
      },
    });

    await vi.waitFor(() => expect(workerClient.loadCalls).toHaveLength(1));
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      errorMessage: null,
    });

    workerClient.emitModelEvent({
      type: "model_download_progress",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      downloaded_bytes: 128,
      total_bytes: 256,
      percent: 50,
      state: "downloading",
    });
    expect(controller.getState().modelDownloads?.["mock-tts:mock-tts-qwen-warm"]?.percent).toBe(50);

    adapters.selectionCapture.nextSelection = "Not ready yet.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() =>
      expect(controller.getState().overlay).toMatchObject({
        phase: "error",
        errorMessage: TTS_MODEL_DOWNLOADING_MESSAGE,
      }),
    );
    expect(workerClient.loadCalls).toHaveLength(1);

    await controller.dispose();
  });

  it("publishes native Now Playing bridge availability in AppController state", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    nowPlaying.available = false;
    const { controller } = await createHarness({ nowPlaying });

    expect(controller.getState().nativeNowPlayingAvailable).toBe(false);
    nowPlaying.setAvailable(true);
    expect(controller.getState().nativeNowPlayingAvailable).toBe(true);
    nowPlaying.setAvailable(false);
    expect(controller.getState().nativeNowPlayingAvailable).toBe(false);

    await controller.dispose();
  });

  it("advertises Read-Aloud Now Playing across playback, sentence, pause, owner, and terminal state transitions", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    const { controller, workerClient } = await createHarness({ nowPlaying });
    workerClient.ttsState = "ready";

    expect(nowPlaying.started).toBe(true);
    expect(nowPlaying.records).toEqual([]);

    await controller.speak({ text: "Book A sentence 1." }, "book-a");
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "playing",
        title: "Book A sentence 1.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    });

    workerClient.emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      text: "Second sentence.",
      timestamp_ms: 100,
    });
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "playing",
        title: "Second sentence.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    });

    workerClient.emitStreamEvent({
      type: "paused",
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      timestamp_ms: 110,
    });
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "paused",
        title: "Second sentence.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    });

    workerClient.emitStreamEvent({
      type: "resumed",
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      timestamp_ms: 120,
    });
    expect(nowPlaying.records.at(-1)).toMatchObject({
      type: "update",
      presentation: { state: "playing", ownerBookId: "book-a" },
    });

    workerClient.emitStreamEvent({
      type: "completed",
      session_id: "sess-1",
      total_sentences: 2,
      timestamp_ms: 130,
    });
    expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" });

    workerClient.speakHook = async () => ({
      session_id: "sess-book-b",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Book B sentence 1." }, "book-b");
    expect(nowPlaying.records.at(-1)).toMatchObject({
      type: "update",
      presentation: { ownerBookId: "book-b", title: "Book B sentence 1." },
    });

    workerClient.emitStreamEvent({
      type: "cancelled",
      session_id: "sess-book-b",
      total_sentences: 1,
      timestamp_ms: 140,
    });
    expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" });

    workerClient.speakHook = async () => ({
      session_id: "sess-stop",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Stop me." }, "book-c");
    await controller.controlSpeech({ action: "cancel", session_id: "sess-stop" });
    expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" });

    workerClient.speakHook = async () => ({
      session_id: "sess-error",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Fail me." }, "book-d");
    workerClient.emitStreamEvent({
      type: "error",
      session_id: "sess-error",
      message: "speech failed",
      timestamp_ms: 150,
    });
    expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" });

    workerClient.speakHook = async () => ({
      session_id: "sess-dispose",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Dispose me." }, "book-e");
    const clearCount = nowPlaying.records.filter((record) => record.type === "clear").length;
    await controller.dispose();
    expect(nowPlaying.records.filter((record) => record.type === "clear")).toHaveLength(
      clearCount + 1,
    );
    expect(nowPlaying.disposed).toBe(true);
  });

  it("toggles Read-Aloud through native Now Playing remote commands including paused resume and ignores idle commands", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    const { controller, workerClient } = await createHarness({ nowPlaying });
    workerClient.ttsState = "ready";

    nowPlaying.emitRemote("toggle");
    expect(workerClient.controlCalls).toEqual([]);

    await controller.speak({ text: "Pause and resume me." }, "book-a");
    const handled: string[] = [];
    controller.setReadAloudCommandHandler(async (command) => {
      handled.push(command);
      await controller.dispatchGenericReadAloudCommand(command);
    });

    nowPlaying.emitRemote("toggle");
    await vi.waitFor(() => expect(workerClient.controlCalls).toHaveLength(1));
    expect(workerClient.controlCalls[0]).toMatchObject({
      action: "pause",
      session_id: "sess-1",
    });
    expect(controller.getState().overlay.phase).toBe("paused");
    expect(handled).toEqual(["toggle_play_pause"]);

    nowPlaying.emitRemote("toggle");
    await vi.waitFor(() => expect(workerClient.controlCalls).toHaveLength(2));
    expect(workerClient.controlCalls[1]).toMatchObject({
      action: "resume",
      session_id: "sess-1",
    });
    expect(controller.getState().overlay.phase).toBe("speaking");

    nowPlaying.emitRemote("play");
    nowPlaying.emitRemote("pause");
    await vi.waitFor(() => expect(workerClient.controlCalls).toHaveLength(3));
    expect(workerClient.controlCalls[2]).toMatchObject({ action: "pause" });
    expect(handled).toEqual(["toggle_play_pause", "toggle_play_pause", "toggle_play_pause"]);

    await controller.dispose();
  });

  it("routes native Now Playing next, previous, and stop to the active owner and releases ownership on stop", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    const { controller, workerClient } = await createHarness({ nowPlaying });
    workerClient.ttsState = "ready";
    const sent: Array<{ bookId: string; message: ReadAloudCommandMessage }> = [];
    const dispatcher = new ReadAloudCommandDispatcher({
      getActivePlayback: () => controller.getActivePlayback(),
      getLastOwnerPlayback: () => controller.getLastOwnerPlayback(),
      getTerminalErrorPlayback: () => controller.getTerminalErrorPlayback(),
      sendToReadingRoomWindow: (bookId, message) => {
        sent.push({ bookId, message });
        if (bookId !== "book-a") {
          return false;
        }
        if (message.command === "stop") {
          void controller.controlSpeech({
            action: "cancel",
            session_id: message.expectedSessionId,
          });
        }
        return true;
      },
      dispatchGeneric: (command, options) =>
        controller.dispatchGenericReadAloudCommand(
          command,
          options?.expectedSessionId,
          options?.requesterBookId,
        ),
    });
    controller.setReadAloudCommandHandler((command) => dispatcher.dispatch(command));

    await controller.speak({ text: "Owner book sentence." }, "book-a");
    await controller.controlSpeech({ action: "pause", session_id: "sess-1" });
    expect(nowPlaying.records.at(-1)).toMatchObject({
      type: "update",
      presentation: { state: "paused", ownerBookId: "book-a" },
    });

    nowPlaying.emitRemote("next");
    nowPlaying.emitRemote("previous");
    nowPlaying.emitRemote("stop");
    await vi.waitFor(() => expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" }));

    expect(sent).toEqual([
      {
        bookId: "book-a",
        message: { command: "next_sentence", expectedSessionId: "sess-1" },
      },
      {
        bookId: "book-a",
        message: { command: "previous_sentence", expectedSessionId: "sess-1" },
      },
      { bookId: "book-a", message: { command: "stop", expectedSessionId: "sess-1" } },
    ]);
    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(controller.getActivePlayback()).toEqual({ sessionId: null, ownerBookId: null });

    nowPlaying.emitRemote("next");
    expect(sent).toHaveLength(3);

    await controller.dispose();
  });

  it("clears the Read-Aloud sleep timer on native Now Playing stop using the owning book and expected session", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    const { controller, workerClient } = await createHarness({ nowPlaying });
    workerClient.ttsState = "ready";
    const sent: Array<{ bookId: string; message: ReadAloudCommandMessage }> = [];
    const dispatcher = new ReadAloudCommandDispatcher({
      getActivePlayback: () => controller.getActivePlayback(),
      getLastOwnerPlayback: () => controller.getLastOwnerPlayback(),
      getTerminalErrorPlayback: () => controller.getTerminalErrorPlayback(),
      sendToReadingRoomWindow: (bookId, message) => {
        sent.push({ bookId, message });
        return bookId === "book-a";
      },
      dispatchGeneric: (command, options) =>
        controller.dispatchGenericReadAloudCommand(
          command,
          options?.expectedSessionId,
          options?.requesterBookId,
        ),
    });
    controller.setReadAloudCommandHandler((command) => dispatcher.dispatch(command));

    await controller.speak({ text: "Owner book sentence." }, "book-a");
    expect(controller.setReadAloudSleepTimer({ mode: "15m" }, "book-a")).toMatchObject({
      mode: "15m",
      ownerBookId: "book-a",
      ownerSessionId: "sess-1",
    });

    nowPlaying.emitRemote("stop");

    await vi.waitFor(() => expect(controller.getState().readAloudTimer.mode).toBe("off"));
    expect(sent).toEqual([
      { bookId: "book-a", message: { command: "stop", expectedSessionId: "sess-1" } },
    ]);
    expect(controller.getState().readAloudTimer.mode).toBe("off");

    await controller.dispose();
  });

  it("keeps Now Playing metadata current across audio-host sentence progress and interrupted owner changes", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    const { controller, workerClient } = await createHarness({ nowPlaying });
    workerClient.ttsState = "ready";
    controller.setAudioHostConnected(true);

    await controller.speak({ text: "Book A first sentence." }, "book-a");
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "playing",
        title: "Book A first sentence.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    });

    controller.reportTtsPlaybackProgress({
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      text: "Book A second sentence.",
      timestamp_ms: 100,
    });
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "playing",
        title: "Book A second sentence.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    });

    workerClient.speakHook = async () => ({
      session_id: "sess-book-b",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Book B first sentence." }, "book-b");
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "playing",
        title: "Book B first sentence.",
        artist: "Tranquility",
        ownerBookId: "book-b",
      },
    });

    await controller.controlSpeech({ action: "cancel", session_id: "sess-book-b" });
    expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" });

    await controller.dispose();
  });
});
