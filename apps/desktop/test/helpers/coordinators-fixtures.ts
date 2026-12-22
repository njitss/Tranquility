import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CancelModelDownloadRequest,
  CancelModelDownloadResponse,
  DeleteModelCacheRequest,
  DeleteModelCacheResponse,
  DictationEngine,
  HealthResponse,
  LoadModelRequest,
  ModelEvent,
  ModelStateResponse,
  ProvidersResponse,
  STTTranscribeRequest,
  STTTranscribeResponse,
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
  TTSStreamEvent,
  UnloadModelRequest,
  VoiceDesignPreviewRequest,
  VoiceDesignPreviewResponse,
} from "@tranquility/shared";

import { vi } from "vitest";
import type { ReadAloudNowPlayingAdapter } from "../../src/main/adapters/interfaces.js";
import { createMockAdapters } from "../../src/main/adapters/mocks.js";
import { AppController } from "../../src/main/core/app-controller.js";
import { BookBlobStore } from "../../src/main/core/book-blob-store.js";
import { CustomVoiceStore } from "../../src/main/core/custom-voice-store.js";
import { SettingsStore } from "../../src/main/core/settings-store.js";
import { SqliteLibraryRepository } from "../../src/main/core/sqlite-library-repository.js";
import type { NarrationSettingsReader } from "../../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../../src/main/core/worker-client.js";

export async function flushAsyncWork(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

export class FakeWorkerClient implements InferenceWorkerClientPort {
  public sttState: "unloaded" | "ready" = "unloaded";
  public ttsState: "unloaded" | "downloading" | "loading" | "ready" = "unloaded";
  public healthCalls = 0;
  public listProvidersCalls = 0;
  public mockMode = true;
  public voiceDesignModelInstalled = false;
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
      mock_mode: this.mockMode,
      voice_design_model_installed: this.mockMode ? false : this.voiceDesignModelInstalled,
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

const controllerHarnessDirs: string[] = [];
const controllerHarnessRepos: SqliteLibraryRepository[] = [];

export function cleanupControllerHarnessDirs(): void {
  while (controllerHarnessRepos.length > 0) {
    controllerHarnessRepos.pop()?.close();
  }
  for (const dir of controllerHarnessDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface ControllerHarnessOptions {
  onMcpServerEnabledChange?: (enabled: boolean) => Promise<void> | void;
  preloadReadAloudModel?: boolean;
  configureWorker?: (workerClient: FakeWorkerClient) => void;
  dictationEngine?: DictationEngine;
  narrationSettingsReader?: NarrationSettingsReader;
  nowPlaying?: ReadAloudNowPlayingAdapter;
  seedLegacyVoices?: (voicesDir: string) => void;
  configureSettings?: (settingsStore: SettingsStore) => void;
}

export async function createControllerHarness(
  configureAdaptersOrOptions?:
    | ((adapters: ReturnType<typeof createMockAdapters>) => void)
    | ControllerHarnessOptions,
  options?: ControllerHarnessOptions,
) {
  const configureAdapters =
    typeof configureAdaptersOrOptions === "function" ? configureAdaptersOrOptions : undefined;
  const baseOptions =
    typeof configureAdaptersOrOptions === "function" ? undefined : configureAdaptersOrOptions;
  const resolvedOptions = { ...(baseOptions ?? {}), ...options };
  const dir = mkdtempSync(join(tmpdir(), "tranquility-coord-"));
  controllerHarnessDirs.push(dir);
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
  resolvedOptions.configureSettings?.(settingsStore);
  const workerClient = new FakeWorkerClient();
  resolvedOptions.configureWorker?.(workerClient);
  const adapters = createMockAdapters();
  configureAdapters?.(adapters);
  const overlayVisibilitySpy = vi.fn();
  const themeChangeSpy = vi.fn();

  const voicesDir = join(dir, "voices");
  resolvedOptions.seedLegacyVoices?.(voicesDir);
  const blobStore = new BookBlobStore(dir);
  const libraryRepository = await SqliteLibraryRepository.open({
    userDataDir: dir,
    blobStore,
  });
  controllerHarnessRepos.push(libraryRepository);
  const customVoiceStore = new CustomVoiceStore({
    voicesDir,
    repository: libraryRepository,
  });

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
    libraryRepository,
    blobStore,
    voicesDir,
    workerClient,
    adapters,
    overlayVisibilitySpy,
    themeChangeSpy,
  };
}
