import { z } from "zod";

export const READ_ALOUD_SLEEP_TIMER_PRESET_MINUTES = [15, 30, 45, 60] as const;

export const ReadAloudSleepTimerModeSchema = z.enum([
  "off",
  "end-of-chapter",
  "15m",
  "30m",
  "45m",
  "60m",
]);
export type ReadAloudSleepTimerMode = z.infer<typeof ReadAloudSleepTimerModeSchema>;

export const ReadAloudSleepTimerChangeSchema = z.enum(["armed", "changed", "cancelled", "expired"]);
export type ReadAloudSleepTimerChange = z.infer<typeof ReadAloudSleepTimerChangeSchema>;

export const ReadAloudSleepTimerEndOfChapterSchema = z
  .object({
    chapterKey: z.string().min(1).nullable(),
    isFinalChapter: z.boolean(),
  })
  .strict();
export type ReadAloudSleepTimerEndOfChapter = z.infer<typeof ReadAloudSleepTimerEndOfChapterSchema>;

export const ReadAloudSleepTimerPlaybackSchema = z.enum(["idle", "speaking", "paused"]);
export type ReadAloudSleepTimerPlayback = z.infer<typeof ReadAloudSleepTimerPlaybackSchema>;

export const ReadAloudSleepTimerSnapshotSchema = z
  .object({
    mode: ReadAloudSleepTimerModeSchema,
    remainingMs: z.number().int().nonnegative().nullable(),
    ownerBookId: z.string().min(1).nullable(),
    ownerSessionId: z.string().min(1).nullable(),
    endOfChapter: ReadAloudSleepTimerEndOfChapterSchema.nullable(),
    playback: ReadAloudSleepTimerPlaybackSchema,
    available: z.boolean(),
    lastChange: ReadAloudSleepTimerChangeSchema.nullable(),
  })
  .strict();
export type ReadAloudSleepTimerSnapshot = z.infer<typeof ReadAloudSleepTimerSnapshotSchema>;

export const DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT: ReadAloudSleepTimerSnapshot = {
  mode: "off",
  remainingMs: null,
  ownerBookId: null,
  ownerSessionId: null,
  endOfChapter: null,
  playback: "idle",
  available: false,
  lastChange: null,
};

export const SetReadAloudSleepTimerRequestSchema = z
  .object({
    mode: ReadAloudSleepTimerModeSchema,
  })
  .strict();
export type SetReadAloudSleepTimerRequest = z.infer<typeof SetReadAloudSleepTimerRequestSchema>;

export const ReadAloudActiveChapterRequestSchema = z
  .object({
    chapterKey: z.string().min(1),
    sectionIndex: z.number().int().nonnegative(),
    isFinalChapter: z.boolean(),
  })
  .strict();
export type ReadAloudActiveChapterRequest = z.infer<typeof ReadAloudActiveChapterRequestSchema>;

export const ReadAloudChapterBoundaryRequestSchema = z
  .object({
    chapterKey: z.string().min(1),
    sectionIndex: z.number().int().nonnegative(),
    isBookEnd: z.boolean(),
  })
  .strict();
export type ReadAloudChapterBoundaryRequest = z.infer<typeof ReadAloudChapterBoundaryRequestSchema>;

export const ReadAloudChapterBoundaryResultSchema = z
  .object({
    stopRequested: z.boolean(),
  })
  .strict();
export type ReadAloudChapterBoundaryResult = z.infer<typeof ReadAloudChapterBoundaryResultSchema>;

export function isReadAloudSleepTimerArmed(mode: ReadAloudSleepTimerMode): boolean {
  return mode !== "off";
}

export function readAloudSleepTimerMinutes(mode: ReadAloudSleepTimerMode): number | null {
  switch (mode) {
    case "15m":
      return 15;
    case "30m":
      return 30;
    case "45m":
      return 45;
    case "60m":
      return 60;
    default:
      return null;
  }
}

export function formatReadAloudSleepTimerRemaining(remainingMs: number | null): string {
  const totalSeconds = Math.max(0, Math.ceil((remainingMs ?? 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
