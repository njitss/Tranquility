import {
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type ReadAloudSleepTimerSnapshot,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import {
  type ReadAloudSleepTimerClock,
  ReadAloudSleepTimerCoordinator,
  type ReadAloudSleepTimerPlayback,
  type ReadAloudSleepTimerTimers,
} from "../src/main/core/read-aloud-sleep-timer.js";

class ManualTimers implements ReadAloudSleepTimerTimers {
  public now = 0;
  private seq = 0;
  private readonly tasks = new Map<number, { at: number; callback: () => void }>();

  setTimeout(callback: () => void, ms: number): unknown {
    const id = ++this.seq;
    this.tasks.set(id, { at: this.now + ms, callback });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.tasks.delete(handle as number);
  }

  get pendingCount(): number {
    return this.tasks.size;
  }

  async advanceBy(ms: number): Promise<void> {
    const target = this.now + ms;
    while (true) {
      let nextId: number | null = null;
      let nextAt = Number.POSITIVE_INFINITY;
      for (const [id, task] of this.tasks) {
        if (task.at <= target && task.at < nextAt) {
          nextAt = task.at;
          nextId = id;
        }
      }
      if (nextId === null) {
        break;
      }
      const task = this.tasks.get(nextId);
      this.tasks.delete(nextId);
      this.now = nextAt;
      task?.callback();
      await Promise.resolve();
    }
    this.now = target;
  }
}

function createHarness(initialPlayback?: Partial<ReadAloudSleepTimerPlayback>) {
  const timers = new ManualTimers();
  const clock: ReadAloudSleepTimerClock = { now: () => timers.now };
  let playback: ReadAloudSleepTimerPlayback = {
    status: "speaking",
    sessionId: "sess-1",
    ownerBookId: "book-1",
    ...initialPlayback,
  };
  const snapshots: ReadAloudSleepTimerSnapshot[] = [];
  const onStopPlayback = vi.fn(async () => {});
  const coordinator = new ReadAloudSleepTimerCoordinator({
    clock,
    timers,
    getPlaybackState: () => playback,
    onSnapshotChange: (snapshot) => snapshots.push(snapshot),
    onStopPlayback,
  });
  coordinator.syncPlayback();
  return {
    coordinator,
    timers,
    snapshots,
    onStopPlayback,
    setPlayback: (next: Partial<ReadAloudSleepTimerPlayback>) => {
      playback = { ...playback, ...next };
      coordinator.syncPlayback();
    },
    replacePlayback: (next: ReadAloudSleepTimerPlayback) => {
      playback = next;
      coordinator.syncPlayback();
    },
    lastSnapshot: () => snapshots.at(-1) ?? coordinator.getSnapshot(),
  };
}

describe("ReadAloudSleepTimerCoordinator", () => {
  it("starts Off, exposes portable snapshot state, and only arms with active or paused Reading Room playback", () => {
    const h = createHarness();
    expect(h.coordinator.getSnapshot()).toEqual({
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      playback: "speaking",
      available: true,
    });

    h.replacePlayback({ status: "speaking", sessionId: "sess-mcp", ownerBookId: null });
    expect(h.coordinator.getSnapshot()).toMatchObject({
      mode: "off",
      available: false,
      playback: "speaking",
    });
    h.coordinator.setMode("15m");
    expect(h.coordinator.getSnapshot().mode).toBe("off");
    expect(h.timers.pendingCount).toBe(0);

    h.replacePlayback({ status: "idle", sessionId: null, ownerBookId: null });
    h.coordinator.setMode("end-of-chapter");
    expect(h.coordinator.getSnapshot().mode).toBe("off");

    h.replacePlayback({ status: "paused", sessionId: "sess-1", ownerBookId: "book-1" });
    expect(h.coordinator.getSnapshot()).toMatchObject({
      available: true,
      playback: "paused",
    });
    h.coordinator.setMode("15m");
    expect(h.lastSnapshot()).toMatchObject({
      mode: "15m",
      remainingMs: 15 * 60 * 1000,
      ownerBookId: "book-1",
      ownerSessionId: "sess-1",
      available: true,
      playback: "paused",
      lastChange: "armed",
    });
    expect(h.timers.pendingCount).toBe(0);
  });

  it("replaces and cancels timers, ignoring non-owner requests", () => {
    const h = createHarness();
    h.coordinator.setMode("15m", "book-2");
    expect(h.coordinator.getSnapshot().mode).toBe("off");

    h.coordinator.setMode("15m", "book-1");
    expect(h.coordinator.getSnapshot().remainingMs).toBe(15 * 60 * 1000);
    h.coordinator.setMode("30m", "book-1");
    expect(h.lastSnapshot()).toMatchObject({
      mode: "30m",
      remainingMs: 30 * 60 * 1000,
      lastChange: "changed",
    });

    h.coordinator.setMode("off", "book-1");
    expect(h.lastSnapshot()).toEqual({
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      playback: "speaking",
      available: true,
      lastChange: "cancelled",
    });
    expect(h.timers.pendingCount).toBe(0);
    expect(h.onStopPlayback).not.toHaveBeenCalled();

    // Choosing Off while already Off is a quiet no-op.
    const count = h.snapshots.length;
    h.coordinator.setMode("off", "book-1");
    expect(h.snapshots).toHaveLength(count);
  });

  it("counts down by absolute deadline only while speaking, freezing on pause and resuming remaining time", async () => {
    const h = createHarness();
    h.coordinator.setMode("15m", "book-1");
    expect(h.snapshots.at(-1)).toMatchObject({
      mode: "15m",
      remainingMs: 15 * 60 * 1000,
      lastChange: "armed",
      playback: "speaking",
    });

    await h.timers.advanceBy(10_000);
    expect(h.coordinator.getSnapshot().remainingMs).toBe(14 * 60 * 1000 + 50 * 1000);
    expect(h.snapshots.at(-1)?.lastChange).toBe("armed");

    h.setPlayback({ status: "paused" });
    const frozenRemaining = h.coordinator.getSnapshot().remainingMs;
    expect(frozenRemaining).toBe(14 * 60 * 1000 + 50 * 1000);
    expect(h.timers.pendingCount).toBe(0);
    const snapshotCount = h.snapshots.length;

    // Clock drift/sleep while paused does not reduce the frozen remainder or expire.
    h.timers.now += 60 * 60 * 1000;
    await h.timers.advanceBy(10_000);
    expect(h.coordinator.getSnapshot().remainingMs).toBe(frozenRemaining);
    expect(h.snapshots).toHaveLength(snapshotCount);

    h.setPlayback({ status: "speaking" });
    expect(h.coordinator.getSnapshot().remainingMs).toBe(frozenRemaining);
    await h.timers.advanceBy(5_000);
    expect(h.coordinator.getSnapshot().remainingMs).toBe(frozenRemaining - 5_000);
  });

  it("expires cleanly through the injected timer, clears timer state, and stops the owner without dialogs", async () => {
    const h = createHarness();
    h.coordinator.setMode("15m", "book-1");
    await h.timers.advanceBy(15 * 60 * 1000);
    expect(h.onStopPlayback).toHaveBeenCalledTimes(1);
    expect(h.onStopPlayback).toHaveBeenCalledWith({
      expectedSessionId: "sess-1",
      requesterBookId: "book-1",
    });
    expect(h.lastSnapshot()).toMatchObject({
      mode: "off",
      remainingMs: null,
      ownerBookId: null,
      ownerSessionId: null,
      lastChange: "expired",
    });
    expect(h.timers.pendingCount).toBe(0);
  });

  it("expires on wake when Mac sleep passed a playing deadline, while a paused timer keeps its remainder", async () => {
    const h = createHarness();
    h.coordinator.setMode("15m", "book-1");
    // Simulate system sleep suspending JS timers while the injected clock moves past deadline.
    h.timers.now += 20 * 60 * 1000;
    h.coordinator.handleSystemWake();
    expect(h.onStopPlayback).toHaveBeenCalledTimes(1);
    expect(h.lastSnapshot()).toMatchObject({
      mode: "off",
      lastChange: "expired",
    });

    const paused = createHarness({ status: "paused" });
    paused.coordinator.setMode("15m", "book-1");
    paused.timers.now += 20 * 60 * 1000;
    paused.coordinator.handleSystemWake();
    expect(paused.onStopPlayback).not.toHaveBeenCalled();
    expect(paused.coordinator.getSnapshot()).toMatchObject({
      mode: "15m",
      remainingMs: 15 * 60 * 1000,
    });

    // Resuming after wake continues with the preserved remainder instead of expiring immediately.
    paused.setPlayback({ status: "speaking" });
    await paused.timers.advanceBy(1_000);
    expect(paused.onStopPlayback).not.toHaveBeenCalled();
    expect(paused.coordinator.getSnapshot().remainingMs).toBe(15 * 60 * 1000 - 1_000);
  });

  it("handles end-of-chapter targeting, explicit boundary signals, retargeting on active chapter change, and final chapter book end", async () => {
    const h = createHarness();
    h.coordinator.reportActiveChapter("book-1", {
      chapterKey: "ch-1",
      sectionIndex: 0,
      isFinalChapter: false,
    });
    h.coordinator.setMode("end-of-chapter", "book-1");
    expect(h.lastSnapshot()).toMatchObject({
      mode: "end-of-chapter",
      remainingMs: null,
      endOfChapter: { chapterKey: "ch-1", isFinalChapter: false },
      lastChange: "armed",
    });

    await expect(
      h.coordinator.handleChapterBoundary("book-1", {
        chapterKey: "ch-0",
        sectionIndex: 0,
        isBookEnd: false,
      }),
    ).resolves.toEqual({ stopRequested: false });
    expect(h.coordinator.getSnapshot().mode).toBe("end-of-chapter");

    // Jumping to another chapter retargets the armed end-of-chapter timer.
    h.coordinator.reportActiveChapter("book-1", {
      chapterKey: "ch-2",
      sectionIndex: 2,
      isFinalChapter: true,
    });
    expect(h.coordinator.getSnapshot().endOfChapter).toEqual({
      chapterKey: "ch-2",
      isFinalChapter: true,
    });

    await expect(
      h.coordinator.handleChapterBoundary("book-1", {
        chapterKey: "ch-1",
        sectionIndex: 0,
        isBookEnd: false,
      }),
    ).resolves.toEqual({ stopRequested: false });

    await expect(
      h.coordinator.handleChapterBoundary("book-1", {
        chapterKey: "ch-2",
        sectionIndex: 2,
        isBookEnd: true,
      }),
    ).resolves.toEqual({ stopRequested: true });
    expect(h.onStopPlayback).toHaveBeenCalledWith({
      expectedSessionId: "sess-1",
      requesterBookId: "book-1",
    });
    expect(h.lastSnapshot()).toMatchObject({
      mode: "off",
      lastChange: "expired",
    });

    // A minute timer is cleared at natural book end without requesting a stop.
    h.onStopPlayback.mockClear();
    h.coordinator.setMode("15m", "book-1");
    await expect(
      h.coordinator.handleChapterBoundary("book-1", {
        chapterKey: "ch-2",
        sectionIndex: 2,
        isBookEnd: true,
      }),
    ).resolves.toEqual({ stopRequested: false });
    expect(h.onStopPlayback).not.toHaveBeenCalled();
    expect(h.coordinator.getSnapshot()).toMatchObject({
      mode: "off",
      lastChange: "cancelled",
    });
  });

  it("follows the active audio chapter rather than detached viewport navigation", async () => {
    const h = createHarness();
    h.coordinator.reportActiveChapter("book-1", {
      chapterKey: "ch-1",
      sectionIndex: 0,
      isFinalChapter: false,
    });
    h.coordinator.setMode("end-of-chapter", "book-1");
    // No active-chapter report from detached manual navigation changes the target.
    expect(h.coordinator.getSnapshot().endOfChapter?.chapterKey).toBe("ch-1");
    await expect(
      h.coordinator.handleChapterBoundary("book-1", {
        chapterKey: "ch-1",
        sectionIndex: 0,
        isBookEnd: false,
      }),
    ).resolves.toEqual({ stopRequested: true });
  });

  it("clears an armed timer when playback becomes idle or ownerless", () => {
    const h = createHarness();
    h.coordinator.setMode("15m", "book-1");
    h.replacePlayback({ status: "idle", sessionId: null, ownerBookId: null });
    expect(h.coordinator.getSnapshot()).toMatchObject({
      mode: "off",
      remainingMs: null,
      ownerBookId: null,
      playback: "idle",
      available: false,
      lastChange: "cancelled",
    });
    expect(h.timers.pendingCount).toBe(0);

    h.coordinator.setMode("15m", "book-1");
    h.replacePlayback({ status: "speaking", sessionId: "sess-mcp", ownerBookId: null });
    expect(h.coordinator.getSnapshot()).toMatchObject({
      mode: "off",
      available: false,
      playback: "speaking",
      lastChange: "cancelled",
    });
  });

  it("clears on another book, selection/MCP speech, playback error, manual clear, and owner close; keeps on same-book sessions and pause", () => {
    const h = createHarness();
    h.coordinator.setMode("30m", "book-1");

    h.setPlayback({ status: "paused" });
    expect(h.coordinator.getSnapshot().mode).toBe("30m");

    // Same book rebind preserves the timer even across a new section/session.
    h.coordinator.handleSpeechStart("book-1");
    h.replacePlayback({ status: "speaking", sessionId: "sess-2", ownerBookId: "book-1" });
    expect(h.coordinator.getSnapshot()).toMatchObject({
      mode: "30m",
      ownerBookId: "book-1",
      ownerSessionId: "sess-2",
    });

    h.coordinator.handleSpeechStart("book-2");
    expect(h.coordinator.getSnapshot().mode).toBe("off");
    expect(h.lastSnapshot().lastChange).toBe("cancelled");

    h.coordinator.setMode("15m", "book-1");
    h.coordinator.handleSpeechStart(null);
    expect(h.coordinator.getSnapshot().mode).toBe("off");

    h.coordinator.setMode("15m", "book-1");
    h.coordinator.handlePlaybackError();
    expect(h.coordinator.getSnapshot().mode).toBe("off");
    expect(h.timers.pendingCount).toBe(0);

    h.coordinator.setMode("15m", "book-1");
    h.coordinator.clearForOwner("book-2");
    expect(h.coordinator.getSnapshot().mode).toBe("15m");
    h.coordinator.clearForOwner("book-1");
    expect(h.coordinator.getSnapshot().mode).toBe("off");
  });

  it("resets session-only state on dispose and clears pending timers", () => {
    const h = createHarness();
    h.coordinator.setMode("15m", "book-1");
    expect(h.timers.pendingCount).toBeGreaterThan(0);
    h.coordinator.dispose();
    expect(h.timers.pendingCount).toBe(0);
    expect(h.coordinator.getSnapshot().mode).toBe("off");
    h.coordinator.setMode("30m", "book-1");
    expect(h.coordinator.getSnapshot().mode).toBe("off");
  });
});
