import type { ChildProcess, spawn } from "node:child_process";

import { afterEach, describe, expect, it, vi } from "vitest";
import { AppleDictationEngine } from "../src/main/adapters/platform/darwin.js";
import { FakeChildProcess, readySession } from "./helpers/apple-dictation-fixtures.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("Apple Dictation session cancellation and disposal", () => {
  it("cancels active or starting sessions without transcript and cleans up child processes idempotently", async () => {
    const { engine, child } = await readySession();
    const stopPromise = engine.stop();
    const stopRejection = stopPromise.catch((error: unknown) => error);
    await engine.cancel();
    expect(child.writtenJsonLines()).toContainEqual({
      type: "cancel",
      protocolVersion: 1,
      sessionId: "dictation-1",
    });
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    await expect(stopRejection).resolves.toMatchObject({ code: "canceled" });
    await engine.cancel();
    expect(child.kill).toHaveBeenCalledTimes(1);

    const startChild = new FakeChildProcess();
    const startEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => startChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const startPromise = startEngine.start({ sessionId: "s-start-cancel", language: "auto" });
    const startRejection = startPromise.catch((error: unknown) => error);
    await startEngine.cancel();
    await expect(startRejection).resolves.toMatchObject({ code: "canceled" });
    expect(startChild.kill).toHaveBeenCalledWith("SIGTERM");

    const disposeChild = new FakeChildProcess();
    const disposeEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => disposeChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const disposeStart = disposeEngine.start({ sessionId: "s-dispose", language: "auto" });
    disposeChild.emitStdout(
      `${JSON.stringify({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s-dispose",
        engine: "apple-speech",
        api: "speech-analyzer",
        locale: "en-US",
      })}\n`,
    );
    await disposeStart;
    await disposeEngine.dispose();
    await disposeEngine.dispose();
    expect(disposeChild.kill).toHaveBeenCalledTimes(1);
    await expect(
      disposeEngine.start({ sessionId: "after-dispose", language: "auto" }),
    ).rejects.toMatchObject({ code: "bad-request" });
  });

  it("awaits active helper exit during dispose without duplicate termination signals", async () => {
    const { engine, child } = await readySession();
    child.kill = vi.fn(() => true);
    let resolved = false;
    const disposePromise = engine.dispose();
    const secondDispose = engine.dispose();
    expect(secondDispose).toBe(disposePromise);
    const disposed = disposePromise.then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    child.emit("exit", null, "SIGTERM");
    await disposed;
    await secondDispose;
    expect(resolved).toBe(true);
    expect(child.kill).toHaveBeenCalledTimes(1);
  });
});
