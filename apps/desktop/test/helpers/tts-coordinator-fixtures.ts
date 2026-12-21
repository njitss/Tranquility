import {
  type AppSettings,
  type HealthResponse,
  type ModelEvent,
  type ModelLifecycleState,
  type ModelStateResponse,
  type OverlayViewState,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  type TTSStreamEvent,
} from "@tranquility/shared";
import { vi } from "vitest";
import { createMockAdapters } from "../../src/main/adapters/mocks.js";

import type { SettingsStore } from "../../src/main/core/settings-store.js";
import { TTSQueueCoordinator } from "../../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../../src/main/core/worker-client.js";
import { createMockProviderSettings } from "./mock-provider-settings.js";

export async function flushPromises(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

export function makeHealth(
  ttsState: ModelLifecycleState,
  providerId: string | null = "mock-tts",
  modelId: string | null = "mock-tts-qwen-warm",
  errorMessage: string | null = null,
): HealthResponse {
  return {
    status: "ok",
    version: "0.1.0",
    pid: 1,
    mock_mode: true,
    active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
    active_tts: {
      provider_id: providerId,
      model_id: modelId,
      state: ttsState,
      error_message: errorMessage,
    },
    playback_state: "idle",
  };
}

export function createCoordinatorHarness(
  settings: AppSettings = createMockProviderSettings(),
  options: { modelEvents?: boolean } = {},
) {
  const overlays: OverlayViewState[] = [];
  const streamListeners = new Set<(event: TTSStreamEvent) => void>();
  const modelEventListeners = new Set<(event: ModelEvent) => void>();
  const adapters = createMockAdapters();
  let nextControlResult: TTSControlResponse | null = null;

  const workerClient: InferenceWorkerClientPort = {
    health: vi.fn(async () => makeHealth("ready")),
    listProviders: vi.fn(async () => ({ stt: [], tts: [] })),
    loadModel: vi.fn(
      async (request): Promise<ModelStateResponse> => ({
        kind: request.kind,
        provider_id: request.provider_id,
        model_id: request.model_id,
        state: "ready",
        error_message: null,
      }),
    ),
    unloadModel: vi.fn(),
    transcribe: vi.fn(),
    speak: vi.fn(
      async (_req: TTSSpeakRequest): Promise<TTSSpeakResponse> => ({
        session_id: "sess-1",
        sentence_count: 1,
        status: "started",
      }),
    ),
    controlSpeech: vi.fn(async (req: TTSControlRequest): Promise<TTSControlResponse> => {
      if (nextControlResult) {
        const res = nextControlResult;
        nextControlResult = null;
        return res;
      }
      return {
        session_id: req.session_id ?? "sess-1",
        status:
          req.action === "pause" ? "paused" : req.action === "cancel" ? "cancelled" : "speaking",
        sentence_index: req.sentence_index ?? 0,
      };
    }),
    subscribeToTtsStream: (listener) => {
      streamListeners.add(listener);
      return () => streamListeners.delete(listener);
    },
    ...(options.modelEvents === false
      ? {}
      : {
          subscribeToModelEvents: (listener: (event: ModelEvent) => void) => {
            modelEventListeners.add(listener);
            return () => modelEventListeners.delete(listener);
          },
        }),
    close: vi.fn(),
  };

  const coordinator = new TTSQueueCoordinator({
    settingsStore: { get: () => structuredClone(settings) } as unknown as SettingsStore,
    workerClient,
    hotkeys: adapters.hotkeys,
    selectionCapture: adapters.selectionCapture,
    onOverlayUpdate: (overlay) => overlays.push(overlay),
  });
  coordinator.start();

  return {
    coordinator,
    overlays,
    workerClient,
    adapters,
    emitStreamEvent: (event: TTSStreamEvent) => {
      for (const listener of streamListeners) {
        listener(event);
      }
    },
    emitModelEvent: (event: ModelEvent) => {
      for (const listener of modelEventListeners) {
        listener(event);
      }
    },
    setNextControlResult: (res: TTSControlResponse) => {
      nextControlResult = res;
    },
  };
}
