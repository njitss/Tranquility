import type { TTSSpeakResponse } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanupControllerHarnessDirs,
  createControllerHarness,
} from "./helpers/coordinators-fixtures.js";

afterEach(cleanupControllerHarnessDirs);

describe("Read-Aloud Reading Room owner routing", () => {
  it("tracks Reading Room ownerBookId, enforces latest-request-wins, and stops playback only when the owning window closes", async () => {
    const { controller, workerClient } = await createControllerHarness();
    workerClient.ttsState = "ready";

    await controller.speak({ text: "Book A sentence 1." }, "book-a");
    expect(controller.getActiveOwnerBookId()).toBe("book-a");
    expect(controller.getState().overlay.ownerBookId).toBe("book-a");

    // Closing a non-owning book window does not cancel Book A's Read-Aloud
    await controller.handleReaderWindowClosed("book-b");
    expect(workerClient.controlCalls).toHaveLength(0);
    expect(controller.getActiveOwnerBookId()).toBe("book-a");

    // Latest-request-wins: Book B takes ownership from Book A
    await controller.speak({ text: "Book B sentence 1." }, "book-b");
    expect(controller.getActiveOwnerBookId()).toBe("book-b");
    expect(controller.getState().overlay.ownerBookId).toBe("book-b");

    // Closing Book A now does not cancel Book B
    await controller.handleReaderWindowClosed("book-a");
    expect(workerClient.controlCalls).toHaveLength(0);

    // Closing Book B cancels its active Read-Aloud session
    await controller.handleReaderWindowClosed("book-b");
    expect(workerClient.controlCalls).toHaveLength(1);
    expect(workerClient.controlCalls[0]?.action).toBe("cancel");
    expect(controller.getActiveOwnerBookId()).toBeNull();
    expect(controller.getState().overlay.ownerBookId).toBeNull();

    // External (MCP) session starting on the stream has null ownerBookId
    workerClient.emitStreamEvent({
      type: "started",
      session_id: "mcp-session-1",
      total_sentences: 1,
      timestamp_ms: Date.now(),
    });
    expect(controller.getActiveOwnerBookId()).toBeNull();
    expect(controller.getState().overlay.ownerBookId).toBeNull();

    await controller.dispose();
  });

  it("clears last-owner routing on manual Stop, owner window close, and dispose while keeping completed-session routing", async () => {
    const { controller, workerClient } = await createControllerHarness();
    workerClient.ttsState = "ready";

    await controller.speak({ text: "Book A sentence 1." }, "book-a");
    workerClient.emitStreamEvent({
      type: "completed",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 100,
    });
    expect(controller.getLastOwnerPlayback()).toEqual({
      sessionId: "sess-1",
      ownerBookId: "book-a",
    });

    // Closing an unrelated book window leaves the completed owner routing intact.
    await controller.handleReaderWindowClosed("book-b");
    expect(controller.getLastOwnerPlayback()).toEqual({
      sessionId: "sess-1",
      ownerBookId: "book-a",
    });

    // Closing the owner window clears stale late-stop routing.
    await controller.handleReaderWindowClosed("book-a");
    expect(controller.getLastOwnerPlayback()).toBeNull();

    // Normal manual Stop clears last-owner routing once active playback cancels.
    workerClient.speakHook = async () => ({
      session_id: "sess-stop",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Book B sentence 1." }, "book-b");
    await controller.controlSpeech({ action: "cancel", session_id: "sess-stop" });
    expect(controller.getLastOwnerPlayback()).toBeNull();

    // Dispose clears any remaining completed-session routing.
    workerClient.speakHook = async () => ({
      session_id: "sess-dispose",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Book C sentence 1." }, "book-c");
    workerClient.emitStreamEvent({
      type: "completed",
      session_id: "sess-dispose",
      total_sentences: 1,
      timestamp_ms: 200,
    });
    expect(controller.getLastOwnerPlayback()).toEqual({
      sessionId: "sess-dispose",
      ownerBookId: "book-c",
    });
    await controller.dispose();
    expect(controller.getLastOwnerPlayback()).toBeNull();
  });

  it("handles concurrent speakText calls without stale overwrite and cancels ghost audio when owning window closes mid-load", async () => {
    const { controller, workerClient } = await createControllerHarness();
    workerClient.ttsState = "ready";

    // 1. Concurrent speakText: Book A starts, Book B starts before Book A resolves -> Book B stays owner
    let resolveBookA: ((res: TTSSpeakResponse) => void) | undefined;
    let callCount = 0;
    workerClient.speakHook = (req) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveBookA = resolve;
        });
      }
      return Promise.resolve({
        session_id: req.text.includes("Book B") ? "sess-b" : "sess-c",
        sentence_count: 1,
        status: "started",
      });
    };

    const bookAPromise = controller.speak({ text: "Book A sentence." }, "book-a");
    await vi.waitFor(() => expect(resolveBookA).toBeDefined());

    await controller.speak({ text: "Book B sentence." }, "book-b");
    expect(controller.getActiveOwnerBookId()).toBe("book-b");

    // Stale Book A resolves later -> must NOT overwrite Book B ownership
    resolveBookA?.({ session_id: "sess-a", sentence_count: 1, status: "started" });
    await bookAPromise;
    expect(controller.getActiveOwnerBookId()).toBe("book-b");
    expect(controller.getState().overlay.sessionId).toBe("sess-b");

    // 2. Window closes while speak() is in flight -> cancels ghost session on resolve
    let resolveBookC: ((res: TTSSpeakResponse) => void) | undefined;
    workerClient.speakHook = () =>
      new Promise((resolve) => {
        resolveBookC = resolve;
      });
    workerClient.controlCalls.length = 0;

    const bookCPromise = controller.speak({ text: "Book C sentence." }, "book-c");
    await vi.waitFor(() => expect(resolveBookC).toBeDefined());

    await controller.handleReaderWindowClosed("book-c");
    resolveBookC?.({ session_id: "sess-c-ghost", sentence_count: 1, status: "started" });
    await bookCPromise;

    expect(
      workerClient.controlCalls.some(
        (c) => c.action === "cancel" && c.session_id === "sess-c-ghost",
      ),
    ).toBe(true);
    expect(controller.getActiveOwnerBookId()).toBeNull();

    await controller.dispose();
  });
});
