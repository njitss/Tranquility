import {
  CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
  CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  CUSTOM_VOICE_DESIGN_PROVIDER_ID,
  type CustomVoiceProvenance,
  type ProviderDescriptor,
} from "@tranquility/shared";

/**
 * Returns the Saved Voices provenance label for a Custom Voice's creation Model.
 */
export function formatCustomVoiceProvenance(createdWith: CustomVoiceProvenance | null): string {
  if (!createdWith) {
    return "Created without a Base Model";
  }
  if (createdWith.providerId === CUSTOM_VOICE_DESIGN_PROVIDER_ID) {
    return "Created with Qwen3-TTS Voice Design";
  }
  if (createdWith.providerId === CUSTOM_VOICE_BASE_PROVIDER_ID) {
    if (createdWith.modelId === CUSTOM_VOICE_BASE_1_7B_MODEL_ID) {
      return "Created with Qwen3-TTS 1.7B Base";
    }
    if (createdWith.modelId === CUSTOM_VOICE_BASE_0_6B_MODEL_ID) {
      return "Created with Qwen3-TTS 0.6B Base";
    }
  }
  return `Created with ${createdWith.modelId}`;
}

export interface CustomVoiceModelAvailability {
  providers: readonly ProviderDescriptor[];
  voiceDesignModelInstalled?: boolean;
  mockMode?: boolean;
}

/**
 * Returns whether the creation Model linked to a Custom Voice is installed locally.
 * A Custom Voice without a creation Model has no linked Model to check.
 * Returns null when local Model availability is not yet known.
 */
export function isCustomVoiceModelInstalled(
  createdWith: CustomVoiceProvenance | null,
  availability: CustomVoiceModelAvailability | null,
): boolean | null {
  if (!createdWith) {
    return true;
  }
  if (!availability) {
    return null;
  }
  if (createdWith.providerId === CUSTOM_VOICE_DESIGN_PROVIDER_ID) {
    if (availability.mockMode === true) {
      return null;
    }
    return availability.voiceDesignModelInstalled ?? null;
  }
  const provider = availability.providers.find(
    (candidate) => candidate.id === createdWith.providerId,
  );
  const model = provider?.models.find((candidate) => candidate.id === createdWith.modelId);
  return model?.installed === true;
}
