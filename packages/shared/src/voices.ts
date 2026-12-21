import { z } from "zod";

export const OrbPaletteSchema = z.enum(["sage", "slate", "terra", "plum", "eucalyptus"]);
export type OrbPalette = z.infer<typeof OrbPaletteSchema>;
export const ORB_PALETTES = OrbPaletteSchema.options;

export const CustomVoiceSourceSchema = z.enum(["designed", "cloned"]);
export type CustomVoiceSource = z.infer<typeof CustomVoiceSourceSchema>;

export const CUSTOM_VOICE_DESIGN_PROVIDER_ID = "qwen3-tts-voice-design";
export const CUSTOM_VOICE_DESIGN_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit";
export const CUSTOM_VOICE_BASE_PROVIDER_ID = "qwen3-tts-base";
export const CUSTOM_VOICE_BASE_1_7B_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit";
export const CUSTOM_VOICE_BASE_0_6B_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit";
export const CUSTOM_VOICE_PLAYBACK_ENGINE = "qwen3-tts-base";

export const CUSTOM_VOICE_ARCHIVE_FORMAT_VERSION = 1;
export const CUSTOM_VOICE_ARCHIVE_METADATA_FILE_NAME = "voice.json";
export const CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME = "reference.wav";
export const CUSTOM_VOICE_EXPORT_FAILED_MESSAGE = "Couldn't export this Custom Voice. Try again.";
export const CUSTOM_VOICE_IMPORT_FAILED_MESSAGE = "Couldn't import Custom Voices. Try again.";

export const CustomVoiceProvenanceSchema = z
  .object({
    providerId: z.string().trim().min(1),
    modelId: z.string().trim().min(1),
  })
  .strict();
export type CustomVoiceProvenance = z.infer<typeof CustomVoiceProvenanceSchema>;

export const VOICE_DESIGN_PROVENANCE: CustomVoiceProvenance = {
  providerId: CUSTOM_VOICE_DESIGN_PROVIDER_ID,
  modelId: CUSTOM_VOICE_DESIGN_MODEL_ID,
};

export const CustomVoiceIdSchema = z
  .string()
  .min(1)
  .refine(
    (id) =>
      id !== "." &&
      !id.includes("\0") &&
      !id.includes("/") &&
      !id.includes("\\") &&
      !id.includes(".."),
    "Invalid custom voice ID",
  );

export const CustomVoiceNameSchema = z.string().trim().min(1);
export const CustomVoiceLanguageSchema = z.string().trim().min(1);
export const CustomVoiceTimestampSchema = z.string().datetime({ offset: true });
export const CustomVoiceDurationSchema = z.number().finite().positive();

export const OptionalNormalizedTextSchema = z.preprocess((value) => {
  if (value === null || value === undefined) {
    return undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return value;
}, z.string().min(1).optional());

const NullablePatchTextSchema = z.preprocess((value) => {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return value;
}, z.string().min(1).nullable().optional());

export const WavBytesSchema = z
  .custom<Uint8Array>(
    (value) =>
      value instanceof Uint8Array ||
      (ArrayBuffer.isView(value) &&
        Object.prototype.toString.call(value) === "[object Uint8Array]"),
    { message: "wavBytes must be a Uint8Array" },
  )
  .transform((value: Uint8Array) => {
    if (value instanceof Uint8Array) {
      return value;
    }
    const view = value as ArrayBufferView;
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  });

const CustomVoiceWireSchema = z.object({
  id: CustomVoiceIdSchema,
  name: CustomVoiceNameSchema,
  language: CustomVoiceLanguageSchema,
  source: CustomVoiceSourceSchema,
  description: OptionalNormalizedTextSchema,
  refText: OptionalNormalizedTextSchema,
  orbPalette: OrbPaletteSchema,
  orbSeed: z.number().finite().min(1.0).max(12.0),
  durationSec: CustomVoiceDurationSchema,
  createdAt: CustomVoiceTimestampSchema,
  updatedAt: CustomVoiceTimestampSchema,
  createdWith: CustomVoiceProvenanceSchema.nullable().optional(),
  playbackEngine: z.literal(CUSTOM_VOICE_PLAYBACK_ENGINE).optional(),
});

export const CustomVoiceSchema = CustomVoiceWireSchema.transform((voice) => ({
  ...voice,
  createdWith: voice.createdWith ?? (voice.source === "designed" ? VOICE_DESIGN_PROVENANCE : null),
  playbackEngine: voice.playbackEngine ?? CUSTOM_VOICE_PLAYBACK_ENGINE,
}));
export type CustomVoice = z.infer<typeof CustomVoiceSchema>;

export const CreateCustomVoiceRequestSchema = z
  .object({
    name: CustomVoiceNameSchema,
    language: CustomVoiceLanguageSchema,
    source: CustomVoiceSourceSchema,
    description: OptionalNormalizedTextSchema,
    refText: OptionalNormalizedTextSchema,
    orbPalette: OrbPaletteSchema.optional(),
    wavBytes: WavBytesSchema,
  })
  .strict();
export type CreateCustomVoiceRequest = z.infer<typeof CreateCustomVoiceRequestSchema>;

export const UpdateCustomVoiceRequestSchema = z.object({
  id: CustomVoiceIdSchema,
  name: CustomVoiceNameSchema.optional(),
  language: CustomVoiceLanguageSchema.optional(),
  description: NullablePatchTextSchema,
  refText: NullablePatchTextSchema,
  orbPalette: OrbPaletteSchema.optional(),
  orbSeed: z.number().min(1.0).max(12.0).optional(),
});
export type UpdateCustomVoiceRequest = z.infer<typeof UpdateCustomVoiceRequestSchema>;

export const CustomVoiceArchiveMetadataSchema = CustomVoiceWireSchema.extend({
  formatVersion: z.literal(CUSTOM_VOICE_ARCHIVE_FORMAT_VERSION),
  createdWith: CustomVoiceProvenanceSchema.nullable(),
  playbackEngine: z.literal(CUSTOM_VOICE_PLAYBACK_ENGINE),
}).strict();
export type CustomVoiceArchiveMetadata = z.infer<typeof CustomVoiceArchiveMetadataSchema>;

export const CustomVoiceExportResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("exported") }).strict(),
  z.object({ status: z.literal("cancelled") }).strict(),
  z.object({ status: z.literal("error"), message: z.string().min(1) }).strict(),
]);
export type CustomVoiceExportResult = z.infer<typeof CustomVoiceExportResultSchema>;

export const CustomVoiceImportOutcomeSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("imported"),
      fileName: z.string().min(1),
      voiceId: CustomVoiceIdSchema,
      voiceName: z.string().trim().min(1),
    })
    .strict(),
  z
    .object({
      status: z.literal("imported-copy"),
      fileName: z.string().min(1),
      voiceId: CustomVoiceIdSchema,
      voiceName: z.string().trim().min(1),
    })
    .strict(),
  z
    .object({
      status: z.literal("skipped-identical"),
      fileName: z.string().min(1),
      voiceName: z.string().trim().min(1),
    })
    .strict(),
  z
    .object({
      status: z.literal("rejected"),
      fileName: z.string().min(1),
      message: z.string().min(1),
    })
    .strict(),
]);
export type CustomVoiceImportOutcome = z.infer<typeof CustomVoiceImportOutcomeSchema>;

export const CustomVoiceImportResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("cancelled") }).strict(),
  z
    .object({
      status: z.literal("completed"),
      outcomes: z.array(CustomVoiceImportOutcomeSchema),
    })
    .strict(),
  z.object({ status: z.literal("error"), message: z.string().min(1) }).strict(),
]);
export type CustomVoiceImportResult = z.infer<typeof CustomVoiceImportResultSchema>;

/** True when an import completed with at least one newly stored Custom Voice. */
export function customVoiceImportApplied(result: CustomVoiceImportResult): boolean {
  return (
    result.status === "completed" &&
    result.outcomes.some(
      (outcome) => outcome.status === "imported" || outcome.status === "imported-copy",
    )
  );
}

export const VoiceDesignPreviewRequestSchema = z.object({
  text: z.string().trim().min(1, "Preview text cannot be empty"),
  instruct: z.string().trim().min(1, "Voice description cannot be empty"),
  language: z
    .string()
    .regex(/^[a-z]{2}$/, "language must be an ISO 639-1 code")
    .optional(),
  expressiveness: z.number().min(0.0).max(1.0).optional(),
});
export type VoiceDesignPreviewRequest = z.infer<typeof VoiceDesignPreviewRequestSchema>;

export const VoiceDesignPreviewResponseSchema = z.object({
  audio_base64: z.string().min(1),
  sample_rate: z.number().int().positive(),
  channels: z.literal(1),
  duration_sec: z.number().nonnegative(),
});
export type VoiceDesignPreviewResponse = z.infer<typeof VoiceDesignPreviewResponseSchema>;

/**
 * Deterministically maps a Custom Voice id or name to an orb palette and seed in [1.0, 12.0].
 */
export function pickOrbPaletteAndSeed(idOrName: string): {
  orbPalette: OrbPalette;
  orbSeed: number;
} {
  const input = idOrName.trim() || "voice";
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  const orbPalette = ORB_PALETTES[unsigned % ORB_PALETTES.length] ?? "sage";

  let seedHash = unsigned ^ 0x9e3779b9;
  seedHash = Math.imul(seedHash ^ (seedHash >>> 16), 0x85ebca6b);
  seedHash = Math.imul(seedHash ^ (seedHash >>> 13), 0xc2b2ae35);
  const seedNorm = ((seedHash >>> 0) % 11001) / 1000;
  const orbSeed = Number((1.0 + seedNorm).toFixed(3));
  return { orbPalette, orbSeed };
}
