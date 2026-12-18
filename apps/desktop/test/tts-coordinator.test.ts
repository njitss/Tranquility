import {
  DEFAULT_APP_SETTINGS,
  type OverlayViewState,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  type TTSStreamEvent,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { createMockAdapters } from "../src/main/adapters/mocks.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import { TTSQueueCoordinator } from "../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";

function createCoordinatorHarness() {
  const overlays: OverlayViewState[] = [];
  const streamListeners = new Set<(event: TTSStreamEvent) => void>();
  const adapters = createMockAdapters();
  let nextControlResult: TTSControlResponse | null = null;

  const workerClient: InferenceWorkerClientPort = {
    health: vi.fn(async () => ({
      status: "ok",
      version: "0.1.0",
      pid: 1,
      mock_mode: true,
      active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
      active_tts: {
        provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
        model_id: DEFAULT_APP_SETTINGS.tts.modelId,
        state: "ready",
        error_message: null,
      },
      playback_state: "idle",
    })),
    listProviders: vi.fn(async () => ({ stt: [], tts: [] })),
    loadModel: vi.fn(),
    unloadModel: vi.fn(),
    transcribe: vi.fn(),
    speak: vi.fn(
      async (_req: TTSSpeakRequest): Promise<TTSSpeakResponse> => ({
        session_id: "sess-1",
        sentence_count: 1,
        status: "started",
      }),
    ),
    controlSpeech: vi.fn(async (req: TTSControlRequest): Promise<TTSControlResponse> => {
      if (nextControlResult) {
        const res = nextControlResult;
        nextControlResult = null;
        return res;
      }
      return {
        session_id: req.session_id ?? "sess-1",
        status:
          req.action === "pause" ? "paused" : req.action === "cancel" ? "cancelled" : "speaking",
        sentence_index: req.sentence_index ?? 0,
      };
    }),
    subscribeToTtsStream: (listener) => {
      streamListeners.add(listener);
      return () => streamListeners.delete(listener);
    },
    close: vi.fn(),
  };

  const coordinator = new TTSQueueCoordinator({
    settingsStore: { get: () => structuredClone(DEFAULT_APP_SETTINGS) } as unknown as SettingsStore,
    workerClient,
    hotkeys: adapters.hotkeys,
    selectionCapture: adapters.selectionCapture,
    onOverlayUpdate: (overlay) => overlays.push(overlay),
  });
  coordinator.start();

  return {
    coordinator,
    overlays,
    workerClient,
    emitStreamEvent: (event: TTSStreamEvent) => {
      for (const listener of streamListeners) {
        listener(event);
      }
    },
    setNextControlResult: (res: TTSControlResponse) => {
      nextControlResult = res;
    },
  };
}

describe("TTSQueueCoordinator", () => {
  it("holds highlight/subtitle sync behind audio start when audioHostConnected is true and ignores buffered pause/resume jumps", async () => {
    const { coordinator, overlays, emitStreamEvent, setNextControlResult } =
      createCoordinatorHarness();

    coordinator.setAudioHostConnected(true);
    await coordinator.speakText({ text: "First.", policy: "interrupt" }, "book-1");
    emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 100,
    });

    // Worker buffers sentences 0, 1, 2 ahead while audio hasn't started sentence 1 or 2 yet.
    for (const [idx, text, total] of [
      [0, "First.", 1],
      [1, "Second.", 2],
      [2, "Third.", 3],
    ] as const) {
      emitStreamEvent({
        type: "sentence",
        session_id: "sess-1",
        sentence_index: idx,
        total_sentences: total,
        text,
        sample_rate: 24000,
        channels: 1,
        sample_format: "f32le",
        byte_length: 8,
        timestamp_ms: 101 + idx,
      });
    }

    expect(overlays.at(-1)?.sentenceIndex).toBe(0);
    expect(overlays.at(-1)?.subtitle).toBe("First.");

    // Audio host reports sentence 0 actually started playing -> totalSentences reflects cached 3.
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-1",
      sentence_index: 0,
      text: "First.",
      total_sentences: 1,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-1",
      sentenceIndex: 0,
      subtitle: "First.",
      totalSentences: 3,
    });

    // Pausing while worker cursor is buffered ahead at sentence 2 must NOT snap overlay ahead.
    emitStreamEvent({
      type: "paused",
      session_id: "sess-1",
      sentence_index: 2,
      timestamp_ms: 200,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "paused",
      sentenceIndex: 0,
      subtitle: "First.",
    });

    setNextControlResult({ session_id: "sess-1", status: "paused", sentence_index: 3 });
    await coordinator.control({ action: "pause", session_id: "sess-1" });
    expect(overlays.at(-1)).toMatchObject({
      phase: "paused",
      sentenceIndex: 0,
      subtitle: "First.",
    });

    // Resuming must keep sentenceIndex at 0 until audio actually starts sentence 1.
    emitStreamEvent({
      type: "resumed",
      session_id: "sess-1",
      sentence_index: 2,
      timestamp_ms: 210,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sentenceIndex: 0,
      subtitle: "First.",
    });

    setNextControlResult({ session_id: "sess-1", status: "speaking", sentence_index: 3 });
    await coordinator.control({ action: "resume", session_id: "sess-1" });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sentenceIndex: 0,
      subtitle: "First.",
    });

    // Now audio host actually starts playing sentence 1 -> overlay advances to 1.
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-1",
      sentence_index: 1,
      text: "Second.",
      total_sentences: 3,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sentenceIndex: 1,
      subtitle: "Second.",
      totalSentences: 3,
    });

    coordinator.dispose();
  });

  it("adopts an audio-started session while speakText is still pending and keeps the owner and total stable", async () => {
    const { coordinator, overlays, workerClient, emitStreamEvent } = createCoordinatorHarness();
    coordinator.setAudioHostConnected(true);

    let resolveSpeak!: (res: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSpeak = resolve;
        }),
    );
    const pending = coordinator.speakText({ text: "First.", policy: "interrupt" }, "book-1");
    await vi.waitFor(() => expect(resolveSpeak).toBeDefined());

    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early-audio",
      sentence_index: 0,
      text: "First.",
      total_sentences: 1,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-early-audio",
      ownerBookId: "book-1",
      sentenceIndex: 0,
      subtitle: "First.",
      totalSentences: 1,
    });
    emitStreamEvent({
      type: "sentence",
      session_id: "sess-early-audio",
      sentence_index: 1,
      total_sentences: 2,
      text: "Second buffered.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 150,
    });
    expect(overlays.at(-1)).toMatchObject({
      sentenceIndex: 0,
      subtitle: "First.",
    });

    resolveSpeak({ session_id: "sess-early-audio", sentence_count: 1, status: "started" });
    await pending;
    expect(coordinator.getActiveOwnerBookId()).toBe("book-1");
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-early-audio",
      sentenceIndex: 0,
      subtitle: "First.",
    });

    coordinator.dispose();
  });

  it("ignores stale/terminal/superseded sessions, adopts active non-terminal sessions, and handles backward seek", async () => {
    const { coordinator, overlays, workerClient, emitStreamEvent } = createCoordinatorHarness();
    coordinator.setAudioHostConnected(true);

    // 1. Adopt an active non-terminal session whose audio starts before metadata "started" event arrives
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early",
      sentence_index: 0,
      text: "Early sentence.",
      total_sentences: 2,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-early",
      sentenceIndex: 0,
      subtitle: "Early sentence.",
    });

    // Advance then seek backward within the same session
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early",
      sentence_index: 1,
      text: "Second early.",
      total_sentences: 2,
    });
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early",
      sentence_index: 0,
      text: "Early sentence.",
      total_sentences: 2,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-early",
      sentenceIndex: 0,
      subtitle: "Early sentence.",
    });

    // 2. While a new speakText() is awaiting worker, late progress from the superseded session is ignored
    let resolveNextSpeak!: (res: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNextSpeak = resolve;
        }),
    );
    const speakPromise = coordinator.speakText(
      { text: "New book.", policy: "interrupt" },
      "book-2",
    );
    await vi.waitFor(() => expect(resolveNextSpeak).toBeDefined());

    const countBeforeStale = overlays.length;
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early",
      sentence_index: 1,
      text: "Stale from superseded session.",
      total_sentences: 2,
    });
    expect(overlays).toHaveLength(countBeforeStale);

    resolveNextSpeak({ session_id: "sess-2", sentence_count: 1, status: "started" });
    await speakPromise;

    // 3. Stale progress from sess-early while sess-2 is active is ignored
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early",
      sentence_index: 0,
      text: "Stale.",
      total_sentences: 2,
    });
    expect(overlays.at(-1)?.sessionId).toBe("sess-2");

    // 4. Terminal session progress is ignored even after activeSessionId clears
    emitStreamEvent({
      type: "completed",
      session_id: "sess-2",
      total_sentences: 1,
      timestamp_ms: 500,
    });
    const countAfterComplete = overlays.length;
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-2",
      sentence_index: 0,
      text: "Late after complete.",
      total_sentences: 1,
    });
    expect(overlays).toHaveLength(countAfterComplete);

    coordinator.dispose();
  });

  it("does not re-adopt a prior session from a late WebSocket sentence frame or superseded speak response while starting a new one", async () => {
    const { coordinator, overlays, workerClient, emitStreamEvent } = createCoordinatorHarness();
    coordinator.setAudioHostConnected(true);

    // 1. Start and handle sess-1
    await coordinator.speakText({ text: "Old book.", policy: "interrupt" }, "book-1");
    emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 100,
    });
    expect(coordinator.getActiveOwnerBookId()).toBe("book-1");

    // 2. Start speakText for book-2; hold workerClient.speak while activeSessionId is null & pendingOwnerBookId = "book-2"
    let resolveSpeak2!: (res: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSpeak2 = resolve;
        }),
    );
    const speak2Promise = coordinator.speakText(
      { text: "New book.", policy: "interrupt" },
      "book-2",
    );
    await vi.waitFor(() => expect(resolveSpeak2).toBeDefined());

    const overlaysBeforeLateFrame = overlays.length;
    emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 0,
      total_sentences: 1,
      text: "Late from old session.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 150,
    });
    expect(overlays).toHaveLength(overlaysBeforeLateFrame);
    expect(coordinator.getActiveOwnerBookId()).toBeNull();

    // 3. Supersede speak2 with speak3 before speak2 resolves; stale speak2 response must be marked terminal before cancel
    let resolveSpeak3!: (res: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSpeak3 = resolve;
        }),
    );
    const speak3Promise = coordinator.speakText(
      { text: "Third book.", policy: "interrupt" },
      "book-3",
    );
    await vi.waitFor(() => expect(resolveSpeak3).toBeDefined());

    resolveSpeak2({ session_id: "sess-stale", sentence_count: 1, status: "started" });
    await expect(speak2Promise).resolves.toEqual({
      session_id: "cancelled",
      sentence_count: 0,
      status: "queued",
    });
    expect(workerClient.controlSpeech).toHaveBeenCalledWith({
      action: "cancel",
      session_id: "sess-stale",
    });

    const overlaysBeforeStaleStream = overlays.length;
    emitStreamEvent({
      type: "sentence",
      session_id: "sess-stale",
      sentence_index: 0,
      total_sentences: 1,
      text: "Ghost from stale speak2.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 200,
    });
    expect(overlays).toHaveLength(overlaysBeforeStaleStream);
    expect(coordinator.getActiveOwnerBookId()).toBeNull();

    resolveSpeak3({ session_id: "sess-3", sentence_count: 1, status: "started" });
    await speak3Promise;
    expect(coordinator.getActiveOwnerBookId()).toBe("book-3");

    coordinator.dispose();
  });

  it("handles generic Play/Pause toggle and Stop cancellation to idle", async () => {
    const { coordinator, overlays, workerClient } = createCoordinatorHarness();

    await coordinator.speakText({ text: "One. Two.", policy: "interrupt" });

    await coordinator.handleReadAloudCommand("toggle_play_pause");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "pause",
      session_id: "sess-1",
    });
    expect(overlays.at(-1)).toMatchObject({ phase: "paused", sessionId: "sess-1" });

    await coordinator.handleReadAloudCommand("toggle_play_pause");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "resume",
      session_id: "sess-1",
    });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-1" });

    await coordinator.handleReadAloudCommand("stop");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "idle",
      sessionId: null,
      ownerBookId: null,
    });

    // Commands on idle sessions are safe no-ops.
    const controlsBeforeIdle = vi.mocked(workerClient.controlSpeech).mock.calls.length;
    await coordinator.handleReadAloudCommand("toggle_play_pause");
    await coordinator.handleReadAloudCommand("next_sentence");
    await coordinator.handleReadAloudCommand("stop");
    expect(vi.mocked(workerClient.controlSpeech).mock.calls).toHaveLength(controlsBeforeIdle);

    coordinator.dispose();
  });

  it("handles generic Previous/Next Sentence boundaries, clamps previous at 0, and stops at last", async () => {
    const { coordinator, workerClient, emitStreamEvent } = createCoordinatorHarness();
    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-1",
      sentence_count: 3,
      status: "started",
    });

    await coordinator.speakText({ text: "Zero. One. Two.", policy: "interrupt" });
    emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 2,
      total_sentences: 3,
      text: "Two.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 100,
    });
    vi.mocked(workerClient.controlSpeech).mockClear();

    await coordinator.handleReadAloudCommand("previous_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "seek_sentence",
      sentence_index: 1,
      session_id: "sess-1",
    });
    await coordinator.handleReadAloudCommand("previous_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "seek_sentence",
      sentence_index: 0,
      session_id: "sess-1",
    });
    await coordinator.handleReadAloudCommand("previous_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "seek_sentence",
      sentence_index: 0,
      session_id: "sess-1",
    });

    await coordinator.handleReadAloudCommand("next_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "seek_sentence",
      sentence_index: 1,
      session_id: "sess-1",
    });
    await coordinator.handleReadAloudCommand("next_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "seek_sentence",
      sentence_index: 2,
      session_id: "sess-1",
    });

    await coordinator.handleReadAloudCommand("next_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(coordinator.getActivePlayback()).toEqual({ sessionId: null, ownerBookId: null });

    coordinator.dispose();
  });

  it("serializes rapid generic commands in order and ignores stale responses after a newer session starts", async () => {
    const { coordinator, overlays, workerClient, emitStreamEvent } = createCoordinatorHarness();
    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-1",
      sentence_count: 3,
      status: "started",
    });

    await coordinator.speakText({ text: "Zero. One. Two.", policy: "interrupt" });
    emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 2,
      total_sentences: 3,
      text: "Two.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 100,
    });
    vi.mocked(workerClient.controlSpeech).mockClear();

    const firstPrevious = coordinator.handleReadAloudCommand("previous_sentence");
    const secondPrevious = coordinator.handleReadAloudCommand("previous_sentence");
    await Promise.all([firstPrevious, secondPrevious]);
    expect(vi.mocked(workerClient.controlSpeech).mock.calls.map(([req]) => req)).toEqual([
      { action: "seek_sentence", sentence_index: 1, session_id: "sess-1" },
      { action: "seek_sentence", sentence_index: 0, session_id: "sess-1" },
    ]);

    // Generic Paragraph commands are safe no-ops (arbitrary text has no Paragraph metadata).
    const callsBeforeParagraph = vi.mocked(workerClient.controlSpeech).mock.calls.length;
    await coordinator.handleReadAloudCommand("previous_paragraph");
    await coordinator.handleReadAloudCommand("next_paragraph");
    expect(vi.mocked(workerClient.controlSpeech).mock.calls).toHaveLength(callsBeforeParagraph);

    let resolvePause!: (res: TTSControlResponse) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePause = resolve;
        }),
    );
    const stalePause = coordinator.handleReadAloudCommand("toggle_play_pause");
    await vi.waitFor(() => expect(resolvePause).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "New session.", policy: "interrupt" });
    resolvePause({ session_id: "sess-1", status: "paused", sentence_index: 0 });
    await stalePause;

    expect(coordinator.getActivePlayback()).toEqual({ sessionId: "sess-2", ownerBookId: null });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
    });

    coordinator.dispose();
  });

  it("does not clear a newer session when a stale cancel request rejects", async () => {
    const { coordinator, overlays, workerClient } = createCoordinatorHarness();
    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-1",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "Old.", policy: "interrupt" }, "book-1");

    let rejectCancel!: (err: Error) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectCancel = reject;
        }),
    );
    const staleCancel = coordinator.control({ action: "cancel", session_id: "sess-1" });
    await vi.waitFor(() => expect(rejectCancel).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "New.", policy: "interrupt" }, "book-2");

    rejectCancel(new Error("unknown_session"));
    await expect(staleCancel).rejects.toThrow("unknown_session");

    expect(coordinator.getActivePlayback()).toEqual({
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });

    coordinator.dispose();
  });

  it("does not clear a newer session when a cancel without session_id succeeds after new speech starts", async () => {
    const { coordinator, overlays, workerClient } = createCoordinatorHarness();

    let resolveCancel!: (res: TTSControlResponse) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCancel = resolve;
        }),
    );
    const idleCancel = coordinator.control({ action: "cancel" });
    await vi.waitFor(() => expect(resolveCancel).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "New.", policy: "interrupt" }, "book-2");

    resolveCancel({ session_id: "sess-old", status: "cancelled", sentence_index: 0 });
    await idleCancel;

    expect(coordinator.getActivePlayback()).toEqual({
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });

    coordinator.dispose();
  });

  it("does not clear a newer session when a cancel without session_id rejects after new speech starts", async () => {
    const { coordinator, overlays, workerClient } = createCoordinatorHarness();

    let rejectCancel!: (err: Error) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectCancel = reject;
        }),
    );
    const idleCancel = coordinator.control({ action: "cancel" });
    await vi.waitFor(() => expect(rejectCancel).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "New.", policy: "interrupt" }, "book-2");

    rejectCancel(new Error("no_active_session"));
    await expect(idleCancel).rejects.toThrow("no_active_session");

    expect(coordinator.getActivePlayback()).toEqual({
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });

    coordinator.dispose();
  });

  it("does not clear a newer session when stopIfOwnedByBook cancel rejects after another book starts", async () => {
    const { coordinator, overlays, workerClient } = createCoordinatorHarness();
    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-1",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "Old.", policy: "interrupt" }, "book-1");

    let rejectCancel!: (err: Error) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectCancel = reject;
        }),
    );
    const stopOldBook = coordinator.stopIfOwnedByBook("book-1");
    await vi.waitFor(() => expect(rejectCancel).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "New.", policy: "interrupt" }, "book-2");

    rejectCancel(new Error("unknown_session"));
    await expect(stopOldBook).resolves.toBe(true);

    expect(coordinator.getActivePlayback()).toEqual({
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });

    coordinator.dispose();
  });
});
