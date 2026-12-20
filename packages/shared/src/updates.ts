import { z } from "zod";

export const UpdatePhaseSchema = z.enum([
  "idle",
  "checking",
  "up-to-date",
  "update-available",
  "unavailable",
  "disabled",
]);
export type UpdatePhase = z.infer<typeof UpdatePhaseSchema>;

export const UpdateTriggerSchema = z.enum(["automatic", "manual"]);
export type UpdateTrigger = z.infer<typeof UpdateTriggerSchema>;

export const UpdateFailureReasonSchema = z.enum([
  "rate-limited",
  "network",
  "timeout",
  "http-error",
  "malformed-response",
]);
export type UpdateFailureReason = z.infer<typeof UpdateFailureReasonSchema>;

export const UpdateDisabledReasonSchema = z.enum(["mock", "e2e", "kill-switch"]);
export type UpdateDisabledReason = z.infer<typeof UpdateDisabledReasonSchema>;

export const UpdateReleaseMetadataSchema = z.object({
  version: z.string().min(1),
  tag: z.string().min(1),
  title: z.string().min(1),
  notes: z.string(),
  releaseUrl: z.string().min(1),
  publishedAt: z.string().nullable(),
});
export type UpdateReleaseMetadata = z.infer<typeof UpdateReleaseMetadataSchema>;

export const UpdateFailureSchema = z.object({
  reason: UpdateFailureReasonSchema,
  trigger: UpdateTriggerSchema,
});
export type UpdateFailure = z.infer<typeof UpdateFailureSchema>;

export const UpdateStateSnapshotSchema = z.object({
  phase: UpdatePhaseSchema,
  currentVersion: z.string().min(1),
  checkingTrigger: UpdateTriggerSchema.nullable(),
  release: UpdateReleaseMetadataSchema.nullable(),
  failure: UpdateFailureSchema.nullable(),
  disabledReason: UpdateDisabledReasonSchema.nullable(),
});
export type UpdateStateSnapshot = z.infer<typeof UpdateStateSnapshotSchema>;

export const UpdateCheckOutcomeSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("update-available"),
    release: UpdateReleaseMetadataSchema,
  }),
  z.object({
    status: z.literal("up-to-date"),
  }),
  z.object({
    status: z.literal("unavailable"),
    reason: UpdateFailureReasonSchema,
  }),
]);
export type UpdateCheckOutcome = z.infer<typeof UpdateCheckOutcomeSchema>;
