import {
  type AppSettings,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  type DesktopAppState,
  type PartialAppSettings,
} from "@tranquility/shared";
import type { CustomVoiceStore } from "./custom-voice-store.js";

export const KOKORO_FALLBACK_TTS = {
  providerId: "kokoro-tts",
  modelId: "mlx-community/Kokoro-82M-bf16",
  voiceId: "af_heart",
} as const;

export const MOCK_FALLBACK_TTS = {
  providerId: "mock-tts",
  modelId: "mock-tts-qwen-warm",
  voiceId: "alba-en",
} as const;

export interface CustomVoiceFallbackState {
  readonly workerHealth: DesktopAppState["workerHealth"];
  readonly providers: DesktopAppState["providers"];
}

export interface DeletedCustomVoiceFallbackOptions {
  readonly getCurrentTts: () => AppSettings["tts"];
  readonly getRuntimeState: () => CustomVoiceFallbackState;
  readonly updateSettings: (patch: PartialAppSettings) => Promise<unknown> | unknown;
}

export function resolveDeletedCustomVoiceFallbackTts(
  deletedVoiceIds: readonly string[],
  currentTts: AppSettings["tts"],
  runtime: CustomVoiceFallbackState,
): Partial<AppSettings["tts"]> | null {
  if (
    (currentTts.providerId !== CUSTOM_VOICE_BASE_PROVIDER_ID &&
      currentTts.providerId !== "mock-tts") ||
    !deletedVoiceIds.includes(currentTts.voiceId)
  ) {
    return null;
  }
  const useMockFallback =
    currentTts.providerId === "mock-tts" ||
    (runtime.workerHealth?.mock_mode === true &&
      runtime.providers.tts.some((provider) => provider.id === "mock-tts") &&
      !runtime.providers.tts.some((provider) => provider.id === "kokoro-tts"));
  return useMockFallback ? { ...MOCK_FALLBACK_TTS } : { ...KOKORO_FALLBACK_TTS };
}

export async function applyDeletedCustomVoiceFallback(
  deletedVoiceIds: readonly string[],
  options: DeletedCustomVoiceFallbackOptions,
): Promise<boolean> {
  const patch = resolveDeletedCustomVoiceFallbackTts(
    deletedVoiceIds,
    options.getCurrentTts(),
    options.getRuntimeState(),
  );
  if (!patch) {
    return false;
  }
  await options.updateSettings({ tts: patch });
  return true;
}

export interface ReconcileSyncedCustomVoicesOptions extends DeletedCustomVoiceFallbackOptions {
  readonly customVoiceStore: Pick<CustomVoiceStore, "reconcileProjections">;
}

export interface ReconcileSyncedCustomVoicesResult {
  readonly tombstonedVoiceIds: readonly string[];
  readonly fallbackApplied: boolean;
}

export async function reconcileSyncedCustomVoices(
  options: ReconcileSyncedCustomVoicesOptions,
): Promise<ReconcileSyncedCustomVoicesResult> {
  let tombstonedVoiceIds: readonly string[] = [];
  try {
    tombstonedVoiceIds = options.customVoiceStore.reconcileProjections().tombstonedVoiceIds;
  } catch {
    // Derived worker projection cleanup is best-effort; sync must keep the merged Library data.
  }
  const fallbackApplied = await applyDeletedCustomVoiceFallback(tombstonedVoiceIds, options);
  return { tombstonedVoiceIds, fallbackApplied };
}
