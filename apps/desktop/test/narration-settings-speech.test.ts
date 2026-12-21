import {
  type HealthResponse,
  type LoadModelRequest,
  type ModelStateResponse,
  type NarrationSettings,
  type OverlayViewState,
  type ProviderDescriptor,
  type TTSAudioStreamFrame,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { createMockAdapters } from "../src/main/adapters/mocks.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import {
  type NarrationSettingsReader,
  TTSQueueCoordinator,
} from "../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";
import { createMockProviderSettings } from "./helpers/mock-provider-settings.js";

function makeProvider(
  id: string,
  name: string,
  modelId: string,
  voices: string[],
  expressiveness: boolean,
  nativeSpeed = true,
): ProviderDescriptor {
  const voiceDescriptors = voices.map((voiceId) => ({
    id: voiceId,
    name: `${voiceId} display`,
    language: "en",
    gender: "female" as const,
  }));
  return {
    id,
    name,
    kind: "tts",
    version: "1.0.0",
    description: "Test provider",
    capabilities: {
      streaming_input: false,
      streaming_output: true,
      native_speed: nativeSpeed,
      voice_cloning: false,
      offline: true,
      native_pitch: false,
      expressiveness,
    },
    supported_languages: ["en"],
    voices: voiceDescriptors,
    settings_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    models: [
      {
        id: modelId,
        name,
        provider_id: id,
        kind: "tts",
        installed: true,
        size_bytes: null,
        state: "unloaded",
        supported_languages: ["en"],
        voices: voiceDescriptors,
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
  };
}

const PROVIDERS: ProviderDescriptor[] = [
  makeProvider("mock-tts", "Mock TTS", "mock-tts-qwen-warm", ["alba-en", "stijn-nl"], true),
  makeProvider(
    "kokoro-tts",
    "Kokoro-82M",
    "mlx-community/Kokoro-82M-bf16",
    ["af_heart", "af_bella"],
    false,
    false,
  ),
];

async function createHarness(
  overrides: Record<string, NarrationSettings> = {},
  settings = createMockProviderSettings(),
  onActiveOwnerChanged?: (ownerBookId: string | null) => void,
  onEffectivePlaybackConfig?: (config: {
    speed: number;
    volume: number;
    nativeSpeed: boolean;
    ownerBookId: string | null;
  }) => void,
) {
  let activeSlot: HealthResponse["active_tts"] = {
    provider_id: null,
    model_id: null,
    state: "unloaded",
    error_message: null,
  };
  const speakCalls: TTSSpeakRequest[] = [];
  const loadCalls: LoadModelRequest[] = [];
  const overlays: OverlayViewState[] = [];
  const audioListeners = new Set<(frame: TTSAudioStreamFrame) => void>();
  const adapters = createMockAdapters();
  const reader: NarrationSettingsReader = {
    getNarrationSettings: vi.fn(async (bookId: string) => overrides[bookId] ?? null),
  };
  const workerClient: InferenceWorkerClientPort = {
    health: vi.fn(
      async (): Promise<HealthResponse> => ({
        status: "ok",
        version: "0.1.0",
        pid: 1,
        mock_mode: true,
        active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
        active_tts: activeSlot,
        playback_state: "idle",
      }),
    ),
    listProviders: vi.fn(async () => ({ stt: [], tts: PROVIDERS })),
    loadModel: vi.fn(async (request): Promise<ModelStateResponse> => {
      loadCalls.push(request);
      activeSlot = {
        provider_id: request.provider_id,
        model_id: request.model_id,
        state: "ready",
        error_message: null,
      };
      return {
        kind: request.kind,
        provider_id: request.provider_id,
        model_id: request.model_id,
        state: "ready",
        error_message: null,
      };
    }),
    unloadModel: vi.fn(),
    transcribe: vi.fn(),
    speak: vi.fn(async (request: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
      speakCalls.push(request);
      return {
        session_id:
          request.policy === "append" && request.session_id ? request.session_id : "sess-1",
        sentence_count: 1,
        status: "started",
      };
    }),
    controlSpeech: vi.fn(async (request) => ({
      session_id: request.session_id ?? "sess-1",
      status:
        request.action === "pause"
          ? "paused"
          : request.action === "cancel"
            ? "cancelled"
            : "speaking",
      sentence_index: request.sentence_index ?? 0,
    })),
    subscribeToTtsStream: () => () => {},
    subscribeToTtsAudioStream: (listener) => {
      audioListeners.add(listener);
      return () => audioListeners.delete(listener);
    },
    close: vi.fn(),
  };
  const coordinator = new TTSQueueCoordinator({
    settingsStore: { get: () => structuredClone(settings) } as unknown as SettingsStore,
    workerClient,
    hotkeys: adapters.hotkeys,
    selectionCapture: adapters.selectionCapture,
    onOverlayUpdate: (overlay) => overlays.push(overlay),
    narrationSettingsReader: reader,
    getTtsProviders: () => PROVIDERS,
    onActiveOwnerChanged,
    onEffectivePlaybackConfig,
  });
  coordinator.start();
  return {
    coordinator,
    workerClient,
    reader,
    adapters,
    speakCalls,
    loadCalls,
    overlays,
    emitAudioFrame: (frame: TTSAudioStreamFrame) => {
      for (const listener of audioListeners) {
        listener(frame);
      }
    },
  };
}

describe("Narration Settings resolution at the main speech seam", () => {
  it("uses per-book overrides for Reading Room owners while selection speech keeps global defaults", async () => {
    const bookOverride: NarrationSettings = {
      id: "book-a",
      bookId: "book-a",
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_bella",
      speed: 1.4,
      expressiveness: 0.9,
    };
    const originalOverride = structuredClone(bookOverride);
    const { coordinator, reader, adapters, speakCalls, loadCalls } = await createHarness({
      "book-a": bookOverride,
    });

    await coordinator.speakText({ text: "Chapter sentence." }, "book-a");
    expect(reader.getNarrationSettings).toHaveBeenCalledWith("book-a");
    expect(loadCalls[0]).toEqual({
      kind: "tts",
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
      config: {},
    });
    expect(speakCalls[0]).toMatchObject({
      text: "Chapter sentence.",
      voice_id: "af_bella",
      speed: 1.4,
    });
    expect(speakCalls[0]?.options).not.toHaveProperty("expressiveness");
    expect(bookOverride).toEqual(originalOverride);

    // Selection speech has no owner and stays on the global defaults even if the last owner had one.
    adapters.selectionCapture.nextSelection = "Selected sentence.";
    await coordinator.speakSelection();
    expect(speakCalls[1]).toMatchObject({
      text: "Selected sentence.",
      voice_id: "alba-en",
      speed: 1.0,
    });
    expect(speakCalls[1]?.options).toMatchObject({ expressiveness: 0.35 });
    expect(loadCalls[1]).toMatchObject({
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      config: { expressiveness: 0.35 },
    });
    coordinator.dispose();
  });

  it("resolves unavailable stored overrides to compatible global/first fallbacks without mutating them and gates expressiveness", async () => {
    const invalidOverride: NarrationSettings = {
      id: "book-b",
      bookId: "book-b",
      providerId: "missing-engine",
      modelId: "missing-model",
      voiceId: "missing-voice",
      speed: 1.75,
      expressiveness: 0.8,
    };
    const snapshot = structuredClone(invalidOverride);
    const { coordinator, speakCalls, loadCalls } = await createHarness({
      "book-b": invalidOverride,
    });

    await coordinator.speakText({ text: "Fallback sentence." }, "book-b");
    expect(speakCalls[0]).toMatchObject({
      text: "Fallback sentence.",
      voice_id: "alba-en",
      speed: 1.75,
    });
    expect(speakCalls[0]?.options).toMatchObject({ expressiveness: 0.8 });
    expect(loadCalls[0]).toMatchObject({
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      config: { expressiveness: 0.8 },
    });
    expect(invalidOverride).toEqual(snapshot);

    coordinator.dispose();

    // Valid override engine that lacks expressiveness applies speed/voice but omits expressiveness.
    const {
      coordinator: second,
      speakCalls: calls,
      loadCalls: loads,
    } = await createHarness({
      "book-c": {
        id: "book-c",
        bookId: "book-c",
        providerId: "kokoro-tts",
        modelId: "mlx-community/Kokoro-82M-bf16",
        voiceId: "af_bella",
        speed: null,
        expressiveness: 0.6,
      },
    });
    await second.speakText({ text: "Unsupported expressiveness." }, "book-c");
    expect(calls[0]?.options).not.toHaveProperty("expressiveness");
    expect(loads[0]).toEqual({
      kind: "tts",
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
      config: {},
    });
    second.dispose();
  });

  it("resolves active-owner playback config with per-book speed/native-speed rules and global config when ownerless", async () => {
    const settings = createMockProviderSettings();
    settings.tts.speed = 1.2;
    settings.tts.volume = 0.8;
    const ownerChanges: Array<string | null> = [];
    const { coordinator } = await createHarness(
      {
        "book-native": {
          id: "book-native",
          bookId: "book-native",
          providerId: "kokoro-tts",
          modelId: "mlx-community/Kokoro-82M-bf16",
          voiceId: "af_bella",
          speed: 1.4,
          expressiveness: null,
        },
      },
      settings,
      (ownerBookId) => ownerChanges.push(ownerBookId),
    );

    await expect(coordinator.getEffectivePlaybackConfig()).resolves.toEqual({
      speed: 1.2,
      volume: 0.8,
      nativeSpeed: true,
      ownerBookId: null,
    });
    await expect(coordinator.getEffectivePlaybackConfig("book-client")).resolves.toEqual({
      speed: 1.2,
      volume: 0.8,
      nativeSpeed: true,
      ownerBookId: "book-client",
    });
    await expect(coordinator.getEffectivePlaybackConfig("book-native")).resolves.toEqual({
      speed: 1.4,
      volume: 0.8,
      nativeSpeed: false,
      ownerBookId: "book-native",
    });

    await coordinator.speakText({ text: "Owned sentence." }, "book-native");
    expect(ownerChanges).toEqual(["book-native"]);
    await expect(coordinator.getEffectivePlaybackConfig()).resolves.toEqual({
      speed: 1.4,
      volume: 0.8,
      nativeSpeed: false,
      ownerBookId: "book-native",
    });

    await coordinator.control({ action: "cancel" });
    expect(ownerChanges).toEqual(["book-native", null]);
    await expect(coordinator.getEffectivePlaybackConfig()).resolves.toEqual({
      speed: 1.2,
      volume: 0.8,
      nativeSpeed: true,
      ownerBookId: null,
    });
    expect(settings.tts.speed).toBe(1.2);
    coordinator.dispose();
  });

  it("enriches audio frames with session playback metadata and buffers early frames until the speak response maps the session", async () => {
    const settings = createMockProviderSettings();
    settings.tts.speed = 1.2;
    settings.tts.volume = 0.8;
    const playbackConfigs: Array<{
      speed: number;
      volume: number;
      nativeSpeed: boolean;
      ownerBookId: string | null;
    }> = [];
    const { coordinator, workerClient, emitAudioFrame } = await createHarness(
      {
        "book-native": {
          id: "book-native",
          bookId: "book-native",
          providerId: "kokoro-tts",
          modelId: "mlx-community/Kokoro-82M-bf16",
          voiceId: "af_bella",
          speed: 1.4,
          expressiveness: null,
        },
      },
      settings,
      undefined,
      (config) => playbackConfigs.push(config),
    );

    let resolveSpeak!: (response: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise<TTSSpeakResponse>((resolve) => {
          resolveSpeak = resolve;
        }),
    );
    const frames: TTSAudioStreamFrame[] = [];
    const unsubscribe = coordinator.subscribeToTtsAudioStream((frame) => frames.push(frame));
    const pending = coordinator.speakText({ text: "Owned sentence." }, "book-native");
    await vi.waitFor(() => expect(workerClient.speak).toHaveBeenCalled());
    // Effective playback config is broadcast before worker synthesis can emit audio frames.
    expect(playbackConfigs).toEqual([
      {
        speed: 1.4,
        volume: 0.8,
        nativeSpeed: false,
        ownerBookId: "book-native",
      },
    ]);

    const startedEvent = {
      type: "started" as const,
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 10,
    };
    emitAudioFrame({ event: startedEvent });
    // Audio frames can race ahead of the speak HTTP response; hold them until session metadata is known.
    expect(frames).toEqual([]);

    resolveSpeak({ session_id: "sess-1", sentence_count: 1, status: "started" });
    await pending;
    expect(frames).toEqual([
      {
        event: startedEvent,
        playbackConfig: {
          speed: 1.4,
          volume: 0.8,
          nativeSpeed: false,
          ownerBookId: "book-native",
        },
      },
    ]);

    const sentenceFrame: TTSAudioStreamFrame = {
      event: {
        type: "sentence",
        session_id: "sess-1",
        sentence_index: 0,
        total_sentences: 1,
        text: "Owned sentence.",
        sample_rate: 24000,
        channels: 1,
        sample_format: "f32le",
        byte_length: 4,
        timestamp_ms: 11,
      },
      pcmBytes: new Uint8Array(4),
    };
    emitAudioFrame(sentenceFrame);
    expect(frames[1]).toEqual({
      ...sentenceFrame,
      playbackConfig: {
        speed: 1.4,
        volume: 0.8,
        nativeSpeed: false,
        ownerBookId: "book-native",
      },
    });

    unsubscribe();
    emitAudioFrame({ event: { ...startedEvent, session_id: "sess-2" } });
    expect(frames).toHaveLength(2);
    coordinator.dispose();
  });

  it("uses the session owner book for append requests", async () => {
    const { coordinator, speakCalls, loadCalls } = await createHarness({
      "book-a": {
        id: "book-a",
        bookId: "book-a",
        providerId: "kokoro-tts",
        modelId: "mlx-community/Kokoro-82M-bf16",
        voiceId: "af_bella",
        speed: null,
        expressiveness: null,
      },
    });

    const first = await coordinator.speakText({ text: "First sentence." }, "book-a");
    expect(first.session_id).toBe("sess-1");
    await coordinator.speakText(
      { text: "Second sentence.", policy: "append", session_id: "sess-1" },
      "book-a",
    );
    expect(speakCalls).toHaveLength(2);
    expect(speakCalls[1]).toMatchObject({
      text: "Second sentence.",
      policy: "append",
      session_id: "sess-1",
      voice_id: "af_bella",
    });
    expect(loadCalls).toHaveLength(1);
    coordinator.dispose();
  });
});
