import { z } from "zod";
import { DictationErrorCodeSchema, TextInjectionFailureReasonSchema } from "./dictation.js";

export const DICTATION_PROTOCOL_VERSION = 1 as const;

export const DictationHelperAssetStatusSchema = z.enum([
  "installed",
  "supported",
  "downloading",
  "unsupported",
  "n/a",
]);
export type DictationHelperAssetStatus = z.infer<typeof DictationHelperAssetStatusSchema>;

export const DictationHelperAuthorizationStatusSchema = z.enum([
  "granted",
  "denied",
  "prompt",
  "restricted",
]);
export type DictationHelperAuthorizationStatus = z.infer<
  typeof DictationHelperAuthorizationStatusSchema
>;

export const DictationHelperCapabilityReasonSchema = z.enum([
  "unsupported-os",
  "locale-unsupported",
  "assets-missing",
  "assets-downloading",
]);
export type DictationHelperCapabilityReason = z.infer<typeof DictationHelperCapabilityReasonSchema>;

const protocolVersion = z.literal(DICTATION_PROTOCOL_VERSION);
const sessionId = z.string().min(1);

export const DictationHelperStartCommandSchema = z.object({
  type: z.literal("start"),
  protocolVersion,
  sessionId,
  locale: z.string().min(1),
});

export const DictationHelperStopCommandSchema = z.object({
  type: z.literal("stop"),
  protocolVersion,
  sessionId,
});

export const DictationHelperCancelCommandSchema = z.object({
  type: z.literal("cancel"),
  protocolVersion,
  sessionId,
});

export const DictationHelperInjectCommandSchema = z.object({
  type: z.literal("inject"),
  protocolVersion,
  text: z.string().min(1),
});

export const DictationHelperCommandSchema = z.discriminatedUnion("type", [
  DictationHelperStartCommandSchema,
  DictationHelperStopCommandSchema,
  DictationHelperCancelCommandSchema,
  DictationHelperInjectCommandSchema,
]);
export type DictationHelperCommand = z.infer<typeof DictationHelperCommandSchema>;

export const DictationHelperSupportedLanguageSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  onDevice: z.boolean(),
  assetStatus: DictationHelperAssetStatusSchema,
});
export type DictationHelperSupportedLanguage = z.infer<
  typeof DictationHelperSupportedLanguageSchema
>;

export const DictationHelperCapabilitiesEventSchema = z.object({
  type: z.literal("capabilities"),
  protocolVersion,
  requestedLocale: z.string().min(1),
  locale: z.string().min(1).nullable(),
  engine: z.literal("apple-speech"),
  api: z.enum(["speech-analyzer", "sf-speech"]),
  engineAvailable: z.boolean(),
  localeSupported: z.boolean(),
  localeInstalled: z.boolean(),
  assetStatus: DictationHelperAssetStatusSchema,
  microphoneStatus: DictationHelperAuthorizationStatusSchema,
  speechRecognitionStatus: DictationHelperAuthorizationStatusSchema,
  maxReservedLocales: z.number().int().nonnegative(),
  reason: DictationHelperCapabilityReasonSchema.nullable().default(null),
  supportedLanguages: z.array(DictationHelperSupportedLanguageSchema).default([]),
});
export type DictationHelperCapabilitiesEvent = z.infer<
  typeof DictationHelperCapabilitiesEventSchema
>;

export const DictationHelperReadyEventSchema = z.object({
  type: z.literal("ready"),
  protocolVersion,
  sessionId,
  engine: z.literal("apple-speech"),
  api: z.enum(["speech-analyzer", "sf-speech"]),
  locale: z.string().min(1),
});

export const DictationHelperPartialEventSchema = z.object({
  type: z.literal("partial"),
  protocolVersion,
  sessionId,
  text: z.string(),
});

export const DictationHelperFinalEventSchema = z.object({
  type: z.literal("final"),
  protocolVersion,
  sessionId,
  text: z.string(),
  emptyReason: z.enum(["no-speech", "canceled"]).optional(),
});

export const DictationHelperErrorEventSchema = z.object({
  type: z.literal("error"),
  protocolVersion,
  sessionId,
  code: DictationErrorCodeSchema,
});

export const DictationHelperSessionEventSchema = z.discriminatedUnion("type", [
  DictationHelperReadyEventSchema,
  DictationHelperPartialEventSchema,
  DictationHelperFinalEventSchema,
  DictationHelperErrorEventSchema,
]);
export type DictationHelperSessionEvent = z.infer<typeof DictationHelperSessionEventSchema>;

export const DictationHelperPrepareProgressEventSchema = z.object({
  type: z.literal("progress"),
  protocolVersion,
  locale: z.string().min(1),
  progress: z.number().int().min(0).max(100),
});
export type DictationHelperPrepareProgressEvent = z.infer<
  typeof DictationHelperPrepareProgressEventSchema
>;

export const DictationHelperPrepareInstalledEventSchema = z.object({
  type: z.literal("installed"),
  protocolVersion,
  locale: z.string().min(1),
});
export type DictationHelperPrepareInstalledEvent = z.infer<
  typeof DictationHelperPrepareInstalledEventSchema
>;

export const DictationHelperPrepareErrorEventSchema = z.object({
  type: z.literal("error"),
  protocolVersion,
  locale: z.string().min(1),
  code: DictationErrorCodeSchema,
});
export type DictationHelperPrepareErrorEvent = z.infer<
  typeof DictationHelperPrepareErrorEventSchema
>;

export const DictationHelperPrepareEventSchema = z.discriminatedUnion("type", [
  DictationHelperPrepareProgressEventSchema,
  DictationHelperPrepareInstalledEventSchema,
  DictationHelperPrepareErrorEventSchema,
]);
export type DictationHelperPrepareEvent = z.infer<typeof DictationHelperPrepareEventSchema>;

export const DictationHelperSpeechAuthorizationResultSchema = z.object({
  type: z.literal("result"),
  protocolVersion,
  status: z.enum(["granted", "denied"]),
});
export type DictationHelperSpeechAuthorizationResult = z.infer<
  typeof DictationHelperSpeechAuthorizationResultSchema
>;

export const DictationHelperInjectResultSchema = z.discriminatedUnion("status", [
  z.object({
    type: z.literal("result"),
    protocolVersion,
    status: z.literal("injected"),
  }),
  z.object({
    type: z.literal("result"),
    protocolVersion,
    status: z.literal("failed"),
    reason: TextInjectionFailureReasonSchema,
  }),
]);
export type DictationHelperInjectResult = z.infer<typeof DictationHelperInjectResultSchema>;
