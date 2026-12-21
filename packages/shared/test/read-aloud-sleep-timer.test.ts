import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  DesktopAppStateSchema,
  ReadAloudActiveChapterRequestSchema,
  ReadAloudChapterBoundaryRequestSchema,
  ReadAloudChapterBoundaryResultSchema,
  ReadAloudSleepTimerModeSchema,
  ReadAloudSleepTimerSnapshotSchema,
  SetReadAloudSleepTimerRequestSchema,
  formatReadAloudSleepTimerRemaining,
} from "../src/index.js";

describe("Read-Aloud sleep timer shared contracts", () => {
  it("defines the agreed modes and formats remaining listening time as m:ss", () => {
    expect(ReadAloudSleepTimerModeSchema.options).toEqual([
      "off",
      "end-of-chapter",
      "15m",
      "30m",
      "45m",
      "60m",
    ]);
    expect(formatReadAloudSleepTimerRemaining(15 * 60 * 1000)).toBe("15:00");
    expect(formatReadAloudSleepTimerRemaining(14 * 60 * 1000 + 52 * 1000)).toBe("14:52");
    expect(formatReadAloudSleepTimerRemaining(999)).toBe("0:01");
    expect(formatReadAloudSleepTimerRemaining(0)).toBe("0:00");
  });

  it("defaults DesktopAppState.readAloudTimer to Off and validates portable snapshots", () => {
    const state = DesktopAppStateSchema.parse({
      workerConnected: false,
      workerHealth: null,
      providers: { stt: [], tts: [] },
      overlay: {
        phase: "idle",
        subtitle: null,
        sessionId: null,
        sentenceIndex: null,
        totalSentences: null,
        errorMessage: null,
      },
      permissions: { microphone: "prompt", accessibility: "prompt" },
    });

    expect(state.readAloudTimer).toEqual(DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT);
    expect(state.readAloudTimer.mode).toBe("off");
    expect(state.readAloudTimer.available).toBe(false);
    expect(state.readAloudTimer.playback).toBe("idle");

    const snapshot = ReadAloudSleepTimerSnapshotSchema.parse({
      mode: "15m",
      remainingMs: 899_000,
      ownerBookId: "book-1",
      ownerSessionId: "sess-1",
      endOfChapter: null,
      playback: "speaking",
      available: true,
      lastChange: "armed",
    });
    expect(ReadAloudSleepTimerSnapshotSchema.parse(structuredClone(snapshot))).toEqual(snapshot);
    expect(
      ReadAloudSleepTimerSnapshotSchema.parse({
        ...structuredClone(snapshot),
        mode: "end-of-chapter",
        remainingMs: null,
        endOfChapter: { chapterKey: "ch-2", isFinalChapter: false },
      }).endOfChapter,
    ).toEqual({ chapterKey: "ch-2", isFinalChapter: false });

    expect(() =>
      ReadAloudSleepTimerSnapshotSchema.parse({ ...snapshot, remainingMs: -1 }),
    ).toThrow();
    expect(() => ReadAloudSleepTimerSnapshotSchema.parse({ ...snapshot, mode: "10m" })).toThrow();
  });

  it("validates timer actions and chapter signals strictly", () => {
    expect(SetReadAloudSleepTimerRequestSchema.parse({ mode: "30m" })).toEqual({ mode: "30m" });
    expect(() => SetReadAloudSleepTimerRequestSchema.parse({ mode: "30m", minutes: 30 })).toThrow();
    expect(
      ReadAloudActiveChapterRequestSchema.parse({
        chapterKey: "ch-2",
        sectionIndex: 2,
        isFinalChapter: false,
      }),
    ).toEqual({ chapterKey: "ch-2", sectionIndex: 2, isFinalChapter: false });
    expect(
      ReadAloudChapterBoundaryRequestSchema.parse({
        chapterKey: "ch-2",
        sectionIndex: 2,
        isBookEnd: true,
      }),
    ).toEqual({ chapterKey: "ch-2", sectionIndex: 2, isBookEnd: true });
    expect(ReadAloudChapterBoundaryResultSchema.parse({ stopRequested: true })).toEqual({
      stopRequested: true,
    });
    expect(() => ReadAloudActiveChapterRequestSchema.parse({ chapterKey: "" })).toThrow();
    expect(DEFAULT_APP_SETTINGS.tts.speed).toBeGreaterThan(0);
  });
});
