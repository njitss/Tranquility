import {
  DEFAULT_APP_SETTINGS,
  DICTATION_ERROR_CLEAR_MS,
  DICTATION_ERROR_CODES,
  DictationEngineError,
  type DictationEngineStartRequest,
  type DictationEngineStatus,
  type DictationErrorCode,
  type DictationStopResult,
  type OverlayViewState,
  type TextInjectionResult,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import type { TextInjectorAdapter } from "../src/main/adapters/interfaces.js";
import { FakeHotkeyAdapter } from "../src/main/adapters/mocks.js";
import {
  DICTATION_SHUTDOWN_TIMEOUT_MS,
  type DictationClock,
  DictationCoordinator,
  type DictationTimers,
} from "../src/main/core/dictation-coordinator.js";
import type { DictationEngine } from "../src/main/core/dictation-coordinator.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";

class ManualTimers implements DictationTimers {
  public now = 0;
  private seq = 0;
  private readonly tasks = new Map<number, { at: number; callback: () => void }>();

  setTimeout(callback: () => void, ms: number): unknown {
    const id = ++this.seq;
    this.tasks.set(id, { at: this.now + ms, callback });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.tasks.delete(handle as number);
  }

  async advanceBy(ms: number): Promise<void> {
    const target = this.now + ms;
    while (true) {
      let nextId: number | null = null;
      let nextAt = Number.POSITIVE_INFINITY;
      for (const [id, task] of this.tasks) {
        if (task.at <= target && task.at < nextAt) {
          nextAt = task.at;
          nextId = id;
        }
      }
      if (nextId === null) {
        break;
      }
      const task = this.tasks.get(nextId);
      this.tasks.delete(nextId);
      this.now = nextAt;
      task?.callback();
      await Promise.resolve();
    }
    this.now = target;
  }
}

class FakeSettingsStore {
  private current = structuredClone(DEFAULT_APP_SETTINGS);

  get(): typeof DEFAULT_APP_SETTINGS {
    return structuredClone(this.current);
  }

  setActivationMode(mode: "hold" | "toggle"): void {
    this.current.stt.activationMode = mode;
  }

  setLanguage(language: string): void {
    this.current.stt.language = language;
  }
}

class FakeDictationEngine implements DictationEngine {
  public status: DictationEngineStatus = {
    engine: "mock",
    api: "mock",
    state: "ready",
    reason: null,
    requestedLanguage: "auto",
    resolvedLocale: "en-US",
    supportedLanguages: [],
  };
  public startCalls: DictationEngineStartRequest[] = [];
  public stopCalls = 0;
  public cancelCalls = 0;
  public disposeCalls = 0;
  public startHandler?: (request: DictationEngineStartRequest) => Promise<void> | void;
  public stopHandler?: () => Promise<DictationStopResult> | DictationStopResult;
  public cancelHandler?: () => Promise<void> | void;
  public disposeHandler?: () => Promise<void> | void;

  async getStatus(): Promise<DictationEngineStatus> {
    return this.status;
  }

  async start(request: DictationEngineStartRequest): Promise<void> {
    this.startCalls.push(request);
    await this.startHandler?.(request);
  }

  async stop(): Promise<DictationStopResult> {
    this.stopCalls += 1;
    return this.stopHandler ? await this.stopHandler() : { text: "  Hello world  " };
  }

  cancel(): Promise<void> | void {
    this.cancelCalls += 1;
    return this.cancelHandler?.();
  }

  dispose(): Promise<void> | void {
    this.disposeCalls += 1;
    return this.disposeHandler?.();
  }
}

class FakeInjector implements TextInjectorAdapter {
  public injected: string[] = [];
  public result: TextInjectionResult = { status: "injected" };
  public handler?: (text: string) => Promise<TextInjectionResult> | TextInjectionResult;

  async injectText(text: string): Promise<TextInjectionResult> {
    this.injected.push(text);
    if (this.handler) {
      return await this.handler(text);
    }
    return this.result;
  }
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createHarness(options?: { mode?: "hold" | "toggle" }) {
  const settingsStore = new FakeSettingsStore();
  if (options?.mode) {
    settingsStore.setActivationMode(options.mode);
  }
  const hotkeys = new FakeHotkeyAdapter();
  const engine = new FakeDictationEngine();
  const injector = new FakeInjector();
  const timers = new ManualTimers();
  const clock: DictationClock = { now: () => timers.now };
  const overlays: OverlayViewState[] = [];
  let readAloudActive = false;
  const coordinator = new DictationCoordinator({
    settingsStore: settingsStore as unknown as SettingsStore,
    hotkeys,
    engine,
    textInjector: injector,
    onOverlayUpdate: (overlay) => overlays.push(overlay),
    timers,
    clock,
    isReadAloudActive: () => readAloudActive,
  });
  coordinator.start();
  return {
    coordinator,
    settingsStore,
    hotkeys,
    engine,
    injector,
    timers,
    overlays,
    setReadAloudActive: (active: boolean) => {
      readAloudActive = active;
    },
    lastOverlay: () => overlays.at(-1),
  };
}

describe("DictationCoordinator", () => {
  it("runs hold key-down to record, key-up to transcribe, trims and injects once, and clears to idle", async () => {
    const h = createHarness({ mode: "hold" });

    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.engine.startCalls).toHaveLength(1));
    await vi.waitFor(() => expect(h.lastOverlay()).toMatchObject({ phase: "recording" }));
    expect(h.engine.startCalls[0]).toMatchObject({ language: "auto" });
    expect(h.lastOverlay()).toMatchObject({
      phase: "recording",
      subtitle: "Listening...",
      sessionId: null,
      errorMessage: null,
    });

    h.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => expect(h.injector.injected).toEqual(["Hello world"]));
    expect(h.engine.stopCalls).toBe(1);
    expect(h.lastOverlay()).toMatchObject({
      phase: "idle",
      subtitle: null,
      sessionId: null,
      errorMessage: null,
    });
    expect(h.overlays.map((overlay) => overlay.phase)).toEqual([
      "recording",
      "transcribing",
      "idle",
    ]);
    expect(h.overlays.find((overlay) => overlay.phase === "transcribing")).toMatchObject({
      subtitle: "Transcribing...",
      sessionId: null,
    });

    h.coordinator.dispose();
  });

  it("queues key-up during a pending hold start and finalizes once start resolves", async () => {
    const h = createHarness({ mode: "hold" });
    const startGate = deferred();
    h.engine.startHandler = () => startGate.promise;

    h.hotkeys.triggerDown("dictate");
    h.hotkeys.triggerUp("dictate");
    expect(h.engine.startCalls).toHaveLength(1);
    expect(h.engine.stopCalls).toBe(0);

    startGate.resolve();
    await vi.waitFor(() => expect(h.injector.injected).toEqual(["Hello world"]));
    expect(h.engine.stopCalls).toBe(1);
    expect(h.lastOverlay()?.phase).toBe("idle");
    h.coordinator.dispose();
  });

  it("ignores key-up during transcribing, repeated hotkeys while busy, and key-down while recording", async () => {
    const h = createHarness({ mode: "hold" });
    const stopGate = deferred<DictationStopResult>();
    h.engine.stopHandler = () => stopGate.promise;

    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("recording"));
    h.hotkeys.triggerDown("dictate");
    expect(h.engine.startCalls).toHaveLength(1);

    h.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => expect(h.engine.stopCalls).toBe(1));
    expect(h.lastOverlay()?.phase).toBe("transcribing");
    h.hotkeys.triggerUp("dictate");
    h.hotkeys.triggerDown("dictate");
    expect(h.engine.stopCalls).toBe(1);
    expect(h.engine.startCalls).toHaveLength(1);

    stopGate.resolve({ text: "Done" });
    await vi.waitFor(() => expect(h.injector.injected).toEqual(["Done"]));
    expect(h.engine.stopCalls).toBe(1);
    h.coordinator.dispose();
  });

  it("toggles on key-down in toggle mode, ignores key-up and toggle while transcribing", async () => {
    const h = createHarness({ mode: "toggle" });
    const stopGate = deferred<DictationStopResult>();
    h.engine.stopHandler = () => stopGate.promise;

    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("recording"));
    h.hotkeys.triggerUp("dictate");
    expect(h.engine.stopCalls).toBe(0);

    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.engine.stopCalls).toBe(1));
    expect(h.lastOverlay()?.phase).toBe("transcribing");

    h.hotkeys.triggerDown("dictate");
    h.hotkeys.triggerUp("dictate");
    expect(h.engine.startCalls).toHaveLength(1);
    expect(h.engine.stopCalls).toBe(1);

    stopGate.resolve({ text: "Toggled" });
    await vi.waitFor(() => expect(h.injector.injected).toEqual(["Toggled"]));
    h.coordinator.dispose();
  });

  it("cancels and discards active dictation on dispose during start or transcribing without late injection", async () => {
    const startHarness = createHarness();
    const startGate = deferred();
    startHarness.engine.startHandler = () => startGate.promise;
    startHarness.hotkeys.triggerDown("dictate");
    startHarness.coordinator.dispose();
    startGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(startHarness.engine.cancelCalls).toBe(1);
    expect(startHarness.engine.disposeCalls).toBe(1);
    expect(startHarness.injector.injected).toEqual([]);
    expect(startHarness.lastOverlay()?.phase).not.toBe("recording");

    const stopHarness = createHarness();
    const stopGate = deferred<DictationStopResult>();
    stopHarness.engine.stopHandler = () => stopGate.promise;
    stopHarness.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(stopHarness.lastOverlay()?.phase).toBe("recording"));
    stopHarness.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => expect(stopHarness.engine.stopCalls).toBe(1));
    stopHarness.coordinator.dispose();
    stopGate.resolve({ text: "Late transcript" });
    await Promise.resolve();
    await Promise.resolve();
    expect(stopHarness.engine.cancelCalls).toBe(1);
    expect(stopHarness.injector.injected).toEqual([]);
  });

  it("awaits engine cancellation and disposal during dispose without duplicate cleanup", async () => {
    const h = createHarness();
    const cancelGate = deferred();
    const disposeGate = deferred();
    h.engine.cancelHandler = () => cancelGate.promise;
    h.engine.disposeHandler = () => disposeGate.promise;
    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("recording"));

    const disposePromise = h.coordinator.dispose();
    expect(h.engine.cancelCalls).toBe(1);
    expect(h.engine.disposeCalls).toBe(1);
    let resolved = false;
    void disposePromise.then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);

    cancelGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(resolved).toBe(false);
    disposeGate.resolve();
    await expect(disposePromise).resolves.toBeUndefined();
    await expect(h.coordinator.dispose()).resolves.toBeUndefined();
    expect(h.engine.cancelCalls).toBe(1);
    expect(h.engine.disposeCalls).toBe(1);
  });

  it("waits past one second for a bounded six-second engine disposal during shutdown", async () => {
    expect(DICTATION_SHUTDOWN_TIMEOUT_MS).toBeGreaterThan(6_000);
    const h = createHarness();
    vi.useFakeTimers();
    try {
      let resolveDispose!: () => void;
      const disposeGate = new Promise<void>((resolve) => {
        resolveDispose = resolve;
      });
      h.engine.disposeHandler = () => {
        setTimeout(resolveDispose, 6_000);
        return disposeGate;
      };
      const disposePromise = h.coordinator.dispose();
      let resolved = false;
      void disposePromise.then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(resolved).toBe(false);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(resolved).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(disposePromise).resolves.toBeUndefined();
      expect(resolved).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds hung engine disposal during dispose", async () => {
    const h = createHarness();
    vi.useFakeTimers();
    try {
      h.engine.disposeHandler = () => new Promise<void>(() => {});
      const disposePromise = h.coordinator.dispose();
      let resolved = false;
      void disposePromise.then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(DICTATION_SHUTDOWN_TIMEOUT_MS - 1);
      expect(resolved).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(disposePromise).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers from start and stop errors with quiet error overlays and no stuck state", async () => {
    const h = createHarness();
    let failStart = true;
    h.engine.startHandler = () => {
      if (failStart) {
        failStart = false;
        throw new DictationEngineError("audio-engine-failed", "raw detail");
      }
    };
    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("error"));
    expect(h.lastOverlay()).toMatchObject({
      errorMessage: "Couldn’t start the microphone. Try again.",
      subtitle: null,
      sessionId: null,
    });
    expect(h.lastOverlay()?.errorMessage).not.toContain("raw detail");

    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("recording"));
    expect(h.engine.startCalls).toHaveLength(2);

    h.engine.stopHandler = () => {
      throw new DictationEngineError("timeout", "helper stderr");
    };
    h.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("error"));
    expect(h.lastOverlay()?.errorMessage).toBe("Dictation timed out. Try again.");
    expect(h.injector.injected).toEqual([]);

    // Next session is not stuck after error.
    h.engine.stopHandler = () => ({ text: "Recovered" });
    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("recording"));
    h.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => expect(h.injector.injected).toEqual(["Recovered"]));
    h.coordinator.dispose();
  });

  it("discards audio and transcript when permission is revoked mid-session and shows quiet permission error", async () => {
    const h = createHarness({ mode: "hold" });
    h.engine.stopHandler = () => {
      throw new DictationEngineError("speech-permission-denied", "raw TCC detail");
    };
    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("recording"));
    h.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("error"));
    expect(h.lastOverlay()?.errorMessage).toBe(
      "Speech Recognition access is off. Check Dictation permissions.",
    );
    expect(h.lastOverlay()?.errorMessage).not.toContain("raw TCC detail");
    expect(h.injector.injected).toEqual([]);

    h.engine.stopHandler = () => {
      throw new DictationEngineError("microphone-permission-denied");
    };
    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("recording"));
    h.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("error"));
    expect(h.lastOverlay()?.errorMessage).toBe(
      "Microphone access is off. Check Dictation permissions.",
    );
    expect(h.injector.injected).toEqual([]);
    h.coordinator.dispose();
  });

  it("returns trimmed final text for injected results and null for empty/whitespace/no-speech/cancelled", async () => {
    const h = createHarness();
    h.engine.stopHandler = () => ({ text: "  Final words \n" });
    await h.coordinator.beginRecording();
    await expect(h.coordinator.finishRecordingAndTranscribe()).resolves.toBe("Final words");
    expect(h.injector.injected).toEqual(["Final words"]);

    const quietCases: Array<{
      name: string;
      stopHandler: () => DictationStopResult | Promise<DictationStopResult>;
    }> = [
      { name: "whitespace", stopHandler: () => ({ text: "   \t\n" }) },
      { name: "empty", stopHandler: () => ({ text: "" }) },
      { name: "no-speech", stopHandler: () => ({ text: "ignored", emptyReason: "no-speech" }) },
      {
        name: "cancelled result",
        stopHandler: () => ({ text: "ignored", emptyReason: "canceled" }),
      },
      {
        name: "cancelled error",
        stopHandler: () => {
          throw new DictationEngineError("canceled");
        },
      },
    ];
    for (const testCase of quietCases) {
      h.engine.stopHandler = testCase.stopHandler;
      const overlaysBefore = h.overlays.length;
      await h.coordinator.beginRecording();
      await expect(h.coordinator.finishRecordingAndTranscribe(), testCase.name).resolves.toBeNull();
      expect(h.injector.injected, testCase.name).toEqual(["Final words"]);
      const sessionOverlays = h.overlays.slice(overlaysBefore);
      expect(
        sessionOverlays.some((overlay) => overlay.phase === "error"),
        testCase.name,
      ).toBe(false);
      expect(sessionOverlays.at(-1)?.phase, testCase.name).toBe("idle");
    }
    expect(h.engine.stopCalls).toBe(1 + quietCases.length);
    h.coordinator.dispose();
  });

  it("maps injector failures to quiet stable copy, injects once, and never leaks raw errors", async () => {
    const h = createHarness();
    h.injector.result = { status: "failed", reason: "permission-denied" };
    await h.coordinator.beginRecording();
    await expect(h.coordinator.finishRecordingAndTranscribe()).resolves.toBeNull();
    expect(h.injector.injected).toEqual(["Hello world"]);
    expect(h.lastOverlay()).toMatchObject({
      phase: "error",
      subtitle: null,
      sessionId: null,
      errorMessage: "Couldn’t paste the dictated text. Check Accessibility permissions.",
    });

    h.injector.result = { status: "failed", reason: "pasteboard-error" };
    await h.coordinator.beginRecording();
    await expect(h.coordinator.finishRecordingAndTranscribe()).resolves.toBeNull();
    expect(h.injector.injected).toEqual(["Hello world", "Hello world"]);
    expect(h.lastOverlay()?.errorMessage).toBe("Couldn’t paste the dictated text.");

    h.injector.handler = () => {
      throw new Error("raw paste stderr");
    };
    await h.coordinator.beginRecording();
    await expect(h.coordinator.finishRecordingAndTranscribe()).resolves.toBeNull();
    expect(h.lastOverlay()?.errorMessage).toBe("Couldn’t paste the dictated text.");
    expect(h.lastOverlay()?.errorMessage).not.toContain("raw paste stderr");
    expect(h.injector.injected).toHaveLength(3);
    h.coordinator.dispose();
  });

  it("maps every actionable stable error code to exact overlay copy and clears after 4 seconds", async () => {
    const actionable = DICTATION_ERROR_CODES.filter(
      (code) => code !== "no-speech" && code !== "canceled",
    ) as Exclude<DictationErrorCode, "no-speech" | "canceled">[];
    for (const code of actionable) {
      const h = createHarness();
      h.engine.startHandler = () => {
        throw new DictationEngineError(code, `raw ${code}`);
      };
      h.hotkeys.triggerDown("dictate");
      await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("error"), {
        timeout: 1000,
      });
      const overlay = h.lastOverlay();
      expect(overlay, code).toMatchObject({
        phase: "error",
        subtitle: null,
        sessionId: null,
        sentenceIndex: null,
        totalSentences: null,
        activeWord: null,
      });
      expect(overlay?.errorMessage, code).not.toContain("raw ");
      expect(overlay?.errorMessage, code).not.toContain(code);
      expect(overlay?.errorMessage, code).toBe(
        code === "locale-unsupported"
          ? "On-device Dictation isn’t available for this language on this Mac."
          : code === "assets-missing"
            ? "On-device speech isn’t installed yet. Check Dictation settings."
            : code === "assets-downloading"
              ? "On-device speech is still downloading."
              : code === "microphone-permission-needed" || code === "microphone-permission-denied"
                ? "Microphone access is off. Check Dictation permissions."
                : code === "speech-permission-needed" || code === "speech-permission-denied"
                  ? "Speech Recognition access is off. Check Dictation permissions."
                  : code === "helper-crash" ||
                      code === "helper-crashed" ||
                      code === "helper-unavailable" ||
                      code === "unsupported-os" ||
                      code === "not-darwin"
                    ? "Dictation is unavailable right now. Try again."
                    : code === "timeout"
                      ? "Dictation timed out. Try again."
                      : code === "audio-engine-failed"
                        ? "Couldn’t start the microphone. Try again."
                        : "Couldn’t transcribe that dictation. Try again.",
      );
      await h.timers.advanceBy(DICTATION_ERROR_CLEAR_MS);
      expect(h.lastOverlay()?.phase, code).toBe("idle");
      h.coordinator.dispose();
    }
  });

  it("cancels the 4 second error timer on new dictation start, cancellation, and other overlay changes", async () => {
    const h = createHarness();
    h.engine.startHandler = () => {
      throw new DictationEngineError("recognition-failed");
    };
    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("error"));
    await h.timers.advanceBy(3999);
    expect(h.lastOverlay()?.phase).toBe("error");
    await h.timers.advanceBy(1);
    expect(h.lastOverlay()?.phase).toBe("idle");

    // New dictation start cancels a pending error timer.
    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("error"));
    h.engine.startHandler = undefined;
    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("recording"));
    const overlaysAfterRecording = h.overlays.length;
    await h.timers.advanceBy(DICTATION_ERROR_CLEAR_MS + 100);
    expect(h.overlays).toHaveLength(overlaysAfterRecording);
    expect(h.lastOverlay()?.phase).toBe("recording");
    await h.coordinator.cancelActive();
    expect(h.lastOverlay()?.phase).toBe("idle");

    // Explicit cancellation of the timer (e.g. another overlay owner changed overlay) stops auto-clear.
    h.engine.startHandler = () => {
      throw new DictationEngineError("recognition-failed");
    };
    h.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(h.lastOverlay()?.phase).toBe("error"));
    h.coordinator.cancelTransientOverlayError();
    const countAfterCancel = h.overlays.length;
    await h.timers.advanceBy(DICTATION_ERROR_CLEAR_MS + 100);
    expect(h.overlays).toHaveLength(countAfterCancel);
    h.coordinator.dispose();
  });

  it("ignores Dictation hotkeys while Read-Aloud is active without taking over overlay", async () => {
    const h = createHarness();
    h.setReadAloudActive(true);
    const overlaysBefore = h.overlays.length;
    const mode = h.settingsStore.get().stt.activationMode;
    expect(mode).toBe("hold");
    h.hotkeys.triggerDown("dictate");
    h.hotkeys.triggerUp("dictate");
    h.settingsStore.setActivationMode("toggle");
    h.hotkeys.triggerDown("dictate");
    await Promise.resolve();
    expect(h.engine.startCalls).toEqual([]);
    expect(h.overlays).toHaveLength(overlaysBefore);
    h.coordinator.dispose();
  });
});
