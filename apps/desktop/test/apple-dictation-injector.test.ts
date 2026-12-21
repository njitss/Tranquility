import type { ChildProcess, spawn } from "node:child_process";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  FakeChildProcess,
  PendingStdoutChildProcess,
  createInjector,
} from "./helpers/apple-dictation-fixtures.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("Apple Dictation transcript injection", () => {
  it("sends the transcript over NDJSON stdin with shell disabled and returns injected/failed results", async () => {
    const child = new FakeChildProcess();
    const { injector, spawnFn } = createInjector(() => child as unknown as ChildProcess);
    const promise = injector.injectText("Hello from dictation");
    expect(spawnFn).toHaveBeenCalledWith(
      "/app/helper",
      ["inject"],
      expect.objectContaining({ shell: false, stdio: ["pipe", "pipe", "pipe"] }),
    );
    expect(child.writtenJsonLines()).toEqual([
      { type: "inject", protocolVersion: 1, text: "Hello from dictation" },
    ]);
    expect(child.stdin.end).toHaveBeenCalled();
    child.emitStdout(
      `${JSON.stringify({ type: "result", protocolVersion: 1, status: "injected" })}\n`,
    );
    await expect(promise).resolves.toEqual({ status: "injected" });

    for (const reason of [
      "permission-denied",
      "helper-unavailable",
      "timeout",
      "pasteboard-error",
      "helper-crash",
      "bad-request",
    ] as const) {
      const failureChild = new FakeChildProcess();
      const failure = createInjector(() => failureChild as unknown as ChildProcess);
      const result = failure.injector.injectText("Text");
      failureChild.emitStdout(
        `${JSON.stringify({ type: "result", protocolVersion: 1, status: "failed", reason })}\n`,
      );
      await expect(result, reason).resolves.toEqual({ status: "failed", reason });
    }
  });

  it("contains malformed/oversized stdout and stderr noise, and maps invalid/crash/spawn/timeout paths to stable failures", async () => {
    const noisyChild = new FakeChildProcess();
    const noisy = createInjector(() => noisyChild as unknown as ChildProcess);
    const noisyPromise = noisy.injector.injectText("Noisy");
    noisyChild.emitStdout("not json\n");
    noisyChild.emitStdout("z".repeat(70_000));
    noisyChild.emitStdout("\n");
    noisyChild.emitStdout(
      `${JSON.stringify({ type: "result", protocolVersion: 1, status: "failed", reason: "raw error" })}\n`,
    );
    noisyChild.emitStderr("raw stderr ".repeat(1000));
    noisyChild.emitStdout(
      `${JSON.stringify({ type: "result", protocolVersion: 1, status: "injected" })}\n`,
    );
    await expect(noisyPromise).resolves.toEqual({ status: "injected" });

    const crashChild = new FakeChildProcess();
    const crash = createInjector(() => crashChild as unknown as ChildProcess);
    const crashPromise = crash.injector.injectText("Crash");
    crashChild.emit("exit", 1, null);
    await expect(crashPromise).resolves.toEqual({ status: "failed", reason: "helper-crash" });

    const spawnFailure = createInjector(() => {
      throw new Error("spawn ENOENT");
    });
    await expect(spawnFailure.injector.injectText("Missing")).resolves.toEqual({
      status: "failed",
      reason: "helper-unavailable",
    });

    const errorChild = new FakeChildProcess();
    const errored = createInjector(() => errorChild as unknown as ChildProcess);
    const erroredPromise = errored.injector.injectText("Error");
    errorChild.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    await expect(erroredPromise).resolves.toEqual({
      status: "failed",
      reason: "helper-unavailable",
    });

    const badResultChild = new FakeChildProcess();
    const badResult = createInjector(() => badResultChild as unknown as ChildProcess);
    const badResultPromise = badResult.injector.injectText("Bad result");
    badResultChild.emitStdout(
      `${JSON.stringify({ type: "result", protocolVersion: 1, status: "failed", reason: "raw stderr" })}\n`,
    );
    badResultChild.emitStdout(
      `${JSON.stringify({ type: "result", protocolVersion: 1, status: "injected" })}\n`,
    );
    await expect(badResultPromise).resolves.toEqual({ status: "injected" });
  });

  it("times out silent injections, kills the helper, and never logs transcript text", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    const { injector } = createInjector(() => child as unknown as ChildProcess, {
      timeoutMs: 100,
    });
    const consoleSpies = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "info").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
      vi.spyOn(console, "debug").mockImplementation(() => {}),
    ];
    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((() => true) as unknown as typeof process.stdout.write);
    const stderrSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation((() => true) as unknown as typeof process.stderr.write);
    try {
      const promise = injector.injectText("Secret transcript");
      await vi.advanceTimersByTimeAsync(100);
      await expect(promise).resolves.toEqual({ status: "failed", reason: "timeout" });
      expect(child.kill).toHaveBeenCalledWith("SIGTERM");
      const logged = [
        ...consoleSpies.flatMap((spy) => spy.mock.calls),
        ...stdoutSpy.mock.calls,
        ...stderrSpy.mock.calls,
      ]
        .flat()
        .map(String)
        .join(" ");
      expect(logged).not.toContain("Secret transcript");
    } finally {
      for (const spy of consoleSpies) {
        spy.mockRestore();
      }
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("drains injection result stdout before mapping a simultaneous exit to helper-crash", async () => {
    const child = new PendingStdoutChildProcess();
    const { injector } = createInjector(() => child as unknown as ChildProcess);
    const promise = injector.injectText("Drained");
    child.emit("exit", 0, null);
    child.emitStdout(
      `${JSON.stringify({ type: "result", protocolVersion: 1, status: "injected" })}\n`,
    );
    child.finishStdout();
    await expect(promise).resolves.toEqual({ status: "injected" });
  });
});
