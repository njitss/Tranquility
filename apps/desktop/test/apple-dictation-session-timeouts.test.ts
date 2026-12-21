import type { ChildProcess, spawn } from "node:child_process";

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS,
  APPLE_DICTATION_FINALIZATION_TIMEOUT_MS,
  AppleDictationEngine,
} from "../src/main/adapters/platform/darwin.js";
import { FakeChildProcess, createEngine } from "./helpers/apple-dictation-fixtures.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("Apple Dictation session timeouts and failure retention", () => {
  it("times out ready after default 3000 ms and finalization after default 5000 ms, killing the helper", async () => {
    vi.useFakeTimers();
    const silentChild = new FakeChildProcess();
    const { engine } = createEngine(() => silentChild as unknown as ChildProcess);
    const startPromise = engine.start({ sessionId: "s-ready-timeout", language: "auto" });
    const startRejection = startPromise.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(2999);
    expect(silentChild.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(startRejection).resolves.toMatchObject({ code: "timeout" });
    expect(silentChild.kill).toHaveBeenCalledWith("SIGTERM");

    const finalChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => finalChild as unknown as ChildProcess);
    const finalEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
    });
    const finalStart = finalEngine.start({ sessionId: "s-final-timeout", language: "auto" });
    finalChild.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-final-timeout",
        engine: "apple-speech",
        api: "speech-analyzer",
        locale: "en-US",
      })}\n`,
    );
    await finalStart;
    const stopPromise = finalEngine.stop();
    const stopRejection = stopPromise.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(4999);
    expect(finalChild.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(stopRejection).resolves.toMatchObject({ code: "timeout" });
    expect(finalChild.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("auto-finalizes fallback sf-speech sessions around 55 s but not modern sessions", async () => {
    vi.useFakeTimers();
    const fallbackChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fallbackChild as unknown as ChildProcess);
    const fallbackEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
    });
    const fallbackStart = fallbackEngine.start({ sessionId: "s-fallback", language: "en-US" });
    fallbackChild.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-fallback",
        engine: "apple-speech",
        api: "sf-speech",
        locale: "en-US",
      })}\n`,
    );
    await fallbackStart;
    await vi.advanceTimersByTimeAsync(APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS - 1);
    expect(
      fallbackChild.writtenJsonLines().filter((line) => (line as { type: string }).type === "stop"),
    ).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(fallbackChild.writtenJsonLines()).toContainEqual({
      type: "stop",
      protocolVersion: 1,
      sessionId: "s-fallback",
    });
    fallbackChild.emitStdout(
      `${JSON.stringify({ type: "final", protocolVersion: 1, sessionId: "s-fallback", text: "Fallback" })}\n`,
    );
    await expect(fallbackEngine.stop()).resolves.toEqual({ text: "Fallback" });

    const modernChild = new FakeChildProcess();
    const modernEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => modernChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const modernStart = modernEngine.start({ sessionId: "s-modern", language: "auto" });
    modernChild.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-modern",
        engine: "apple-speech",
        api: "speech-analyzer",
        locale: "en-US",
      })}\n`,
    );
    await modernStart;
    await vi.advanceTimersByTimeAsync(APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS + 1000);
    expect(modernChild.writtenJsonLines()).toEqual([
      { type: "start", protocolVersion: 1, sessionId: "s-modern", locale: "auto" },
    ]);
    await modernEngine.dispose();
  });

  it("retains automatic fallback stop timeout and crash failures for the next stop without unhandled rejections", async () => {
    vi.useFakeTimers();
    const timeoutChild = new FakeChildProcess();
    const timeoutEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => timeoutChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const timeoutStart = timeoutEngine.start({ sessionId: "s-auto-timeout", language: "en-US" });
    timeoutChild.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-auto-timeout",
        engine: "apple-speech",
        api: "sf-speech",
        locale: "en-US",
      })}\n`,
    );
    await timeoutStart;
    await vi.advanceTimersByTimeAsync(APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS);
    expect(
      timeoutChild.writtenJsonLines().filter((line) => (line as { type: string }).type === "stop"),
    ).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(APPLE_DICTATION_FINALIZATION_TIMEOUT_MS);
    await expect(timeoutEngine.stop()).rejects.toMatchObject({
      name: "DictationEngineError",
      code: "timeout",
    });
    expect(timeoutChild.kill).toHaveBeenCalledWith("SIGTERM");

    const crashChild = new FakeChildProcess();
    const crashEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => crashChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const crashStart = crashEngine.start({ sessionId: "s-auto-crash", language: "en-US" });
    crashChild.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-auto-crash",
        engine: "apple-speech",
        api: "sf-speech",
        locale: "en-US",
      })}\n`,
    );
    await crashStart;
    await vi.advanceTimersByTimeAsync(APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS);
    crashChild.emit("exit", 1, null);
    await expect(crashEngine.stop()).rejects.toMatchObject({
      name: "DictationEngineError",
      code: "helper-crash",
    });
  });

  it("keeps SIGKILL escalation alive for retained timed-out fallback sessions", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    child.kill = vi.fn((signal?: NodeJS.Signals | number): boolean => {
      if (signal === "SIGKILL") {
        child.emit("exit", null, "SIGKILL");
        child.emit("close", null, "SIGKILL");
      }
      return true;
    });
    const engine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => child as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const startPromise = engine.start({ sessionId: "s-retained-sigkill", language: "en-US" });
    child.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-retained-sigkill",
        engine: "apple-speech",
        api: "sf-speech",
        locale: "en-US",
      })}\n`,
    );
    await startPromise;
    await vi.advanceTimersByTimeAsync(APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS);
    await vi.advanceTimersByTimeAsync(APPLE_DICTATION_FINALIZATION_TIMEOUT_MS);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    const stopRejection = engine.stop().catch((error: unknown) => error);
    await expect(stopRejection).resolves.toMatchObject({
      name: "DictationEngineError",
      code: "timeout",
    });
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");
    await vi.advanceTimersByTimeAsync(500);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("preserves helper crash/error failures after ready so the next stop rejects and discards transcript", async () => {
    const exitedChild = new FakeChildProcess();
    const exitedEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => exitedChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const exitedListener = vi.fn();
    exitedEngine.subscribeToStatus(exitedListener);
    const exitedStart = exitedEngine.start({ sessionId: "s-exit-after-ready", language: "auto" });
    exitedChild.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-exit-after-ready",
        engine: "apple-speech",
        api: "speech-analyzer",
        locale: "en-US",
      })}\n`,
    );
    await exitedStart;
    exitedChild.emit("exit", 1, null);
    await expect(exitedEngine.stop()).rejects.toMatchObject({
      name: "DictationEngineError",
      code: "helper-crash",
    });
    expect(exitedListener).toHaveBeenCalledWith(
      expect.objectContaining({ state: "unavailable", reason: "helper-crashed" }),
    );
    expect(exitedChild.kill).not.toHaveBeenCalled();

    const erroredChild = new FakeChildProcess();
    const erroredEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => erroredChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const erroredListener = vi.fn();
    erroredEngine.subscribeToStatus(erroredListener);
    const erroredStart = erroredEngine.start({
      sessionId: "s-error-after-ready",
      language: "auto",
    });
    erroredChild.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-error-after-ready",
        engine: "apple-speech",
        api: "speech-analyzer",
        locale: "en-US",
      })}\n`,
    );
    await erroredStart;
    erroredChild.emit("error", Object.assign(new Error("helper pipe failed"), { code: "EPIPE" }));
    await expect(erroredEngine.stop()).rejects.toMatchObject({
      name: "DictationEngineError",
      code: "helper-unavailable",
    });
    expect(erroredListener).toHaveBeenCalledWith(
      expect.objectContaining({ state: "unavailable", reason: "helper-unavailable" }),
    );
  });
});
