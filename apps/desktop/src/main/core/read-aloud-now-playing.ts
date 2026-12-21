import {
  READ_ALOUD_NOW_PLAYING_ARTIST,
  READ_ALOUD_NOW_PLAYING_FALLBACK_TITLE,
  type ReadAloudCommand,
} from "@tranquility/shared";
import type {
  ReadAloudNowPlayingAdapter,
  ReadAloudNowPlayingPresentation,
  ReadAloudNowPlayingRemoteCommand,
} from "../adapters/interfaces.js";

export interface ReadAloudNowPlayingControllerOptions {
  bridge?: ReadAloudNowPlayingAdapter | null;
  dispatchCommand: (command: ReadAloudCommand) => Promise<void> | void;
}

export class ReadAloudNowPlayingController {
  private readonly bridge: ReadAloudNowPlayingAdapter | null;
  private readonly dispatchCommand: (command: ReadAloudCommand) => Promise<void> | void;
  private current: ReadAloudNowPlayingPresentation | null = null;
  private started = false;
  private disposePromise: Promise<void> | null = null;

  constructor(options: ReadAloudNowPlayingControllerOptions) {
    this.bridge = options.bridge ?? null;
    this.dispatchCommand = options.dispatchCommand;
  }

  start(): void {
    if (this.started || this.disposePromise) {
      return;
    }
    this.started = true;
    if (!this.bridge) {
      return;
    }
    try {
      void Promise.resolve(this.bridge.start((command) => this.handleRemoteCommand(command))).catch(
        () => {},
      );
    } catch {
      // Native Now Playing advertisement is best-effort; playback still works without it.
    }
  }

  update(input: ReadAloudNowPlayingPresentation | null): void {
    if (this.disposePromise) {
      return;
    }
    const next = input ? this.normalize(input) : null;
    if (this.equal(this.current, next)) {
      return;
    }
    this.current = next;
    if (!this.bridge) {
      return;
    }
    try {
      if (next) {
        this.bridge.update(next);
      } else {
        this.bridge.clear();
      }
    } catch {
      // Native Now Playing advertisement is best-effort; playback still works without it.
    }
  }

  private handleRemoteCommand(command: ReadAloudNowPlayingRemoteCommand): void {
    if (this.disposePromise || this.current === null) {
      return;
    }
    if (command === "play" && this.current.state !== "paused") {
      return;
    }
    if (command === "pause" && this.current.state !== "playing") {
      return;
    }
    const dispatch: ReadAloudCommand =
      command === "next"
        ? "next_sentence"
        : command === "previous"
          ? "previous_sentence"
          : command === "stop"
            ? "stop"
            : "toggle_play_pause";
    try {
      void Promise.resolve(this.dispatchCommand(dispatch)).catch(() => {});
    } catch {
      // Remote command dispatch failures stay contained; playback state remains authoritative.
    }
  }

  dispose(): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise;
    }
    const hadPresentation = this.current !== null;
    this.current = null;
    const bridge = this.bridge;
    const finish = async (): Promise<void> => {
      if (!bridge) {
        return;
      }
      if (hadPresentation) {
        try {
          bridge.clear();
        } catch {
          // Best-effort release of Now Playing during teardown.
        }
      }
      try {
        await bridge.dispose();
      } catch {
        // Best-effort helper teardown.
      }
    };
    this.disposePromise = finish();
    return this.disposePromise;
  }

  private normalize(input: ReadAloudNowPlayingPresentation): ReadAloudNowPlayingPresentation {
    const title = input.title.trim();
    const artist = input.artist.trim();
    return {
      state: input.state,
      title: title.length > 0 ? title : READ_ALOUD_NOW_PLAYING_FALLBACK_TITLE,
      artist: artist.length > 0 ? artist : READ_ALOUD_NOW_PLAYING_ARTIST,
      ownerBookId: input.ownerBookId,
    };
  }

  private equal(
    left: ReadAloudNowPlayingPresentation | null,
    right: ReadAloudNowPlayingPresentation | null,
  ): boolean {
    if (left === null || right === null) {
      return left === right;
    }
    return (
      left.state === right.state &&
      left.title === right.title &&
      left.artist === right.artist &&
      left.ownerBookId === right.ownerBookId
    );
  }
}
