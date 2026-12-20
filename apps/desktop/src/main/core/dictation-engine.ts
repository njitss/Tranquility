import {
  type DictationApi,
  type DictationEmptyReason,
  type DictationEngine,
  DictationEngineError,
  type DictationEngineKind,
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

function buildDictationEngineStatus(options: {
  engine: DictationEngineKind;
  api: DictationApi;
  language: string;
  overrides?: Partial<DictationEngineStatus>;
}): DictationEngineStatus {
  const overrides = options.overrides ?? {};
  return DictationEngineStatusSchema.parse({
    engine: options.engine,
    api: options.api,
    state: "ready",
    reason: null,
    resolvedLocale: options.language === "auto" ? "en-US" : options.language,
    ...overrides,
    requestedLanguage: overrides.requestedLanguage ?? options.language,
  });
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
    return buildDictationEngineStatus({
      engine: "mock",
      api: "mock",
      language: this.options.getLanguage?.() ?? "auto",
      overrides: this.statusOverrides,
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

export type WorkerDictationEngineStatus = Partial<DictationEngineStatus> &
  Pick<DictationEngineStatus, "engine" | "api">;

export interface WorkerDictationEngineOptions {
  workerClient: InferenceWorkerClientPort;
  audioCapture: AudioCaptureAdapter;
  settingsStore: Pick<SettingsStore, "get">;
  status: WorkerDictationEngineStatus;
}

export class WorkerDictationEngine implements DictationEngine {
  private readonly workerClient: InferenceWorkerClientPort;
  private readonly audioCapture: AudioCaptureAdapter;
  private readonly settingsStore: Pick<SettingsStore, "get">;
  private readonly statusOverrides: WorkerDictationEngineStatus;
  private readonly listeners = new Set<(status: DictationEngineStatus) => void>();
  private activeSession: DictationEngineStartRequest | null = null;
  private startingGeneration: number | null = null;
  private generation = 0;
  private disposed = false;
  private cancelInFlight: Promise<void> | null = null;
  public cancelCalls = 0;
  public disposeCalls = 0;

  constructor(options: WorkerDictationEngineOptions) {
    this.workerClient = options.workerClient;
    this.audioCapture = options.audioCapture;
    this.settingsStore = options.settingsStore;
    this.statusOverrides = { ...options.status };
  }

  private buildStatus(): DictationEngineStatus {
    return buildDictationEngineStatus({
      engine: this.statusOverrides.engine,
      api: this.statusOverrides.api,
      language: this.settingsStore.get().stt.language,
      overrides: this.statusOverrides,
    });
  }

  async getStatus(): Promise<DictationEngineStatus> {
    return this.buildStatus();
  }

  async start(request: DictationEngineStartRequest): Promise<void> {
    if (this.disposed || this.activeSession || this.startingGeneration !== null) {
      throw new DictationEngineError("bad-request");
    }
    if (this.cancelInFlight) {
      const entryGeneration = this.generation;
      await this.cancelInFlight;
      if (
        this.disposed ||
        entryGeneration !== this.generation ||
        this.activeSession !== null ||
        this.startingGeneration !== null
      ) {
        throw new DictationEngineError("canceled");
      }
    }
    const generation = ++this.generation;
    this.startingGeneration = generation;
    try {
      await this.audioCapture.startCapture();
    } catch (error) {
      if (this.startingGeneration === generation) {
        this.startingGeneration = null;
      }
      if (generation !== this.generation || this.disposed) {
        throw new DictationEngineError("canceled", undefined, { cause: error });
      }
      throw new DictationEngineError("audio-engine-failed", undefined, { cause: error });
    }
    if (this.startingGeneration === generation) {
      this.startingGeneration = null;
    }
    if (this.disposed || generation !== this.generation) {
      if (
        this.startingGeneration === null &&
        this.activeSession === null &&
        this.audioCapture.isCapturing()
      ) {
        try {
          await this.audioCapture.stopCapture();
        } catch {
          // Cancellation discards any capture result.
        }
      }
      throw new DictationEngineError("canceled");
    }
    this.activeSession = { ...request };
  }

  async stop(): Promise<DictationStopResult> {
    const active = this.activeSession;
    if (!active) {
      return { text: "", emptyReason: "canceled" };
    }
    const generation = this.generation;
    const assertCurrent = (): void => {
      if (this.disposed || generation !== this.generation || this.activeSession !== active) {
        throw new DictationEngineError("canceled");
      }
    };
    try {
      const captured = await this.audioCapture.stopCapture();
      assertCurrent();
      const settings = this.settingsStore.get();
      const health = await this.workerClient.health();
      assertCurrent();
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
        assertCurrent();
      }
      const audioBase64 = Buffer.from(captured.pcmBytes).toString("base64");
      const result = await this.workerClient.transcribe({
        audio_base64: audioBase64,
        sample_rate: captured.sampleRate,
        language: active.language || settings.stt.language,
        options: settings.stt.providerConfig[settings.stt.providerId] ?? {},
      });
      assertCurrent();
      return { text: result.text };
    } catch (error) {
      if (this.disposed || generation !== this.generation || this.activeSession !== active) {
        throw new DictationEngineError("canceled", undefined, { cause: error });
      }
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

  cancel(): Promise<void> {
    this.cancelCalls += 1;
    this.generation += 1;
    this.startingGeneration = null;
    this.activeSession = null;
    if (this.cancelInFlight) {
      return this.cancelInFlight;
    }
    const stopCapture = this.audioCapture.isCapturing()
      ? Promise.resolve()
          .then(() => this.audioCapture.stopCapture())
          .then(
            () => undefined,
            () => undefined,
          )
      : Promise.resolve();
    const cancelPromise = stopCapture.then(() => {
      this.cancelInFlight = null;
    });
    this.cancelInFlight = cancelPromise;
    return cancelPromise;
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    const hasActiveState = this.activeSession !== null || this.startingGeneration !== null;
    if (hasActiveState || (!this.cancelInFlight && this.audioCapture.isCapturing())) {
      await this.cancel();
    } else if (this.cancelInFlight) {
      await this.cancelInFlight;
    }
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
    const status = this.buildStatus();
    for (const listener of this.listeners) {
      listener(status);
    }
  }
}
