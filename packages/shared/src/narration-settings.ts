import { z } from "zod";
import type { ModelDescriptor, ProviderDescriptor, VoiceDescriptor } from "./providers.js";

export const NARRATION_SETTINGS_FIELDS = ["engine", "voice", "speed", "expressiveness"] as const;
export const NarrationSettingsFieldSchema = z.enum(NARRATION_SETTINGS_FIELDS);
export type NarrationSettingsField = z.infer<typeof NarrationSettingsFieldSchema>;

export const NarrationOverrideFieldsSchema = z.object({
  providerId: z.string().min(1).nullable(),
  modelId: z.string().min(1).nullable(),
  voiceId: z.string().min(1).nullable(),
  speed: z.number().min(0.25).max(4.0).nullable(),
  expressiveness: z.number().min(0).max(1).nullable(),
});

export const NarrationSettingsSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    ...NarrationOverrideFieldsSchema.shape,
  })
  .strict()
  .refine((value) => value.id === value.bookId, {
    message: "Narration Settings id must equal bookId",
    path: ["id"],
  })
  .superRefine((value, ctx) => {
    if ((value.providerId === null) !== (value.modelId === null)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "providerId and modelId must both be set or both be null",
        path: ["providerId"],
      });
    }
  });
export type NarrationSettings = z.infer<typeof NarrationSettingsSchema>;

export const UpdateNarrationSettingsInputSchema = z
  .object({
    providerId: z.string().min(1).nullable().optional(),
    modelId: z.string().min(1).nullable().optional(),
    voiceId: z.string().min(1).nullable().optional(),
    speed: z.number().min(0.25).max(4.0).nullable().optional(),
    expressiveness: z.number().min(0).max(1).nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasProvider = value.providerId !== undefined;
    const hasModel = value.modelId !== undefined;
    if (hasProvider !== hasModel) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "providerId and modelId must be updated together",
        path: ["modelId"],
      });
      return;
    }
    if (hasProvider && hasModel) {
      const providerId = value.providerId ?? null;
      const modelId = value.modelId ?? null;
      if ((providerId === null) !== (modelId === null)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "providerId and modelId must both be set or both be null",
          path: ["modelId"],
        });
      }
    }
  });
export type UpdateNarrationSettingsInput = z.infer<typeof UpdateNarrationSettingsInputSchema>;

export function hasNarrationOverrides(record: NarrationSettings | null | undefined): boolean {
  if (!record) {
    return false;
  }
  return (
    record.providerId !== null ||
    record.modelId !== null ||
    record.voiceId !== null ||
    record.speed !== null ||
    record.expressiveness !== null
  );
}

export const NARRATION_ENGINE_KEY_SEPARATOR = "::";

export const NARRATION_ENGINE_LABELS: Record<string, string> = {
  [`kokoro-tts${NARRATION_ENGINE_KEY_SEPARATOR}mlx-community/Kokoro-82M-bf16`]: "Kokoro 82M",
  [`qwen3-tts${NARRATION_ENGINE_KEY_SEPARATOR}mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit`]:
    "Qwen3-TTS 1.7B",
  [`qwen3-tts${NARRATION_ENGINE_KEY_SEPARATOR}mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit`]:
    "Qwen3-TTS 0.6B",
  [`qwen3-tts-base${NARRATION_ENGINE_KEY_SEPARATOR}mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit`]:
    "Custom Voices (1.7B)",
  [`qwen3-tts-base${NARRATION_ENGINE_KEY_SEPARATOR}mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit`]:
    "Custom Voices (0.6B)",
  [`apple-tts${NARRATION_ENGINE_KEY_SEPARATOR}apple-system-voices`]: "Apple Voices",
  [`mock-tts${NARRATION_ENGINE_KEY_SEPARATOR}mock-tts-qwen-warm`]: "Mock TTS (Qwen Warm)",
  [`mock-tts${NARRATION_ENGINE_KEY_SEPARATOR}mock-tts-light`]: "Mock TTS (Piper Light)",
};

export function makeNarrationEngineKey(providerId: string, modelId: string): string {
  return `${providerId}${NARRATION_ENGINE_KEY_SEPARATOR}${modelId}`;
}

export function formatNarrationEngineKeyLabel(providerId: string, modelId: string): string {
  return (
    NARRATION_ENGINE_LABELS[makeNarrationEngineKey(providerId, modelId)] ?? (modelId || providerId)
  );
}

export function formatNarrationEngineLabel(
  provider: ProviderDescriptor,
  model?: ModelDescriptor,
): string {
  if (model) {
    const mapped = NARRATION_ENGINE_LABELS[makeNarrationEngineKey(provider.id, model.id)];
    if (mapped) {
      return mapped;
    }
    return provider.models.length <= 1 ? provider.name : `${provider.name} · ${model.name}`;
  }
  return provider.name;
}

export function getNarrationEngineVoices(
  provider: ProviderDescriptor,
  model?: ModelDescriptor,
): readonly VoiceDescriptor[] {
  return model && model.voices.length > 0 ? model.voices : provider.voices;
}

export function narrationEngineSupportsExpressiveness(
  provider: ProviderDescriptor | null | undefined,
  model?: ModelDescriptor | null,
): boolean {
  if (!provider) {
    return false;
  }
  if (provider.capabilities.expressiveness) {
    return true;
  }
  return (
    "expressiveness" in provider.settings_schema.properties ||
    Boolean(model && "expressiveness" in model.settings_schema.properties)
  );
}

export interface NarrationEngineOption {
  key: string;
  providerId: string;
  modelId: string;
  label: string;
  provider: ProviderDescriptor;
  model?: ModelDescriptor;
  voices: readonly VoiceDescriptor[];
}

export function listNarrationEngineOptions(
  providers: readonly ProviderDescriptor[],
): NarrationEngineOption[] {
  return providers.flatMap((provider): NarrationEngineOption[] => {
    if (provider.models.length === 0) {
      return [];
    }
    return provider.models.map((model) => ({
      key: makeNarrationEngineKey(provider.id, model.id),
      providerId: provider.id,
      modelId: model.id,
      label: formatNarrationEngineLabel(provider, model),
      provider,
      model,
      voices: getNarrationEngineVoices(provider, model),
    }));
  });
}

interface FoundEngine {
  provider: ProviderDescriptor;
  model: ModelDescriptor;
}

function findAvailableEngine(
  providers: readonly ProviderDescriptor[],
  providerId: string,
  modelId: string,
): FoundEngine | null {
  const provider = providers.find((candidate) => candidate.id === providerId);
  if (!provider) {
    return null;
  }
  const model = provider.models.find((candidate) => candidate.id === modelId);
  if (!model || model.hardware.compatible === false) {
    return null;
  }
  return { provider, model };
}

function findFirstAvailableEngine(providers: readonly ProviderDescriptor[]): FoundEngine | null {
  for (const provider of providers) {
    for (const model of provider.models) {
      if (model.hardware.compatible !== false) {
        return { provider, model };
      }
    }
  }
  return null;
}

export interface NarrationGlobalDefaults {
  providerId: string;
  modelId: string;
  voiceId: string;
  speed: number;
  expressiveness: number;
}

export interface ResolveNarrationSettingsInput {
  override: NarrationSettings | null;
  global: NarrationGlobalDefaults;
  providers: readonly ProviderDescriptor[];
}

export interface NarrationResolutionFallback {
  kind: "engine" | "voice";
  requested: string;
  resolved: string;
  resolvedLabel: string;
}

export interface ResolvedNarrationSettings {
  providerId: string;
  modelId: string;
  voiceId: string;
  speed: number;
  expressiveness: number | null;
  supportsExpressiveness: boolean;
  engineSource: "override" | "global" | "fallback";
  voiceSource: "override" | "global" | "fallback";
  fallback: NarrationResolutionFallback | null;
}

/**
 * Resolves per-book Narration Settings against global defaults and available Speech Engines.
 * Stored overrides are never rewritten; runtime fallbacks are reported instead.
 */
export function resolveEffectiveNarrationSettings(
  input: ResolveNarrationSettingsInput,
): ResolvedNarrationSettings {
  const { override, global, providers } = input;
  const overrideEngine =
    override?.providerId && override.modelId
      ? { providerId: override.providerId, modelId: override.modelId }
      : null;
  const requestedEngine = overrideEngine ?? {
    providerId: global.providerId,
    modelId: global.modelId,
  };

  let selected: FoundEngine | null = null;
  let engineSource: ResolvedNarrationSettings["engineSource"] = overrideEngine
    ? "override"
    : "global";

  if (providers.length > 0) {
    if (overrideEngine) {
      selected = findAvailableEngine(providers, overrideEngine.providerId, overrideEngine.modelId);
      if (selected) {
        engineSource = "override";
      }
    }
    if (!selected) {
      selected = findAvailableEngine(providers, global.providerId, global.modelId);
      if (selected) {
        engineSource = "global";
      }
    }
    if (!selected) {
      selected = findFirstAvailableEngine(providers);
      if (selected) {
        engineSource = "fallback";
      }
    }
  }

  const providerId = selected?.provider.id ?? requestedEngine.providerId;
  const modelId = selected?.model.id ?? requestedEngine.modelId;
  const selectedProvider = selected?.provider;
  const selectedModel = selected?.model;
  const voices = selectedProvider ? getNarrationEngineVoices(selectedProvider, selectedModel) : [];

  let engineFallback: NarrationResolutionFallback | null = null;
  if (
    selected &&
    providers.length > 0 &&
    (providerId !== requestedEngine.providerId || modelId !== requestedEngine.modelId)
  ) {
    engineFallback = {
      kind: "engine",
      requested: makeNarrationEngineKey(requestedEngine.providerId, requestedEngine.modelId),
      resolved: makeNarrationEngineKey(providerId, modelId),
      resolvedLabel: formatNarrationEngineLabel(selected.provider, selected.model),
    };
  }

  const requestedVoiceId = override?.voiceId ?? global.voiceId;
  let voiceId = requestedVoiceId;
  let voiceSource: ResolvedNarrationSettings["voiceSource"] = override?.voiceId
    ? "override"
    : "global";
  let voiceFallback: NarrationResolutionFallback | null = null;

  if (voices.length > 0) {
    const overrideVoice = override?.voiceId
      ? voices.find((voice) => voice.id === override.voiceId)
      : undefined;
    const globalVoice = voices.find((voice) => voice.id === global.voiceId);
    const selectedVoice = overrideVoice ?? globalVoice ?? voices[0];
    if (selectedVoice) {
      if (overrideVoice) {
        voiceSource = "override";
      } else if (globalVoice) {
        voiceSource = "global";
      } else {
        voiceSource = "fallback";
      }
      voiceId = selectedVoice.id;
      if (selectedVoice.id !== requestedVoiceId) {
        voiceFallback = {
          kind: "voice",
          requested: requestedVoiceId,
          resolved: selectedVoice.id,
          resolvedLabel: selectedVoice.name,
        };
      }
    }
  }

  const providersById = new Map(providers.map((provider) => [provider.id, provider]));
  const effectiveProvider = selectedProvider ?? providersById.get(providerId) ?? null;
  const effectiveModel =
    selectedModel ?? effectiveProvider?.models.find((model) => model.id === modelId) ?? null;
  const supportsExpressiveness =
    effectiveProvider !== null
      ? narrationEngineSupportsExpressiveness(effectiveProvider, effectiveModel)
      : providers.length === 0;
  const speed = override?.speed ?? global.speed;
  const requestedExpressiveness = override?.expressiveness ?? global.expressiveness;

  return {
    providerId,
    modelId,
    voiceId,
    speed,
    expressiveness: supportsExpressiveness ? requestedExpressiveness : null,
    supportsExpressiveness,
    engineSource,
    voiceSource,
    fallback: engineFallback ?? voiceFallback,
  };
}
