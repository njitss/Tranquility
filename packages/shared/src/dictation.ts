import { z } from "zod";

// Dictation ships behind a Coming soon gate in v0.1; keep the implementation wired for later.
export const DICTATION_AVAILABLE = false;

export const DICTATION_ERROR_CLEAR_MS = 4000;
export const DICTATION_RECORDING_SUBTITLE = "Listening...";
export const DICTATION_TRANSCRIBING_SUBTITLE = "Transcribing...";

export const DICTATION_ERROR_CODES = [
  "locale-unsupported",
  "assets-missing",
  "assets-downloading",
  "microphone-permission-needed",
  "microphone-permission-denied",
  "speech-permission-needed",
  "speech-permission-denied",
  "no-speech",
  "canceled",
  "timeout",
  "recognition-failed",
  "helper-crash",
  "helper-crashed",
  "helper-unavailable",
  "audio-engine-failed",
  "bad-request",
  "unsupported-os",
  "not-darwin",
] as const;

export const DictationErrorCodeSchema = z.enum(DICTATION_ERROR_CODES);
export type DictationErrorCode = z.infer<typeof DictationErrorCodeSchema>;

export function isDictationErrorCode(value: unknown): value is DictationErrorCode {
  return typeof value === "string" && (DICTATION_ERROR_CODES as readonly string[]).includes(value);
}

export function dictationErrorCodeFrom(error: unknown): DictationErrorCode {
  if (error instanceof DictationEngineError) {
    return error.code;
  }
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (isDictationErrorCode(code)) {
      return code;
    }
    if (code === "cancelled") {
      return "canceled";
    }
  }
  return "recognition-failed";
}

export class DictationEngineError extends Error {
  public readonly code: DictationErrorCode;

  constructor(code: DictationErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message ?? code, options);
    this.name = "DictationEngineError";
    this.code = code;
  }
}

const DICTATION_ERROR_COPY: Record<DictationErrorCode, string> = {
  "locale-unsupported": "On-device Dictation isn’t available for this language on this Mac.",
  "assets-missing": "On-device speech isn’t installed yet. Check Dictation settings.",
  "assets-downloading": "On-device speech is still downloading.",
  "microphone-permission-needed": "Microphone access is off. Check Dictation permissions.",
  "microphone-permission-denied": "Microphone access is off. Check Dictation permissions.",
  "speech-permission-needed": "Speech Recognition access is off. Check Dictation permissions.",
  "speech-permission-denied": "Speech Recognition access is off. Check Dictation permissions.",
  "no-speech": "Couldn’t transcribe that dictation. Try again.",
  canceled: "Couldn’t transcribe that dictation. Try again.",
  timeout: "Dictation timed out. Try again.",
  "recognition-failed": "Couldn’t transcribe that dictation. Try again.",
  "helper-crash": "Dictation is unavailable right now. Try again.",
  "helper-crashed": "Dictation is unavailable right now. Try again.",
  "helper-unavailable": "Dictation is unavailable right now. Try again.",
  "audio-engine-failed": "Couldn’t start the microphone. Try again.",
  "bad-request": "Couldn’t transcribe that dictation. Try again.",
  "unsupported-os": "Dictation is unavailable right now. Try again.",
  "not-darwin": "Dictation is unavailable right now. Try again.",
};

export function dictationErrorCopy(code: string | null | undefined): string {
  if (code && isDictationErrorCode(code)) {
    return DICTATION_ERROR_COPY[code];
  }
  return DICTATION_ERROR_COPY["recognition-failed"];
}

export const TextInjectionFailureReasonSchema = z.enum([
  "permission-denied",
  "timeout",
  "pasteboard-error",
  "helper-unavailable",
  "helper-crash",
  "bad-request",
]);
export type TextInjectionFailureReason = z.infer<typeof TextInjectionFailureReasonSchema>;

export const TextInjectionResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("injected") }),
  z.object({ status: z.literal("failed"), reason: TextInjectionFailureReasonSchema }),
]);
export type TextInjectionResult = z.infer<typeof TextInjectionResultSchema>;

export function textInjectionFailureCopy(reason: TextInjectionFailureReason | string): string {
  return reason === "permission-denied"
    ? "Couldn’t paste the dictated text. Check Accessibility permissions."
    : "Couldn’t paste the dictated text.";
}

export const DictationEmptyReasonSchema = z.enum(["no-speech", "canceled"]);
export type DictationEmptyReason = z.infer<typeof DictationEmptyReasonSchema>;

export const DictationEngineSchema = z.enum(["apple-speech", "mock"]);
export type DictationEngineKind = z.infer<typeof DictationEngineSchema>;

export const DictationApiSchema = z.enum(["speech-analyzer", "sf-speech", "mock"]);
export type DictationApi = z.infer<typeof DictationApiSchema>;

export const DictationAvailabilitySchema = z.enum(["checking", "ready", "unavailable"]);
export type DictationAvailability = z.infer<typeof DictationAvailabilitySchema>;

export const DictationUnavailableReasonSchema = z.enum([
  "unsupported-os",
  "locale-unsupported",
  "assets-missing",
  "assets-downloading",
  "helper-unavailable",
  "helper-crashed",
  "not-darwin",
]);
export type DictationUnavailableReason = z.infer<typeof DictationUnavailableReasonSchema>;

export const DictationLanguageAssetStatusSchema = z.enum([
  "installed",
  "downloadable",
  "downloading",
  "unsupported",
  "unknown",
]);
export type DictationLanguageAssetStatus = z.infer<typeof DictationLanguageAssetStatusSchema>;

export const DictationSupportedLanguageSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  onDevice: z.boolean().default(true),
  assetStatus: DictationLanguageAssetStatusSchema.default("unknown"),
});
export type DictationSupportedLanguage = z.infer<typeof DictationSupportedLanguageSchema>;

export const DictationShortcutStatusSchema = z.enum(["registered", "unavailable"]);
export type DictationShortcutStatus = z.infer<typeof DictationShortcutStatusSchema>;

export const DictationShortcutUnavailableReasonSchema = z.enum([
  "conflict",
  "invalid-accelerator",
  "input-monitoring",
  "helper-unavailable",
  "unsupported-fn",
]);
export type DictationShortcutUnavailableReason = z.infer<
  typeof DictationShortcutUnavailableReasonSchema
>;

export const DictationShortcutStateSchema = z.object({
  status: DictationShortcutStatusSchema.default("unavailable"),
  accelerator: z.string().min(1).default("Alt+Space"),
  unavailableReason: DictationShortcutUnavailableReasonSchema.nullable().default(null),
});
export type DictationShortcutState = z.infer<typeof DictationShortcutStateSchema>;

export const DictationEngineStatusSchema = z.object({
  engine: DictationEngineSchema.default("mock"),
  api: DictationApiSchema.default("mock"),
  state: DictationAvailabilitySchema.default("checking"),
  reason: DictationUnavailableReasonSchema.nullable().default(null),
  requestedLanguage: z.string().min(1).default("auto"),
  resolvedLocale: z.string().nullable().default(null),
  supportedLanguages: z.array(DictationSupportedLanguageSchema).default([]),
});
export type DictationEngineStatus = z.infer<typeof DictationEngineStatusSchema>;

export const DictationStatusSchema = DictationEngineStatusSchema.extend({
  shortcut: DictationShortcutStateSchema.default({}),
  downloadProgress: z.number().min(0).max(100).nullable().default(null),
  downloadError: z.boolean().default(false),
});
export type DictationStatus = z.infer<typeof DictationStatusSchema>;

export const DEFAULT_DICTATION_ENGINE_STATUS: DictationEngineStatus =
  DictationEngineStatusSchema.parse({});
export const DEFAULT_DICTATION_STATUS: DictationStatus = DictationStatusSchema.parse({});

export const DictationEngineStartRequestSchema = z.object({
  sessionId: z.string().min(1),
  language: z.string().min(1).default("auto"),
});
export type DictationEngineStartRequest = z.infer<typeof DictationEngineStartRequestSchema>;

export const DictationStopResultSchema = z.object({
  text: z.string().default(""),
  emptyReason: DictationEmptyReasonSchema.optional(),
});
export type DictationStopResult = z.infer<typeof DictationStopResultSchema>;

export interface DictationPrepareRequest {
  language: string;
  onProgress?: (progress: number) => void;
}

export interface DictationEngine {
  getStatus(): Promise<DictationEngineStatus>;
  start(request: DictationEngineStartRequest): Promise<void>;
  stop(): Promise<DictationStopResult>;
  cancel(): Promise<void> | void;
  dispose(): Promise<void> | void;
  subscribeToStatus?(listener: (status: DictationEngineStatus) => void): () => void;
  prepareLanguage?(request: DictationPrepareRequest): Promise<void>;
  cancelPrepareLanguage?(): void;
}
