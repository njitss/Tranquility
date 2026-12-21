import {
  DEFAULT_APP_SETTINGS,
  DictationEngineError,
  type DictationEngineStatus,
  type HealthResponse,
  type LoadModelRequest,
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
import { describe, expect, it, vi } from "vitest";
import type { AudioCaptureAdapter, AudioCaptureResult } from "../src/main/adapters/interfaces.js";
import { SyntheticAudioCaptureAdapter } from "../src/main/adapters/mocks.js";
import { MockDictationEngine, WorkerDictationEngine } from "../src/main/core/dictation-engine.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";

class FakeWorkerClient implements InferenceWorkerClientPort {
  public sttLoading = false;
  public sttReady = true;
  public activeProviderId = "mock-stt";
  public activeModelId = "mock-stt-base";
  public healthCalls = 0;
  public loadCalls: LoadModelRequest[] = [];
  public transcribeCalls: STTTranscribeRequest[] = [];
  public failTranscribe = false;
  public failHealth = false;
  public healthGate: Promise<void> | null = null;

  async health(): Promise<HealthResponse> {
    this.healthCalls += 1;
    if (this.healthGate) {
      await this.healthGate;
    }
    if (this.failHealth) {
      throw new Error("worker offline");
    }
    return {
      status: "ok",
      version: "0.1.0",
      pid: 1,
      mock_mode: true,
      active_stt: this.sttReady
        ? {
            provider_id: this.activeProviderId,
            model_id: this.activeModelId,
            state: "ready",
            error_message: null,
          }
        : {
            provider_id: null,
            model_id: null,
            state: this.sttLoading ? "loading" : "unloaded",
            error_message: null,
          },
      active_tts: {
        provider_id: null,
        model_id: null,
        state: "unloaded",
        error_message: null,
      },
      playback_state: "idle",
    };
  }

  async listProviders(): Promise<ProvidersResponse> {
    return { stt: [], tts: [] };
  }

  async loadModel(request: LoadModelRequest): Promise<ModelStateResponse> {
    this.loadCalls.push(request);
    this.sttReady = true;
    this.activeProviderId = request.provider_id;
    this.activeModelId = request.model_id;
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

  async transcribe(request: STTTranscribeRequest): Promise<STTTranscribeResponse> {
    this.transcribeCalls.push(request);
    if (this.failTranscribe) {
      throw new Error("worker transcribe failed");
    }
    return {
      text: " Hello from worker. ",
      language: "en",
      duration_ms: 20,
      provider_id: "mock-stt",
      model_id: "mock-stt-base",
    };
  }

  async speak(_request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
    throw new Error("unused");
  }

  async controlSpeech(_request: TTSControlRequest): Promise<TTSControlResponse> {
    throw new Error("unused");
  }

  subscribeToTtsStream(_listener: (event: TTSStreamEvent) => void): () => void {
    return () => {};
  }

  close(): void {}
}

function createSettings(
  overrides?: (settings: typeof DEFAULT_APP_SETTINGS) => void,
): SettingsStore {
  const settings = structuredClone(DEFAULT_APP_SETTINGS);
  overrides?.(settings);
  return { get: () => structuredClone(settings) } as unknown as SettingsStore;
}

class ControlledAudioCapture implements AudioCaptureAdapter {
  public capturing = false;
  public startCalls = 0;
  public stopCalls = 0;
  private nextStartGate: Promise<void> | null = null;
  private resolveNextStart: (() => void) | null = null;
  private nextStopGate: Promise<void> | null = null;

  deferNextStart(): () => void {
    let resolve!: () => void;
    this.nextStartGate = new Promise<void>((res) => {
      resolve = () => {
        this.nextStartGate = null;
        this.resolveNextStart = null;
        res();
      };
    });
    this.resolveNextStart = resolve;
    return resolve;
  }

  deferNextStop(): () => void {
    let resolve!: () => void;
    this.nextStopGate = new Promise<void>((res) => {
      resolve = () => {
        this.nextStopGate = null;
        res();
      };
    });
    return resolve;
  }

  async startCapture(): Promise<void> {
    this.startCalls += 1;
    const gate = this.nextStartGate;
    if (gate) {
      await gate;
    }
    if (this.resolveNextStart) {
      this.resolveNextStart();
    }
    this.capturing = true;
  }

  async stopCapture(): Promise<AudioCaptureResult> {
    this.stopCalls += 1;
    const gate = this.nextStopGate;
    if (gate) {
      await gate;
    }
    this.capturing = false;
    return { pcmBytes: new Uint8Array([1, 2]), sampleRate: 16000, durationMs: 1 };
  }

  isCapturing(): boolean {
    return this.capturing;
  }
}

const WORKER_STATUS = { engine: "mock", api: "mock" } as const;

describe("MockDictationEngine", () => {
  it("is deterministic, ready for mock mode, and preserves the existing mock transcript without helper dependencies", async () => {
    const engine = new MockDictationEngine();
    const status = await engine.getStatus();
    expect(status).toMatchObject({
      engine: "mock",
      api: "mock",
      state: "ready",
      reason: null,
      requestedLanguage: "auto",
    });

    await engine.start({ sessionId: "sess-1", language: "en-US" });
    await expect(engine.stop()).resolves.toEqual({ text: "Injected dictation transcript" });
    await engine.start({ sessionId: "sess-2", language: "auto" });
    await expect(engine.stop()).resolves.toEqual({ text: "Injected dictation transcript" });
    expect(engine.cancelCalls).toBe(0);

    const listener = vi.fn();
    const unsub = engine.subscribeToStatus?.(listener);
    expect(unsub).toBeTypeOf("function");
    engine.emitStatus({ ...status, state: "unavailable", reason: "helper-unavailable" });
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ state: "unavailable", reason: "helper-unavailable" }),
    );
    unsub?.();

    engine.dispose();
    engine.dispose();
    expect(engine.disposed).toBe(true);
  });

  it("exposes no language asset preparation so mock/headless mode never spawns a helper or downloads", () => {
    const engine = new MockDictationEngine();
    expect(engine.prepareLanguage).toBeUndefined();
    expect(engine.cancelPrepareLanguage).toBeUndefined();
  });

  it("supports configurable transcript, empty reasons, and stable errors", async () => {
    const engine = new MockDictationEngine({
      transcript: "Custom mock text",
      getLanguage: () => "nl-NL",
    });
    expect((await engine.getStatus()).requestedLanguage).toBe("nl-NL");
    await engine.start({ sessionId: "s", language: "nl-NL" });
    await expect(engine.stop()).resolves.toEqual({ text: "Custom mock text" });

    const emptyEngine = new MockDictationEngine({ emptyReason: "no-speech" });
    await emptyEngine.start({ sessionId: "s", language: "auto" });
    await expect(emptyEngine.stop()).resolves.toEqual({ text: "", emptyReason: "no-speech" });

    const errorEngine = new MockDictationEngine({ startError: "locale-unsupported" });
    await expect(errorEngine.start({ sessionId: "s", language: "xx" })).rejects.toMatchObject({
      name: "DictationEngineError",
      code: "locale-unsupported",
    });
  });
});

describe("WorkerDictationEngine", () => {
  it("wraps audio capture and worker health/load/transcribe with legacy settings fields", async () => {
    const workerClient = new FakeWorkerClient();
    workerClient.sttReady = false;
    const audioCapture = new SyntheticAudioCaptureAdapter();
    audioCapture.nextPcmBytes = new Uint8Array([1, 2, 3, 4]);
    const settingsStore = createSettings((settings) => {
      settings.stt.language = "auto";
      settings.stt.providerId = "custom-stt";
      settings.stt.modelId = "custom-model";
      settings.stt.providerConfig = { "custom-stt": { beam: 5 } };
    });
    const engine = new WorkerDictationEngine({
      workerClient,
      audioCapture,
      settingsStore,
      status: WORKER_STATUS,
    });

    expect(await engine.getStatus()).toMatchObject({
      ...WORKER_STATUS,
      state: "ready",
      requestedLanguage: "auto",
    });

    await engine.start({ sessionId: "worker-1", language: "nl" });
    expect(audioCapture.isCapturing()).toBe(true);
    await expect(engine.stop()).resolves.toEqual({ text: " Hello from worker. " });
    expect(audioCapture.isCapturing()).toBe(false);

    expect(workerClient.loadCalls).toEqual([
      {
        kind: "stt",
        provider_id: "custom-stt",
        model_id: "custom-model",
        config: { beam: 5 },
      },
    ]);
    expect(workerClient.transcribeCalls).toEqual([
      {
        audio_base64: Buffer.from([1, 2, 3, 4]).toString("base64"),
        sample_rate: 16000,
        language: "nl",
        options: { beam: 5 },
      },
    ]);

    // When the selected STT slot is already ready, stop does not reload the model.
    await engine.start({ sessionId: "worker-2", language: "en" });
    await engine.stop();
    expect(workerClient.loadCalls).toHaveLength(1);
    expect(workerClient.transcribeCalls).toHaveLength(2);
  });

  it("cancels capture, maps worker/audio failures to stable codes, and disposes cleanly", async () => {
    const workerClient = new FakeWorkerClient();
    const audioCapture = new SyntheticAudioCaptureAdapter();
    const engine = new WorkerDictationEngine({
      workerClient,
      audioCapture,
      settingsStore: createSettings(),
      status: WORKER_STATUS,
    });

    await engine.start({ sessionId: "s1", language: "auto" });
    await engine.cancel();
    expect(audioCapture.isCapturing()).toBe(false);

    workerClient.failTranscribe = true;
    await engine.start({ sessionId: "s2", language: "auto" });
    await expect(engine.stop()).rejects.toBeInstanceOf(DictationEngineError);
    await expect(
      (async () => {
        await engine.start({ sessionId: "s2b", language: "auto" });
        return engine.stop();
      })(),
    ).rejects.toMatchObject({ code: "recognition-failed" });

    const failingCapture = new SyntheticAudioCaptureAdapter();
    vi.spyOn(failingCapture, "startCapture").mockRejectedValueOnce(new Error("no device"));
    const audioEngine = new WorkerDictationEngine({
      workerClient,
      audioCapture: failingCapture,
      settingsStore: createSettings(),
      status: WORKER_STATUS,
    });
    await expect(audioEngine.start({ sessionId: "s3", language: "auto" })).rejects.toMatchObject({
      code: "audio-engine-failed",
    });

    const statuses: DictationEngineStatus[] = [];
    const unsubscribe = engine.subscribeToStatus?.((status) => statuses.push(status));
    expect(unsubscribe).toBeTypeOf("function");
    engine.emitStatus({ state: "unavailable", reason: "helper-unavailable" });
    expect(statuses.at(-1)).toMatchObject({
      ...WORKER_STATUS,
      state: "unavailable",
      reason: "helper-unavailable",
    });
    unsubscribe?.();
  });

  it("cancels a pending start without restoring the session and allows a later start", async () => {
    const workerClient = new FakeWorkerClient();
    const audioCapture = new ControlledAudioCapture();
    const engine = new WorkerDictationEngine({
      workerClient,
      audioCapture,
      settingsStore: createSettings(),
      status: WORKER_STATUS,
    });

    const resolveStart = audioCapture.deferNextStart();
    const firstStart = engine.start({ sessionId: "pending", language: "auto" });
    await engine.cancel();
    resolveStart();
    await expect(firstStart).rejects.toMatchObject({ code: "canceled" });
    expect(audioCapture.isCapturing()).toBe(false);
    expect(audioCapture.stopCalls).toBe(1);

    await engine.start({ sessionId: "next", language: "auto" });
    expect(audioCapture.isCapturing()).toBe(true);
    await expect(engine.stop()).resolves.toEqual({ text: " Hello from worker. " });
  });

  it("advances cancellation for a second cancel while a slow first capture stop is in flight", async () => {
    const workerClient = new FakeWorkerClient();
    const audioCapture = new ControlledAudioCapture();
    const engine = new WorkerDictationEngine({
      workerClient,
      audioCapture,
      settingsStore: createSettings(),
      status: WORKER_STATUS,
    });

    await engine.start({ sessionId: "active", language: "auto" });
    expect(audioCapture.isCapturing()).toBe(true);
    const resolveStop = audioCapture.deferNextStop();
    const firstCancel = engine.cancel();
    const secondStart = engine.start({ sessionId: "overlapping", language: "auto" });
    const secondCancel = engine.cancel();
    resolveStop();
    await Promise.all([firstCancel, secondCancel]);

    await expect(secondStart).rejects.toMatchObject({ code: "canceled" });
    expect(audioCapture.stopCalls).toBe(1);
    expect(audioCapture.isCapturing()).toBe(false);

    await engine.start({ sessionId: "after-cancels", language: "auto" });
    expect(audioCapture.isCapturing()).toBe(true);
    await expect(engine.stop()).resolves.toEqual({ text: " Hello from worker. " });
  });

  it("discards stop results when cancelled during worker awaits", async () => {
    const workerClient = new FakeWorkerClient();
    const audioCapture = new SyntheticAudioCaptureAdapter();
    const engine = new WorkerDictationEngine({
      workerClient,
      audioCapture,
      settingsStore: createSettings(),
      status: WORKER_STATUS,
    });

    await engine.start({ sessionId: "stop-cancel", language: "auto" });
    let resolveHealth!: () => void;
    workerClient.healthGate = new Promise<void>((resolve) => {
      resolveHealth = resolve;
    });
    const stopPromise = engine.stop();
    await vi.waitFor(() => expect(workerClient.healthCalls).toBeGreaterThan(0));
    await engine.cancel();
    resolveHealth();

    await expect(stopPromise).rejects.toMatchObject({ code: "canceled" });
    expect(workerClient.transcribeCalls).toEqual([]);
    expect(audioCapture.isCapturing()).toBe(false);
  });

  it("disposes during a pending start and avoids duplicate cancellation after an explicit cancel", async () => {
    const workerClient = new FakeWorkerClient();
    const audioCapture = new ControlledAudioCapture();
    const engine = new WorkerDictationEngine({
      workerClient,
      audioCapture,
      settingsStore: createSettings(),
      status: WORKER_STATUS,
    });

    const resolveStart = audioCapture.deferNextStart();
    const pendingStart = engine.start({ sessionId: "pending-dispose", language: "auto" });
    await engine.dispose();
    resolveStart();
    await expect(pendingStart).rejects.toMatchObject({ code: "canceled" });
    expect(engine.cancelCalls).toBe(1);
    expect(engine.disposeCalls).toBe(1);
    expect(audioCapture.stopCalls).toBe(1);
    await engine.dispose();
    expect(engine.cancelCalls).toBe(1);
    expect(engine.disposeCalls).toBe(1);

    const cancelThenDispose = new WorkerDictationEngine({
      workerClient,
      audioCapture: new SyntheticAudioCaptureAdapter(),
      settingsStore: createSettings(),
      status: WORKER_STATUS,
    });
    await cancelThenDispose.start({ sessionId: "active", language: "auto" });
    const cancelPromise = cancelThenDispose.cancel();
    const disposePromise = cancelThenDispose.dispose();
    await Promise.all([cancelPromise, disposePromise]);
    expect(cancelThenDispose.cancelCalls).toBe(1);
    expect(cancelThenDispose.disposeCalls).toBe(1);
  });
});
