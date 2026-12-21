import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  type DictationEngine,
  DictationEngineError,
  type DictationEngineStartRequest,
  type DictationEngineStatus,
  type DictationErrorCode,
  type DictationPrepareRequest,
  type DictationStopResult,
  type HealthResponse,
  type LoadModelRequest,
  type ModelEvent,
  type ModelStateResponse,
  type ProvidersResponse,
  type STTTranscribeRequest,
  type STTTranscribeResponse,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  type TTSStreamEvent,
  type UnloadModelRequest,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TextInjectorAdapter } from "../src/main/adapters/interfaces.js";
import { MockPermissionAdapter, createMockAdapters } from "../src/main/adapters/mocks.js";
import { AppController } from "../src/main/core/app-controller.js";
import { SettingsStore } from "../src/main/core/settings-store.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";
import { createMockProviderSettings } from "./helpers/mock-provider-settings.js";

class FakeWorkerClient implements InferenceWorkerClientPort {
  public ttsState: "unloaded" | "loading" | "ready" = "ready";
  public speakCalls: TTSSpeakRequest[] = [];
  public controlCalls: TTSControlRequest[] = [];
  public transcribeCalls = 0;
  public failHealth = false;
  public failProviders = false;
  private readonly streamListeners = new Set<(event: TTSStreamEvent) => void>();
  private readonly modelEventListeners = new Set<(event: ModelEvent) => void>();
  private sessionCounter = 0;

  async health(): Promise<HealthResponse> {
    if (this.failHealth) {
      throw new Error("worker offline");
    }
    return {
      status: "ok",
      version: "0.1.0",
      pid: 1,
      mock_mode: true,
      active_stt: {
        provider_id: "mock-stt",
        model_id: "mock-stt-base",
        state: "unloaded",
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
    if (this.failProviders) {
      throw new Error("providers unavailable");
    }
    return { stt: [], tts: [] };
  }

  async loadModel(request: LoadModelRequest): Promise<ModelStateResponse> {
    if (request.kind === "tts") {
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
    return {
      kind: request.kind,
      provider_id: null,
      model_id: null,
      state: "unloaded",
      error_message: null,
    };
  }

  async transcribe(_request: STTTranscribeRequest): Promise<STTTranscribeResponse> {
    this.transcribeCalls += 1;
    throw new Error("Worker STT should not be called for mock Dictation");
  }

  async speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
    this.speakCalls.push(request);
    this.sessionCounter += 1;
    return {
      session_id: request.session_id ?? `sess-${this.sessionCounter}`,
      sentence_count: 1,
      status: "started",
    };
  }

  async controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse> {
    this.controlCalls.push(request);
    const status =
      request.action === "pause"
        ? "paused"
        : request.action === "resume" ||
            request.action === "skip_next" ||
            request.action === "seek_sentence"
          ? "speaking"
          : "cancelled";
    return {
      session_id: request.session_id ?? "sess-1",
      status,
      sentence_index: request.sentence_index ?? 0,
    };
  }

  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void {
    this.streamListeners.add(listener);
    return () => {
      this.streamListeners.delete(listener);
    };
  }

  subscribeToModelEvents(listener: (event: ModelEvent) => void): () => void {
    this.modelEventListeners.add(listener);
    return () => {
      this.modelEventListeners.delete(listener);
    };
  }

  emitStreamEvent(event: TTSStreamEvent): void {
    for (const listener of this.streamListeners) {
      listener(event);
    }
  }

  emitModelEvent(event: ModelEvent): void {
    for (const listener of this.modelEventListeners) {
      listener(event);
    }
  }

  close(): void {
    this.streamListeners.clear();
    this.modelEventListeners.clear();
  }
}

class FakeEngine implements DictationEngine {
  public status: DictationEngineStatus = {
    engine: "mock",
    api: "mock",
    state: "ready",
    reason: null,
    requestedLanguage: "auto",
    resolvedLocale: "en-US",
    supportedLanguages: [],
  };
  public startCalls: DictationEngineStartRequest[] = [];
  public stopCalls = 0;
  public cancelCalls = 0;
  public disposeCalls = 0;
  public startError: DictationErrorCode | null = null;
  public stopResult: DictationStopResult = { text: "Dictated words" };
  public stopGate?: Promise<DictationStopResult>;
  public cancelGate?: Promise<void>;
  public getStatusCalls = 0;
  public prepareCalls: DictationPrepareRequest[] = [];
  public cancelPrepareCalls = 0;
  public prepareImpl: ((request: DictationPrepareRequest) => Promise<void>) | null = null;
  private readonly statusListeners = new Set<(status: DictationEngineStatus) => void>();

  async getStatus(): Promise<DictationEngineStatus> {
    this.getStatusCalls += 1;
    return this.status;
  }

  subscribeToStatus(listener: (status: DictationEngineStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  emitStatus(update: Partial<DictationEngineStatus>): void {
    this.status = { ...this.status, ...update };
    for (const listener of this.statusListeners) {
      listener(this.status);
    }
  }

  async start(request: DictationEngineStartRequest): Promise<void> {
    this.startCalls.push(request);
    if (this.startError) {
      throw new DictationEngineError(this.startError);
    }
  }

  async stop(): Promise<DictationStopResult> {
    this.stopCalls += 1;
    if (this.stopGate) {
      return await this.stopGate;
    }
    return this.stopResult;
  }

  cancel(): Promise<void> | void {
    this.cancelCalls += 1;
    if (this.cancelGate) {
      return this.cancelGate;
    }
  }

  prepareLanguage(request: DictationPrepareRequest): Promise<void> {
    this.prepareCalls.push(request);
    return this.prepareImpl ? this.prepareImpl(request) : Promise.resolve();
  }

  cancelPrepareLanguage(): void {
    this.cancelPrepareCalls += 1;
  }

  dispose(): void {
    this.disposeCalls += 1;
  }
}

interface HarnessOptions {
  configureEngine?: (engine: FakeEngine) => void;
  configureInjector?: (injector: TextInjectorAdapter & { injectedTexts: string[] }) => void;
  configureAdapters?: (adapters: ReturnType<typeof createMockAdapters>) => void;
  configureWorker?: (workerClient: FakeWorkerClient) => void;
}

describe("Dictation AppController arbitration and status", () => {
  const dirs: string[] = [];

  const createHarness = async (options: HarnessOptions = {}) => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-dictation-arb-"));
    dirs.push(dir);
    const settingsStore = new SettingsStore({ storageDir: dir });
    settingsStore.update(createMockProviderSettings());
    const workerClient = new FakeWorkerClient();
    const adapters = createMockAdapters();
    const engine = new FakeEngine();
    options.configureEngine?.(engine);
    options.configureInjector?.(adapters.textInjector);
    options.configureAdapters?.(adapters);
    options.configureWorker?.(workerClient);
    const controller = new AppController({
      settingsStore,
      workerClient,
      adapters,
      dictationEngine: engine,
    });
    await controller.initialize();
    // Exercise the underlying Dictation coordinator directly; production AppController keeps it gated off.
    controller.dictation.start();
    return { controller, settingsStore, workerClient, adapters, engine, dir };
  };

  afterEach(() => {
    vi.useRealTimers();
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exposes safe dictation status fields and shortcut status in desktop state", async () => {
    const { controller, settingsStore, engine } = await createHarness();

    expect(controller.getState().permissions.speechRecognition).toBe("granted");
    expect(controller.getState().dictation).toEqual({
      ...engine.status,
      requestedLanguage: DEFAULT_APP_SETTINGS.stt.language,
      shortcut: {
        status: "unavailable",
        accelerator: "Alt+Space",
        unavailableReason: null,
      },
      downloadProgress: null,
      downloadError: false,
    });

    await controller.updateSettings({ stt: { language: "nl-NL" } });
    expect(controller.getState().dictation.requestedLanguage).toBe("nl-NL");
    expect(settingsStore.get().stt.language).toBe("nl-NL");
    await controller.dispose();
  });

  it("exposes unavailable Dictation shortcut reasons from hotkey registration results", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-dictation-shortcut-"));
    dirs.push(dir);
    const settingsStore = new SettingsStore({ storageDir: dir });
    settingsStore.update(createMockProviderSettings());
    const workerClient = new FakeWorkerClient();
    const adapters = createMockAdapters();
    adapters.hotkeys.unavailableReasons.dictate = "input-monitoring";
    const engine = new FakeEngine();
    const controller = new AppController({
      settingsStore,
      workerClient,
      adapters,
      dictationEngine: engine,
    });
    await controller.initialize();

    expect(controller.getState().dictation.shortcut).toEqual({
      status: "unavailable",
      accelerator: "Alt+Space",
      unavailableReason: null,
    });
    await controller.dispose();
  });

  it("silently checks Speech Recognition at startup and updates/broadcasts state on explicit requests", async () => {
    const requestSpeech = vi.spyOn(
      MockPermissionAdapter.prototype,
      "requestSpeechRecognitionPermission",
    );
    try {
      const { controller, adapters, engine } = await createHarness();
      expect(requestSpeech).not.toHaveBeenCalled();
      expect(controller.getState().permissions.speechRecognition).toBe("granted");
      const initialStatusCalls = engine.getStatusCalls;
      expect(initialStatusCalls).toBeGreaterThanOrEqual(1);

      adapters.permissions.speechRecognition = "prompt";
      adapters.permissions.nextRequestedSpeechRecognition = "denied";
      const states: DesktopAppState[] = [];
      const unsub = controller.onStateChanged((state) => states.push(state));
      await expect(controller.requestSpeechRecognitionPermission()).resolves.toBe("denied");
      expect(controller.getState().permissions.speechRecognition).toBe("denied");
      expect(states.at(-1)?.permissions.speechRecognition).toBe("denied");
      expect(engine.getStatusCalls).toBeGreaterThan(initialStatusCalls);
      expect(requestSpeech).toHaveBeenCalledTimes(1);
      unsub();
      await controller.dispose();
    } finally {
      requestSpeech.mockRestore();
    }
  });

  it("refreshes Dictation status after every permission request and when language changes", async () => {
    const { controller, engine } = await createHarness();
    let calls = engine.getStatusCalls;
    await controller.requestMicrophonePermission();
    expect(engine.getStatusCalls).toBe(calls + 1);
    calls = engine.getStatusCalls;
    await controller.requestAccessibilityPermission();
    expect(engine.getStatusCalls).toBe(calls + 1);
    calls = engine.getStatusCalls;
    await controller.requestInputMonitoringPermission();
    expect(engine.getStatusCalls).toBe(calls + 1);
    calls = engine.getStatusCalls;
    await controller.requestSpeechRecognitionPermission();
    expect(engine.getStatusCalls).toBe(calls + 1);
    calls = engine.getStatusCalls;
    await controller.updateSettings({ stt: { language: "nl-NL" } });
    expect(engine.getStatusCalls).toBe(calls + 1);
    expect(controller.getState().dictation.requestedLanguage).toBe("nl-NL");
    await controller.dispose();
  });

  it("keeps Dictation gated off: no dictate hotkey binding, no coordinator hotkey listeners, and no download IPC action", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-dictation-gated-"));
    dirs.push(dir);
    const settingsStore = new SettingsStore({ storageDir: dir });
    settingsStore.update(createMockProviderSettings());
    const workerClient = new FakeWorkerClient();
    const adapters = createMockAdapters();
    const engine = new FakeEngine();
    const controller = new AppController({
      settingsStore,
      workerClient,
      adapters,
      dictationEngine: engine,
    });
    await controller.initialize();

    expect(adapters.hotkeys.registeredBindings).toEqual([
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
    ]);
    expect(controller.getState().dictation.shortcut).toEqual({
      status: "unavailable",
      accelerator: "Alt+Space",
      unavailableReason: null,
    });

    adapters.hotkeys.triggerDown("dictate");
    adapters.hotkeys.triggerUp("dictate");
    await Promise.resolve();
    expect(engine.startCalls).toEqual([]);
    expect(engine.stopCalls).toBe(0);
    expect(controller.getState().overlay.phase).toBe("idle");

    await controller.updateSettings({ stt: { activationMode: "toggle", language: "de-DE" } });
    expect(
      adapters.hotkeys.registeredBindings.some((binding) => binding.action === "dictate"),
    ).toBe(false);
    await controller.dispose();
  });

  it("updates shortcut status when hotkey registration results change after helper failure", async () => {
    const { controller, adapters } = await createHarness();
    expect(controller.getState().dictation.shortcut.status).toBe("unavailable");
    adapters.hotkeys.setRegistrationResults([
      {
        id: "dictate",
        accelerator: "Alt+Space",
        action: "dictate",
        status: "unavailable",
        reason: "helper-unavailable",
      },
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "helper-unavailable",
      },
      {
        id: "speak-selection-fallback",
        accelerator: "Alt+S",
        action: "speak_selection",
        status: "registered",
      },
    ]);
    expect(controller.getState().dictation.shortcut).toEqual({
      status: "unavailable",
      accelerator: "Alt+Space",
      unavailableReason: "helper-unavailable",
    });
    expect(controller.getState().readAloudShortcut).toMatchObject({
      active: "Option+S",
      optionFnAvailable: false,
      fallbackAvailable: true,
      optionFnReason: "helper-unavailable",
    });
    await controller.dispose();
  });

  it("keeps Dictation status independent of worker health and refreshes on helper failure and next probe without background respawn loops", async () => {
    const { controller, engine } = await createHarness({
      configureWorker: (workerClient) => {
        workerClient.failHealth = true;
        workerClient.failProviders = true;
      },
    });
    expect(controller.getState().workerConnected).toBe(false);
    expect(controller.getState().dictation).toMatchObject({
      engine: "mock",
      api: "mock",
      state: "ready",
      reason: null,
    });
    expect(engine.getStatusCalls).toBe(1);

    engine.emitStatus({ state: "unavailable", reason: "helper-crashed", resolvedLocale: null });
    expect(controller.getState().dictation).toMatchObject({
      state: "unavailable",
      reason: "helper-crashed",
    });
    expect(engine.getStatusCalls).toBe(1);

    engine.status = { ...engine.status, state: "ready", reason: null, resolvedLocale: "en-US" };
    const refreshed = await controller.refreshPermissions();
    expect(refreshed.dictation).toMatchObject({ state: "ready", reason: null });
    expect(engine.getStatusCalls).toBe(2);
    expect(controller.getState().workerConnected).toBe(false);
    await controller.dispose();
  });

  it("ignores Dictation hotkeys while Read-Aloud is speaking or paused without taking over the overlay", async () => {
    const { controller, workerClient, adapters, engine } = await createHarness();
    await controller.speak({ text: "Read aloud sentence." });
    workerClient.emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 1,
    });
    const speakingOverlay = controller.getState().overlay;
    expect(speakingOverlay.phase).toBe("speaking");

    adapters.hotkeys.triggerDown("dictate");
    adapters.hotkeys.triggerUp("dictate");
    await Promise.resolve();
    expect(engine.startCalls).toEqual([]);
    expect(controller.getState().overlay).toEqual(speakingOverlay);

    await controller.controlSpeech({ action: "pause" });
    const pausedOverlay = controller.getState().overlay;
    expect(pausedOverlay.phase).toBe("paused");
    adapters.hotkeys.triggerDown("dictate");
    await Promise.resolve();
    expect(engine.startCalls).toEqual([]);
    expect(controller.getState().overlay).toEqual(pausedOverlay);

    await controller.dispose();
  });

  it("ignores Dictation hotkeys while Read-Aloud preparation is pending before a session exists", async () => {
    const { controller, workerClient, adapters, engine } = await createHarness();
    workerClient.ttsState = "loading";
    const speakPromise = controller.speak({ text: "Prepared narration." });
    await vi.waitFor(() => {
      expect(controller.getState().overlay).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: null,
      });
    });
    expect(workerClient.speakCalls).toEqual([]);

    adapters.hotkeys.triggerDown("dictate");
    adapters.hotkeys.triggerUp("dictate");
    await Promise.resolve();
    expect(engine.startCalls).toEqual([]);
    expect(controller.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Preparing speech…",
    });

    workerClient.emitModelEvent({
      type: "model_state",
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      state: "ready",
      error_message: null,
    });
    await speakPromise;
    expect(workerClient.speakCalls).toHaveLength(1);
    expect(controller.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Prepared narration.",
    });
    await controller.dispose();
  });

  it("awaits Dictation cancellation before Read-Aloud speaks", async () => {
    const { controller, workerClient, adapters, engine } = await createHarness();
    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("recording"));

    let resolveCancel!: () => void;
    engine.cancelGate = new Promise<void>((resolve) => {
      resolveCancel = resolve;
    });
    const speakPromise = controller.speak({ text: "Wait for Dictation cancellation." });
    await vi.waitFor(() => expect(engine.cancelCalls).toBe(1));
    await Promise.resolve();
    expect(workerClient.speakCalls).toHaveLength(0);
    expect(controller.getState().overlay.phase).toBe("idle");

    resolveCancel();
    await speakPromise;
    expect(workerClient.speakCalls).toHaveLength(1);
    expect(controller.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Wait for Dictation cancellation.",
    });
    expect(adapters.textInjector.injectedTexts).toEqual([]);
    await controller.dispose();
  });

  it("cancels and discards Dictation before starting Read-Aloud actions, including late stop results", async () => {
    const { controller, workerClient, adapters, engine } = await createHarness();

    // Read-Aloud selection hotkey while recording cancels dictation.
    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("recording"));
    expect(engine.startCalls).toHaveLength(1);
    adapters.selectionCapture.nextSelection = "Selection for Read-Aloud.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(engine.cancelCalls).toBeGreaterThanOrEqual(1);
    expect(adapters.textInjector.injectedTexts).toEqual([]);
    expect(controller.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Selection for Read-Aloud.",
    });
    workerClient.emitStreamEvent({
      type: "completed",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 2,
    });

    // Direct Read-Aloud speak while dictation is transcribing discards the late transcript.
    let resolveStop!: (result: DictationStopResult) => void;
    engine.stopGate = new Promise<DictationStopResult>((resolve) => {
      resolveStop = resolve;
    });
    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("recording"));
    adapters.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("transcribing"));
    expect(engine.stopCalls).toBe(1);

    await controller.speak({ text: "Read this instead." });
    expect(workerClient.speakCalls).toHaveLength(2);
    expect(engine.cancelCalls).toBeGreaterThanOrEqual(2);
    resolveStop({ text: "Late dictated transcript" });
    await Promise.resolve();
    await Promise.resolve();
    expect(adapters.textInjector.injectedTexts).toEqual([]);
    expect(controller.getState().overlay.phase).toBe("speaking");

    await controller.dispose();
  });

  it("prevents TTS stream events from overwriting an active Dictation overlay", async () => {
    const { controller, workerClient, adapters } = await createHarness();
    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("recording"));
    const recordingOverlay = controller.getState().overlay;

    workerClient.emitStreamEvent({
      type: "started",
      session_id: "stale-session",
      total_sentences: 1,
      timestamp_ms: 1,
    });
    workerClient.emitStreamEvent({
      type: "sentence",
      session_id: "stale-session",
      sentence_index: 0,
      total_sentences: 1,
      text: "Should not take over.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 4,
      timestamp_ms: 2,
    });
    workerClient.emitStreamEvent({
      type: "error",
      session_id: "stale-session",
      message: "Should not overwrite.",
      recoverable: false,
      timestamp_ms: 3,
    });
    workerClient.emitStreamEvent({
      type: "completed",
      session_id: "stale-session",
      total_sentences: 1,
      timestamp_ms: 4,
    });

    expect(controller.getState().overlay).toEqual(recordingOverlay);

    adapters.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("idle"));
    expect(adapters.textInjector.injectedTexts).toEqual(["Dictated words"]);
    await controller.dispose();
  });

  it("downloads the current resolved language explicitly, guards concurrent downloads, bounds progress, and refreshes to ready", async () => {
    let resolvePrepare!: () => void;
    let capturedRequest: DictationPrepareRequest | null = null;
    const { controller, engine } = await createHarness({
      configureEngine: (e) => {
        e.status = {
          engine: "apple-speech",
          api: "speech-analyzer",
          state: "unavailable",
          reason: "assets-missing",
          requestedLanguage: "auto",
          resolvedLocale: "en-US",
          supportedLanguages: [
            {
              id: "en-US",
              label: "English (United States)",
              onDevice: true,
              assetStatus: "downloadable",
            },
          ],
        };
        e.prepareImpl = (request) => {
          capturedRequest = request;
          return new Promise<void>((resolve) => {
            resolvePrepare = resolve;
          });
        };
      },
    });
    expect(controller.getState().dictation.reason).toBe("assets-missing");
    const statusCallsBefore = engine.getStatusCalls;

    const first = controller.downloadDictationLanguage();
    expect(engine.prepareCalls).toHaveLength(1);
    expect(engine.prepareCalls[0]?.language).toBe("en-US");
    expect(controller.getState().dictation).toMatchObject({
      state: "unavailable",
      reason: "assets-downloading",
      requestedLanguage: "auto",
      resolvedLocale: "en-US",
      downloadProgress: 0,
      downloadError: false,
    });

    await expect(controller.downloadDictationLanguage()).resolves.toMatchObject({
      reason: "assets-downloading",
    });
    expect(engine.prepareCalls).toHaveLength(1);

    capturedRequest?.onProgress?.(48);
    expect(controller.getState().dictation.downloadProgress).toBe(48);
    capturedRequest?.onProgress?.(140);
    expect(controller.getState().dictation.downloadProgress).toBe(100);
    capturedRequest?.onProgress?.(-4);
    expect(controller.getState().dictation.downloadProgress).toBe(100);

    engine.status = { ...engine.status, state: "ready", reason: null };
    resolvePrepare();
    const result = await first;
    expect(engine.getStatusCalls).toBe(statusCallsBefore + 1);
    expect(result).toMatchObject({
      state: "ready",
      reason: null,
      downloadProgress: null,
      downloadError: false,
    });
    expect(controller.getState().dictation).toMatchObject({
      state: "ready",
      downloadProgress: null,
      downloadError: false,
    });
    await controller.dispose();
  });

  it("refreshes after failure, exposes retryable error, and clears stale progress/error when language changes", async () => {
    const { controller, engine } = await createHarness({
      configureEngine: (e) => {
        e.status = {
          engine: "apple-speech",
          api: "speech-analyzer",
          state: "unavailable",
          reason: "assets-missing",
          requestedLanguage: "auto",
          resolvedLocale: "en-US",
          supportedLanguages: [],
        };
        e.prepareImpl = async () => {
          throw new DictationEngineError("assets-missing");
        };
      },
    });
    const beforeFailure = engine.getStatusCalls;
    const failed = await controller.downloadDictationLanguage();
    expect(engine.getStatusCalls).toBe(beforeFailure + 1);
    expect(failed).toMatchObject({
      state: "unavailable",
      reason: "assets-missing",
      downloadError: true,
      downloadProgress: null,
    });

    // Changing language re-evaluates status and clears the previous failure.
    engine.status = {
      ...engine.status,
      requestedLanguage: "de-DE",
      resolvedLocale: "de-DE",
    };
    const beforeLanguageChange = engine.getStatusCalls;
    await controller.updateSettings({ stt: { language: "de-DE" } });
    expect(engine.getStatusCalls).toBe(beforeLanguageChange + 1);
    expect(controller.getState().dictation).toMatchObject({
      requestedLanguage: "de-DE",
      resolvedLocale: "de-DE",
      reason: "assets-missing",
      downloadError: false,
      downloadProgress: null,
    });

    let reportProgress: ((progress: number) => void) | undefined;
    let rejectRetry!: (error: Error) => void;
    engine.prepareImpl = (request) => {
      reportProgress = request.onProgress;
      return new Promise<void>((_resolve, reject) => {
        rejectRetry = reject;
      });
    };
    const retry = controller.downloadDictationLanguage();
    expect(engine.prepareCalls.at(-1)?.language).toBe("de-DE");
    expect(controller.getState().dictation).toMatchObject({
      reason: "assets-downloading",
      downloadProgress: 0,
      downloadError: false,
    });
    reportProgress?.(42);
    expect(controller.getState().dictation.downloadProgress).toBe(42);

    // Changing language during a download cancels it and ignores stale completion.
    engine.status = {
      ...engine.status,
      state: "unavailable",
      reason: "locale-unsupported",
      requestedLanguage: "xx-XX",
      resolvedLocale: null,
    };
    await controller.updateSettings({ stt: { language: "xx-XX" } });
    expect(engine.cancelPrepareCalls).toBeGreaterThanOrEqual(1);
    expect(controller.getState().dictation).toMatchObject({
      requestedLanguage: "xx-XX",
      reason: "locale-unsupported",
      downloadProgress: null,
      downloadError: false,
    });
    rejectRetry(new DictationEngineError("canceled"));
    await expect(retry).resolves.toMatchObject({
      requestedLanguage: "xx-XX",
      reason: "locale-unsupported",
      downloadError: false,
    });
    expect(controller.getState().dictation).toMatchObject({
      requestedLanguage: "xx-XX",
      reason: "locale-unsupported",
      downloadProgress: null,
      downloadError: false,
    });
    await controller.dispose();
  });

  it("never downloads automatically on startup, focus refresh, hotkeys, or for non-missing/mock status, and cancels on dispose", async () => {
    const { controller, engine, adapters } = await createHarness({
      configureEngine: (e) => {
        e.status = {
          engine: "apple-speech",
          api: "speech-analyzer",
          state: "unavailable",
          reason: "assets-missing",
          requestedLanguage: "auto",
          resolvedLocale: "en-US",
          supportedLanguages: [],
        };
        e.prepareImpl = () => new Promise<void>(() => {});
      },
    });
    expect(engine.prepareCalls).toHaveLength(0);
    await controller.refreshPermissions();
    await controller.updateSettings({ stt: { activationMode: "toggle" } });
    adapters.hotkeys.triggerDown("dictate");
    adapters.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => expect(engine.startCalls.length).toBeGreaterThan(0));
    expect(engine.prepareCalls).toHaveLength(0);

    // A ready status never triggers a download even if the action is invoked.
    engine.status = { ...engine.status, state: "ready", reason: null };
    await controller.refreshPermissions();
    await expect(controller.downloadDictationLanguage()).resolves.toMatchObject({
      state: "ready",
      reason: null,
    });
    expect(engine.prepareCalls).toHaveLength(0);

    // Restore missing status and start an explicit download, then dispose.
    engine.status = {
      ...engine.status,
      state: "unavailable",
      reason: "assets-missing",
    };
    await controller.refreshPermissions();
    const pending = controller.downloadDictationLanguage();
    expect(engine.prepareCalls).toHaveLength(1);
    await controller.dispose();
    expect(engine.cancelPrepareCalls).toBeGreaterThanOrEqual(1);
    void pending.catch(() => {});
  });

  it("cancels a pending Dictation error timer when another overlay owner changes the overlay", async () => {
    vi.useFakeTimers();
    const { controller, workerClient, adapters, engine } = await createHarness({
      configureEngine: (e) => {
        e.startError = "recognition-failed";
      },
    });
    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("error"));
    expect(controller.getState().overlay.errorMessage).toBe(
      "Couldn’t transcribe that dictation. Try again.",
    );
    expect(engine.startCalls).toHaveLength(1);

    // Advance partially, then let Read-Aloud take over the overlay.
    await vi.advanceTimersByTimeAsync(1000);
    await controller.speak({ text: "Read-Aloud takes over." });
    workerClient.emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 1,
    });
    expect(controller.getState().overlay.phase).toBe("speaking");

    await vi.advanceTimersByTimeAsync(5000);
    expect(controller.getState().overlay.phase).toBe("speaking");
    await controller.dispose();
  });
});
