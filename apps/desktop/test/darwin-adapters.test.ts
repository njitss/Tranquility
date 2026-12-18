import type { ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DarwinHotkeyAdapter,
  DarwinSelectionCaptureAdapter,
  type GlobalShortcutPort,
  SelectionCaptureError,
} from "../src/main/adapters/platform/darwin.js";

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

  emitStderr(text: string): void {
    this.stderr.emit("data", Buffer.from(text));
  }
}

function createFakeGlobalShortcut() {
  const callbacks = new Map<string, () => void>();
  const register = vi.fn((accelerator: string, callback: () => void) => {
    if (accelerator === "Invalid++Accelerator") {
      throw new TypeError("conversion failure");
    }
    if (accelerator === "Alt+X") {
      return false;
    }
    callbacks.set(accelerator, callback);
    return true;
  });
  const unregister = vi.fn((accelerator: string) => {
    callbacks.delete(accelerator);
  });
  const port: GlobalShortcutPort = { register, unregister };
  return { port, callbacks, register, unregister };
}

describe("DarwinHotkeyAdapter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("routes Fn bindings to the helper and ordinary bindings to globalShortcut with per-binding outcomes", async () => {
    const fakeChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: spawnFn as unknown as typeof spawn,
      readyTimeoutMs: 50,
    });

    const registerPromise = adapter.register([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
      { id: "conflict", accelerator: "Alt+X", action: "dictate" },
      { id: "invalid", accelerator: "Invalid++Accelerator", action: "dictate" },
      { id: "unsupported", accelerator: "Control+Fn", action: "speak_selection" },
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
    ]);

    expect(spawnFn).toHaveBeenCalledTimes(1);
    const [command, args, options] = spawnFn.mock.calls[0] as unknown as [
      string,
      string[],
      { shell: boolean; stdio: unknown },
    ];
    expect(command).toBe("/app/helper");
    expect(args).toEqual(["hotkeys", "--binding", "speak_selection=Option+Fn"]);
    expect(options.shell).toBe(false);
    expect(options.stdio).toEqual(["pipe", "pipe", "pipe"]);

    fakeChild.emitStdout('{"type":"ready"}\n');
    await expect(registerPromise).resolves.toEqual([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
      {
        id: "conflict",
        accelerator: "Alt+X",
        action: "dictate",
        status: "unavailable",
        reason: "conflict",
      },
      {
        id: "invalid",
        accelerator: "Invalid++Accelerator",
        action: "dictate",
        status: "unavailable",
        reason: "invalid-accelerator",
      },
      {
        id: "unsupported",
        accelerator: "Control+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "unsupported-fn",
      },
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "registered",
      },
      {
        id: "speak-selection-fallback",
        accelerator: "Alt+S",
        action: "speak_selection",
        status: "registered",
      },
    ]);
    expect(adapter.getRegistrationResults()).toHaveLength(6);

    const down = vi.fn();
    adapter.onHotkeyDown(down);
    globalShortcut.callbacks.get("Alt+S")?.();
    expect(down).toHaveBeenCalledWith("speak_selection");
    globalShortcut.callbacks.get("Alt+Space")?.();
    expect(down).toHaveBeenCalledWith("dictate");

    // Partial NDJSON chunks and repeated events stay ordered.
    fakeChild.emitStdout('{"type":"hotkey","act');
    fakeChild.emitStdout('ion":"speak_selection"}\n');
    expect(down).toHaveBeenCalledTimes(3);
    expect(down).toHaveBeenLastCalledWith("speak_selection");

    await adapter.dispose();
    expect(globalShortcut.unregister).toHaveBeenCalledWith("Alt+Space");
    expect(globalShortcut.unregister).toHaveBeenCalledWith("Alt+S");
    expect(globalShortcut.unregister).not.toHaveBeenCalledWith("Alt+X");
    expect(globalShortcut.unregister).not.toHaveBeenCalledWith("Invalid++Accelerator");
    expect(fakeChild.stdin.end).toHaveBeenCalledTimes(1);
    expect(fakeChild.kill).toHaveBeenCalledWith("SIGTERM");

    // Dispose is idempotent and clears listeners.
    await adapter.dispose();
    expect(globalShortcut.unregister).toHaveBeenCalledTimes(2);
    expect(fakeChild.kill).toHaveBeenCalledTimes(1);
    fakeChild.emitStdout('{"type":"hotkey","action":"speak_selection"}\n');
    expect(down).toHaveBeenCalledTimes(3);
    expect(adapter.getRegistrationResults()).toEqual([]);
  });

  it("does not spawn a helper when only ordinary bindings are registered", async () => {
    const spawnFn = vi.fn();
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: spawnFn as unknown as typeof spawn,
    });

    const results = await adapter.register([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
    ]);
    expect(spawnFn).not.toHaveBeenCalled();
    expect(results).toEqual([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
    ]);
    await adapter.dispose();
  });

  it("reports input-monitoring when the helper refuses to create the listen-only tap", async () => {
    const fakeChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: createFakeGlobalShortcut().port,
      spawnFn: spawnFn as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });

    const promise = adapter.register([
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
    ]);
    fakeChild.emitStdout('{"type":"error","reason":"input-monitoring"}\n');
    await expect(promise).resolves.toEqual([
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "input-monitoring",
      },
    ]);
  });

  it("reports helper-unavailable on spawn failure, timeout, and post-ready helper crash", async () => {
    const spawnErrorChild = new FakeChildProcess();
    const spawnErrorAdapter = new DarwinHotkeyAdapter({
      helperPath: "/missing/helper",
      globalShortcut: createFakeGlobalShortcut().port,
      spawnFn: vi.fn(() => {
        queueMicrotask(() => {
          spawnErrorChild.emit(
            "error",
            Object.assign(new Error("spawn /missing/helper ENOENT"), { code: "ENOENT" }),
          );
        });
        return spawnErrorChild as unknown as ChildProcess;
      }) as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });
    await expect(
      spawnErrorAdapter.register([
        { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      ]),
    ).resolves.toEqual([
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "helper-unavailable",
      },
    ]);

    const timeoutChild = new FakeChildProcess();
    const timeoutAdapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: createFakeGlobalShortcut().port,
      spawnFn: vi.fn(() => timeoutChild as unknown as ChildProcess) as unknown as typeof spawn,
      readyTimeoutMs: 10,
    });
    await expect(
      timeoutAdapter.register([
        { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      ]),
    ).resolves.toEqual([
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "helper-unavailable",
      },
    ]);
    expect(timeoutChild.kill).toHaveBeenCalledWith("SIGTERM");
    await timeoutAdapter.dispose();

    const crashChild = new FakeChildProcess();
    const crashAdapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: createFakeGlobalShortcut().port,
      spawnFn: vi.fn(() => crashChild as unknown as ChildProcess) as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });
    const crashPromise = crashAdapter.register([
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
    ]);
    crashChild.emitStdout('{"type":"ready"}\n');
    await crashPromise;
    crashChild.emit("exit", 1, null);
    expect(crashAdapter.getRegistrationResults()).toEqual([
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "helper-unavailable",
      },
    ]);
    await crashAdapter.dispose();

    const earlyExitChild = new FakeChildProcess();
    const earlyExitAdapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: createFakeGlobalShortcut().port,
      spawnFn: vi.fn(() => earlyExitChild as unknown as ChildProcess) as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });
    const earlyExitPromise = earlyExitAdapter.register([
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
    ]);
    earlyExitChild.emitStdout('{"type":"ready"}\n');
    earlyExitChild.emit("exit", 1, null);
    await expect(earlyExitPromise).resolves.toEqual([
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "helper-unavailable",
      },
    ]);
    await earlyExitAdapter.dispose();
  });
});

describe("DarwinSelectionCaptureAdapter", () => {
  it("invokes capture and maps ok and no-selection structured statuses", async () => {
    const fakeChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const adapter = new DarwinSelectionCaptureAdapter({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
      timeoutMs: 200,
    });

    const pending = adapter.captureSelectedText();
    const [command, args, options] = spawnFn.mock.calls[0] as unknown as [
      string,
      string[],
      { shell: boolean; stdio: unknown },
    ];
    expect(command).toBe("/app/helper");
    expect(args).toEqual(["capture"]);
    expect(options.shell).toBe(false);
    expect(options.stdio).toEqual(["ignore", "pipe", "pipe"]);

    fakeChild.emitStdout('{"status":"ok","text":"Selected text."}\n');
    await expect(pending).resolves.toBe("Selected text.");

    const noSelectionChild = new FakeChildProcess();
    spawnFn.mockReturnValueOnce(noSelectionChild as unknown as ChildProcess);
    const noSelection = adapter.captureSelectedText();
    noSelectionChild.emitStdout('{"status":"no-selection"}\n');
    await expect(noSelection).resolves.toBeNull();
  });

  it("maps permission-denied, capture-failed, invalid output, spawn failure, and timeout errors", async () => {
    const fakeChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const adapter = new DarwinSelectionCaptureAdapter({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
      timeoutMs: 200,
    });

    const denied = adapter.captureSelectedText();
    fakeChild.emitStdout(
      '{"status":"permission-denied","missing":["accessibility","post-event"]}\n',
    );
    await expect(denied).rejects.toMatchObject({
      name: "SelectionCaptureError",
      code: "permission-denied",
      missing: ["accessibility", "post-event"],
    });

    const failedChild = new FakeChildProcess();
    spawnFn.mockReturnValueOnce(failedChild as unknown as ChildProcess);
    const failed = adapter.captureSelectedText();
    failedChild.emitStdout('{"status":"capture-failed","message":"Clipboard unavailable"}\n');
    await expect(failed).rejects.toMatchObject({
      code: "capture-failed",
      message: expect.stringContaining("Clipboard unavailable"),
    });

    const invalidChild = new FakeChildProcess();
    spawnFn.mockReturnValueOnce(invalidChild as unknown as ChildProcess);
    const invalid = adapter.captureSelectedText();
    invalidChild.emitStdout("not-json\n");
    await expect(invalid).rejects.toBeInstanceOf(SelectionCaptureError);
    await expect(invalid).rejects.toMatchObject({ code: "capture-failed" });

    const spawnErrorChild = new FakeChildProcess();
    spawnFn.mockReturnValueOnce(spawnErrorChild as unknown as ChildProcess);
    const spawnError = adapter.captureSelectedText();
    spawnErrorChild.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    await expect(spawnError).rejects.toMatchObject({ code: "helper-unavailable" });

    const timeoutChild = new FakeChildProcess();
    spawnFn.mockReturnValueOnce(timeoutChild as unknown as ChildProcess);
    const timeoutAdapter = new DarwinSelectionCaptureAdapter({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
      timeoutMs: 10,
    });
    await expect(timeoutAdapter.captureSelectedText()).rejects.toMatchObject({
      code: "timeout",
    });
    expect(timeoutChild.kill).toHaveBeenCalledWith("SIGTERM");
  });
});
