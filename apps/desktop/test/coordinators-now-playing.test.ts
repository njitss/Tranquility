import type { ReadAloudCommandMessage } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ReadAloudNowPlayingAdapter,
  ReadAloudNowPlayingPresentation,
  ReadAloudNowPlayingRemoteCommand,
} from "../src/main/adapters/interfaces.js";
import { ReadAloudCommandDispatcher } from "../src/main/core/read-aloud-command-dispatcher.js";
import {
  cleanupControllerHarnessDirs,
  createControllerHarness,
} from "./helpers/coordinators-fixtures.js";

afterEach(cleanupControllerHarnessDirs);

const createHarness = createControllerHarness;

class FakeNowPlayingAdapter implements ReadAloudNowPlayingAdapter {
  public started = false;
  public disposed = false;
  public available = true;
  public records: Array<
    { type: "update"; presentation: ReadAloudNowPlayingPresentation } | { type: "clear" }
  > = [];
  private remoteListener: ((command: ReadAloudNowPlayingRemoteCommand) => void) | null = null;
  private readonly availabilityListeners = new Set<(available: boolean) => void>();

  start(onRemoteCommand: (command: ReadAloudNowPlayingRemoteCommand) => void): void {
    this.started = true;
    this.remoteListener = onRemoteCommand;
  }

  update(presentation: ReadAloudNowPlayingPresentation): void {
    this.records.push({ type: "update", presentation: { ...presentation } });
  }

  clear(): void {
    this.records.push({ type: "clear" });
  }

  isAvailable(): boolean {
    return this.available;
  }

  subscribeAvailability(listener: (available: boolean) => void): () => void {
    this.availabilityListeners.add(listener);
    return () => {
      this.availabilityListeners.delete(listener);
    };
  }

  setAvailable(available: boolean): void {
    if (this.available === available) {
      return;
    }
    this.available = available;
    for (const listener of [...this.availabilityListeners]) {
      listener(available);
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
  }

  emitRemote(command: ReadAloudNowPlayingRemoteCommand): void {
    this.remoteListener?.(command);
  }
}

describe("Read-Aloud Now Playing coordination", () => {
  it("publishes native Now Playing bridge availability in AppController state", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    nowPlaying.available = false;
    const { controller } = await createHarness({ nowPlaying });

    expect(controller.getState().nativeNowPlayingAvailable).toBe(false);
    nowPlaying.setAvailable(true);
    expect(controller.getState().nativeNowPlayingAvailable).toBe(true);
    nowPlaying.setAvailable(false);
    expect(controller.getState().nativeNowPlayingAvailable).toBe(false);

    await controller.dispose();
  });

  it("advertises Read-Aloud Now Playing across playback, sentence, pause, owner, and terminal state transitions", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    const { controller, workerClient } = await createHarness({ nowPlaying });
    workerClient.ttsState = "ready";

    expect(nowPlaying.started).toBe(true);
    expect(nowPlaying.records).toEqual([]);

    await controller.speak({ text: "Book A sentence 1." }, "book-a");
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "playing",
        title: "Book A sentence 1.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    });

    workerClient.emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      text: "Second sentence.",
      timestamp_ms: 100,
    });
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "playing",
        title: "Second sentence.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    });

    workerClient.emitStreamEvent({
      type: "paused",
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      timestamp_ms: 110,
    });
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "paused",
        title: "Second sentence.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    });

    workerClient.emitStreamEvent({
      type: "resumed",
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      timestamp_ms: 120,
    });
    expect(nowPlaying.records.at(-1)).toMatchObject({
      type: "update",
      presentation: { state: "playing", ownerBookId: "book-a" },
    });

    workerClient.emitStreamEvent({
      type: "completed",
      session_id: "sess-1",
      total_sentences: 2,
      timestamp_ms: 130,
    });
    expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" });

    workerClient.speakHook = async () => ({
      session_id: "sess-book-b",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Book B sentence 1." }, "book-b");
    expect(nowPlaying.records.at(-1)).toMatchObject({
      type: "update",
      presentation: { ownerBookId: "book-b", title: "Book B sentence 1." },
    });

    workerClient.emitStreamEvent({
      type: "cancelled",
      session_id: "sess-book-b",
      total_sentences: 1,
      timestamp_ms: 140,
    });
    expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" });

    workerClient.speakHook = async () => ({
      session_id: "sess-stop",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Stop me." }, "book-c");
    await controller.controlSpeech({ action: "cancel", session_id: "sess-stop" });
    expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" });

    workerClient.speakHook = async () => ({
      session_id: "sess-error",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Fail me." }, "book-d");
    workerClient.emitStreamEvent({
      type: "error",
      session_id: "sess-error",
      message: "speech failed",
      timestamp_ms: 150,
    });
    expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" });

    workerClient.speakHook = async () => ({
      session_id: "sess-dispose",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Dispose me." }, "book-e");
    const clearCount = nowPlaying.records.filter((record) => record.type === "clear").length;
    await controller.dispose();
    expect(nowPlaying.records.filter((record) => record.type === "clear")).toHaveLength(
      clearCount + 1,
    );
    expect(nowPlaying.disposed).toBe(true);
  });

  it("toggles Read-Aloud through native Now Playing remote commands including paused resume and ignores idle commands", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    const { controller, workerClient } = await createHarness({ nowPlaying });
    workerClient.ttsState = "ready";

    nowPlaying.emitRemote("toggle");
    expect(workerClient.controlCalls).toEqual([]);

    await controller.speak({ text: "Pause and resume me." }, "book-a");
    const handled: string[] = [];
    controller.setReadAloudCommandHandler(async (command) => {
      handled.push(command);
      await controller.dispatchGenericReadAloudCommand(command);
    });

    nowPlaying.emitRemote("toggle");
    await vi.waitFor(() => expect(workerClient.controlCalls).toHaveLength(1));
    expect(workerClient.controlCalls[0]).toMatchObject({
      action: "pause",
      session_id: "sess-1",
    });
    expect(controller.getState().overlay.phase).toBe("paused");
    expect(handled).toEqual(["toggle_play_pause"]);

    nowPlaying.emitRemote("toggle");
    await vi.waitFor(() => expect(workerClient.controlCalls).toHaveLength(2));
    expect(workerClient.controlCalls[1]).toMatchObject({
      action: "resume",
      session_id: "sess-1",
    });
    expect(controller.getState().overlay.phase).toBe("speaking");

    nowPlaying.emitRemote("play");
    nowPlaying.emitRemote("pause");
    await vi.waitFor(() => expect(workerClient.controlCalls).toHaveLength(3));
    expect(workerClient.controlCalls[2]).toMatchObject({ action: "pause" });
    expect(handled).toEqual(["toggle_play_pause", "toggle_play_pause", "toggle_play_pause"]);

    await controller.dispose();
  });

  it("routes native Now Playing next, previous, and stop to the active owner and releases ownership on stop", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    const { controller, workerClient } = await createHarness({ nowPlaying });
    workerClient.ttsState = "ready";
    const sent: Array<{ bookId: string; message: ReadAloudCommandMessage }> = [];
    const dispatcher = new ReadAloudCommandDispatcher({
      getActivePlayback: () => controller.getActivePlayback(),
      getLastOwnerPlayback: () => controller.getLastOwnerPlayback(),
      getTerminalErrorPlayback: () => controller.getTerminalErrorPlayback(),
      sendToReadingRoomWindow: (bookId, message) => {
        sent.push({ bookId, message });
        if (bookId !== "book-a") {
          return false;
        }
        if (message.command === "stop") {
          void controller.controlSpeech({
            action: "cancel",
            session_id: message.expectedSessionId,
          });
        }
        return true;
      },
      dispatchGeneric: (command, options) =>
        controller.dispatchGenericReadAloudCommand(
          command,
          options?.expectedSessionId,
          options?.requesterBookId,
        ),
    });
    controller.setReadAloudCommandHandler((command) => dispatcher.dispatch(command));

    await controller.speak({ text: "Owner book sentence." }, "book-a");
    await controller.controlSpeech({ action: "pause", session_id: "sess-1" });
    expect(nowPlaying.records.at(-1)).toMatchObject({
      type: "update",
      presentation: { state: "paused", ownerBookId: "book-a" },
    });

    nowPlaying.emitRemote("next");
    nowPlaying.emitRemote("previous");
    nowPlaying.emitRemote("stop");
    await vi.waitFor(() => expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" }));

    expect(sent).toEqual([
      {
        bookId: "book-a",
        message: { command: "next_sentence", expectedSessionId: "sess-1" },
      },
      {
        bookId: "book-a",
        message: { command: "previous_sentence", expectedSessionId: "sess-1" },
      },
      { bookId: "book-a", message: { command: "stop", expectedSessionId: "sess-1" } },
    ]);
    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(controller.getActivePlayback()).toEqual({ sessionId: null, ownerBookId: null });

    nowPlaying.emitRemote("next");
    expect(sent).toHaveLength(3);

    await controller.dispose();
  });

  it("clears the Read-Aloud sleep timer on native Now Playing stop using the owning book and expected session", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    const { controller, workerClient } = await createHarness({ nowPlaying });
    workerClient.ttsState = "ready";
    const sent: Array<{ bookId: string; message: ReadAloudCommandMessage }> = [];
    const dispatcher = new ReadAloudCommandDispatcher({
      getActivePlayback: () => controller.getActivePlayback(),
      getLastOwnerPlayback: () => controller.getLastOwnerPlayback(),
      getTerminalErrorPlayback: () => controller.getTerminalErrorPlayback(),
      sendToReadingRoomWindow: (bookId, message) => {
        sent.push({ bookId, message });
        return bookId === "book-a";
      },
      dispatchGeneric: (command, options) =>
        controller.dispatchGenericReadAloudCommand(
          command,
          options?.expectedSessionId,
          options?.requesterBookId,
        ),
    });
    controller.setReadAloudCommandHandler((command) => dispatcher.dispatch(command));

    await controller.speak({ text: "Owner book sentence." }, "book-a");
    expect(controller.setReadAloudSleepTimer({ mode: "15m" }, "book-a")).toMatchObject({
      mode: "15m",
      ownerBookId: "book-a",
      ownerSessionId: "sess-1",
    });

    nowPlaying.emitRemote("stop");

    await vi.waitFor(() => expect(controller.getState().readAloudTimer.mode).toBe("off"));
    expect(sent).toEqual([
      { bookId: "book-a", message: { command: "stop", expectedSessionId: "sess-1" } },
    ]);
    expect(controller.getState().readAloudTimer.mode).toBe("off");

    await controller.dispose();
  });

  it("keeps Now Playing metadata current across audio-host sentence progress and interrupted owner changes", async () => {
    const nowPlaying = new FakeNowPlayingAdapter();
    const { controller, workerClient } = await createHarness({ nowPlaying });
    workerClient.ttsState = "ready";
    controller.setAudioHostConnected(true);

    await controller.speak({ text: "Book A first sentence." }, "book-a");
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "playing",
        title: "Book A first sentence.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    });

    controller.reportTtsPlaybackProgress({
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      text: "Book A second sentence.",
      timestamp_ms: 100,
    });
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "playing",
        title: "Book A second sentence.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    });

    workerClient.speakHook = async () => ({
      session_id: "sess-book-b",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Book B first sentence." }, "book-b");
    expect(nowPlaying.records.at(-1)).toEqual({
      type: "update",
      presentation: {
        state: "playing",
        title: "Book B first sentence.",
        artist: "Tranquility",
        ownerBookId: "book-b",
      },
    });

    await controller.controlSpeech({ action: "cancel", session_id: "sess-book-b" });
    expect(nowPlaying.records.at(-1)).toEqual({ type: "clear" });

    await controller.dispose();
  });
});
