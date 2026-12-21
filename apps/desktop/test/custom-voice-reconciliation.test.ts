import {
  DEFAULT_APP_SETTINGS,
  type PartialAppSettings,
  type TTSSettings,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import {
  type CustomVoiceFallbackState,
  applyDeletedCustomVoiceFallback,
  reconcileSyncedCustomVoices,
  resolveDeletedCustomVoiceFallbackTts,
} from "../src/main/core/custom-voice-reconciliation.js";
import type { CustomVoiceStore } from "../src/main/core/custom-voice-store.js";
import { createTestProviders } from "./helpers/provider-fixtures.js";
import { createTestWorkerHealth } from "./helpers/voice-design-fixtures.js";

const baseTts: TTSSettings = {
  ...DEFAULT_APP_SETTINGS.tts,
  providerId: "qwen3-tts-base",
  modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
  voiceId: "voice-deleted",
};

function runtimeState(overrides: Partial<CustomVoiceFallbackState> = {}): CustomVoiceFallbackState {
  return {
    workerHealth: null,
    providers: { stt: [], tts: [] },
    ...overrides,
  };
}

describe("Custom Voice deletion reconciliation", () => {
  it("resolves Kokoro fallback for an active Custom Voice when the worker is not in mock mode", () => {
    expect(
      resolveDeletedCustomVoiceFallbackTts(
        ["voice-deleted"],
        baseTts,
        runtimeState({ workerHealth: createTestWorkerHealth({ mock_mode: false }) }),
      ),
    ).toEqual({
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
    });

    const mockProviders = createTestProviders().tts;
    const mockProvider = mockProviders[0];
    if (!mockProvider) {
      throw new Error("Expected mock TTS provider fixture.");
    }
    expect(
      resolveDeletedCustomVoiceFallbackTts(
        ["voice-deleted"],
        baseTts,
        runtimeState({
          workerHealth: createTestWorkerHealth({ mock_mode: true }),
          providers: { stt: [], tts: [...mockProviders, { ...mockProvider, id: "kokoro-tts" }] },
        }),
      ),
    ).toEqual({
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
    });
  });

  it("resolves the mock fallback for mock-tts or a mock-mode worker without Kokoro", () => {
    const mockProviders = createTestProviders().tts;
    expect(
      resolveDeletedCustomVoiceFallbackTts(
        ["voice-deleted"],
        { ...baseTts, providerId: "mock-tts", modelId: "mock-tts-qwen-warm" },
        runtimeState(),
      ),
    ).toEqual({
      providerId: "mock-tts",
      modelId: "mock-tts-qwen-warm",
      voiceId: "alba-en",
    });
    expect(
      resolveDeletedCustomVoiceFallbackTts(
        ["voice-deleted"],
        baseTts,
        runtimeState({
          workerHealth: createTestWorkerHealth({ mock_mode: true }),
          providers: { stt: [], tts: mockProviders },
        }),
      ),
    ).toEqual({
      providerId: "mock-tts",
      modelId: "mock-tts-qwen-warm",
      voiceId: "alba-en",
    });
  });

  it("leaves settings unchanged when the active voice was not deleted or is not a Custom Voice", () => {
    expect(
      resolveDeletedCustomVoiceFallbackTts(["other-voice"], baseTts, runtimeState()),
    ).toBeNull();
    expect(resolveDeletedCustomVoiceFallbackTts([], baseTts, runtimeState())).toBeNull();
    expect(
      resolveDeletedCustomVoiceFallbackTts(
        ["voice-deleted"],
        { ...baseTts, providerId: "kokoro-tts", modelId: "mlx-community/Kokoro-82M-bf16" },
        runtimeState(),
      ),
    ).toBeNull();
  });

  it("applies the fallback patch only when the deleted voice is active", async () => {
    const updateSettings = vi.fn<(patch: PartialAppSettings) => Promise<void>>(async () => {});
    await expect(
      applyDeletedCustomVoiceFallback(["voice-deleted"], {
        getCurrentTts: () => baseTts,
        getRuntimeState: () => runtimeState(),
        updateSettings,
      }),
    ).resolves.toBe(true);
    expect(updateSettings).toHaveBeenCalledWith({
      tts: {
        providerId: "kokoro-tts",
        modelId: "mlx-community/Kokoro-82M-bf16",
        voiceId: "af_heart",
      },
    });

    updateSettings.mockClear();
    await expect(
      applyDeletedCustomVoiceFallback(["other-voice"], {
        getCurrentTts: () => baseTts,
        getRuntimeState: () => runtimeState(),
        updateSettings,
      }),
    ).resolves.toBe(false);
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("reconciles tombstoned Custom Voices and applies the fallback through the store seam", async () => {
    const updateSettings = vi.fn<(patch: PartialAppSettings) => Promise<void>>(async () => {});
    const reconcileProjections = vi
      .fn<CustomVoiceStore["reconcileProjections"]>()
      .mockReturnValue({ tombstonedVoiceIds: ["voice-deleted"] });
    const customVoiceStore = { reconcileProjections } satisfies Pick<
      CustomVoiceStore,
      "reconcileProjections"
    >;

    await expect(
      reconcileSyncedCustomVoices({
        customVoiceStore,
        getCurrentTts: () => baseTts,
        getRuntimeState: () => runtimeState(),
        updateSettings,
      }),
    ).resolves.toEqual({ tombstonedVoiceIds: ["voice-deleted"], fallbackApplied: true });
    expect(reconcileProjections).toHaveBeenCalledTimes(1);
    expect(updateSettings).toHaveBeenCalledTimes(1);
  });

  it("keeps sync merge results when projection reconciliation throws", async () => {
    const updateSettings = vi.fn<(patch: PartialAppSettings) => Promise<void>>(async () => {});
    const customVoiceStore = {
      reconcileProjections: () => {
        throw new Error("projection failed");
      },
    } satisfies Pick<CustomVoiceStore, "reconcileProjections">;

    await expect(
      reconcileSyncedCustomVoices({
        customVoiceStore,
        getCurrentTts: () => baseTts,
        getRuntimeState: () => runtimeState(),
        updateSettings,
      }),
    ).resolves.toEqual({ tombstonedVoiceIds: [], fallbackApplied: false });
    expect(updateSettings).not.toHaveBeenCalled();
  });
});
