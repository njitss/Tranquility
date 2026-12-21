import type { ChildProcess, spawn } from "node:child_process";

import { afterEach, describe, expect, it, vi } from "vitest";
import { AppleDictationEngine } from "../src/main/adapters/platform/darwin.js";
import {
  FakeChildProcess,
  PendingStdoutChildProcess,
  capabilitiesEvent,
  createEngine,
} from "./helpers/apple-dictation-fixtures.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("Apple Dictation helper capabilities", () => {
  it("spawns dictation-check with shell disabled and maps capabilities, locale, assets, and languages", async () => {
    const child = new FakeChildProcess();
    const spawnFn = vi.fn(() => child as unknown as ChildProcess);
    const engine = new AppleDictationEngine({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
      getLanguage: () => "en-NL",
    });
    const listener = vi.fn();
    engine.subscribeToStatus(listener);

    const statusPromise = engine.getStatus();
    expect(spawnFn).toHaveBeenCalledWith(
      "/app/helper",
      ["dictation-check", "--locale", "en-NL"],
      expect.objectContaining({ shell: false }),
    );
    child.emitStdout(`${JSON.stringify(capabilitiesEvent({ requestedLocale: "en-NL" }))}\n`);

    await expect(statusPromise).resolves.toEqual({
      engine: "apple-speech",
      api: "speech-analyzer",
      state: "ready",
      reason: null,
      requestedLanguage: "en-NL",
      resolvedLocale: "en-US",
      supportedLanguages: [
        {
          id: "en-US",
          label: "English (United States)",
          onDevice: true,
          assetStatus: "downloadable",
        },
        {
          id: "nl-NL",
          label: "Dutch (Netherlands)",
          onDevice: true,
          assetStatus: "installed",
        },
      ],
    });
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ state: "ready" }));
    expect(child.stdin.end).toHaveBeenCalled();
  });

  it("maps unavailable capabilities reasons and fallback APIs without server fallback", async () => {
    for (const [overrides, expectedReason, expectedApi, expectedFirstAsset] of [
      [
        {
          api: "speech-analyzer",
          engineAvailable: false,
          reason: "assets-missing",
          assetStatus: "supported",
        },
        "assets-missing",
        "speech-analyzer",
        "downloadable",
      ],
      [
        {
          api: "speech-analyzer",
          engineAvailable: false,
          reason: "assets-downloading",
          assetStatus: "downloading",
        },
        "assets-downloading",
        "speech-analyzer",
        "downloadable",
      ],
      [
        {
          api: "sf-speech",
          engineAvailable: false,
          reason: "locale-unsupported",
          assetStatus: "unsupported",
          supportedLanguages: [],
        },
        "locale-unsupported",
        "sf-speech",
        undefined,
      ],
      [
        { api: "sf-speech", localeSupported: false, assetStatus: "n/a", supportedLanguages: [] },
        "locale-unsupported",
        "sf-speech",
        undefined,
      ],
      [
        {
          api: "sf-speech",
          engineAvailable: false,
          reason: "unsupported-os",
          locale: null,
          assetStatus: "n/a",
          supportedLanguages: [],
        },
        "unsupported-os",
        "sf-speech",
        undefined,
      ],
    ] as const) {
      const child = new FakeChildProcess();
      const { engine } = createEngine(() => child as unknown as ChildProcess);
      const promise = engine.getStatus();
      child.emitStdout(`${JSON.stringify(capabilitiesEvent(overrides))}\n`);
      const status = await promise;
      expect(status.state, String(expectedReason)).toBe("unavailable");
      expect(status.reason, String(expectedReason)).toBe(expectedReason);
      expect(status.api, String(expectedReason)).toBe(expectedApi);
      expect(status.supportedLanguages[0]?.assetStatus, String(expectedReason)).toBe(
        expectedFirstAsset,
      );
    }

    const downgradedChild = new FakeChildProcess();
    const downgraded = createEngine(() => downgradedChild as unknown as ChildProcess);
    const downgradedStatus = downgraded.engine.getStatus();
    downgradedChild.emitStdout(
      `${JSON.stringify(
        capabilitiesEvent({
          api: "speech-analyzer",
          engineAvailable: false,
          reason: "assets-missing",
          assetStatus: "supported",
          supportedLanguages: [
            {
              id: "en-US",
              label: "English (United States)",
              onDevice: true,
              assetStatus: "supported",
            },
          ],
        }),
      )}\n`,
    );
    await expect(downgradedStatus).resolves.toMatchObject({
      supportedLanguages: [{ id: "en-US", assetStatus: "downloadable" }],
    });
  });

  it("dedupes and filters supported on-device languages and derives asset reasons from capability fields", async () => {
    for (const [overrides, expectedReason] of [
      [
        {
          engineAvailable: true,
          localeSupported: true,
          localeInstalled: false,
          assetStatus: "supported",
          reason: null,
        },
        "assets-missing",
      ],
      [
        {
          engineAvailable: true,
          localeSupported: true,
          localeInstalled: false,
          assetStatus: "downloading",
          reason: null,
        },
        "assets-downloading",
      ],
      [
        {
          engineAvailable: true,
          localeSupported: true,
          localeInstalled: false,
          assetStatus: "unsupported",
          reason: null,
        },
        "locale-unsupported",
      ],
    ] as const) {
      const child = new FakeChildProcess();
      const { engine } = createEngine(() => child as unknown as ChildProcess);
      const statusPromise = engine.getStatus();
      child.emitStdout(
        `${JSON.stringify(
          capabilitiesEvent({
            ...overrides,
            supportedLanguages: [
              {
                id: "en-US",
                label: "English (United States)",
                onDevice: true,
                assetStatus: "supported",
              },
              {
                id: "en-US",
                label: "Duplicate English",
                onDevice: true,
                assetStatus: "installed",
              },
              {
                id: "nl-NL",
                label: "Dutch (Netherlands)",
                onDevice: false,
                assetStatus: "installed",
              },
              {
                id: "fr-FR",
                label: "French (France)",
                onDevice: true,
                assetStatus: "unsupported",
              },
              {
                id: "de-DE",
                label: "German (Germany)",
                onDevice: true,
                assetStatus: "installed",
              },
            ],
          }),
        )}\n`,
      );
      const status = await statusPromise;
      expect(status.state, expectedReason).toBe("unavailable");
      expect(status.reason, expectedReason).toBe(expectedReason);
      expect(status.supportedLanguages, expectedReason).toEqual([
        {
          id: "en-US",
          label: "English (United States)",
          onDevice: true,
          assetStatus: "downloadable",
        },
        {
          id: "de-DE",
          label: "German (Germany)",
          onDevice: true,
          assetStatus: "installed",
        },
      ]);
    }
  });

  it("maps helper spawn error, early exit, timeout, and malformed/oversized output to helper-unavailable/helper-crashed safely", async () => {
    // Spawn throws synchronously.
    const thrown = createEngine(() => {
      throw new Error("ENOENT");
    });
    await expect(thrown.engine.getStatus()).resolves.toMatchObject({
      engine: "apple-speech",
      state: "unavailable",
      reason: "helper-unavailable",
    });

    // Child emits error.
    const erroredChild = new FakeChildProcess();
    const errored = createEngine(() => erroredChild as unknown as ChildProcess);
    const erroredStatus = errored.engine.getStatus();
    erroredChild.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    await expect(erroredStatus).resolves.toMatchObject({
      state: "unavailable",
      reason: "helper-unavailable",
    });

    // Child exits before capabilities.
    const exitedChild = new FakeChildProcess();
    const exited = createEngine(() => exitedChild as unknown as ChildProcess);
    const exitedStatus = exited.engine.getStatus();
    exitedChild.emitStdout("{not json}\n");
    exitedChild.emitStderr("raw stderr noise\n");
    exitedChild.emit("exit", 1, null);
    await expect(exitedStatus).resolves.toMatchObject({
      state: "unavailable",
      reason: "helper-crashed",
    });

    // Invalid/oversized lines are contained; a later valid capabilities line still parses.
    const noisyChild = new FakeChildProcess();
    const noisy = createEngine(() => noisyChild as unknown as ChildProcess);
    const noisyStatus = noisy.engine.getStatus();
    noisyChild.emitStdout("x".repeat(70_000));
    noisyChild.emitStdout("\n");
    noisyChild.emitStdout(
      `${JSON.stringify({ type: "capabilities", protocolVersion: 1, locale: "en-US" })}\n`,
    );
    noisyChild.emitStdout(`${JSON.stringify(capabilitiesEvent())}\n`);
    await expect(noisyStatus).resolves.toMatchObject({ state: "ready" });
  });

  it("times out a silent dictation-check as helper-unavailable and escalates hung children to SIGKILL", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    child.kill = vi.fn((signal?: NodeJS.Signals | number): boolean => {
      if (signal === "SIGKILL") {
        child.emit("exit", null, "SIGKILL");
      }
      return true;
    });
    const { engine } = createEngine(() => child as unknown as ChildProcess, {
      checkTimeoutMs: 100,
    });
    const promise = engine.getStatus();
    await vi.advanceTimersByTimeAsync(100);
    await expect(promise).resolves.toMatchObject({
      state: "unavailable",
      reason: "helper-unavailable",
    });
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");
    await vi.advanceTimersByTimeAsync(500);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    vi.useRealTimers();
  });

  it("disposes during a timed-out check helper without sending a duplicate SIGTERM", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    child.kill = vi.fn((signal?: NodeJS.Signals | number): boolean => {
      if (signal === "SIGKILL") {
        child.emit("exit", null, "SIGKILL");
      }
      return true;
    });
    const { engine } = createEngine(() => child as unknown as ChildProcess, {
      checkTimeoutMs: 100,
    });
    const statusPromise = engine.getStatus();
    await vi.advanceTimersByTimeAsync(100);
    await expect(statusPromise).resolves.toMatchObject({ reason: "helper-unavailable" });
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    const disposePromise = engine.dispose();
    await vi.advanceTimersByTimeAsync(499);
    expect(child.kill).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(disposePromise).resolves.toBeUndefined();
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(child.kill.mock.calls.filter(([signal]) => signal === "SIGKILL")).toHaveLength(1);
    vi.useRealTimers();
  });

  it("drains capabilities stdout before mapping a simultaneous exit to helper-crashed", async () => {
    const child = new PendingStdoutChildProcess();
    const { engine } = createEngine(() => child as unknown as ChildProcess);
    const statusPromise = engine.getStatus();
    child.emit("exit", 0, null);
    child.emitStdout(`${JSON.stringify(capabilitiesEvent())}\n`);
    child.finishStdout();
    await expect(statusPromise).resolves.toMatchObject({ state: "ready", resolvedLocale: "en-US" });
  });
});
