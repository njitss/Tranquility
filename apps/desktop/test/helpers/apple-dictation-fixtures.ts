import type { ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { expect, vi } from "vitest";
import {
  AppleDictationEngine,
  DarwinTextInjectorAdapter,
} from "../../src/main/adapters/platform/darwin.js";

export class FakeChildProcess extends EventEmitter {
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

export class PendingStdoutChildProcess extends FakeChildProcess {
  public stdout = Object.assign(new EventEmitter(), { readableEnded: false });

  finishStdout(): void {
    this.stdout.readableEnded = true;
    this.emit("close", 0, null);
  }
}

export function capabilitiesEvent(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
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

export function createEngine(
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

export async function readySession(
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

export function createInjector(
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
