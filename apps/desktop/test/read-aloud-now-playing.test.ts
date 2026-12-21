import type { ReadAloudCommand } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import type {
  ReadAloudNowPlayingAdapter,
  ReadAloudNowPlayingPresentation,
  ReadAloudNowPlayingRemoteCommand,
} from "../src/main/adapters/interfaces.js";
import { ReadAloudNowPlayingController } from "../src/main/core/read-aloud-now-playing.js";

type BridgeRecord =
  | { type: "update"; presentation: ReadAloudNowPlayingPresentation }
  | { type: "clear" };

class FakeNowPlayingBridge implements ReadAloudNowPlayingAdapter {
  public records: BridgeRecord[] = [];
  public disposed = false;
  public started = false;
  private remoteListener: ((command: ReadAloudNowPlayingRemoteCommand) => void) | null = null;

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

  async dispose(): Promise<void> {
    this.disposed = true;
  }

  emitRemote(command: ReadAloudNowPlayingRemoteCommand): void {
    this.remoteListener?.(command);
  }
}

function createHarness() {
  const bridge = new FakeNowPlayingBridge();
  const dispatched: ReadAloudCommand[] = [];
  const controller = new ReadAloudNowPlayingController({
    bridge,
    dispatchCommand: async (command) => {
      dispatched.push(command);
    },
  });
  controller.start();
  return { bridge, dispatched, controller };
}

const PLAYING: ReadAloudNowPlayingPresentation = {
  state: "playing",
  title: "The lantern flickered.",
  artist: "Tranquility",
  ownerBookId: "book-a",
};

describe("ReadAloudNowPlayingController", () => {
  it("advertises playing and paused metadata, updates on sentence or owner changes, and clears on idle", () => {
    const { bridge, controller } = createHarness();
    expect(bridge.started).toBe(true);
    expect(bridge.records).toEqual([]);

    controller.update(PLAYING);
    controller.update({ ...PLAYING });
    controller.update({
      ...PLAYING,
      state: "paused",
      title: "The lantern flickered.",
    });
    controller.update({
      ...PLAYING,
      state: "paused",
      title: "The door opened.",
      ownerBookId: "book-b",
    });
    controller.update({
      ...PLAYING,
      state: "paused",
      title: "The door opened.",
      ownerBookId: "book-c",
    });
    controller.update(null);
    controller.update(null);

    expect(bridge.records).toEqual([
      { type: "update", presentation: PLAYING },
      {
        type: "update",
        presentation: { ...PLAYING, state: "paused" },
      },
      {
        type: "update",
        presentation: {
          ...PLAYING,
          state: "paused",
          title: "The door opened.",
          ownerBookId: "book-b",
        },
      },
      {
        type: "update",
        presentation: {
          ...PLAYING,
          state: "paused",
          title: "The door opened.",
          ownerBookId: "book-c",
        },
      },
      { type: "clear" },
    ]);
  });

  it("normalizes blank metadata with canonical fallback title and artist", () => {
    const { bridge, controller } = createHarness();

    controller.update({
      state: "playing",
      title: "   ",
      artist: "",
      ownerBookId: null,
    });

    expect(bridge.records).toEqual([
      {
        type: "update",
        presentation: {
          state: "playing",
          title: "Tranquility Read-Aloud",
          artist: "Tranquility",
          ownerBookId: null,
        },
      },
    ]);
  });

  it("maps play, pause, and toggle remote commands through the owner-aware dispatch seam", () => {
    const { bridge, dispatched, controller } = createHarness();

    controller.update(PLAYING);
    bridge.emitRemote("play");
    bridge.emitRemote("pause");
    bridge.emitRemote("toggle");

    controller.update({ ...PLAYING, state: "paused" });
    bridge.emitRemote("play");
    bridge.emitRemote("pause");
    bridge.emitRemote("toggle");

    expect(dispatched).toEqual([
      "toggle_play_pause",
      "toggle_play_pause",
      "toggle_play_pause",
      "toggle_play_pause",
    ]);
  });

  it("maps next, previous, and stop remote commands through the owner-aware dispatch seam while playing or paused", () => {
    const { bridge, dispatched, controller } = createHarness();

    bridge.emitRemote("next");
    controller.update(PLAYING);
    bridge.emitRemote("next");
    bridge.emitRemote("previous");
    bridge.emitRemote("stop");
    controller.update({ ...PLAYING, state: "paused" });
    bridge.emitRemote("next");
    bridge.emitRemote("previous");
    bridge.emitRemote("stop");

    expect(dispatched).toEqual([
      "next_sentence",
      "previous_sentence",
      "stop",
      "next_sentence",
      "previous_sentence",
      "stop",
    ]);
  });

  it("ignores remote commands while idle and clears ownership on dispose", async () => {
    const { bridge, dispatched, controller } = createHarness();

    bridge.emitRemote("toggle");
    controller.update(PLAYING);
    bridge.emitRemote("toggle");
    await controller.dispose();

    expect(dispatched).toEqual(["toggle_play_pause"]);
    expect(bridge.records.at(-1)).toEqual({ type: "clear" });
    expect(bridge.disposed).toBe(true);

    controller.update(PLAYING);
    bridge.emitRemote("toggle");
    await controller.dispose();

    expect(dispatched).toEqual(["toggle_play_pause"]);
    expect(bridge.records).toHaveLength(2);
    expect(bridge.disposed).toBe(true);
  });
});
