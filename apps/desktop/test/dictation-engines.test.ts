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

  async health(): Promise<HealthResponse> {
    this.healthCalls += 1;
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
    const engine = new WorkerDictationEngine({ workerClient, audioCapture, settingsStore });

    expect(await engine.getStatus()).toMatchObject({ state: "ready", requestedLanguage: "auto" });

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
    });
    await expect(audioEngine.start({ sessionId: "s3", language: "auto" })).rejects.toMatchObject({
      code: "audio-engine-failed",
    });

    const statuses: DictationEngineStatus[] = [];
    const unsubscribe = engine.subscribeToStatus?.((status) => statuses.push(status));
    expect(unsubscribe).toBeTypeOf("function");
    unsubscribe?.();
  });
});
