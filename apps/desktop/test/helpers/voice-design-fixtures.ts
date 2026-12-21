import {
  CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
  CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  CUSTOM_VOICE_DESIGN_MODEL_ID,
  CUSTOM_VOICE_DESIGN_PROVIDER_ID,
  CUSTOM_VOICE_PLAYBACK_ENGINE,
  type CustomVoice,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  DesktopAppStateSchema,
  type HealthResponse,
  type ModelDescriptor,
  type ProviderDescriptor,
  type TranquilityBridge,
} from "@tranquility/shared";
import { vi } from "vitest";

export function createTestWorkerHealth(overrides: Partial<HealthResponse> = {}): HealthResponse {
  return {
    status: "ok",
    version: "0.1.0",
    pid: 1,
    mock_mode: false,
    voice_design_model_installed: false,
    active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
    active_tts: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
    playback_state: "idle",
    ...overrides,
  };
}

export function createTestModelDescriptor(
  overrides: Partial<ModelDescriptor> = {},
): ModelDescriptor {
  return {
    id: CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
    name: "Qwen3-TTS 1.7B Base (8-bit)",
    provider_id: CUSTOM_VOICE_BASE_PROVIDER_ID,
    kind: "tts",
    installed: false,
    size_bytes: null,
    state: "unloaded",
    supported_languages: ["en", "de"],
    voices: [],
    hardware: {
      cpu: false,
      cuda: false,
      mps: true,
      estimated_ram_mb: 5500,
      compatible: true,
      reason: null,
    },
    settings_schema: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    ...overrides,
  };
}

export function createTestProviderDescriptor(
  overrides: Partial<ProviderDescriptor> = {},
): ProviderDescriptor {
  return {
    id: CUSTOM_VOICE_BASE_PROVIDER_ID,
    name: "Qwen3-TTS Custom Voice",
    kind: "tts",
    version: "1.0.0",
    description:
      "Custom Voice Speech Engine powered by Qwen3-TTS Base reference cloning via mlx-audio.",
    capabilities: {
      streaming_input: false,
      streaming_output: true,
      native_speed: false,
      native_pitch: false,
      voice_cloning: true,
      offline: true,
      expressiveness: true,
    },
    supported_languages: ["en", "de"],
    voices: [],
    settings_schema: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    models: [],
    active_model_id: null,
    state: "unloaded",
    error_message: null,
    ...overrides,
  };
}

function createDefaultTtsProviders(): ProviderDescriptor[] {
  return [
    createTestProviderDescriptor({
      models: [
        createTestModelDescriptor({
          id: CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
          name: "Qwen3-TTS 1.7B Base (8-bit)",
        }),
        createTestModelDescriptor({
          id: CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
          name: "Qwen3-TTS 0.6B Base (8-bit)",
          hardware: {
            cpu: false,
            cuda: false,
            mps: true,
            estimated_ram_mb: 3200,
            compatible: true,
            reason: null,
          },
        }),
      ],
    }),
  ];
}

export function createTestDesktopState(overrides: Partial<DesktopAppState> = {}): DesktopAppState {
  const base = DesktopAppStateSchema.parse({
    workerConnected: true,
    workerHealth: createTestWorkerHealth(),
    providers: {
      stt: [],
      tts: createDefaultTtsProviders(),
    },
    overlay: {
      phase: "idle",
      subtitle: null,
      sessionId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    },
    permissions: {
      microphone: "granted",
      accessibility: "granted",
      inputMonitoring: "granted",
      postEvent: "granted",
    },
    readAloudShortcut: {
      active: "Option+Fn",
      optionFnAvailable: true,
      fallbackAvailable: true,
      optionFnReason: null,
    },
    modelDownloads: {},
  });
  return { ...base, ...overrides };
}

export function createTestCustomVoice(overrides: Partial<CustomVoice> = {}): CustomVoice {
  return {
    id: "voice-1",
    name: "Calm Clara",
    language: "en",
    source: "designed",
    description: "Warm British studio voice",
    refText: "Good evening.",
    orbPalette: "sage",
    orbSeed: 4.2,
    durationSec: 7.0,
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
    createdWith: {
      providerId: CUSTOM_VOICE_DESIGN_PROVIDER_ID,
      modelId: CUSTOM_VOICE_DESIGN_MODEL_ID,
    },
    playbackEngine: CUSTOM_VOICE_PLAYBACK_ENGINE,
    ...overrides,
  };
}

export interface TestVoiceDesignBridgeOptions {
  state?: DesktopAppState;
  overrides?: Partial<TranquilityBridge>;
}

export function createTestVoiceDesignBridge(options: TestVoiceDesignBridgeOptions = {}): {
  bridge: TranquilityBridge;
  emitState: (state: DesktopAppState) => void;
} {
  let stateListener: ((next: DesktopAppState) => void) | null = null;
  const initialState = options.state ?? createTestDesktopState();
  const bridge: TranquilityBridge = {
    getSettings: vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
    updateSettings: vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
    getState: vi.fn().mockResolvedValue(structuredClone(initialState)),
    refreshWorker: vi.fn().mockResolvedValue(structuredClone(initialState)),
    listProviders: vi.fn().mockResolvedValue(structuredClone(initialState.providers)),
    loadModel: vi.fn(),
    unloadModel: vi.fn(),
    speak: vi.fn(),
    controlSpeech: vi.fn(),
    toggleOverlay: vi.fn().mockResolvedValue(true),
    onSettingsChanged: vi.fn().mockReturnValue(() => {}),
    onStateChanged: vi.fn().mockImplementation((listener) => {
      stateListener = listener;
      return () => {
        stateListener = null;
      };
    }),
    onNavigate: vi.fn().mockReturnValue(() => {}),
    ...options.overrides,
  };
  return {
    bridge,
    emitState: (state) => {
      stateListener?.(state);
    },
  };
}
