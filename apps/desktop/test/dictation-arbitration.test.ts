import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_APP_SETTINGS,
  type DictationEngine,
  DictationEngineError,
  type DictationEngineStartRequest,
  type DictationEngineStatus,
  type DictationErrorCode,
  type DictationStopResult,
  type HealthResponse,
  type LoadModelRequest,
  type ModelEvent,
  type ModelStateResponse,
  type OverlayViewState,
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
import { createMockAdapters } from "../src/main/adapters/mocks.js";
import { AppController } from "../src/main/core/app-controller.js";
import { SettingsStore } from "../src/main/core/settings-store.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";

class FakeWorkerClient implements InferenceWorkerClientPort {
  public ttsState: "unloaded" | "loading" | "ready" = "ready";
  public speakCalls: TTSSpeakRequest[] = [];
  public controlCalls: TTSControlRequest[] = [];
  public transcribeCalls = 0;
  private readonly streamListeners = new Set<(event: TTSStreamEvent) => void>();
  private readonly modelEventListeners = new Set<(event: ModelEvent) => void>();
  private sessionCounter = 0;

  async health(): Promise<HealthResponse> {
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

  async getStatus(): Promise<DictationEngineStatus> {
    return this.status;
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

  dispose(): void {
    this.disposeCalls += 1;
  }
}

interface HarnessOptions {
  configureEngine?: (engine: FakeEngine) => void;
  configureInjector?: (injector: TextInjectorAdapter & { injectedTexts: string[] }) => void;
}

describe("Dictation AppController arbitration and status", () => {
  const dirs: string[] = [];

  const createHarness = async (options: HarnessOptions = {}) => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-dictation-arb-"));
    dirs.push(dir);
    const settingsStore = new SettingsStore({ storageDir: dir });
    const workerClient = new FakeWorkerClient();
    const adapters = createMockAdapters();
    const engine = new FakeEngine();
    options.configureEngine?.(engine);
    options.configureInjector?.(adapters.textInjector);
    const controller = new AppController({
      settingsStore,
      workerClient,
      adapters,
      dictationEngine: engine,
    });
    await controller.initialize();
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
        status: "registered",
        accelerator: "Alt+Space",
        unavailableReason: null,
      },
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
      unavailableReason: "input-monitoring",
    });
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
