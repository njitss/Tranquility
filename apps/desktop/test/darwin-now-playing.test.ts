import type { ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DarwinNowPlayingAdapter } from "../src/main/adapters/platform/darwin.js";

class FakeChildProcess extends EventEmitter {
  public pid = 4321;
  public stdout = new EventEmitter();
  public stderr = new EventEmitter();
  public stdin = { end: vi.fn(), write: vi.fn() };
  public kill = vi.fn((signal?: NodeJS.Signals | number): boolean => {
    this.emit("exit", null, typeof signal === "string" ? signal : "SIGTERM");
    return true;
  });

  emitStdout(text: string): void {
    this.stdout.emit("data", Buffer.from(text));
  }

  writtenCommands(): Array<Record<string, unknown>> {
    return this.stdin.write.mock.calls.map(
      ([line]) => JSON.parse(String(line).trim()) as Record<string, unknown>,
    );
  }
}

function createHarness(options: { reconnectDelayMs?: number } = {}) {
  const children: FakeChildProcess[] = [];
  const spawnFn = vi.fn((_command: string, _args: string[]) => {
    const child = new FakeChildProcess();
    children.push(child);
    return child as unknown as ChildProcess;
  });
  const adapter = new DarwinNowPlayingAdapter({
    helperPath: "/app/helper",
    spawnFn: spawnFn as unknown as typeof spawn,
    reconnectDelayMs: options.reconnectDelayMs ?? 50,
  });
  return { adapter, children, spawnFn };
}

const PLAYING = {
  state: "playing" as const,
  title: "The lantern flickered.",
  artist: "Tranquility",
  ownerBookId: "book-a",
};

describe("DarwinNowPlayingAdapter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("spawns the now-playing helper, advertises metadata after readiness, and forwards versioned remote commands", () => {
    const { adapter, children, spawnFn } = createHarness();
    const commands: string[] = [];

    adapter.start((command) => commands.push(command));
    expect(spawnFn).toHaveBeenCalledTimes(1);
    const [command, args, options] = spawnFn.mock.calls[0] as unknown as [
      string,
      string[],
      { shell: boolean; stdio: unknown },
    ];
    expect(command).toBe("/app/helper");
    expect(args).toEqual(["now-playing"]);
    expect(options.shell).toBe(false);
    expect(options.stdio).toEqual(["pipe", "pipe", "pipe"]);

    const child = children[0];
    expect(child).toBeDefined();
    expect(adapter.isAvailable()).toBe(false);

    adapter.update(PLAYING);
    adapter.update({ ...PLAYING, state: "paused" });
    expect(child?.stdin.write).not.toHaveBeenCalled();

    child?.emitStdout('{"type":"ready","protocolVer');
    child?.emitStdout('sion":1,"mode":"now-playing"}\n');
    expect(adapter.isAvailable()).toBe(true);
    expect(child?.writtenCommands()).toEqual([
      {
        type: "update",
        protocolVersion: 1,
        state: "paused",
        title: "The lantern flickered.",
        artist: "Tranquility",
        ownerBookId: "book-a",
      },
    ]);

    adapter.update({ ...PLAYING, title: "The door opened.", ownerBookId: "book-b" });
    adapter.clear();
    expect(child?.writtenCommands().slice(1)).toEqual([
      {
        type: "update",
        protocolVersion: 1,
        state: "playing",
        title: "The door opened.",
        artist: "Tranquility",
        ownerBookId: "book-b",
      },
      { type: "clear", protocolVersion: 1 },
    ]);

    child?.emitStdout(
      `${JSON.stringify({ type: "remote-command", protocolVersion: 1, command: "toggle" })}\n`,
    );
    child?.emitStdout(
      `${JSON.stringify({ type: "remote-command", protocolVersion: 1, command: "play" })}\n`,
    );
    child?.emitStdout(
      `${JSON.stringify({ type: "remote-command", protocolVersion: 1, command: "next" })}\n`,
    );
    child?.emitStdout(
      `${JSON.stringify({ type: "remote-command", protocolVersion: 1, command: "previous" })}\n`,
    );
    child?.emitStdout(
      `${JSON.stringify({ type: "remote-command", protocolVersion: 1, command: "stop" })}\n`,
    );
    child?.emitStdout(
      `${JSON.stringify({ type: "remote-command", protocolVersion: 2, command: "toggle" })}\n`,
    );
    child?.emitStdout(
      `${JSON.stringify({ type: "remote-command", protocolVersion: 1, command: "skip" })}\n`,
    );
    child?.emitStdout("not json\n");
    child?.emitStdout(`${JSON.stringify({ type: "unknown", protocolVersion: 1 })}\n`);
    expect(commands).toEqual(["toggle", "play", "next", "previous", "stop"]);
  });

  it("does not advertise or dispatch wrong-version or non-now-playing ready events", () => {
    const { adapter, children } = createHarness();
    const commands: string[] = [];
    adapter.start((command) => commands.push(command));
    const child = children[0];

    child?.emitStdout(
      `${JSON.stringify({ type: "ready", protocolVersion: 2, mode: "now-playing" })}\n`,
    );
    child?.emitStdout(`${JSON.stringify({ type: "ready", protocolVersion: 1, mode: "other" })}\n`);
    child?.emitStdout(
      `${JSON.stringify({ type: "remote-command", protocolVersion: 1, command: "toggle" })}\n`,
    );

    expect(adapter.isAvailable()).toBe(false);
    expect(commands).toEqual([]);
    expect(child?.stdin.write).not.toHaveBeenCalled();

    child?.emitStdout(
      `${JSON.stringify({ type: "ready", protocolVersion: 1, mode: "now-playing" })}\n`,
    );
    expect(adapter.isAvailable()).toBe(true);
    adapter.update(PLAYING);
    expect(child?.writtenCommands()).toEqual([
      {
        type: "update",
        protocolVersion: 1,
        ...PLAYING,
      },
    ]);
  });

  it("reconnects after an unexpected helper exit and re-advertises the current presentation", () => {
    vi.useFakeTimers();
    const { adapter, children, spawnFn } = createHarness({ reconnectDelayMs: 100 });
    adapter.start(() => {});
    const first = children[0];
    first?.emitStdout(
      `${JSON.stringify({ type: "ready", protocolVersion: 1, mode: "now-playing" })}\n`,
    );
    adapter.update(PLAYING);
    expect(adapter.isAvailable()).toBe(true);

    first?.emit("exit", 1, null);
    expect(adapter.isAvailable()).toBe(false);
    expect(spawnFn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(100);
    expect(spawnFn).toHaveBeenCalledTimes(2);
    const second = children[1];
    expect(second?.stdin.write).not.toHaveBeenCalled();
    second?.emitStdout(
      `${JSON.stringify({ type: "ready", protocolVersion: 1, mode: "now-playing" })}\n`,
    );

    expect(adapter.isAvailable()).toBe(true);
    expect(second?.writtenCommands()).toEqual([
      {
        type: "update",
        protocolVersion: 1,
        ...PLAYING,
      },
    ]);
  });

  it("publishes availability changes as the helper becomes ready, exits, reconnects, and disposes", async () => {
    vi.useFakeTimers();
    const { adapter, children } = createHarness({ reconnectDelayMs: 100 });
    const availability: boolean[] = [];
    const unsubscribe = adapter.subscribeAvailability((available) => availability.push(available));
    adapter.start(() => {});
    const first = children[0];
    expect(availability).toEqual([]);

    first?.emitStdout(
      `${JSON.stringify({ type: "ready", protocolVersion: 1, mode: "now-playing" })}\n`,
    );
    expect(availability).toEqual([true]);

    first?.emit("exit", 1, null);
    expect(availability).toEqual([true, false]);

    vi.advanceTimersByTime(100);
    children[1]?.emitStdout(
      `${JSON.stringify({ type: "ready", protocolVersion: 1, mode: "now-playing" })}\n`,
    );
    expect(availability).toEqual([true, false, true]);

    await adapter.dispose();
    expect(availability).toEqual([true, false, true, false]);
    unsubscribe();
  });

  it("clears Now Playing and terminates the helper cleanly on dispose", async () => {
    const { adapter, children, spawnFn } = createHarness();
    adapter.start(() => {});
    const child = children[0];
    child?.emitStdout(
      `${JSON.stringify({ type: "ready", protocolVersion: 1, mode: "now-playing" })}\n`,
    );
    adapter.update(PLAYING);

    await adapter.dispose();

    expect(child?.writtenCommands().at(-1)).toEqual({ type: "clear", protocolVersion: 1 });
    expect(child?.stdin.end).toHaveBeenCalledTimes(1);
    expect(child?.kill).toHaveBeenCalledWith("SIGTERM");
    expect(adapter.isAvailable()).toBe(false);

    await adapter.dispose();
    expect(spawnFn).toHaveBeenCalledTimes(1);
  });
});
