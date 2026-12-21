import type { ChildProcess, spawn } from "node:child_process";

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APPLE_DICTATION_PREPARE_FORCE_KILL_MS,
  APPLE_DICTATION_PREPARE_TIMEOUT_MS,
  AppleDictationEngine,
} from "../src/main/adapters/platform/darwin.js";
import { FakeChildProcess, createEngine } from "./helpers/apple-dictation-fixtures.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("Apple Dictation helper preparation", () => {
  it("spawns dictation-prepare with shell disabled, forwards bounded progress, and resolves installed", async () => {
    expect(APPLE_DICTATION_PREPARE_TIMEOUT_MS).toBeGreaterThan(0);
    const child = new FakeChildProcess();
    const spawnFn = vi.fn(() => child as unknown as ChildProcess);
    const engine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
    });
    const progress = vi.fn();
    const promise = engine.prepareLanguage({ language: "en-US", onProgress: progress });
    expect(spawnFn).toHaveBeenCalledWith(
      "/app/helper",
      ["dictation-prepare", "--locale", "en-US"],
      expect.objectContaining({ shell: false }),
    );
    child.emitStdout("not json\n");
    child.emitStdout(
      `${JSON.stringify({ type: "progress", protocolVersion: 1, locale: "en-US", progress: 48 })}\n`,
    );
    child.emitStdout(
      `${JSON.stringify({ type: "progress", protocolVersion: 1, locale: "en-US", progress: 101 })}\n`,
    );
    child.emitStdout("x".repeat(70_000));
    child.emitStdout("\n");
    child.emitStderr("diagnostic noise\n");
    child.emitStdout(
      `${JSON.stringify({ type: "installed", protocolVersion: 1, locale: "en-US" })}\n`,
    );
    await expect(promise).resolves.toBeUndefined();
    expect(progress).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledWith(48);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("rejects prepare error events, spawn/crash/timeout/cancel failures, and prevents concurrent operations", async () => {
    const errorChild = new FakeChildProcess();
    const errorEngine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: vi.fn(() => errorChild as unknown as ChildProcess) as unknown as typeof spawn,
    });
    const errorPromise = errorEngine.prepareLanguage({ language: "en-US" });
    errorChild.emitStdout(
      `${JSON.stringify({ type: "error", protocolVersion: 1, locale: "en-US", code: "assets-missing" })}\n`,
    );
    await expect(errorPromise).rejects.toMatchObject({
      name: "DictationEngineError",
      code: "assets-missing",
    });

    for (const code of [
      "locale-unsupported",
      "assets-downloading",
      "bad-request",
      "unsupported-os",
    ] as const) {
      const child = new FakeChildProcess();
      const engine = new AppleDictationEngine({
        helperPath: "/app/helper",
        spawnFn: vi.fn(() => child as unknown as ChildProcess) as unknown as typeof spawn,
      });
      const promise = engine.prepareLanguage({ language: "en-US" });
      child.emitStdout(
        `${JSON.stringify({ type: "error", protocolVersion: 1, locale: "en-US", code })}\n`,
      );
      await expect(promise, code).rejects.toMatchObject({ code });
    }

    const spawnFailure = createEngine(() => {
      throw new Error("spawn ENOENT");
    });
    await expect(spawnFailure.engine.prepareLanguage({ language: "en-US" })).rejects.toMatchObject({
      code: "helper-unavailable",
    });

    const erroredChild = new FakeChildProcess();
    const errored = createEngine(() => erroredChild as unknown as ChildProcess);
    const erroredPromise = errored.engine.prepareLanguage({ language: "en-US" });
    erroredChild.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    await expect(erroredPromise).rejects.toMatchObject({ code: "helper-unavailable" });

    const crashedChild = new FakeChildProcess();
    const crashed = createEngine(() => crashedChild as unknown as ChildProcess);
    const crashedPromise = crashed.engine.prepareLanguage({ language: "en-US" });
    crashedChild.emitStdout("not json\n");
    crashedChild.emit("exit", 1, null);
    await expect(crashedPromise).rejects.toMatchObject({ code: "helper-crash" });

    const activeChild = new FakeChildProcess();
    const active = createEngine(() => activeChild as unknown as ChildProcess);
    const first = active.engine.prepareLanguage({ language: "en-US" });
    await expect(active.engine.prepareLanguage({ language: "de-DE" })).rejects.toMatchObject({
      code: "bad-request",
    });
    activeChild.emitStdout(
      `${JSON.stringify({ type: "installed", protocolVersion: 1, locale: "en-US" })}\n`,
    );
    await expect(first).resolves.toBeUndefined();

    const cancelledChild = new FakeChildProcess();
    const cancelled = createEngine(() => cancelledChild as unknown as ChildProcess);
    const cancelledPromise = cancelled.engine.prepareLanguage({ language: "en-US" });
    cancelled.engine.cancelPrepareLanguage();
    await expect(cancelledPromise).rejects.toMatchObject({ code: "canceled" });
    expect(cancelledChild.kill).toHaveBeenCalledWith("SIGTERM");

    const disposeChild = new FakeChildProcess();
    const disposing = createEngine(() => disposeChild as unknown as ChildProcess);
    const disposePromise = disposing.engine.prepareLanguage({ language: "en-US" });
    await disposing.engine.dispose();
    await expect(disposePromise).rejects.toMatchObject({ code: "canceled" });
    expect(disposeChild.kill).toHaveBeenCalledWith("SIGTERM");
    await expect(disposing.engine.prepareLanguage({ language: "en-US" })).rejects.toMatchObject({
      code: "bad-request",
    });
  });

  it("dispose waits for the dictation-prepare reservation-release grace before SIGKILL", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    child.kill = vi.fn((signal?: NodeJS.Signals | number): boolean => {
      if (signal === "SIGKILL") {
        child.emit("exit", null, "SIGKILL");
      }
      return true;
    });
    const { engine } = createEngine(() => child as unknown as ChildProcess);
    const preparePromise = engine.prepareLanguage({ language: "en-US" });
    const rejection = preparePromise.catch((error: unknown) => error);
    const disposePromise = engine.dispose();
    await Promise.resolve();

    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    await vi.advanceTimersByTimeAsync(APPLE_DICTATION_PREPARE_FORCE_KILL_MS - 1);
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");

    await vi.advanceTimersByTimeAsync(1);
    await expect(disposePromise).resolves.toBeUndefined();
    await expect(rejection).resolves.toMatchObject({ code: "canceled" });
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(child.kill.mock.calls.filter(([signal]) => signal === "SIGKILL")).toHaveLength(1);
    vi.useRealTimers();
  });

  it("times out silent preparation and escalates hung helpers to SIGKILL after helper cancellation grace", async () => {
    expect(APPLE_DICTATION_PREPARE_FORCE_KILL_MS).toBeGreaterThan(5000);
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    child.kill = vi.fn((signal?: NodeJS.Signals | number): boolean => {
      if (signal === "SIGKILL") {
        child.emit("exit", null, "SIGKILL");
      }
      return true;
    });
    const { engine } = createEngine(() => child as unknown as ChildProcess, {
      prepareTimeoutMs: 100,
    });
    const promise = engine.prepareLanguage({ language: "en-US" });
    const rejection = promise.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(99);
    expect(child.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(rejection).resolves.toMatchObject({ code: "timeout" });
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");
    await vi.advanceTimersByTimeAsync(APPLE_DICTATION_PREPARE_FORCE_KILL_MS - 1);
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");
    await vi.advanceTimersByTimeAsync(1);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    vi.useRealTimers();
  });

  it("cancels preparation after progress, ignores late terminal events, and keeps force-kill grace above helper cleanup", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    child.kill = vi.fn((signal?: NodeJS.Signals | number): boolean => {
      if (signal === "SIGKILL") {
        child.emit("exit", null, "SIGKILL");
      }
      return true;
    });
    const { engine } = createEngine(() => child as unknown as ChildProcess);
    const progress = vi.fn();
    const promise = engine.prepareLanguage({ language: "en-US", onProgress: progress });
    const rejection = promise.catch((error: unknown) => error);
    child.emitStdout(
      `${JSON.stringify({ type: "progress", protocolVersion: 1, locale: "en-US", progress: 25 })}\n`,
    );
    expect(progress).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledWith(25);
    engine.cancelPrepareLanguage();
    await expect(rejection).resolves.toMatchObject({ code: "canceled" });
    child.emitStdout(
      `${JSON.stringify({ type: "installed", protocolVersion: 1, locale: "en-US" })}\n`,
    );
    child.emitStdout(
      `${JSON.stringify({ type: "progress", protocolVersion: 1, locale: "en-US", progress: 80 })}\n`,
    );
    expect(progress).toHaveBeenCalledTimes(1);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    await vi.advanceTimersByTimeAsync(500);
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");
    await vi.advanceTimersByTimeAsync(APPLE_DICTATION_PREPARE_FORCE_KILL_MS - 500);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    vi.useRealTimers();
  });
});
