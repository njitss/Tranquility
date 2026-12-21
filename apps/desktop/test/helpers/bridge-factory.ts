import {
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  DesktopAppStateSchema,
  type TranquilityBridge,
} from "@tranquility/shared";
import { vi } from "vitest";
import { createTestProviders } from "./provider-fixtures.js";

export function createTestDesktopState(overrides: Partial<DesktopAppState> = {}): DesktopAppState {
  const base = DesktopAppStateSchema.parse({
    workerConnected: true,
    workerHealth: null,
    providers: createTestProviders(),
    overlay: {
      phase: "idle",
      subtitle: null,
      sessionId: null,
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    },
    permissions: {
      microphone: "granted",
      accessibility: "granted",
      speechRecognition: "granted",
      inputMonitoring: "granted",
      postEvent: "granted",
    },
  });
  return { ...base, ...overrides };
}

/**
 * Builds a complete typed desktop bridge with deterministic defaults.
 * Tests override only the methods needed for their behavior.
 */
export function createTestBridge(
  overrides: Partial<TranquilityBridge> = {},
  initialState: DesktopAppState = createTestDesktopState(),
): TranquilityBridge {
  const defaults: TranquilityBridge = {
    getSettings: vi.fn(async () => structuredClone(DEFAULT_APP_SETTINGS)),
    updateSettings: vi.fn(async () => structuredClone(DEFAULT_APP_SETTINGS)),
    getState: vi.fn(async () => structuredClone(initialState)),
    refreshWorker: vi.fn(async () => structuredClone(initialState)),
    listProviders: vi.fn(async () => structuredClone(initialState.providers)),
    loadModel: vi.fn(async () => ({
      kind: "tts" as const,
      provider_id: null,
      model_id: null,
      state: "unloaded" as const,
      error_message: null,
    })),
    unloadModel: vi.fn(async () => ({
      kind: "tts" as const,
      provider_id: null,
      model_id: null,
      state: "unloaded" as const,
      error_message: null,
    })),
    speak: vi.fn(async () => ({
      session_id: "test-session",
      sentence_count: 1,
      status: "queued" as const,
    })),
    controlSpeech: vi.fn(async () => ({
      session_id: "test-session",
      status: "idle" as const,
      sentence_index: 0,
    })),
    toggleOverlay: vi.fn(async () => true),
    onSettingsChanged: vi.fn(() => () => {}),
    onStateChanged: vi.fn(() => () => {}),
    onNavigate: vi.fn(() => () => {}),
  };
  return { ...defaults, ...overrides };
}

/**
 * Installs a test bridge on window and restores the previous descriptor on cleanup.
 */
export function installTestBridge(bridge: TranquilityBridge, target: Window = window): () => void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(target, "tranquility");
  Object.defineProperty(target, "tranquility", {
    configurable: true,
    writable: true,
    value: bridge,
  });
  return () => {
    if (previousDescriptor) {
      Object.defineProperty(target, "tranquility", previousDescriptor);
      return;
    }
    Reflect.deleteProperty(target, "tranquility");
  };
}
