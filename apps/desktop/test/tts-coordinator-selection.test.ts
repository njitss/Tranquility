import type { TTSControlRequest, TTSControlResponse } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";

import { SelectionCaptureError } from "../src/main/adapters/platform/darwin.js";

import { TRANSIENT_OVERLAY_ERROR_MS } from "../src/main/core/tts-coordinator.js";

import { createCoordinatorHarness } from "./helpers/tts-coordinator-fixtures.js";

describe("Read-Aloud selection speech", () => {
  it("speaks trimmed selection, ignores blank selection, and discards stale selection captures", async () => {
    const { coordinator, workerClient, adapters } = createCoordinatorHarness();

    adapters.selectionCapture.nextSelection = "   ";
    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(workerClient.speak).not.toHaveBeenCalled();

    let resolveFirst!: (text: string | null) => void;
    let resolveSecond!: (text: string | null) => void;
    const capture = vi
      .spyOn(adapters.selectionCapture, "captureSelectedText")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const first = coordinator.speakSelection();
    const second = coordinator.speakSelection();

    resolveSecond("  Newer selection.  ");
    await second;
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(workerClient.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Newer selection." }),
    );

    resolveFirst("Stale selection.");
    await expect(first).resolves.toBeNull();
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(2);

    coordinator.dispose();
  });

  it("re-triggers selection speech while a previous session is still active", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();

    adapters.selectionCapture.nextSelection = "First selection.";
    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-1" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", subtitle: "First selection." });

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "queued",
    });
    adapters.selectionCapture.nextSelection = "Replacement selection.";
    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-2" });
    expect(workerClient.speak).toHaveBeenCalledTimes(2);
    expect(workerClient.speak).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "Replacement selection." }),
    );
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      subtitle: "Replacement selection.",
    });

    coordinator.dispose();
  });

  it("speaks a fresh selection again after the previous selection session completes", async () => {
    const { coordinator, overlays, workerClient, adapters, emitStreamEvent } =
      createCoordinatorHarness();

    adapters.selectionCapture.nextSelection = "First selection.";
    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-1" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", subtitle: "First selection." });

    emitStreamEvent({
      type: "completed",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 100,
    });
    expect(overlays.at(-1)).toMatchObject({ phase: "idle", sessionId: null });

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    adapters.selectionCapture.nextSelection = "Second selection.";
    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-2" });
    expect(workerClient.speak).toHaveBeenCalledTimes(2);
    expect(workerClient.speak).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "Second selection." }),
    );
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      subtitle: "Second selection.",
    });

    coordinator.dispose();
  });

  it("shows a transient No text selected error for blank selection without calling TTS and auto-clears", async () => {
    vi.useFakeTimers();
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    try {
      adapters.selectionCapture.nextSelection = "   ";
      await expect(coordinator.speakSelection()).resolves.toBeNull();
      expect(workerClient.speak).not.toHaveBeenCalled();
      expect(overlays.at(-1)).toMatchObject({
        phase: "error",
        errorMessage: "No text selected.",
        sessionId: null,
      });

      await vi.advanceTimersByTimeAsync(TRANSIENT_OVERLAY_ERROR_MS - 1);
      expect(overlays.at(-1)?.phase).toBe("error");
      await vi.advanceTimersByTimeAsync(1);
      expect(overlays.at(-1)).toMatchObject({
        phase: "idle",
        errorMessage: null,
        sessionId: null,
      });
    } finally {
      coordinator.dispose();
      vi.useRealTimers();
    }
  });

  it("cancels the transient error timer when a newer speech state arrives", async () => {
    vi.useFakeTimers();
    const { coordinator, overlays, adapters } = createCoordinatorHarness();
    try {
      adapters.selectionCapture.nextSelection = "";
      await coordinator.speakSelection();
      adapters.selectionCapture.nextSelection = "Fresh selection.";
      await coordinator.speakSelection();
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Fresh selection.",
      });

      await vi.advanceTimersByTimeAsync(TRANSIENT_OVERLAY_ERROR_MS);
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Fresh selection.",
      });
    } finally {
      coordinator.dispose();
      vi.useRealTimers();
    }
  });

  it("cancels a pending transient error timer when a later error is reported and after dispose", async () => {
    vi.useFakeTimers();
    const { coordinator, overlays, adapters } = createCoordinatorHarness();
    try {
      adapters.selectionCapture.nextSelection = "   ";
      await expect(coordinator.speakSelection()).resolves.toBeNull();
      expect(overlays.at(-1)).toMatchObject({
        phase: "error",
        errorMessage: "No text selected.",
      });

      vi.spyOn(adapters.selectionCapture, "captureSelectedText").mockRejectedValueOnce(
        new Error("Selection capture failed"),
      );
      await expect(coordinator.speakSelection()).resolves.toBeNull();
      expect(overlays.at(-1)).toMatchObject({
        phase: "error",
        errorMessage: "Couldn't read the selected text.",
      });

      await vi.advanceTimersByTimeAsync(TRANSIENT_OVERLAY_ERROR_MS + 100);
      expect(overlays.at(-1)).toMatchObject({
        phase: "error",
        errorMessage: "Couldn't read the selected text.",
      });

      adapters.selectionCapture.nextSelection = "   ";
      await expect(coordinator.speakSelection()).resolves.toBeNull();
      const overlayCount = overlays.length;
      coordinator.dispose();
      await vi.advanceTimersByTimeAsync(TRANSIENT_OVERLAY_ERROR_MS + 100);
      expect(overlays).toHaveLength(overlayCount);
    } finally {
      coordinator.dispose();
      vi.useRealTimers();
    }
  });

  it("maps selection capture failures to exact Overlay Pill copy", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    const capture = vi.spyOn(adapters.selectionCapture, "captureSelectedText");

    capture.mockRejectedValueOnce(
      new SelectionCaptureError("permission-denied", "Selection capture permission denied"),
    );
    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Couldn't read the selected text. Check Accessibility permissions in Settings.",
      sessionId: null,
    });

    capture.mockRejectedValueOnce(new Error("Selection capture failed"));
    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Couldn't read the selected text.",
      sessionId: null,
    });
    expect(workerClient.speak).not.toHaveBeenCalled();

    coordinator.dispose();
  });

  it("ignores a stale selection capture rejection after a newer selection request wins", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();

    let rejectFirst!: (error: Error) => void;
    let resolveSecond!: (text: string | null) => void;
    vi.spyOn(adapters.selectionCapture, "captureSelectedText")
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const first = coordinator.speakSelection();
    const second = coordinator.speakSelection();

    resolveSecond("Newer selection.");
    await second;
    expect(workerClient.speak).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("Stale capture timed out"));
    await expect(first).resolves.toBeNull();
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(overlays.some((overlay) => overlay.phase === "error")).toBe(false);

    coordinator.dispose();
  });

  it("does not let a stale selection error cancel or overwrite a newer successful selection", async () => {
    const { coordinator, overlays, workerClient, adapters, emitStreamEvent } =
      createCoordinatorHarness();

    await coordinator.speakText({ text: "Old speech.", policy: "interrupt" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-1" });

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    vi.spyOn(adapters.selectionCapture, "captureSelectedText")
      .mockRejectedValueOnce(new Error("Selection capture failed"))
      .mockResolvedValueOnce("Newer selection.");

    let resolveCancel!: (response: TTSControlResponse) => void;
    let cancelRequest: TTSControlRequest | null = null;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      (request) =>
        new Promise((resolve) => {
          cancelRequest = request;
          resolveCancel = resolve;
        }),
    );

    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(resolveCancel).toBeDefined());
    expect(cancelRequest).toMatchObject({ action: "cancel", session_id: "sess-1" });

    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-2" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-2" });

    resolveCancel({ session_id: "sess-1", status: "cancelled", sentence_index: 0 });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-2" });
    expect(overlays.some((overlay) => overlay.phase === "error")).toBe(false);

    emitStreamEvent({
      type: "sentence",
      session_id: "sess-2",
      sentence_index: 0,
      total_sentences: 1,
      text: "Newer sentence.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 300,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      subtitle: "Newer sentence.",
    });

    coordinator.dispose();
  });

  it("preserves a newer selection error when a stale cancellation response resolves", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();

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

    vi.spyOn(adapters.selectionCapture, "captureSelectedText").mockResolvedValueOnce(
      "Newer selection.",
    );
    vi.mocked(workerClient.speak).mockRejectedValueOnce(new Error("Newer selection failed"));

    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Newer selection failed",
    });

    resolveCancel({ session_id: "sess-1", status: "cancelled", sentence_index: 0 });
    await cancelPromise;

    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Newer selection failed",
    });

    coordinator.dispose();
  });
});
