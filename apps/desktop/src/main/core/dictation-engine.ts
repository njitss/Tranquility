import {
  type DictationEmptyReason,
  type DictationEngine,
  DictationEngineError,
  type DictationEngineStartRequest,
  type DictationEngineStatus,
  DictationEngineStatusSchema,
  type DictationErrorCode,
  type DictationStopResult,
} from "@tranquility/shared";
import type { AudioCaptureAdapter } from "../adapters/interfaces.js";
import type { SettingsStore } from "./settings-store.js";
import type { InferenceWorkerClientPort } from "./worker-client.js";

function asDictationError(value: DictationErrorCode | Error): Error {
  return value instanceof Error ? value : new DictationEngineError(value);
}

export interface MockDictationEngineOptions {
  transcript?: string;
  emptyReason?: DictationEmptyReason;
  startError?: DictationErrorCode | Error;
  stopError?: DictationErrorCode | Error;
  status?: Partial<DictationEngineStatus>;
  getLanguage?: () => string;
}

export class MockDictationEngine implements DictationEngine {
  public startCalls: DictationEngineStartRequest[] = [];
  public stopCalls = 0;
  public cancelCalls = 0;
  public disposeCalls = 0;
  public disposed = false;
  private activeSession: DictationEngineStartRequest | null = null;
  private readonly statusOverrides: Partial<DictationEngineStatus>;
  private readonly listeners = new Set<(status: DictationEngineStatus) => void>();

  constructor(private readonly options: MockDictationEngineOptions = {}) {
    this.statusOverrides = { ...(options.status ?? {}) };
  }

  private buildStatus(): DictationEngineStatus {
    const language = this.options.getLanguage?.() ?? "auto";
    return DictationEngineStatusSchema.parse({
      engine: "mock",
      api: "mock",
      state: "ready",
      reason: null,
      resolvedLocale: language === "auto" ? "en-US" : language,
      ...this.statusOverrides,
      requestedLanguage: this.statusOverrides.requestedLanguage ?? language,
    });
  }

  async getStatus(): Promise<DictationEngineStatus> {
    return this.buildStatus();
  }

  async start(request: DictationEngineStartRequest): Promise<void> {
    this.startCalls.push(request);
    if (this.options.startError) {
      throw asDictationError(this.options.startError);
    }
    this.activeSession = { ...request };
  }

  async stop(): Promise<DictationStopResult> {
    this.stopCalls += 1;
    const active = this.activeSession;
    this.activeSession = null;
    if (this.options.stopError) {
      throw asDictationError(this.options.stopError);
    }
    if (!active) {
      return { text: "", emptyReason: "canceled" };
    }
    if (this.options.emptyReason) {
      return { text: "", emptyReason: this.options.emptyReason };
    }
    return { text: this.options.transcript ?? "Injected dictation transcript" };
  }

  async cancel(): Promise<void> {
    this.cancelCalls += 1;
    this.activeSession = null;
  }

  dispose(): void {
    this.activeSession = null;
    this.listeners.clear();
    if (!this.disposed) {
      this.disposed = true;
      this.disposeCalls += 1;
    }
  }

  subscribeToStatus(listener: (status: DictationEngineStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitStatus(update: Partial<DictationEngineStatus>): void {
    Object.assign(this.statusOverrides, update);
    const status = this.buildStatus();
    for (const listener of this.listeners) {
      listener(status);
    }
  }
}

export interface WorkerDictationEngineOptions {
  workerClient: InferenceWorkerClientPort;
  audioCapture: AudioCaptureAdapter;
  settingsStore: Pick<SettingsStore, "get">;
  status?: Partial<DictationEngineStatus>;
}

export class WorkerDictationEngine implements DictationEngine {
  private readonly workerClient: InferenceWorkerClientPort;
  private readonly audioCapture: AudioCaptureAdapter;
  private readonly settingsStore: Pick<SettingsStore, "get">;
  private readonly statusOverrides: Partial<DictationEngineStatus>;
  private readonly listeners = new Set<(status: DictationEngineStatus) => void>();
  private activeSession: DictationEngineStartRequest | null = null;
  public cancelCalls = 0;
  public disposeCalls = 0;

  constructor(options: WorkerDictationEngineOptions) {
    this.workerClient = options.workerClient;
    this.audioCapture = options.audioCapture;
    this.settingsStore = options.settingsStore;
    this.statusOverrides = { ...(options.status ?? {}) };
  }

  async getStatus(): Promise<DictationEngineStatus> {
    const language = this.settingsStore.get().stt.language;
    return DictationEngineStatusSchema.parse({
      engine: "mock",
      api: "mock",
      state: "ready",
      reason: null,
      requestedLanguage: language,
      resolvedLocale: language === "auto" ? "en-US" : language,
      ...this.statusOverrides,
    });
  }

  async start(request: DictationEngineStartRequest): Promise<void> {
    if (this.activeSession) {
      throw new DictationEngineError("bad-request");
    }
    try {
      await this.audioCapture.startCapture();
    } catch (error) {
      throw new DictationEngineError("audio-engine-failed", undefined, { cause: error });
    }
    this.activeSession = { ...request };
  }

  async stop(): Promise<DictationStopResult> {
    const active = this.activeSession;
    if (!active) {
      return { text: "", emptyReason: "canceled" };
    }
    try {
      const captured = await this.audioCapture.stopCapture();
      const settings = this.settingsStore.get();
      const health = await this.workerClient.health();
      if (
        health.active_stt.state !== "ready" ||
        health.active_stt.provider_id !== settings.stt.providerId ||
        health.active_stt.model_id !== settings.stt.modelId
      ) {
        await this.workerClient.loadModel({
          kind: "stt",
          provider_id: settings.stt.providerId,
          model_id: settings.stt.modelId,
          config: settings.stt.providerConfig[settings.stt.providerId] ?? {},
        });
      }
      const audioBase64 = Buffer.from(captured.pcmBytes).toString("base64");
      const result = await this.workerClient.transcribe({
        audio_base64: audioBase64,
        sample_rate: captured.sampleRate,
        language: active.language || settings.stt.language,
        options: settings.stt.providerConfig[settings.stt.providerId] ?? {},
      });
      return { text: result.text };
    } catch (error) {
      if (error instanceof DictationEngineError) {
        throw error;
      }
      throw new DictationEngineError("recognition-failed", "Worker dictation failed.", {
        cause: error,
      });
    } finally {
      if (this.activeSession === active) {
        this.activeSession = null;
      }
    }
  }

  async cancel(): Promise<void> {
    this.cancelCalls += 1;
    this.activeSession = null;
    if (this.audioCapture.isCapturing()) {
      try {
        await this.audioCapture.stopCapture();
      } catch {
        // Cancellation discards any capture result.
      }
    }
  }

  async dispose(): Promise<void> {
    await this.cancel();
    this.listeners.clear();
    this.disposeCalls += 1;
  }

  subscribeToStatus(listener: (status: DictationEngineStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitStatus(update: Partial<DictationEngineStatus>): void {
    Object.assign(this.statusOverrides, update);
    const language = this.settingsStore.get().stt.language;
    const status = DictationEngineStatusSchema.parse({
      engine: "mock",
      api: "mock",
      state: "ready",
      reason: null,
      requestedLanguage: language,
      resolvedLocale: language === "auto" ? "en-US" : language,
      ...this.statusOverrides,
    });
    for (const listener of this.listeners) {
      listener(status);
    }
  }
}
