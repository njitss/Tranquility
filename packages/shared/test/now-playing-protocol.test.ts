import { describe, expect, it } from "vitest";
import {
  NOW_PLAYING_PROTOCOL_VERSION,
  NowPlayingHelperClearCommandSchema,
  NowPlayingHelperCommandSchema,
  NowPlayingHelperErrorEventSchema,
  NowPlayingHelperEventSchema,
  NowPlayingHelperReadyEventSchema,
  NowPlayingHelperRemoteCommandEventSchema,
  NowPlayingHelperUpdateCommandSchema,
  READ_ALOUD_NOW_PLAYING_ARTIST,
  READ_ALOUD_NOW_PLAYING_FALLBACK_TITLE,
} from "../src/index.js";

describe("Read-Aloud Now Playing helper protocol contracts", () => {
  it("validates versioned update and clear commands with playback metadata", () => {
    expect(NOW_PLAYING_PROTOCOL_VERSION).toBe(1);
    expect(READ_ALOUD_NOW_PLAYING_FALLBACK_TITLE).toBe("Tranquility Read-Aloud");
    expect(READ_ALOUD_NOW_PLAYING_ARTIST).toBe("Tranquility");

    expect(
      NowPlayingHelperUpdateCommandSchema.parse({
        type: "update",
        protocolVersion: 1,
        state: "playing",
        title: "The lantern flickered.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      }),
    ).toEqual({
      type: "update",
      protocolVersion: 1,
      state: "playing",
      title: "The lantern flickered.",
      artist: "Tranquility",
      ownerBookId: "book-a",
    });

    expect(
      NowPlayingHelperCommandSchema.parse({
        type: "update",
        protocolVersion: 1,
        state: "paused",
        title: "Tranquility Read-Aloud",
        artist: "Tranquility",
      }),
    ).toMatchObject({ state: "paused" });

    expect(
      NowPlayingHelperCommandSchema.parse({
        type: "update",
        protocolVersion: 1,
        state: "playing",
        title: "The lantern flickered.",
        artist: "Tranquility",
        ownerBookId: null,
      }),
    ).toMatchObject({ ownerBookId: null });

    expect(
      NowPlayingHelperClearCommandSchema.parse({
        type: "clear",
        protocolVersion: 1,
      }),
    ).toEqual({ type: "clear", protocolVersion: 1 });

    for (const invalid of [
      { type: "update", protocolVersion: 1, state: "idle", title: "x", artist: "Tranquility" },
      { type: "update", protocolVersion: 2, state: "playing", title: "x", artist: "Tranquility" },
      { type: "update", protocolVersion: 1, state: "playing", title: "", artist: "Tranquility" },
      { type: "update", protocolVersion: 1, state: "playing", title: "x", artist: "" },
      { type: "clear", protocolVersion: 2 },
      { type: "unknown", protocolVersion: 1 },
    ]) {
      expect(
        NowPlayingHelperCommandSchema.safeParse(invalid).success,
        JSON.stringify(invalid),
      ).toBe(false);
    }
  });

  it("validates protocol-versioned ready, remote-command, and error events", () => {
    expect(
      NowPlayingHelperReadyEventSchema.parse({
        type: "ready",
        protocolVersion: 1,
        mode: "now-playing",
      }),
    ).toEqual({ type: "ready", protocolVersion: 1, mode: "now-playing" });

    for (const command of ["play", "pause", "toggle", "next", "previous", "stop"] as const) {
      expect(
        NowPlayingHelperRemoteCommandEventSchema.parse({
          type: "remote-command",
          protocolVersion: 1,
          command,
        }),
      ).toEqual({ type: "remote-command", protocolVersion: 1, command });
    }

    expect(
      NowPlayingHelperErrorEventSchema.parse({
        type: "error",
        protocolVersion: 1,
        code: "bad-request",
      }),
    ).toEqual({ type: "error", protocolVersion: 1, code: "bad-request" });

    for (const invalid of [
      { type: "ready", protocolVersion: 2, mode: "now-playing" },
      { type: "ready", protocolVersion: 1, mode: "other" },
      { type: "remote-command", protocolVersion: 1, command: "skip" },
      { type: "remote-command", protocolVersion: 2, command: "toggle" },
      { type: "error", protocolVersion: 1, code: "raw-error" },
      { type: "unknown", protocolVersion: 1 },
    ]) {
      expect(NowPlayingHelperEventSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(
        false,
      );
    }
  });
});
