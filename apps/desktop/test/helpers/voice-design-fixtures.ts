import {
  CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
  CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  CUSTOM_VOICE_DESIGN_MODEL_ID,
  CUSTOM_VOICE_DESIGN_PROVIDER_ID,
  CUSTOM_VOICE_PLAYBACK_ENGINE,
  type CustomVoice,
  type DesktopAppState,
  type HealthResponse,
  type LibraryChangeEvent,
  type ModelDescriptor,
  type ProviderDescriptor,
  type TranquilityBridge,
} from "@tranquility/shared";
import { vi } from "vitest";
import { createTestBridge, createTestDesktopState } from "./bridge-factory.js";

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

function createTestModelDescriptor(overrides: Partial<ModelDescriptor> = {}): ModelDescriptor {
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

function createTestProviderDescriptor(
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

export interface TestQwen3BaseProviderOptions {
  installed1_7B?: boolean;
  installed0_6B?: boolean;
}

export function createTestQwen3BaseProvider(
  options: TestQwen3BaseProviderOptions = {},
): ProviderDescriptor {
  return createTestProviderDescriptor({
    models: [
      createTestModelDescriptor({
        id: CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
        name: "Qwen3-TTS 1.7B Base (8-bit)",
        installed: options.installed1_7B ?? false,
      }),
      createTestModelDescriptor({
        id: CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
        name: "Qwen3-TTS 0.6B Base (8-bit)",
        installed: options.installed0_6B ?? false,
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
  });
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
  emitLibraryChanged: (event: LibraryChangeEvent) => void;
} {
  let stateListener: ((next: DesktopAppState) => void) | null = null;
  let libraryListener: ((event: LibraryChangeEvent) => void) | null = null;
  const initialState = options.state ?? createTestDesktopState();
  const bridge = createTestBridge(
    {
      onStateChanged: vi.fn().mockImplementation((listener) => {
        stateListener = listener;
        return () => {
          stateListener = null;
        };
      }),
      onLibraryChanged: vi.fn().mockImplementation((listener) => {
        libraryListener = listener;
        return () => {
          libraryListener = null;
        };
      }),
      ...options.overrides,
    },
    initialState,
  );
  return {
    bridge,
    emitState: (state) => {
      stateListener?.(state);
    },
    emitLibraryChanged: (event) => {
      libraryListener?.(event);
    },
  };
}
