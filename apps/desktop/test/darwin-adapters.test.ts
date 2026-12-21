import type { ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACCESSIBILITY_SETTINGS_URL,
  DarwinHotkeyAdapter,
  DarwinPermissionAdapter,
  DarwinSelectionCaptureAdapter,
  DarwinTextInjectorAdapter,
  type GlobalShortcutPort,
  INPUT_MONITORING_SETTINGS_URL,
  MICROPHONE_SETTINGS_URL,
  SPEECH_RECOGNITION_SETTINGS_URL,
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
    expect(args).toEqual([
      "hotkeys",
      "--binding",
      "speak_selection=Option+Fn",
      "--release-binding",
      "dictate=Alt+Space",
      "--release-binding",
      "speak_selection=Alt+S",
    ]);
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
    const up = vi.fn();
    adapter.onHotkeyDown(down);
    adapter.onHotkeyUp(up);
    globalShortcut.callbacks.get("Alt+S")?.();
    expect(down).toHaveBeenCalledWith("speak_selection");
    globalShortcut.callbacks.get("Alt+Space")?.();
    expect(down).toHaveBeenCalledWith("dictate");

    // Partial NDJSON chunks and repeated events stay ordered.
    fakeChild.emitStdout('{"type":"hotkey","act');
    fakeChild.emitStdout('ion":"speak_selection"}\n');
    expect(down).toHaveBeenCalledTimes(3);
    expect(down).toHaveBeenLastCalledWith("speak_selection");

    fakeChild.emitStdout('{"type":"hotkey-up","action":"dictate"}\n');
    expect(up).toHaveBeenCalledWith("dictate");
    fakeChild.emitStdout('{"type":"hotkey-up","action":"speak_selection"}\n');
    expect(up).toHaveBeenCalledTimes(2);
    expect(up).toHaveBeenLastCalledWith("speak_selection");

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
    fakeChild.emitStdout('{"type":"hotkey-up","action":"dictate"}\n');
    expect(down).toHaveBeenCalledTimes(3);
    expect(up).toHaveBeenCalledTimes(2);
    expect(adapter.getRegistrationResults()).toEqual([]);
  });

  it("awaits helper termination on dispose and escalates to SIGKILL after the grace period", async () => {
    const fakeChild = new FakeChildProcess();
    fakeChild.kill = vi.fn(() => true);
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: spawnFn as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });
    const registerPromise = adapter.register([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
    ]);
    fakeChild.emitStdout('{"type":"ready"}\n');
    await registerPromise;

    vi.useFakeTimers();
    let resolved = false;
    const disposePromise = adapter.dispose().then(() => {
      resolved = true;
    });
    expect(fakeChild.kill).toHaveBeenCalledTimes(1);
    expect(fakeChild.kill).toHaveBeenCalledWith("SIGTERM");
    await vi.advanceTimersByTimeAsync(499);
    expect(resolved).toBe(false);
    expect(fakeChild.kill).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fakeChild.kill).toHaveBeenCalledWith("SIGKILL");
    await disposePromise;
    expect(resolved).toBe(true);
  });

  it("registers ordinary bindings via globalShortcut and observes key-up releases via the helper", async () => {
    const fakeChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: spawnFn as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });

    const registerPromise = adapter.register([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
    ]);
    expect(spawnFn).toHaveBeenCalledTimes(1);
    const [, args] = spawnFn.mock.calls[0] as unknown as [string, string[], unknown];
    expect(args).toEqual(["hotkeys", "--release-binding", "dictate=Alt+Space"]);
    fakeChild.emitStdout('{"type":"ready"}\n');
    await expect(registerPromise).resolves.toEqual([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
    ]);

    const down = vi.fn();
    const up = vi.fn();
    adapter.onHotkeyDown(down);
    adapter.onHotkeyUp(up);
    globalShortcut.callbacks.get("Alt+Space")?.();
    expect(down).toHaveBeenCalledWith("dictate");
    fakeChild.emitStdout('{"type":"hotkey-up","action":"dictate"}\n');
    expect(up).toHaveBeenCalledWith("dictate");
    await adapter.dispose();
  });

  it("keeps Toggle dictate available from globalShortcut key-down without spawning the release helper", async () => {
    const spawnFn = vi.fn();
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: spawnFn as unknown as typeof spawn,
    });

    await expect(
      adapter.register([
        { id: "dictate", accelerator: "Alt+Space", action: "dictate", requiresRelease: false },
      ]),
    ).resolves.toEqual([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
    ]);
    expect(spawnFn).not.toHaveBeenCalled();
    expect(globalShortcut.register).toHaveBeenCalledWith("Alt+Space", expect.any(Function));
    const down = vi.fn();
    const up = vi.fn();
    adapter.onHotkeyDown(down);
    adapter.onHotkeyUp(up);
    globalShortcut.callbacks.get("Alt+Space")?.();
    expect(down).toHaveBeenCalledWith("dictate");
    expect(up).not.toHaveBeenCalled();
    await adapter.dispose();
    expect(globalShortcut.unregister).toHaveBeenCalledWith("Alt+Space");
  });

  it("keeps Toggle dictate registered when the hotkeys helper is unavailable or crashes", async () => {
    const fakeChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: spawnFn as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });
    const changes = vi.fn();
    adapter.subscribeToRegistrationResults?.(changes);

    const registerPromise = adapter.register([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", requiresRelease: false },
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
    ]);
    const [, args] = spawnFn.mock.calls[0] as unknown as [string, string[]];
    expect(args).not.toContain("dictate=Alt+Space");
    fakeChild.emitStdout('{"type":"ready"}\n');
    await expect(registerPromise).resolves.toEqual([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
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

    fakeChild.emit("exit", 1, null);
    expect(adapter.getRegistrationResults()).toEqual([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "helper-unavailable",
      },
      {
        id: "speak-selection-fallback",
        accelerator: "Alt+S",
        action: "speak_selection",
        status: "registered",
      },
    ]);
    expect(globalShortcut.callbacks.has("Alt+Space")).toBe(true);
    expect(globalShortcut.callbacks.has("Alt+S")).toBe(true);
    expect(changes).toHaveBeenLastCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          id: "dictate",
          status: "registered",
        }),
        expect.objectContaining({
          id: "speak-selection",
          status: "unavailable",
          reason: "helper-unavailable",
        }),
      ]),
    );
    await adapter.dispose();
  });

  it("marks release-dependent dictate unavailable when the release helper cannot start while keeping the Option+S fallback", async () => {
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/missing/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: vi.fn(() => {
        throw new Error("spawn failed");
      }) as unknown as typeof spawn,
    });

    await expect(
      adapter.register([
        { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
        { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
        { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
      ]),
    ).resolves.toEqual([
      {
        id: "dictate",
        accelerator: "Alt+Space",
        action: "dictate",
        status: "unavailable",
        reason: "helper-unavailable",
      },
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "helper-unavailable",
      },
      {
        id: "speak-selection-fallback",
        accelerator: "Alt+S",
        action: "speak_selection",
        status: "registered",
      },
    ]);
    expect(globalShortcut.register).toHaveBeenCalledWith("Alt+Space", expect.any(Function));
    expect(globalShortcut.register).toHaveBeenCalledWith("Alt+S", expect.any(Function));
    expect(globalShortcut.unregister).toHaveBeenCalledWith("Alt+Space");
    expect(globalShortcut.unregister).not.toHaveBeenCalledWith("Alt+S");
    expect(globalShortcut.callbacks.has("Alt+Space")).toBe(false);
    expect(globalShortcut.callbacks.has("Alt+S")).toBe(true);
    await adapter.dispose();
  });

  it("reports input-monitoring for helper-dependent bindings when the helper refuses the listen-only tap", async () => {
    const fakeChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: spawnFn as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });

    const promise = adapter.register([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
    ]);
    fakeChild.emitStdout('{"type":"error","reason":"input-monitoring"}\n');
    await expect(promise).resolves.toEqual([
      {
        id: "dictate",
        accelerator: "Alt+Space",
        action: "dictate",
        status: "unavailable",
        reason: "input-monitoring",
      },
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "input-monitoring",
      },
      {
        id: "speak-selection-fallback",
        accelerator: "Alt+S",
        action: "speak_selection",
        status: "registered",
      },
    ]);
    expect(globalShortcut.callbacks.has("Alt+Space")).toBe(false);
    expect(globalShortcut.callbacks.has("Alt+S")).toBe(true);
    await adapter.dispose();
  });

  it("marks hold-to-talk dictate unavailable when the helper crashes while keeping the Option+S fallback", async () => {
    const crashChild = new FakeChildProcess();
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: vi.fn(() => crashChild as unknown as ChildProcess) as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });
    const promise = adapter.register([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
    ]);
    crashChild.emitStdout('{"type":"ready"}\n');
    await expect(promise).resolves.toEqual([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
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

    crashChild.emit("exit", 1, null);
    expect(adapter.getRegistrationResults()).toEqual([
      {
        id: "dictate",
        accelerator: "Alt+Space",
        action: "dictate",
        status: "unavailable",
        reason: "helper-unavailable",
      },
      {
        id: "speak-selection",
        accelerator: "Option+Fn",
        action: "speak_selection",
        status: "unavailable",
        reason: "helper-unavailable",
      },
      {
        id: "speak-selection-fallback",
        accelerator: "Alt+S",
        action: "speak_selection",
        status: "registered",
      },
    ]);
    expect(globalShortcut.unregister).toHaveBeenCalledWith("Alt+Space");
    expect(globalShortcut.unregister).not.toHaveBeenCalledWith("Alt+S");
    expect(globalShortcut.callbacks.has("Alt+Space")).toBe(false);
    expect(globalShortcut.callbacks.has("Alt+S")).toBe(true);
    await adapter.dispose();
  });

  it("emits a synthetic hotkey-up for a held dictate binding when the helper crashes", async () => {
    const crashChild = new FakeChildProcess();
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: vi.fn(() => crashChild as unknown as ChildProcess) as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });
    const promise = adapter.register([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
    ]);
    crashChild.emitStdout('{"type":"ready"}\n');
    await promise;

    const up = vi.fn();
    adapter.onHotkeyUp(up);
    globalShortcut.callbacks.get("Alt+Space")?.();
    expect(up).not.toHaveBeenCalled();

    crashChild.emit("exit", 1, null);
    expect(up).toHaveBeenCalledTimes(1);
    expect(up).toHaveBeenCalledWith("dictate");

    await adapter.dispose();
    expect(up).toHaveBeenCalledTimes(1);
  });

  it("ignores a late helper error after dispose and re-registration", async () => {
    const firstChild = new FakeChildProcess();
    const secondChild = new FakeChildProcess();
    const spawnFn = vi
      .fn()
      .mockImplementationOnce(() => firstChild as unknown as ChildProcess)
      .mockImplementationOnce(() => secondChild as unknown as ChildProcess);
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: spawnFn as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });
    const bindings = [
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" as const },
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" as const },
      {
        id: "speak-selection-fallback",
        accelerator: "Alt+S",
        action: "speak_selection" as const,
      },
    ];

    const firstPromise = adapter.register(bindings);
    firstChild.emitStdout('{"type":"ready"}\n');
    await firstPromise;
    await adapter.dispose();

    const secondPromise = adapter.register(bindings);
    secondChild.emitStdout('{"type":"ready"}\n');
    await expect(secondPromise).resolves.toEqual([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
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

    firstChild.emit("error", new Error("late error from disposed helper"));

    expect(adapter.getRegistrationResults()).toEqual([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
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
    expect(globalShortcut.callbacks.has("Alt+Space")).toBe(true);
    expect(globalShortcut.callbacks.has("Alt+S")).toBe(true);

    await adapter.dispose();
  });

  it("keeps the new live registration intact when a superseded helper times out awaiting ready", async () => {
    vi.useFakeTimers();
    const firstChild = new FakeChildProcess();
    const secondChild = new FakeChildProcess();
    const spawnFn = vi
      .fn()
      .mockImplementationOnce(() => firstChild as unknown as ChildProcess)
      .mockImplementationOnce(() => secondChild as unknown as ChildProcess);
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: spawnFn as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });
    const bindings = [
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" as const },
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" as const },
      {
        id: "speak-selection-fallback",
        accelerator: "Alt+S",
        action: "speak_selection" as const,
      },
    ];
    const registeredResults = [
      { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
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
    ];

    const firstPromise = adapter.register(bindings);
    expect(spawnFn).toHaveBeenCalledTimes(1);
    await adapter.dispose();

    const secondPromise = adapter.register(bindings);
    secondChild.emitStdout('{"type":"ready"}\n');
    await expect(secondPromise).resolves.toEqual(registeredResults);
    expect(adapter.getRegistrationResults()).toEqual(registeredResults);

    const up = vi.fn();
    adapter.onHotkeyUp(up);
    globalShortcut.callbacks.get("Alt+Space")?.();
    expect(up).not.toHaveBeenCalled();
    const unregisterCallsBeforeStaleTimeout = globalShortcut.unregister.mock.calls.length;

    await vi.advanceTimersByTimeAsync(100);
    await firstPromise;

    expect(adapter.getRegistrationResults()).toEqual(registeredResults);
    expect(globalShortcut.callbacks.has("Alt+Space")).toBe(true);
    expect(globalShortcut.callbacks.has("Alt+S")).toBe(true);
    expect(globalShortcut.unregister).toHaveBeenCalledTimes(unregisterCallsBeforeStaleTimeout);
    expect(up).not.toHaveBeenCalled();

    await adapter.dispose();
  });

  it("keeps results cleared when a pending helper handshake times out after dispose", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    const spawnFn = vi.fn(() => child as unknown as ChildProcess);
    const globalShortcut = createFakeGlobalShortcut();
    const adapter = new DarwinHotkeyAdapter({
      helperPath: "/app/helper",
      globalShortcut: globalShortcut.port,
      spawnFn: spawnFn as unknown as typeof spawn,
      readyTimeoutMs: 100,
    });

    const registerPromise = adapter.register([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
    ]);
    expect(spawnFn).toHaveBeenCalledTimes(1);

    await adapter.dispose();
    expect(adapter.getRegistrationResults()).toEqual([]);
    expect(globalShortcut.callbacks.size).toBe(0);

    await vi.advanceTimersByTimeAsync(100);
    await registerPromise;

    expect(adapter.getRegistrationResults()).toEqual([]);
    expect(globalShortcut.callbacks.size).toBe(0);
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
  afterEach(() => {
    vi.useRealTimers();
  });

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

  it("kills active capture helpers on dispose idempotently", async () => {
    const fakeChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const adapter = new DarwinSelectionCaptureAdapter({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
      timeoutMs: 5_000,
    });

    const pending = adapter.captureSelectedText().catch((error: unknown) => error);
    await adapter.dispose();
    await adapter.dispose();
    expect(fakeChild.kill).toHaveBeenCalledTimes(1);
    expect(fakeChild.kill).toHaveBeenCalledWith("SIGTERM");
    await expect(pending).resolves.toBeInstanceOf(SelectionCaptureError);
  });

  it("leaves timeout headroom for helper pasteboard restore before sending SIGTERM", async () => {
    vi.useFakeTimers();
    const timeoutChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => timeoutChild as unknown as ChildProcess);
    const adapter = new DarwinSelectionCaptureAdapter({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
    });

    const outcome = adapter.captureSelectedText().then(
      () => null,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(timeoutChild.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1100);

    await expect(outcome).resolves.toMatchObject({ code: "timeout" });
    expect(timeoutChild.kill).toHaveBeenCalledWith("SIGTERM");
  });
});
describe("DarwinTextInjectorAdapter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("kills active inject helpers on dispose idempotently", async () => {
    const fakeChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const adapter = new DarwinTextInjectorAdapter({
      helperPath: "/app/helper",
      spawnFn: spawnFn as unknown as typeof spawn,
      timeoutMs: 5_000,
    });

    const pending = adapter.injectText("Hello");
    await adapter.dispose();
    await adapter.dispose();
    expect(fakeChild.kill).toHaveBeenCalledTimes(1);
    expect(fakeChild.kill).toHaveBeenCalledWith("SIGTERM");
    await expect(pending).resolves.toMatchObject({ status: "failed" });
  });
});

describe("DarwinPermissionAdapter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function createPermissionHarness(testFlow?: (child: FakeChildProcess) => void) {
    const children: FakeChildProcess[] = [];
    const spawnFn = vi.fn(() => {
      const child = new FakeChildProcess();
      children.push(child);
      testFlow?.(child);
      return child as unknown as ChildProcess;
    });
    const getMediaAccessStatus = vi.fn((_mediaType: string) => "granted");
    const askForMediaAccess = vi.fn(async (_mediaType: string) => true);
    const isTrustedAccessibilityClient = vi.fn((_prompt: boolean) => true);
    const openExternal = vi.fn(async (_url: string) => undefined);
    const adapter = new DarwinPermissionAdapter({
      helperPath: "/app/helper",
      systemPreferences: {
        getMediaAccessStatus,
        askForMediaAccess,
        isTrustedAccessibilityClient,
      },
      shell: { openExternal },
      spawnFn: spawnFn as unknown as typeof spawn,
      timeoutMs: 100,
    });
    return {
      adapter,
      children,
      spawnFn,
      getMediaAccessStatus,
      askForMediaAccess,
      isTrustedAccessibilityClient,
      openExternal,
    };
  }

  function capabilitiesPayload(
    speechRecognitionStatus: "granted" | "denied" | "prompt" | "restricted",
  ) {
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
      speechRecognitionStatus,
      maxReservedLocales: 5,
      reason: null,
      supportedLanguages: [],
    };
  }

  it("silently checks Accessibility, Input Monitoring, PostEvent, and Speech Recognition through helpers without prompting", async () => {
    const harness = createPermissionHarness();
    const pending = harness.adapter.checkPermissions();
    expect(harness.spawnFn).toHaveBeenCalledTimes(2);
    const [command, args, options] = harness.spawnFn.mock.calls[0] as unknown as [
      string,
      string[],
      { shell: boolean; stdio: unknown },
    ];
    expect(command).toBe("/app/helper");
    expect(args).toEqual(["check"]);
    expect(options.shell).toBe(false);
    expect(options.stdio).toEqual(["ignore", "pipe", "pipe"]);
    const speechCall = harness.spawnFn.mock.calls[1] as unknown as [string, string[], unknown];
    expect(speechCall[1]).toEqual(["dictation-check"]);

    harness.children[0]?.emitStdout(
      '{"accessibility":true,"inputMonitoring":false,"postEvent":true}\n',
    );
    harness.children[1]?.emitStdout(`${JSON.stringify(capabilitiesPayload("prompt"))}\n`);
    await expect(pending).resolves.toEqual({
      microphone: "granted",
      accessibility: "granted",
      speechRecognition: "prompt",
      inputMonitoring: "prompt",
      postEvent: "granted",
    });
    expect(harness.isTrustedAccessibilityClient).toHaveBeenCalledWith(false);
    expect(harness.isTrustedAccessibilityClient).not.toHaveBeenCalledWith(true);
    expect(harness.askForMediaAccess).not.toHaveBeenCalled();
    expect(harness.openExternal).not.toHaveBeenCalled();
  });

  it.each([
    ["granted", "granted"],
    ["denied", "denied"],
    ["prompt", "prompt"],
    ["restricted", "denied"],
  ] as const)("maps helper Speech Recognition authorization %s to %s", async (helper, expected) => {
    const harness = createPermissionHarness();
    const pending = harness.adapter.checkPermissions();
    harness.children[0]?.emitStdout(
      '{"accessibility":true,"inputMonitoring":true,"postEvent":true}\n',
    );
    harness.children[1]?.emitStdout(`${JSON.stringify(capabilitiesPayload(helper))}\n`);
    await expect(pending).resolves.toMatchObject({ speechRecognition: expected });
    expect(harness.askForMediaAccess).not.toHaveBeenCalled();
    expect(harness.openExternal).not.toHaveBeenCalled();
  });

  it("invokes native Accessibility prompts and System Settings deep links only from explicit request calls", async () => {
    const harness = createPermissionHarness();
    harness.isTrustedAccessibilityClient.mockReturnValue(false);
    harness.isTrustedAccessibilityClient
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false);
    await expect(harness.adapter.requestAccessibilityPermission()).resolves.toBe("prompt");
    expect(harness.isTrustedAccessibilityClient).toHaveBeenNthCalledWith(1, false);
    expect(harness.isTrustedAccessibilityClient).toHaveBeenNthCalledWith(2, true);
    expect(harness.openExternal).not.toHaveBeenCalled();

    harness.isTrustedAccessibilityClient.mockReset();
    harness.isTrustedAccessibilityClient.mockReturnValue(true);
    await expect(harness.adapter.requestAccessibilityPermission()).resolves.toBe("granted");
    expect(harness.isTrustedAccessibilityClient).toHaveBeenCalledWith(false);
    expect(harness.isTrustedAccessibilityClient).not.toHaveBeenCalledWith(true);
    expect(harness.openExternal).toHaveBeenCalledWith(ACCESSIBILITY_SETTINGS_URL);

    harness.openExternal.mockClear();
    const pending = harness.adapter.requestInputMonitoringPermission();
    harness.children[harness.children.length - 1]?.emitStdout(
      '{"accessibility":true,"inputMonitoring":false,"postEvent":true}\n',
    );
    await expect(pending).resolves.toBe("prompt");
    expect(harness.openExternal).toHaveBeenCalledWith(INPUT_MONITORING_SETTINGS_URL);

    harness.openExternal.mockClear();
    const trustedPending = harness.adapter.requestInputMonitoringPermission();
    harness.children[harness.children.length - 1]?.emitStdout(
      '{"accessibility":true,"inputMonitoring":true,"postEvent":true}\n',
    );
    await expect(trustedPending).resolves.toBe("granted");
    expect(harness.openExternal).not.toHaveBeenCalled();
  });

  it("falls back to prompt statuses when the helper check fails or times out without prompting", async () => {
    const children: FakeChildProcess[] = [];
    const spawnFn = vi.fn(() => {
      const child = new FakeChildProcess();
      children.push(child);
      queueMicrotask(() => {
        child.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
      });
      return child as unknown as ChildProcess;
    });
    const isTrustedAccessibilityClient = vi.fn(() => false);
    const adapter = new DarwinPermissionAdapter({
      helperPath: "/missing/helper",
      systemPreferences: {
        getMediaAccessStatus: () => "not-determined",
        askForMediaAccess: async () => false,
        isTrustedAccessibilityClient,
      },
      shell: { openExternal: vi.fn() },
      spawnFn: spawnFn as unknown as typeof spawn,
      timeoutMs: 100,
    });

    await expect(adapter.checkPermissions()).resolves.toEqual({
      microphone: "prompt",
      accessibility: "prompt",
      speechRecognition: "prompt",
      inputMonitoring: "prompt",
      postEvent: "prompt",
    });
    expect(isTrustedAccessibilityClient).toHaveBeenCalledWith(false);
    expect(isTrustedAccessibilityClient).not.toHaveBeenCalledWith(true);
  });

  it("requests Speech Recognition only from explicit actions through dictation-request-speech and swallows deep-link failures", async () => {
    const harness = createPermissionHarness();
    harness.openExternal.mockRejectedValue(new Error("no System Settings"));

    const granted = harness.adapter.requestSpeechRecognitionPermission();
    const requestCall = harness.spawnFn.mock.calls.at(-1) as unknown as [
      string,
      string[],
      { shell: boolean; stdio: unknown },
    ];
    expect(requestCall[0]).toBe("/app/helper");
    expect(requestCall[1]).toEqual(["dictation-request-speech"]);
    expect(requestCall[2].shell).toBe(false);
    harness.children
      .at(-1)
      ?.emitStdout('{"type":"result","protocolVersion":1,"status":"granted"}\n');
    await expect(granted).resolves.toBe("granted");
    expect(harness.openExternal).not.toHaveBeenCalled();

    const denied = harness.adapter.requestSpeechRecognitionPermission();
    harness.children
      .at(-1)
      ?.emitStdout('{"type":"result","protocolVersion":1,"status":"denied"}\n');
    await expect(denied).resolves.toBe("denied");
    expect(harness.openExternal).toHaveBeenCalledWith(SPEECH_RECOGNITION_SETTINGS_URL);

    harness.openExternal.mockClear();
    const spawnFailure = createPermissionHarness();
    spawnFailure.spawnFn.mockImplementationOnce(() => {
      throw new Error("ENOENT");
    });
    await expect(spawnFailure.adapter.requestSpeechRecognitionPermission()).resolves.toBe("prompt");
    expect(spawnFailure.openExternal).toHaveBeenCalledWith(SPEECH_RECOGNITION_SETTINGS_URL);

    const errorHarness = createPermissionHarness();
    const errorPending = errorHarness.adapter.requestSpeechRecognitionPermission();
    errorHarness.children
      .at(-1)
      ?.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    await expect(errorPending).resolves.toBe("prompt");
    expect(errorHarness.openExternal).toHaveBeenCalledWith(SPEECH_RECOGNITION_SETTINGS_URL);

    const closedHarness = createPermissionHarness();
    const closedPending = closedHarness.adapter.requestSpeechRecognitionPermission();
    closedHarness.children.at(-1)?.emit("close", 1, null);
    await expect(closedPending).resolves.toBe("prompt");
    expect(closedHarness.openExternal).toHaveBeenCalledWith(SPEECH_RECOGNITION_SETTINGS_URL);
  });

  it("disposes active permission helper children idempotently", async () => {
    const harness = createPermissionHarness();
    const pending = harness.adapter.checkPermissions();
    expect(harness.children).toHaveLength(2);
    await harness.adapter.dispose();
    await harness.adapter.dispose();
    for (const child of harness.children) {
      expect(child.kill).toHaveBeenCalledTimes(1);
      expect(child.kill).toHaveBeenCalledWith("SIGTERM");
      child.emit("close", null, "SIGTERM");
    }
    await expect(pending).resolves.toMatchObject({
      microphone: "granted",
      accessibility: "granted",
      inputMonitoring: "prompt",
      speechRecognition: "prompt",
    });
  });

  it("opens Microphone and Speech Recognition deep links on denied explicit requests and swallows failures", async () => {
    const harness = createPermissionHarness();
    harness.getMediaAccessStatus.mockReturnValue("denied");
    harness.openExternal.mockRejectedValue(new Error("deep link unavailable"));
    await expect(harness.adapter.requestMicrophonePermission()).resolves.toBe("denied");
    expect(harness.askForMediaAccess).not.toHaveBeenCalled();
    expect(harness.openExternal).toHaveBeenCalledWith(MICROPHONE_SETTINGS_URL);
  });
});
