import type { ChildProcess, spawn } from "node:child_process";

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS,
  APPLE_DICTATION_FINALIZATION_TIMEOUT_MS,
  APPLE_DICTATION_READY_TIMEOUT_MS,
  AppleDictationEngine,
  DarwinTextInjectorAdapter,
} from "../src/main/adapters/platform/darwin.js";
import {
  FakeChildProcess,
  PendingStdoutChildProcess,
  createEngine,
  readySession,
} from "./helpers/apple-dictation-fixtures.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("Apple Dictation session protocol", () => {
  it("spawns a fresh per-session helper, validates NDJSON, ignores partial/malformed/oversized/stderr noise, and resolves final", async () => {
    const { engine, child, spawnFn } = await readySession();
    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(APPLE_DICTATION_READY_TIMEOUT_MS).toBe(3000);
    expect(APPLE_DICTATION_FINALIZATION_TIMEOUT_MS).toBe(5000);
    expect(APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS).toBe(55_000);

    // Malformed/oversized lines, stale session ids, stderr noise, and partials do not hang the session.
    child.emitStdout("not json\n");
    child.emitStdout(
      `${JSON.stringify({ type: "ready", protocolVersion: 1, sessionId: "other" })}\n`,
    );
    child.emitStdout("y".repeat(70_000));
    child.emitStdout("\n");
    child.emitStdout(
      `${JSON.stringify({ type: "partial", protocolVersion: 1, sessionId: "dictation-1", text: "Hel" })}\n`,
    );
    child.emitStderr("diagnostic noise ".repeat(1000));

    const stopPromise = engine.stop();
    expect(child.writtenJsonLines()).toEqual([
      { type: "start", protocolVersion: 1, sessionId: "dictation-1", locale: "auto" },
      { type: "stop", protocolVersion: 1, sessionId: "dictation-1" },
    ]);
    child.emitStdout(
      `${JSON.stringify({ type: "final", protocolVersion: 1, sessionId: "dictation-1", text: "Hello world" })}\n`,
    );
    await expect(stopPromise).resolves.toEqual({ text: "Hello world" });
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    // Each new session spawns a fresh helper process.
    const secondChild = new FakeChildProcess();
    const spawnFn2 = vi.fn(() => secondChild as unknown as ChildProcess);
    const engine2 = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: spawnFn2 as unknown as typeof spawn,
    });
    const secondStart = engine2.start({ sessionId: "dictation-2", language: "nl-NL" });
    expect(spawnFn2).toHaveBeenCalledTimes(1);
    secondChild.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "dictation-2",
        engine: "apple-speech",
        api: "sf-speech",
        locale: "nl-NL",
      })}\n`,
    );
    await secondStart;
    await engine2.dispose();
    expect(secondChild.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("supports empty/no-speech finals and rejects helper error events with stable codes without raw messages", async () => {
    const { engine, child } = await readySession();
    const stopPromise = engine.stop();
    child.emitStdout(
      `${JSON.stringify({
        type: "final",
        protocolVersion: 1,
        sessionId: "dictation-1",
        text: "",
        emptyReason: "no-speech",
      })}\n`,
    );
    await expect(stopPromise).resolves.toEqual({ text: "", emptyReason: "no-speech" });

    for (const code of [
      "locale-unsupported",
      "assets-missing",
      "assets-downloading",
      "microphone-permission-needed",
      "microphone-permission-denied",
      "speech-permission-needed",
      "speech-permission-denied",
      "audio-engine-failed",
      "recognition-failed",
    ] as const) {
      const child2 = new FakeChildProcess();
      const spawnFn = vi.fn(() => child2 as unknown as ChildProcess);
      const host = new AppleDictationEngine({
        helperPath: "/app/helper",
        spawnFn: spawnFn as unknown as typeof spawn,
      });
      const startPromise = host.start({ sessionId: "s-error", language: "auto" });
      child2.emitStdout(
        `${JSON.stringify({ type: "error", protocolVersion: 1, sessionId: "s-error", code })}\n`,
      );
      await expect(startPromise, code).rejects.toMatchObject({
        name: "DictationEngineError",
        code,
      });
      expect(child2.kill).toHaveBeenCalledWith("SIGTERM");
    }
  });

  it("drains final stdout before mapping a simultaneous exit to helper-crash", async () => {
    const child = new PendingStdoutChildProcess();
    const spawnFn = vi.fn(() => child as unknown as ChildProcess);
    const engine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
    });
    const startPromise = engine.start({ sessionId: "s-drain", language: "auto" });
    child.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-drain",
        engine: "apple-speech",
        api: "speech-analyzer",
        locale: "en-US",
      })}\n`,
    );
    await startPromise;
    const stopPromise = engine.stop();
    child.emit("exit", 0, null);
    child.emitStdout(
      `${JSON.stringify({
        type: "final",
        protocolVersion: 1,
        sessionId: "s-drain",
        text: "Drained transcript",
      })}\n`,
    );
    child.finishStdout();
    await expect(stopPromise).resolves.toEqual({ text: "Drained transcript" });
  });

  it("preserves split multibyte UTF-8 NDJSON lines and enforces byte length limits", async () => {
    const { engine, child } = await readySession();
    const stopPromise = engine.stop();
    const payload = `${JSON.stringify({
      type: "final",
      protocolVersion: 1,
      sessionId: "dictation-1",
      text: "Héllo 世🎉",
    })}\n`;
    const bytes = Buffer.from(payload, "utf8");
    const worldOffset = bytes.indexOf(Buffer.from("世", "utf8"));
    const splitAt = worldOffset + 1;
    child.stdout.emit("data", bytes.subarray(0, splitAt));
    child.stdout.emit("data", bytes.subarray(splitAt));
    await expect(stopPromise).resolves.toEqual({ text: "Héllo 世🎉" });

    const second = await readySession({ sessionId: "dictation-2", language: "auto" });
    const secondStop = second.engine.stop();
    second.child.stdout.emit("data", Buffer.from("世".repeat(22_000), "utf8"));
    second.child.stdout.emit("data", Buffer.from("\n"));
    second.child.stdout.emit(
      "data",
      Buffer.from(
        `${JSON.stringify({
          type: "final",
          protocolVersion: 1,
          sessionId: "dictation-2",
          text: "After oversized multibyte",
        })}\n`,
      ),
    );
    await expect(secondStop).resolves.toEqual({ text: "After oversized multibyte" });
  });

  it("handles asynchronous stdin EPIPE errors without unhandled errors", async () => {
    const startChild = new FakeChildProcess();
    const startEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => startChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const startListener = vi.fn();
    startEngine.subscribeToStatus(startListener);
    const startPromise = startEngine.start({ sessionId: "s-epipe-start", language: "auto" });
    const startRejection = startPromise.catch((error: unknown) => error);
    startChild.emitStdinError();
    await expect(startRejection).resolves.toMatchObject({
      name: "DictationEngineError",
      code: "helper-crash",
    });
    expect(startListener).toHaveBeenCalledWith(
      expect.objectContaining({ state: "unavailable", reason: "helper-crashed" }),
    );

    const { engine, child } = await readySession();
    child.emitStdinError();
    await expect(engine.stop()).rejects.toMatchObject({
      name: "DictationEngineError",
      code: "helper-crash",
    });

    const injectChild = new FakeChildProcess();
    const injector = new DarwinTextInjectorAdapter({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => injectChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const result = injector.injectText("x".repeat(70_000));
    injectChild.emitStdinError();
    await expect(result).resolves.toEqual({ status: "failed", reason: "helper-crash" });
    expect(injectChild.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("maps spawn errors to helper-unavailable and early exit/crash to helper-crash, updating status subscription", async () => {
    const spawnThrown = createEngine(() => {
      throw new Error("spawn ENOENT");
    });
    await expect(
      spawnThrown.engine.start({ sessionId: "s-spawn", language: "auto" }),
    ).rejects.toMatchObject({ code: "helper-unavailable" });

    const child = new FakeChildProcess();
    const { engine } = createEngine(() => child as unknown as ChildProcess);
    const listener = vi.fn();
    engine.subscribeToStatus(listener);
    const startPromise = engine.start({ sessionId: "s-crash-start", language: "auto" });
    child.emit("exit", 1, null);
    await expect(startPromise).rejects.toMatchObject({ code: "helper-crash" });
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ state: "unavailable", reason: "helper-crashed" }),
    );

    const crashChild = new FakeChildProcess();
    const crashEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => crashChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const start = crashEngine.start({ sessionId: "s-crash", language: "auto" });
    crashChild.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-crash",
        engine: "apple-speech",
        api: "speech-analyzer",
        locale: "en-US",
      })}\n`,
    );
    await start;
    const stopPromise = crashEngine.stop();
    const stopRejection = stopPromise.catch((error: unknown) => error);
    crashChild.emit("exit", 1, null);
    await expect(stopRejection).resolves.toMatchObject({ code: "helper-crash" });
  });
});
