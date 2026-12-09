import { z } from "zod";
import { ModelLifecycleStateSchema, ProviderKindSchema } from "./providers.js";

export const ActiveSlotStatusSchema = z.object({
  provider_id: z.string().nullable(),
  model_id: z.string().nullable(),
  state: ModelLifecycleStateSchema,
  error_message: z.string().nullable(),
});
export type ActiveSlotStatus = z.infer<typeof ActiveSlotStatusSchema>;

export const PlaybackStatusSchema = z.enum([
  "idle",
  "speaking",
  "paused",
  "cancelled",
  "completed",
  "error",
]);
export type PlaybackStatus = z.infer<typeof PlaybackStatusSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  version: z.string(),
  pid: z.number().int().positive(),
  mock_mode: z.boolean(),
  active_stt: ActiveSlotStatusSchema,
  active_tts: ActiveSlotStatusSchema,
  playback_state: PlaybackStatusSchema,
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const LoadModelRequestSchema = z.object({
  kind: ProviderKindSchema,
  provider_id: z.string().min(1),
  model_id: z.string().min(1),
  config: z.record(z.unknown()).default({}),
});
export type LoadModelRequest = z.infer<typeof LoadModelRequestSchema>;

export const UnloadModelRequestSchema = z.object({
  kind: ProviderKindSchema,
});
export type UnloadModelRequest = z.infer<typeof UnloadModelRequestSchema>;

export const ModelStateResponseSchema = z.object({
  kind: ProviderKindSchema,
  provider_id: z.string().nullable(),
  model_id: z.string().nullable(),
  state: ModelLifecycleStateSchema,
  error_message: z.string().nullable(),
});
export type ModelStateResponse = z.infer<typeof ModelStateResponseSchema>;

export const STTTranscribeRequestSchema = z.object({
  audio_base64: z.string().min(1),
  sample_rate: z.number().int().positive().default(16000),
  language: z.string().min(1).default("auto"),
  options: z.record(z.unknown()).default({}),
});
export type STTTranscribeRequest = z.infer<typeof STTTranscribeRequestSchema>;

export const STTTranscribeResponseSchema = z.object({
  text: z.string(),
  language: z.string(),
  duration_ms: z.number().nonnegative(),
  provider_id: z.string(),
  model_id: z.string(),
});
export type STTTranscribeResponse = z.infer<typeof STTTranscribeResponseSchema>;

export const TTSSpeakRequestSchema = z.object({
  text: z.string().trim().min(1, "Text to speak cannot be empty"),
  voice_id: z.string().min(1).optional(),
  speed: z.number().min(0.25).max(4.0).optional(),
  pitch: z.number().min(0.5).max(2.0).optional(),
  volume: z.number().min(0.0).max(1.5).optional(),
  sentence_pause_ms: z.number().int().min(0).max(5000).optional(),
  prefetch_sentences: z.number().int().min(0).max(10).optional(),
  options: z.record(z.unknown()).optional(),
});
export type TTSSpeakRequest = z.infer<typeof TTSSpeakRequestSchema>;

export const TTSSpeakResponseSchema = z.object({
  session_id: z.string().min(1),
  sentence_count: z.number().int().nonnegative(),
  status: z.enum(["queued", "started"]),
});
export type TTSSpeakResponse = z.infer<typeof TTSSpeakResponseSchema>;

export const TTSControlActionSchema = z.enum([
  "pause",
  "resume",
  "cancel",
  "skip_next",
  "seek_sentence",
]);
export type TTSControlAction = z.infer<typeof TTSControlActionSchema>;

export const TTSControlRequestSchema = z.object({
  session_id: z.string().min(1).optional(),
  action: TTSControlActionSchema,
  sentence_index: z.number().int().nonnegative().optional(),
});
export type TTSControlRequest = z.infer<typeof TTSControlRequestSchema>;

export const TTSControlResponseSchema = z.object({
  session_id: z.string().nullable(),
  status: PlaybackStatusSchema,
  sentence_index: z.number().int().nonnegative(),
});
export type TTSControlResponse = z.infer<typeof TTSControlResponseSchema>;

export const TTSStreamEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("started"),
    session_id: z.string(),
    total_sentences: z.number().int().nonnegative(),
    timestamp_ms: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("sentence"),
    session_id: z.string(),
    sentence_index: z.number().int().nonnegative(),
    total_sentences: z.number().int().positive(),
    text: z.string(),
    audio_base64: z.string().nullish(),
    sample_rate: z.number().int().positive().nullish(),
    timestamp_ms: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("word"),
    session_id: z.string(),
    sentence_index: z.number().int().nonnegative(),
    word_index: z.number().int().nonnegative(),
    word: z.string(),
    char_start: z.number().int().nonnegative(),
    char_end: z.number().int().nonnegative(),
    timestamp_ms: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("paused"),
    session_id: z.string(),
    sentence_index: z.number().int().nonnegative(),
    timestamp_ms: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("resumed"),
    session_id: z.string(),
    sentence_index: z.number().int().nonnegative(),
    timestamp_ms: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("completed"),
    session_id: z.string(),
    total_sentences: z.number().int().nonnegative(),
    timestamp_ms: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("cancelled"),
    session_id: z.string(),
    sentence_index: z.number().int().nonnegative(),
    timestamp_ms: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("error"),
    session_id: z.string(),
    message: z.string(),
    recoverable: z.boolean(),
    timestamp_ms: z.number().int().nonnegative(),
  }),
]);
export type TTSStreamEvent = z.infer<typeof TTSStreamEventSchema>;
