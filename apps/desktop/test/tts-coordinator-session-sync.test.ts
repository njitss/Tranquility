import type { TTSSpeakResponse } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";

import { createCoordinatorHarness } from "./helpers/tts-coordinator-fixtures.js";

describe("Read-Aloud playback session sync", () => {
  it("does not unpause a session paused between its started event and a delayed speak response", async () => {
    const { coordinator, overlays, workerClient, emitStreamEvent } = createCoordinatorHarness();

    let resolveSpeak!: (response: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSpeak = resolve;
        }),
    );

    const pending = coordinator.speakText({ text: "Delayed speech.", policy: "interrupt" });
    await vi.waitFor(() => expect(resolveSpeak).toBeDefined());

    emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 1,
    });
    await coordinator.control({ action: "pause" });
    expect(overlays.at(-1)?.phase).toBe("paused");
    const overlayCountAfterPause = overlays.length;

    resolveSpeak({ session_id: "sess-1", sentence_count: 1, status: "started" });
    await pending;

    expect(overlays).toHaveLength(overlayCountAfterPause);
    expect(overlays.at(-1)?.phase).toBe("paused");

    coordinator.dispose();
  });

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
});
