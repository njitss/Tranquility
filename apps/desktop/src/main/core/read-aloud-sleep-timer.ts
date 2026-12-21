import {
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type ReadAloudActiveChapterRequest,
  type ReadAloudChapterBoundaryRequest,
  type ReadAloudChapterBoundaryResult,
  type ReadAloudSleepTimerChange,
  type ReadAloudSleepTimerEndOfChapter,
  type ReadAloudSleepTimerMode,
  type ReadAloudSleepTimerSnapshot,
  readAloudSleepTimerMinutes,
} from "@tranquility/shared";

export interface ReadAloudSleepTimerTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ReadAloudSleepTimerClock {
  now(): number;
}

export interface ReadAloudSleepTimerPlayback {
  status: "idle" | "speaking" | "paused";
  sessionId: string | null;
  ownerBookId: string | null;
}

export interface ReadAloudSleepTimerStopRequest {
  expectedSessionId?: string;
  requesterBookId?: string;
}

export interface ReadAloudSleepTimerCoordinatorDeps {
  clock?: ReadAloudSleepTimerClock;
  timers?: ReadAloudSleepTimerTimers;
  getPlaybackState: () => ReadAloudSleepTimerPlayback;
  onSnapshotChange: (snapshot: ReadAloudSleepTimerSnapshot) => void;
  onStopPlayback: (request: ReadAloudSleepTimerStopRequest) => Promise<void> | void;
}

interface ActiveChapterState extends ReadAloudActiveChapterRequest {
  ownerBookId: string;
}

const TICK_MS = 1000;

const DEFAULT_TIMERS: ReadAloudSleepTimerTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const DEFAULT_CLOCK: ReadAloudSleepTimerClock = {
  now: () => Date.now(),
};

/**
 * Main-owned, session-only Read-Aloud sleep timer. Deadlines are absolute clock timestamps so
 * renderer throttling or Mac sleep never causes drift; renderers only render snapshots.
 */
export class ReadAloudSleepTimerCoordinator {
  private readonly deps: ReadAloudSleepTimerCoordinatorDeps;
  private readonly timers: ReadAloudSleepTimerTimers;
  private readonly clock: ReadAloudSleepTimerClock;

  private mode: ReadAloudSleepTimerMode = "off";
  private remainingMs: number | null = null;
  private deadlineAt: number | null = null;
  private ownerBookId: string | null = null;
  private ownerSessionId: string | null = null;
  private endOfChapter: ReadAloudSleepTimerEndOfChapter | null = null;
  private readonly activeChapters = new Map<string, ActiveChapterState>();
  private lastChange: ReadAloudSleepTimerChange | null = null;
  private tickHandle: unknown = null;
  private disposed = false;
  private lastEmittedKey: string | null = null;

  constructor(deps: ReadAloudSleepTimerCoordinatorDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? DEFAULT_TIMERS;
    this.clock = deps.clock ?? DEFAULT_CLOCK;
  }

  private isAvailable(playback: ReadAloudSleepTimerPlayback): boolean {
    return (
      playback.ownerBookId !== null &&
      (playback.status === "speaking" || playback.status === "paused")
    );
  }

  private buildSnapshot(): ReadAloudSleepTimerSnapshot {
    const playback = this.deps.getPlaybackState();
    return {
      mode: this.mode,
      remainingMs: this.remainingMs,
      ownerBookId: this.ownerBookId,
      ownerSessionId: this.ownerSessionId,
      endOfChapter: this.endOfChapter,
      playback: playback.status,
      available: this.isAvailable(playback),
      lastChange: this.lastChange,
    };
  }

  getSnapshot(): ReadAloudSleepTimerSnapshot {
    return this.buildSnapshot();
  }

  private emitSnapshot(force = false): void {
    if (this.disposed) {
      return;
    }
    const snapshot = this.buildSnapshot();
    const key = JSON.stringify(snapshot);
    if (!force && key === this.lastEmittedKey) {
      return;
    }
    this.lastEmittedKey = key;
    this.deps.onSnapshotChange(snapshot);
  }

  private clearTick(): void {
    if (this.tickHandle !== null) {
      this.timers.clearTimeout(this.tickHandle);
      this.tickHandle = null;
    }
  }

  private resetTimerState(change: ReadAloudSleepTimerChange | null): void {
    this.clearTick();
    this.mode = "off";
    this.remainingMs = null;
    this.deadlineAt = null;
    this.ownerBookId = null;
    this.ownerSessionId = null;
    this.endOfChapter = null;
    this.lastChange = change;
  }

  private scheduleTick(): void {
    this.clearTick();
    if (this.disposed || this.deadlineAt === null) {
      return;
    }
    const remaining = this.deadlineAt - this.clock.now();
    if (remaining <= 0) {
      this.expire();
      return;
    }
    const delay = Math.min(TICK_MS, remaining);
    this.tickHandle = this.timers.setTimeout(() => {
      this.tickHandle = null;
      this.handleTick();
    }, delay);
  }

  private handleTick(): void {
    if (this.disposed || this.deadlineAt === null) {
      return;
    }
    const remaining = this.deadlineAt - this.clock.now();
    if (remaining <= 0) {
      this.expire();
      return;
    }
    this.remainingMs = remaining;
    this.emitSnapshot();
    this.scheduleTick();
  }

  private expire(): void {
    const expectedSessionId = this.ownerSessionId ?? undefined;
    const requesterBookId = this.ownerBookId ?? undefined;
    this.resetTimerState("expired");
    this.emitSnapshot(true);
    try {
      void Promise.resolve(
        this.deps.onStopPlayback({
          ...(expectedSessionId !== undefined ? { expectedSessionId } : {}),
          ...(requesterBookId !== undefined ? { requesterBookId } : {}),
        }),
      ).catch(() => {});
    } catch {
      // Timer expiry must never surface errors or dialogs; stopping remains best-effort.
    }
  }

  private freezeRunningMinuteTimer(): void {
    if (this.mode === "off" || this.deadlineAt === null) {
      return;
    }
    const remaining = this.deadlineAt - this.clock.now();
    this.deadlineAt = null;
    this.clearTick();
    if (remaining <= 0) {
      this.expire();
      return;
    }
    this.remainingMs = remaining;
  }

  setMode(
    mode: ReadAloudSleepTimerMode,
    requesterBookId?: string | null,
  ): ReadAloudSleepTimerSnapshot {
    if (this.disposed) {
      return this.getSnapshot();
    }
    const playback = this.deps.getPlaybackState();
    if (mode === "off") {
      if (this.mode === "off") {
        return this.getSnapshot();
      }
      this.resetTimerState("cancelled");
      this.emitSnapshot(true);
      return this.getSnapshot();
    }
    if (!this.isAvailable(playback) || playback.ownerBookId === null) {
      return this.getSnapshot();
    }
    if (requesterBookId && playback.ownerBookId !== requesterBookId) {
      return this.getSnapshot();
    }

    const previousMode = this.mode;
    this.clearTick();
    this.ownerBookId = playback.ownerBookId;
    this.ownerSessionId = playback.sessionId;
    this.deadlineAt = null;

    if (mode === "end-of-chapter") {
      this.mode = mode;
      this.remainingMs = null;
      const active = this.activeChapters.get(this.ownerBookId) ?? null;
      this.endOfChapter = {
        chapterKey: active?.chapterKey ?? null,
        isFinalChapter: active?.isFinalChapter ?? false,
      };
      this.lastChange = previousMode === "off" ? "armed" : "changed";
      this.emitSnapshot(true);
      return this.getSnapshot();
    }

    const minutes = readAloudSleepTimerMinutes(mode);
    if (minutes === null) {
      return this.getSnapshot();
    }
    this.mode = mode;
    this.remainingMs = minutes * 60 * 1000;
    this.endOfChapter = null;
    this.lastChange = previousMode === "off" ? "armed" : "changed";
    if (playback.status === "speaking") {
      this.deadlineAt = this.clock.now() + this.remainingMs;
      this.scheduleTick();
    }
    this.emitSnapshot(true);
    return this.getSnapshot();
  }

  reportActiveChapter(ownerBookId: string | null, request: ReadAloudActiveChapterRequest): void {
    if (this.disposed || !ownerBookId) {
      return;
    }
    this.activeChapters.set(ownerBookId, {
      ownerBookId,
      chapterKey: request.chapterKey,
      sectionIndex: request.sectionIndex,
      isFinalChapter: request.isFinalChapter,
    });
    if (this.mode !== "end-of-chapter" || this.ownerBookId !== ownerBookId) {
      return;
    }
    const next: ReadAloudSleepTimerEndOfChapter = {
      chapterKey: request.chapterKey,
      isFinalChapter: request.isFinalChapter,
    };
    if (
      this.endOfChapter?.chapterKey === next.chapterKey &&
      this.endOfChapter.isFinalChapter === next.isFinalChapter
    ) {
      return;
    }
    this.endOfChapter = next;
    this.emitSnapshot();
  }

  async handleChapterBoundary(
    ownerBookId: string | null,
    request: ReadAloudChapterBoundaryRequest,
  ): Promise<ReadAloudChapterBoundaryResult> {
    if (this.disposed || this.mode === "off") {
      return { stopRequested: false };
    }
    if (ownerBookId !== null && ownerBookId !== this.ownerBookId) {
      return { stopRequested: false };
    }
    if (ownerBookId === null && this.ownerBookId !== null) {
      return { stopRequested: false };
    }

    if (this.mode === "end-of-chapter") {
      const targetKey = this.endOfChapter?.chapterKey ?? null;
      const matches = request.isBookEnd || targetKey === null || request.chapterKey === targetKey;
      if (!matches) {
        return { stopRequested: false };
      }
      const expectedSessionId = this.ownerSessionId ?? undefined;
      const requesterBookId = this.ownerBookId ?? undefined;
      this.resetTimerState("expired");
      this.emitSnapshot(true);
      try {
        await this.deps.onStopPlayback({
          ...(expectedSessionId !== undefined ? { expectedSessionId } : {}),
          ...(requesterBookId !== undefined ? { requesterBookId } : {}),
        });
      } catch {
        // End-of-chapter stop is best-effort and never shows a dialog.
      }
      return { stopRequested: true };
    }

    if (request.isBookEnd) {
      this.resetTimerState("cancelled");
      this.emitSnapshot(true);
    }
    return { stopRequested: false };
  }

  handleSpeechStart(ownerBookId: string | null): void {
    if (this.disposed || this.mode === "off") {
      return;
    }
    if (ownerBookId === null || ownerBookId !== this.ownerBookId) {
      this.resetTimerState("cancelled");
      this.emitSnapshot(true);
    }
  }

  handlePlaybackError(): void {
    if (this.disposed || this.mode === "off") {
      return;
    }
    this.resetTimerState("cancelled");
    this.emitSnapshot(true);
  }

  clear(change: ReadAloudSleepTimerChange = "cancelled"): void {
    if (this.disposed || this.mode === "off") {
      return;
    }
    this.resetTimerState(change);
    this.emitSnapshot(true);
  }

  clearForOwner(bookId: string): void {
    if (this.disposed) {
      return;
    }
    this.activeChapters.delete(bookId);
    if (this.mode !== "off" && this.ownerBookId === bookId) {
      this.resetTimerState("cancelled");
      this.emitSnapshot(true);
    }
  }

  syncPlayback(playbackOverride?: ReadAloudSleepTimerPlayback): void {
    if (this.disposed) {
      return;
    }
    const playback = playbackOverride ?? this.deps.getPlaybackState();
    if (this.mode !== "off") {
      const hasOwnerPlayback =
        playback.ownerBookId !== null &&
        (playback.status === "speaking" || playback.status === "paused");
      if (!hasOwnerPlayback) {
        this.resetTimerState("cancelled");
        this.emitSnapshot(true);
        return;
      }
      if (this.ownerBookId !== null && playback.ownerBookId !== this.ownerBookId) {
        this.resetTimerState("cancelled");
        this.emitSnapshot(true);
        return;
      }
      if (this.mode === "end-of-chapter") {
        if (
          playback.ownerBookId === this.ownerBookId &&
          playback.sessionId !== null &&
          playback.sessionId !== this.ownerSessionId
        ) {
          this.ownerSessionId = playback.sessionId;
        }
      } else if (this.remainingMs !== null) {
        const isOwnerSpeaking =
          playback.status === "speaking" &&
          playback.ownerBookId === this.ownerBookId &&
          playback.sessionId !== null;
        if (isOwnerSpeaking) {
          if (playback.sessionId !== this.ownerSessionId) {
            this.ownerSessionId = playback.sessionId;
          }
          if (this.deadlineAt === null) {
            this.deadlineAt = this.clock.now() + this.remainingMs;
            this.scheduleTick();
          }
        } else {
          if (this.deadlineAt !== null) {
            this.freezeRunningMinuteTimer();
          }
          if (
            playback.ownerBookId === this.ownerBookId &&
            playback.sessionId !== null &&
            this.remainingMs !== null
          ) {
            this.ownerSessionId = playback.sessionId;
          }
        }
      }
    }
    this.emitSnapshot();
  }

  handleSystemWake(): void {
    if (this.disposed || this.mode === "off") {
      return;
    }
    if (this.mode === "end-of-chapter" || this.deadlineAt === null) {
      return;
    }
    const remaining = this.deadlineAt - this.clock.now();
    if (remaining <= 0) {
      this.expire();
      return;
    }
    this.remainingMs = remaining;
    this.emitSnapshot();
    this.scheduleTick();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.resetTimerState(null);
    this.activeChapters.clear();
    this.lastEmittedKey = null;
  }
}

export { DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT };
