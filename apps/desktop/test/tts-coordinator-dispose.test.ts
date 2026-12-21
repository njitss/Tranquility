import type { TTSControlResponse, TTSSpeakResponse } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";

import {
  createCoordinatorHarness,
  flushPromises,
  makeHealth,
} from "./helpers/tts-coordinator-fixtures.js";

describe("Read-Aloud disposal", () => {
  it("cancels an active worker playback session on dispose and awaits cancellation", async () => {
    const { coordinator, workerClient } = createCoordinatorHarness();
    await coordinator.speakText({ text: "Active playback.", policy: "interrupt" });
    let resolveCancel!: (response: TTSControlResponse) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise<TTSControlResponse>((resolve) => {
          resolveCancel = resolve;
        }),
    );

    const disposePromise = coordinator.dispose();
    expect(workerClient.controlSpeech).toHaveBeenCalledWith({
      action: "cancel",
      session_id: "sess-1",
    });
    let resolved = false;
    void disposePromise.then(() => {
      resolved = true;
    });
    await flushPromises();
    expect(resolved).toBe(false);

    resolveCancel({ session_id: "sess-1", status: "cancelled", sentence_index: 0 });
    await expect(disposePromise).resolves.toBeUndefined();
    expect(resolved).toBe(true);
  });

  it("bounds a hung cancel request on dispose and ignores cancellation errors", async () => {
    vi.useFakeTimers();
    const { coordinator, workerClient } = createCoordinatorHarness();
    try {
      await coordinator.speakText({ text: "Hung cancel playback.", policy: "interrupt" });
      vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
        () => new Promise<TTSControlResponse>(() => {}),
      );
      const disposePromise = coordinator.dispose();
      let resolved = false;
      void disposePromise.then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(999);
      expect(resolved).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(disposePromise).resolves.toBeUndefined();

      const failing = createCoordinatorHarness();
      await failing.coordinator.speakText({
        text: "Rejecting cancel playback.",
        policy: "interrupt",
      });
      vi.mocked(failing.workerClient.controlSpeech).mockRejectedValueOnce(
        new Error("cancel failed"),
      );
      await expect(failing.coordinator.dispose()).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a ghost worker session from an in-flight speak during dispose", async () => {
    const { coordinator, workerClient } = createCoordinatorHarness();
    let resolveSpeak!: (response: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise<TTSSpeakResponse>((resolve) => {
          resolveSpeak = resolve;
        }),
    );

    const pendingSpeak = coordinator.speakText({
      text: "Pending before quit.",
      policy: "interrupt",
    });
    await flushPromises();
    expect(workerClient.speak).toHaveBeenCalledTimes(1);

    const disposePromise = coordinator.dispose();
    let disposed = false;
    void disposePromise.then(() => {
      disposed = true;
    });
    await flushPromises();
    expect(disposed).toBe(false);

    resolveSpeak({ session_id: "ghost-session", sentence_count: 1, status: "started" });
    await expect(disposePromise).resolves.toBeUndefined();
    expect(disposed).toBe(true);
    expect(workerClient.controlSpeech).toHaveBeenCalledWith({
      action: "cancel",
      session_id: "ghost-session",
    });
    await expect(pendingSpeak).resolves.toMatchObject({ session_id: "cancelled" });
  });

  it("bounds dispose when an in-flight speak never resolves", async () => {
    vi.useFakeTimers();
    try {
      const { coordinator, workerClient } = createCoordinatorHarness();
      vi.mocked(workerClient.speak).mockImplementationOnce(
        () => new Promise<TTSSpeakResponse>(() => {}),
      );
      void coordinator.speakText({ text: "Stuck speak.", policy: "interrupt" });
      await flushPromises();
      expect(workerClient.speak).toHaveBeenCalledTimes(1);
      const disposePromise = coordinator.dispose();
      let disposed = false;
      void disposePromise.then(() => {
        disposed = true;
      });
      await vi.advanceTimersByTimeAsync(999);
      expect(disposed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(disposePromise).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a Model-ready wait on dispose without further polls, timers, worker calls, or overlays", async () => {
    vi.useFakeTimers();
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness(undefined, {
      modelEvents: false,
    });
    try {
      vi.mocked(workerClient.health).mockResolvedValue(makeHealth("loading"));
      adapters.selectionCapture.nextSelection = "Pending selection.";
      const pending = coordinator.speakSelection();
      await flushPromises();
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: null,
      });
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      const healthCallsBeforePoll = vi.mocked(workerClient.health).mock.calls.length;
      await vi.advanceTimersByTimeAsync(499);
      expect(vi.mocked(workerClient.health)).toHaveBeenCalledTimes(healthCallsBeforePoll);
      await vi.advanceTimersByTimeAsync(1);
      expect(vi.mocked(workerClient.health)).toHaveBeenCalledTimes(healthCallsBeforePoll + 1);

      const healthCallsBeforeDispose = vi.mocked(workerClient.health).mock.calls.length;
      const overlayCount = overlays.length;
      coordinator.dispose();
      await expect(pending).resolves.toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(5000);
      expect(vi.mocked(workerClient.health)).toHaveBeenCalledTimes(healthCallsBeforeDispose);
      expect(workerClient.speak).not.toHaveBeenCalled();
      expect(overlays).toHaveLength(overlayCount);
    } finally {
      coordinator.dispose();
      vi.useRealTimers();
    }
  });
});
