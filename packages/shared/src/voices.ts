import { z } from "zod";

export const OrbPaletteSchema = z.enum(["sage", "slate", "terra", "plum", "eucalyptus"]);
export type OrbPalette = z.infer<typeof OrbPaletteSchema>;
export const ORB_PALETTES = OrbPaletteSchema.options;

export const CustomVoiceSourceSchema = z.enum(["designed", "cloned"]);
export type CustomVoiceSource = z.infer<typeof CustomVoiceSourceSchema>;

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

const OptionalNormalizedTextSchema = z.preprocess((value) => {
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

export const CustomVoiceSchema = z.object({
  id: CustomVoiceIdSchema,
  name: z.string().trim().min(1),
  language: z.string().trim().min(1),
  source: CustomVoiceSourceSchema,
  description: OptionalNormalizedTextSchema,
  refText: OptionalNormalizedTextSchema,
  orbPalette: OrbPaletteSchema,
  orbSeed: z.number().min(1.0).max(12.0),
  durationSec: z.number().positive(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type CustomVoice = z.infer<typeof CustomVoiceSchema>;

export const CreateCustomVoiceRequestSchema = z.object({
  name: z.string().trim().min(1),
  language: z.string().trim().min(1),
  source: CustomVoiceSourceSchema,
  description: OptionalNormalizedTextSchema,
  refText: OptionalNormalizedTextSchema,
  orbPalette: OrbPaletteSchema.optional(),
  wavBytes: WavBytesSchema,
});
export type CreateCustomVoiceRequest = z.infer<typeof CreateCustomVoiceRequestSchema>;

export const UpdateCustomVoiceRequestSchema = z.object({
  id: CustomVoiceIdSchema,
  name: z.string().trim().min(1).optional(),
  language: z.string().trim().min(1).optional(),
  description: NullablePatchTextSchema,
  refText: NullablePatchTextSchema,
  orbPalette: OrbPaletteSchema.optional(),
  orbSeed: z.number().min(1.0).max(12.0).optional(),
});
export type UpdateCustomVoiceRequest = z.infer<typeof UpdateCustomVoiceRequestSchema>;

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
