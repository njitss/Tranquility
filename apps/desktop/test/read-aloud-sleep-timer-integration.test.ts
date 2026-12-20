import {
  DEFAULT_APP_SETTINGS,
  type HealthResponse,
  type LoadModelRequest,
  type ModelEvent,
  type ModelStateResponse,
  type OverlayViewState,
  type ProvidersResponse,
  type ReadAloudSleepTimerSnapshot,
  type STTTranscribeRequest,
  type STTTranscribeResponse,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  type TTSStreamEvent,
  type UnloadModelRequest,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { createMockAdapters } from "../src/main/adapters/mocks.js";
import { AppController } from "../src/main/core/app-controller.js";
import { ReadAloudCommandDispatcher } from "../src/main/core/read-aloud-command-dispatcher.js";
import type {
  ReadAloudSleepTimerClock,
  ReadAloudSleepTimerTimers,
} from "../src/main/core/read-aloud-sleep-timer.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";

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

class FakeWorkerClient implements InferenceWorkerClientPort {
  public speakCalls: TTSSpeakRequest[] = [];
  public controlCalls: TTSControlRequest[] = [];
  private sessionCounter = 0;
  private readonly streamListeners = new Set<(event: TTSStreamEvent) => void>();
  private readonly modelListeners = new Set<(event: ModelEvent) => void>();

  async health(): Promise<HealthResponse> {
    return {
      status: "ok",
      version: "0.1.0",
      pid: 1,
      mock_mode: true,
      active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
      active_tts: {
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        state: "ready",
        error_message: null,
      },
      playback_state: "idle",
    };
  }

  async listProviders(): Promise<ProvidersResponse> {
    return { stt: [], tts: [] };
  }

  async loadModel(request: LoadModelRequest): Promise<ModelStateResponse> {
    return {
      kind: request.kind,
      provider_id: request.provider_id,
      model_id: request.model_id,
      state: "ready",
      error_message: null,
    };
  }

  async unloadModel(request: UnloadModelRequest): Promise<ModelStateResponse> {
    return {
      kind: request.kind,
      provider_id: null,
      model_id: null,
      state: "unloaded",
      error_message: null,
    };
  }

  async transcribe(_request: STTTranscribeRequest): Promise<STTTranscribeResponse> {
    return {
      text: "transcript",
      language: "en",
      duration_ms: 10,
      provider_id: "mock-stt",
      model_id: "mock-stt-base",
    };
  }

  async speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
    this.speakCalls.push(request);
    if (request.policy === "append" && request.session_id) {
      return { session_id: request.session_id, sentence_count: 1, status: "started" };
    }
    this.sessionCounter += 1;
    return { session_id: `sess-${this.sessionCounter}`, sentence_count: 1, status: "started" };
  }

  async controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse> {
    this.controlCalls.push(request);
    const status =
      request.action === "pause"
        ? "paused"
        : request.action === "cancel"
          ? "cancelled"
          : "speaking";
    return {
      session_id: request.session_id ?? "sess-1",
      status,
      sentence_index: request.sentence_index ?? 0,
    };
  }

  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void {
    this.streamListeners.add(listener);
    return () => this.streamListeners.delete(listener);
  }

  subscribeToModelEvents(listener: (event: ModelEvent) => void): () => void {
    this.modelListeners.add(listener);
    return () => this.modelListeners.delete(listener);
  }

  emitStreamEvent(event: TTSStreamEvent): void {
    for (const listener of this.streamListeners) {
      listener(event);
    }
  }

  close(): void {
    this.streamListeners.clear();
    this.modelListeners.clear();
  }
}

function createHarness() {
  const timers = new ManualTimers();
  const clock: ReadAloudSleepTimerClock = { now: () => timers.now };
  const workerClient = new FakeWorkerClient();
  const adapters = createMockAdapters();
  const controller = new AppController({
    settingsStore: {
      get: () => structuredClone(DEFAULT_APP_SETTINGS),
      subscribe: () => () => {},
    } as unknown as SettingsStore,
    workerClient,
    adapters,
    sleepTimerTimers: timers,
    sleepTimerClock: clock,
  });
  const stopPlayback = vi.fn(async () => {});
  controller.setReadAloudSleepTimerStopHandler(stopPlayback);
  const states: OverlayViewState[] = [];
  controller.onStateChanged((state) => states.push(state.overlay));
  return { controller, timers, clock, workerClient, stopPlayback, states };
}

describe("AppController Read-Aloud sleep timer integration", () => {
  it("broadcasts armed/counting/paused/expired snapshots and stops cleanly at expiry", async () => {
    const h = createHarness();
    try {
      await h.controller.speak({ text: "Book text.", policy: "interrupt" }, "book-1");
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "off",
        available: true,
        playback: "speaking",
      });

      expect(h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-1")).toMatchObject({
        mode: "15m",
        remainingMs: 15 * 60 * 1000,
        ownerBookId: "book-1",
        ownerSessionId: "sess-1",
        available: true,
        playback: "speaking",
        lastChange: "armed",
      });
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "15m",
        remainingMs: 15 * 60 * 1000,
      });

      await h.timers.advanceBy(10_000);
      expect(h.controller.getState().readAloudTimer.remainingMs).toBe(14 * 60 * 1000 + 50 * 1000);

      await h.controller.controlSpeech({ action: "pause", session_id: "sess-1" });
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "15m",
        remainingMs: 14 * 60 * 1000 + 50 * 1000,
        playback: "paused",
        available: true,
      });
      await h.timers.advanceBy(60_000);
      expect(h.controller.getState().readAloudTimer.remainingMs).toBe(14 * 60 * 1000 + 50 * 1000);

      await h.controller.controlSpeech({ action: "resume", session_id: "sess-1" });
      await h.timers.advanceBy(5_000);
      expect(h.controller.getState().readAloudTimer.remainingMs).toBe(14 * 60 * 1000 + 45 * 1000);

      await h.timers.advanceBy(14 * 60 * 1000 + 45 * 1000);
      expect(h.stopPlayback).toHaveBeenCalledWith({
        expectedSessionId: "sess-1",
        requesterBookId: "book-1",
      });
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "off",
        remainingMs: null,
        lastChange: "expired",
      });
      expect(h.timers.pendingCount).toBe(0);
    } finally {
      await h.controller.dispose();
    }
  });

  it("clears on another book, selection/MCP speech, playback error, owner-window close, and manual Stop while preserving pause and same-book sessions", async () => {
    const h = createHarness();
    try {
      await h.controller.speak({ text: "Book one.", policy: "interrupt" }, "book-1");
      h.controller.setReadAloudSleepTimer({ mode: "30m" }, "book-1");

      // Same book new section/session keeps the timer and rebinds ownership.
      await h.controller.speak({ text: "Next section.", policy: "interrupt" }, "book-1");
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "30m",
        ownerBookId: "book-1",
        ownerSessionId: "sess-2",
      });

      // Starting another book clears.
      await h.controller.speak({ text: "Book two.", policy: "interrupt" }, "book-2");
      expect(h.controller.getState().readAloudTimer.mode).toBe("off");

      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-2");
      await h.controller.speak({ text: "MCP speech.", policy: "interrupt" });
      expect(h.controller.getState().readAloudTimer.mode).toBe("off");

      await h.controller.speak({ text: "Book three.", policy: "interrupt" }, "book-3");
      const bookThreeSession = h.controller.getActiveSpeechSessionId();
      expect(bookThreeSession).toBeTruthy();
      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-3");
      await h.controller.controlSpeech({
        action: "pause",
        session_id: bookThreeSession ?? undefined,
      });
      expect(h.controller.getState().readAloudTimer.mode).toBe("15m");
      await h.controller.controlSpeech({
        action: "resume",
        session_id: bookThreeSession ?? undefined,
      });
      h.workerClient.emitStreamEvent({
        type: "error",
        session_id: bookThreeSession ?? "",
        message: "Synthesis failed",
        recoverable: false,
        timestamp_ms: 10,
      });
      expect(h.controller.getState().readAloudTimer.mode).toBe("off");

      await h.controller.speak({ text: "Book four.", policy: "interrupt" }, "book-4");
      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-4");
      await h.controller.handleReaderWindowClosed("book-4");
      expect(h.controller.getState().readAloudTimer.mode).toBe("off");

      await h.controller.speak({ text: "Book five.", policy: "interrupt" }, "book-5");
      const bookFiveSession = h.controller.getActiveSpeechSessionId();
      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-5");
      await h.controller.dispatchGenericReadAloudCommand(
        "stop",
        bookFiveSession ?? undefined,
        "book-5",
      );
      expect(h.controller.getState().readAloudTimer.mode).toBe("off");
    } finally {
      await h.controller.dispose();
    }
  });

  it("clears availability and armed timers on owner-window close and owner-aware stop during a completed-session gap", async () => {
    const h = createHarness();
    try {
      const dispatcher = new ReadAloudCommandDispatcher({
        getActivePlayback: () => h.controller.getActivePlayback(),
        getLastOwnerPlayback: () => h.controller.getLastOwnerPlayback(),
        getTerminalErrorPlayback: () => h.controller.getTerminalErrorPlayback(),
        sendToReadingRoomWindow: () => true,
        dispatchGeneric: (command, options) =>
          h.controller.dispatchGenericReadAloudCommand(
            command,
            options?.expectedSessionId,
            options?.requesterBookId,
          ),
      });

      // Window close during completed-session gap clears completed owner, timer, and availability.
      await h.controller.speak({ text: "Closing book.", policy: "interrupt" }, "book-close");
      const closingSession = h.controller.getActiveSpeechSessionId() ?? "";
      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-close");
      h.workerClient.emitStreamEvent({
        type: "completed",
        session_id: closingSession,
        total_sentences: 1,
        timestamp_ms: 10,
      });
      expect(h.controller.getLastOwnerPlayback()).toEqual({
        sessionId: closingSession,
        ownerBookId: "book-close",
      });
      expect(h.controller.getState().readAloudTimer.mode).toBe("15m");
      const snapshotsAfterClose: ReadAloudSleepTimerSnapshot[] = [];
      h.controller.onStateChanged((state) => snapshotsAfterClose.push(state.readAloudTimer));
      await h.controller.handleReaderWindowClosed("book-close");
      expect(h.controller.getLastOwnerPlayback()).toBeNull();
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "off",
        available: false,
        playback: "idle",
        lastChange: "cancelled",
      });
      expect(
        snapshotsAfterClose.some(
          (snapshot) =>
            snapshot.mode === "off" && snapshot.available && snapshot.ownerBookId !== null,
        ),
      ).toBe(false);

      // Overlay/Settings Stop with expected session during completed-session gap.
      await h.controller.speak({ text: "Overlay gap.", policy: "interrupt" }, "book-overlay");
      const overlaySession = h.controller.getActiveSpeechSessionId() ?? "";
      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-overlay");
      h.workerClient.emitStreamEvent({
        type: "completed",
        session_id: overlaySession,
        total_sentences: 1,
        timestamp_ms: 20,
      });
      expect(h.controller.getState().readAloudTimer.mode).toBe("15m");
      await dispatcher.dispatch("stop", {
        expectedSessionId: overlaySession,
        requesterBookId: "book-overlay",
      });
      expect(h.controller.getLastOwnerPlayback()).toBeNull();
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "off",
        available: false,
        playback: "idle",
      });

      // Tray Stop with no expected session during completed-session gap.
      await h.controller.speak({ text: "Tray gap.", policy: "interrupt" }, "book-tray");
      const traySession = h.controller.getActiveSpeechSessionId() ?? "";
      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-tray");
      h.workerClient.emitStreamEvent({
        type: "completed",
        session_id: traySession,
        total_sentences: 1,
        timestamp_ms: 30,
      });
      expect(h.controller.getState().readAloudTimer.mode).toBe("15m");
      await dispatcher.dispatch("stop");
      expect(h.controller.getLastOwnerPlayback()).toBeNull();
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "off",
        available: false,
        playback: "idle",
      });

      // Natural book end clears completed-owner availability and any armed minute timer.
      await h.controller.speak({ text: "Book end gap.", policy: "interrupt" }, "book-end");
      const bookEndSession = h.controller.getActiveSpeechSessionId() ?? "";
      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-end");
      h.workerClient.emitStreamEvent({
        type: "completed",
        session_id: bookEndSession,
        total_sentences: 1,
        timestamp_ms: 40,
      });
      await expect(
        h.controller.reportReadAloudChapterBoundary(
          { chapterKey: "spine:0", sectionIndex: 0, isBookEnd: true },
          "book-end",
        ),
      ).resolves.toEqual({ stopRequested: false });
      expect(h.controller.getLastOwnerPlayback()).toBeNull();
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "off",
        available: false,
        playback: "idle",
      });
    } finally {
      await h.controller.dispose();
    }
  });

  it("expires a playing timer on system wake when the deadline passed and preserves paused remainders", async () => {
    const h = createHarness();
    try {
      await h.controller.speak({ text: "Wake test.", policy: "interrupt" }, "book-1");
      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-1");
      h.timers.now += 20 * 60 * 1000;
      h.controller.handleSystemWake();
      expect(h.stopPlayback).toHaveBeenCalledWith({
        expectedSessionId: "sess-1",
        requesterBookId: "book-1",
      });
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "off",
        lastChange: "expired",
      });

      await h.controller.speak({ text: "Paused wake test.", policy: "interrupt" }, "book-2");
      const sessionId = h.controller.getActiveSpeechSessionId();
      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-2");
      await h.controller.controlSpeech({ action: "pause", session_id: sessionId ?? undefined });
      h.timers.now += 20 * 60 * 1000;
      h.controller.handleSystemWake();
      expect(h.stopPlayback).toHaveBeenCalledTimes(1);
      expect(h.controller.getState().readAloudTimer).toMatchObject({
        mode: "15m",
        remainingMs: 15 * 60 * 1000,
      });
    } finally {
      await h.controller.dispose();
    }
  });

  it("tracks active chapters, retargets end-of-chapter, and clears minute timers at natural book end", async () => {
    const h = createHarness();
    try {
      await h.controller.speak({ text: "Chapter one.", policy: "interrupt" }, "book-1");
      h.controller.reportReadAloudActiveChapter(
        { chapterKey: "ch-1", sectionIndex: 0, isFinalChapter: false },
        "book-1",
      );
      h.controller.setReadAloudSleepTimer({ mode: "end-of-chapter" }, "book-1");
      expect(h.controller.getState().readAloudTimer.endOfChapter).toEqual({
        chapterKey: "ch-1",
        isFinalChapter: false,
      });

      // Jumping to another chapter while playing retargets the target.
      h.controller.reportReadAloudActiveChapter(
        { chapterKey: "ch-2", sectionIndex: 2, isFinalChapter: true },
        "book-1",
      );
      expect(h.controller.getState().readAloudTimer.endOfChapter).toEqual({
        chapterKey: "ch-2",
        isFinalChapter: true,
      });

      await expect(
        h.controller.reportReadAloudChapterBoundary(
          { chapterKey: "ch-2", sectionIndex: 2, isBookEnd: true },
          "book-1",
        ),
      ).resolves.toEqual({ stopRequested: true });
      expect(h.stopPlayback).toHaveBeenCalledWith({
        expectedSessionId: "sess-1",
        requesterBookId: "book-1",
      });
      expect(h.controller.getState().readAloudTimer.mode).toBe("off");

      await h.controller.speak({ text: "Final chapter.", policy: "interrupt" }, "book-1");
      h.controller.setReadAloudSleepTimer({ mode: "15m" }, "book-1");
      await expect(
        h.controller.reportReadAloudChapterBoundary(
          { chapterKey: "ch-2", sectionIndex: 2, isBookEnd: true },
          "book-1",
        ),
      ).resolves.toEqual({ stopRequested: false });
      expect(h.controller.getState().readAloudTimer.mode).toBe("off");
    } finally {
      await h.controller.dispose();
    }
  });
});
