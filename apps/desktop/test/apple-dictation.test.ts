import type { ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS,
  APPLE_DICTATION_FINALIZATION_TIMEOUT_MS,
  APPLE_DICTATION_PREPARE_FORCE_KILL_MS,
  APPLE_DICTATION_PREPARE_TIMEOUT_MS,
  APPLE_DICTATION_READY_TIMEOUT_MS,
  AppleDictationEngine,
  DarwinTextInjectorAdapter,
} from "../src/main/adapters/platform/darwin.js";

class FakeChildProcess extends EventEmitter {
  public pid = 9876;
  public stdout = new EventEmitter();
  public stderr = new EventEmitter();
  public stdin = Object.assign(new EventEmitter(), {
    write: vi.fn((_chunk: string) => true),
    end: vi.fn(),
  });
  public kill = vi.fn((signal?: NodeJS.Signals | number): boolean => {
    this.emit("exit", null, typeof signal === "string" ? signal : "SIGTERM");
    return true;
  });

  emitStdout(text: string): void {
    this.stdout.emit("data", Buffer.from(text));
  }

  emitStderr(text: string): void {
    this.stderr.emit("data", Buffer.from(text));
  }

  emitStdinError(): void {
    this.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
  }

  writtenJsonLines(): unknown[] {
    return this.stdin.write.mock.calls
      .map(([chunk]) => chunk)
      .join("")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as unknown);
  }
}

class PendingStdoutChildProcess extends FakeChildProcess {
  public stdout = Object.assign(new EventEmitter(), { readableEnded: false });

  finishStdout(): void {
    this.stdout.readableEnded = true;
    this.emit("close", 0, null);
  }
}

afterEach(() => {
  vi.useRealTimers();
});

function capabilitiesEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "capabilities",
    protocolVersion: 1,
    requestedLocale: "auto",
    locale: "en-US",
    engine: "apple-speech",
    api: "speech-analyzer",
    engineAvailable: true,
    localeSupported: true,
    localeInstalled: true,
    assetStatus: "installed",
    microphoneStatus: "granted",
    speechRecognitionStatus: "granted",
    maxReservedLocales: 5,
    reason: null,
    supportedLanguages: [
      {
        id: "en-US",
        label: "English (United States)",
        onDevice: true,
        assetStatus: "supported",
      },
      {
        id: "nl-NL",
        label: "Dutch (Netherlands)",
        onDevice: true,
        assetStatus: "installed",
      },
    ],
    ...overrides,
  };
}

function createEngine(
  spawnImpl: (command: string, args: string[], options: unknown) => ChildProcess,
  options: Partial<ConstructorParameters<typeof AppleDictationEngine>[0]> = {},
) {
  const spawnFn = vi.fn(spawnImpl);
  const engine = new AppleDictationEngine({
    helperPath: "/app/helper",
    spawnFn: spawnFn as unknown as typeof spawn,
    getLanguage: () => "auto",
    ...options,
  });
  return { engine, spawnFn };
}

async function readySession(
  request = { sessionId: "dictation-1", language: "auto" },
  options: Partial<ConstructorParameters<typeof AppleDictationEngine>[0]> = {},
) {
  const child = new FakeChildProcess();
  const { engine, spawnFn } = createEngine(() => child as unknown as ChildProcess, options);
  const startPromise = engine.start(request);
  expect(spawnFn).toHaveBeenCalledTimes(1);
  const [command, args, spawnOptions] = spawnFn.mock.calls[0] as unknown as [
    string,
    string[],
    { shell: boolean; stdio: unknown },
  ];
  expect(command).toBe("/app/helper");
  expect(args).toEqual(["dictation"]);
  expect(spawnOptions.shell).toBe(false);
  expect(spawnOptions.stdio).toEqual(["pipe", "pipe", "pipe"]);
  expect(child.writtenJsonLines()).toEqual([
    { type: "start", protocolVersion: 1, sessionId: request.sessionId, locale: request.language },
  ]);
  child.emitStdout(
    `${JSON.stringify({
      type: "ready",
      protocolVersion: 1,
      sessionId: request.sessionId,
      engine: "apple-speech",
      api: "speech-analyzer",
      locale: "en-US",
    })}\n`,
  );
  await startPromise;
  return { engine, child, spawnFn };
}

describe("AppleDictationEngine capabilities", () => {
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

describe("AppleDictationEngine sessions", () => {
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

describe("AppleDictationEngine language asset preparation", () => {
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

describe("DarwinTextInjectorAdapter", () => {
  function createInjector(
    spawnImpl: (command: string, args: string[], options: unknown) => ChildProcess,
    options: Partial<ConstructorParameters<typeof DarwinTextInjectorAdapter>[0]> = {},
  ) {
    const spawnFn = vi.fn(spawnImpl);
    const injector = new DarwinTextInjectorAdapter({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
      ...options,
    });
    return { injector, spawnFn };
  }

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
