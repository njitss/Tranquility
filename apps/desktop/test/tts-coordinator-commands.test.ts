import type { TTSControlResponse, TTSSpeakResponse } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";

import { createCoordinatorHarness } from "./helpers/tts-coordinator-fixtures.js";

describe("Read-Aloud playback commands", () => {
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

  it("ignores a stale cancellation response after a newer session becomes active", async () => {
    const { coordinator, overlays, workerClient, setNextControlResult } =
      createCoordinatorHarness();

    await coordinator.speakText({ text: "Old speech.", policy: "interrupt" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-1" });

    let resolveCancel!: (response: TTSControlResponse) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCancel = resolve;
        }),
    );
    const cancelPromise = coordinator.control({ action: "cancel" });
    await vi.waitFor(() => expect(resolveCancel).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "Newer speech.", policy: "interrupt" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-2" });

    resolveCancel({ session_id: "sess-1", status: "cancelled", sentence_index: 0 });
    await cancelPromise;

    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-2" });

    setNextControlResult({ session_id: "sess-2", status: "cancelled", sentence_index: 0 });
    await coordinator.control({ action: "cancel" });
    expect(overlays.at(-1)).toMatchObject({ phase: "idle", sessionId: null });

    coordinator.dispose();
  });

  it("clears the matching active session on an idle cancellation response with a null session id", async () => {
    const { coordinator, overlays, setNextControlResult } = createCoordinatorHarness();

    await coordinator.speakText({ text: "Old speech.", policy: "interrupt" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-1" });

    setNextControlResult({ session_id: null, status: "idle", sentence_index: 0 });
    await coordinator.control({ action: "cancel" });
    expect(overlays.at(-1)).toMatchObject({ phase: "idle", sessionId: null });

    coordinator.dispose();
  });
});
