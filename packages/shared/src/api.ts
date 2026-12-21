import { z } from "zod";
import { PronunciationDraftSchema } from "./pronunciation.js";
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
  voice_design_model_installed: z.boolean().optional(),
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

export const CancelModelDownloadRequestSchema = z.object({
  provider_id: z.string().min(1),
  model_id: z.string().min(1),
});
export type CancelModelDownloadRequest = z.infer<typeof CancelModelDownloadRequestSchema>;

export const CancelModelDownloadResponseSchema = z.object({
  provider_id: z.string().min(1),
  model_id: z.string().min(1),
  cancelled: z.boolean(),
});
export type CancelModelDownloadResponse = z.infer<typeof CancelModelDownloadResponseSchema>;

export const DeleteModelCacheRequestSchema = z.object({
  provider_id: z.string().min(1),
  model_id: z.string().min(1),
});
export type DeleteModelCacheRequest = z.infer<typeof DeleteModelCacheRequestSchema>;

export const DeleteModelCacheResponseSchema = z.object({
  provider_id: z.string().min(1),
  model_id: z.string().min(1),
  deleted: z.boolean(),
  freed_bytes: z.number().int().nonnegative(),
});
export type DeleteModelCacheResponse = z.infer<typeof DeleteModelCacheResponseSchema>;

export const ModelStateEventSchema = z.object({
  type: z.literal("model_state"),
  kind: ProviderKindSchema,
  provider_id: z.string().nullable(),
  model_id: z.string().nullable(),
  state: ModelLifecycleStateSchema,
  error_message: z.string().nullable().default(null),
});
export type ModelStateEvent = z.infer<typeof ModelStateEventSchema>;

export const ModelDownloadProgressEventSchema = z.object({
  type: z.literal("model_download_progress"),
  provider_id: z.string().min(1),
  model_id: z.string().min(1),
  downloaded_bytes: z.number().int().nonnegative(),
  total_bytes: z.number().int().nonnegative().nullable(),
  percent: z.number().min(0).max(100),
  state: ModelLifecycleStateSchema,
});
export type ModelDownloadProgressEvent = z.infer<typeof ModelDownloadProgressEventSchema>;

export const ModelEventSchema = z.discriminatedUnion("type", [
  ModelStateEventSchema,
  ModelDownloadProgressEventSchema,
]);
export type ModelEvent = z.infer<typeof ModelEventSchema>;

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

export const TTSPolicySchema = z.enum(["interrupt", "append"]);
export type TTSPolicy = z.infer<typeof TTSPolicySchema>;

export const TTSSpeakRequestSchema = z
  .object({
    text: z.string().trim().min(1, "Text to speak cannot be empty"),
    display_text: z.string().trim().min(1).optional(),
    pronunciation_overlay: PronunciationDraftSchema.optional(),
    preview_book_id: z.string().trim().min(1).max(256).optional(),
    voice_id: z.string().min(1).optional(),
    speed: z.number().min(0.25).max(4.0).optional(),
    pitch: z.number().min(0.5).max(2.0).optional(),
    volume: z.number().min(0.0).max(1.5).optional(),
    sentence_pause_ms: z.number().int().min(0).max(5000).optional(),
    policy: TTSPolicySchema.optional(),
    session_id: z.string().min(1).optional(),
    language: z
      .string()
      .regex(/^[a-z]{2}$/, "language must be an ISO 639-1 code")
      .optional(),
    instruct: z.string().min(1).optional(),
    options: z.record(z.unknown()).optional(),
  })
  .refine((value) => value.policy !== "append" || value.session_id !== undefined, {
    message: "session_id is required when policy is append",
    path: ["session_id"],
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

export const TTSControlRequestSchema = z
  .object({
    session_id: z.string().min(1).optional(),
    action: TTSControlActionSchema,
    sentence_index: z.number().int().nonnegative().optional(),
  })
  .refine((value) => value.action !== "seek_sentence" || value.sentence_index !== undefined, {
    message: "sentence_index is required for seek_sentence",
    path: ["sentence_index"],
  });
export type TTSControlRequest = z.infer<typeof TTSControlRequestSchema>;

export const TTSControlResponseSchema = z.object({
  session_id: z.string().nullable(),
  status: PlaybackStatusSchema,
  sentence_index: z.number().int().nonnegative(),
});
export type TTSControlResponse = z.infer<typeof TTSControlResponseSchema>;

export const ReadAloudCommandSchema = z.enum([
  "toggle_play_pause",
  "stop",
  "previous_sentence",
  "next_sentence",
  "previous_paragraph",
  "next_paragraph",
]);
export type ReadAloudCommand = z.infer<typeof ReadAloudCommandSchema>;

export const ReadAloudCommandMessageSchema = z.object({
  command: ReadAloudCommandSchema,
  expectedSessionId: z.string().min(1),
});
export type ReadAloudCommandMessage = z.infer<typeof ReadAloudCommandMessageSchema>;

export const ReadAloudStopRequestSchema = z
  .object({
    expectedSessionId: z.string().trim().min(1).optional(),
  })
  .strict();
export type ReadAloudStopRequest = z.infer<typeof ReadAloudStopRequestSchema>;

export const TTSStreamAckSchema = z.object({
  type: z.literal("ack"),
  session_id: z.string().min(1),
  sentence_index: z.number().int().nonnegative(),
});
export type TTSStreamAck = z.infer<typeof TTSStreamAckSchema>;

export const TTSPlaybackProgressSchema = z.object({
  session_id: z.string().min(1),
  sentence_index: z.number().int().nonnegative(),
  text: z.string(),
  total_sentences: z.number().int().nonnegative(),
});
export type TTSPlaybackProgress = z.infer<typeof TTSPlaybackProgressSchema>;

export const TTSPlaybackConfigSchema = z.object({
  speed: z.number().min(0.25).max(4.0),
  volume: z.number().min(0).max(1.5),
  nativeSpeed: z.boolean(),
  ownerBookId: z.string().min(1).nullable(),
});
export type TTSPlaybackConfig = z.infer<typeof TTSPlaybackConfigSchema>;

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
    spoken_text: z.string().optional(),
    sample_rate: z.number().int().positive(),
    channels: z.literal(1),
    sample_format: z.literal("f32le"),
    byte_length: z.number().int().nonnegative(),
    timestamp_ms: z.number().int().nonnegative(),
    chunk_index: z.number().int().nonnegative().optional(),
    is_final_chunk: z.boolean().optional(),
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
