import { z } from "zod";

export const ProviderKindSchema = z.enum(["stt", "tts"]);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;

export const ModelLifecycleStateSchema = z.enum([
  "unloaded",
  "downloading",
  "loading",
  "ready",
  "error",
]);
export type ModelLifecycleState = z.infer<typeof ModelLifecycleStateSchema>;

export const JsonSchemaPropertySchema = z.object({
  type: z.enum(["string", "number", "integer", "boolean"]),
  title: z.string(),
  description: z.string().nullish(),
  default: z.union([z.string(), z.number(), z.boolean()]).nullish(),
  enum: z.array(z.union([z.string(), z.number()])).nullish(),
  minimum: z.number().nullish(),
  maximum: z.number().nullish(),
  step: z.number().nullish(),
});
export type JsonSchemaProperty = z.infer<typeof JsonSchemaPropertySchema>;

export const ConfigJsonSchema = z.object({
  type: z.literal("object"),
  properties: z.record(JsonSchemaPropertySchema),
  required: z.array(z.string()).default([]),
  additionalProperties: z.boolean().default(false),
});
export type ConfigJsonSchemaType = z.infer<typeof ConfigJsonSchema>;

export const VoiceDescriptorSchema = z.object({
  id: z.string(),
  name: z.string(),
  language: z.string(),
  gender: z.enum(["female", "male", "neutral"]).nullish(),
});
export type VoiceDescriptor = z.infer<typeof VoiceDescriptorSchema>;

export const HardwareCompatibilitySchema = z.object({
  cpu: z.boolean(),
  cuda: z.boolean(),
  mps: z.boolean(),
  estimated_ram_mb: z.number().int().nonnegative(),
  compatible: z.boolean(),
  reason: z.string().nullable().default(null),
});
export type HardwareCompatibility = z.infer<typeof HardwareCompatibilitySchema>;

export const ProviderCapabilitiesSchema = z.object({
  streaming_input: z.boolean(),
  streaming_output: z.boolean(),
  native_speed: z.boolean(),
  voice_cloning: z.boolean(),
  offline: z.boolean(),
  native_pitch: z.boolean().default(false),
  expressiveness: z.boolean().default(false),
});
export type ProviderCapabilities = z.infer<typeof ProviderCapabilitiesSchema>;

export const ModelDescriptorSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider_id: z.string(),
  kind: ProviderKindSchema,
  installed: z.boolean(),
  size_bytes: z.number().int().nonnegative().nullable().default(null),
  state: ModelLifecycleStateSchema,
  supported_languages: z.array(z.string()),
  voices: z.array(VoiceDescriptorSchema).default([]),
  hardware: HardwareCompatibilitySchema,
  settings_schema: ConfigJsonSchema,
});
export type ModelDescriptor = z.infer<typeof ModelDescriptorSchema>;

export const ProviderDescriptorSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: ProviderKindSchema,
  version: z.string(),
  description: z.string(),
  capabilities: ProviderCapabilitiesSchema,
  supported_languages: z.array(z.string()),
  voices: z.array(VoiceDescriptorSchema).default([]),
  settings_schema: ConfigJsonSchema,
  models: z.array(ModelDescriptorSchema),
  active_model_id: z.string().nullable(),
  state: ModelLifecycleStateSchema,
  error_message: z.string().nullable(),
});
export type ProviderDescriptor = z.infer<typeof ProviderDescriptorSchema>;

export const ProvidersResponseSchema = z.object({
  stt: z.array(ProviderDescriptorSchema),
  tts: z.array(ProviderDescriptorSchema),
});
export type ProvidersResponse = z.infer<typeof ProvidersResponseSchema>;
