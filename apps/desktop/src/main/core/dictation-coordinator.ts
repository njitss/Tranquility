import {
  DICTATION_ERROR_CLEAR_MS,
  DICTATION_RECORDING_SUBTITLE,
  DICTATION_TRANSCRIBING_SUBTITLE,
  type DictationEngine,
  DictationEngineError,
  type DictationEngineStartRequest,
  type OverlayViewState,
  type TextInjectionResult,
  dictationErrorCodeFrom,
  dictationErrorCopy,
  textInjectionFailureCopy,
} from "@tranquility/shared";
import type { HotkeyAdapter, TextInjectorAdapter } from "../adapters/interfaces.js";
import type { SettingsStore } from "./settings-store.js";

export type { DictationEngine } from "@tranquility/shared";

export interface DictationTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface DictationClock {
  now(): number;
}

export interface DictationCoordinatorDeps {
  settingsStore: Pick<SettingsStore, "get">;
  hotkeys: HotkeyAdapter;
  engine: DictationEngine;
  textInjector: TextInjectorAdapter;
  onOverlayUpdate: (overlay: OverlayViewState) => void;
  timers?: DictationTimers;
  clock?: DictationClock;
  isReadAloudActive?: () => boolean;
}

type DictationPhase = "idle" | "starting" | "recording" | "transcribing";

// Must exceed the macOS dictation-prepare reservation-release and force-kill grace (6s).
export const DICTATION_SHUTDOWN_TIMEOUT_MS = 7_000;

const DEFAULT_TIMERS: DictationTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const DEFAULT_CLOCK: DictationClock = {
  now: () => Date.now(),
};

function overlayState(
  phase: OverlayViewState["phase"],
  subtitle: string | null,
  errorMessage: string | null = null,
): OverlayViewState {
  return {
    phase,
    subtitle,
    sessionId: null,
    source: "dictation",
    ownerBookId: null,
    sentenceIndex: null,
    totalSentences: null,
    activeWord: null,
    errorMessage,
  };
}

function injectionFailureReasonFrom(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") {
      return code;
    }
  }
  return "unknown";
}

export class DictationCoordinator {
  private readonly deps: DictationCoordinatorDeps;
  private readonly timers: DictationTimers;
  private readonly clock: DictationClock;
  private readonly unsubscribers: Array<() => void> = [];
  private phase: DictationPhase = "idle";
  private pendingStop = false;
  private generation = 0;
  private sessionCounter = 0;
  private disposed = false;
  private disposePromise: Promise<void> | null = null;
  private overlayOwned = false;
  private errorTimer: unknown = null;

  constructor(deps: DictationCoordinatorDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? DEFAULT_TIMERS;
    this.clock = deps.clock ?? DEFAULT_CLOCK;
  }

  private emitOverlay(overlay: OverlayViewState): void {
    if (this.disposed) {
      return;
    }
    this.deps.onOverlayUpdate(overlay);
  }

  private emitIdleOverlay(): void {
    this.phase = "idle";
    this.pendingStop = false;
    this.overlayOwned = false;
    this.emitOverlay(overlayState("idle", null));
  }

  private clearErrorTimer(): void {
    if (this.errorTimer !== null) {
      this.timers.clearTimeout(this.errorTimer);
      this.errorTimer = null;
    }
  }

  cancelTransientOverlayError(): void {
    this.clearErrorTimer();
  }

  private showErrorCopy(message: string): void {
    this.phase = "idle";
    this.pendingStop = false;
    this.clearErrorTimer();
    this.overlayOwned = true;
    this.emitOverlay(overlayState("error", null, message));
    this.errorTimer = this.timers.setTimeout(() => {
      this.errorTimer = null;
      if (this.disposed || !this.overlayOwned) {
        return;
      }
      this.emitIdleOverlay();
    }, DICTATION_ERROR_CLEAR_MS);
  }

  private showEngineError(error: unknown): void {
    this.showErrorCopy(dictationErrorCopy(dictationErrorCodeFrom(error)));
  }

  private isQuietStopError(error: unknown): boolean {
    if (error instanceof DictationEngineError) {
      return error.code === "canceled" || error.code === "no-speech";
    }
    if (typeof error === "object" && error !== null && "code" in error) {
      const code = (error as { code?: unknown }).code;
      return code === "canceled" || code === "cancelled" || code === "no-speech";
    }
    return false;
  }

  private isQuietStartError(error: unknown): boolean {
    if (error instanceof DictationEngineError) {
      return error.code === "canceled";
    }
    if (typeof error === "object" && error !== null && "code" in error) {
      const code = (error as { code?: unknown }).code;
      return code === "canceled" || code === "cancelled";
    }
    return false;
  }

  isOverlayActive(): boolean {
    return this.overlayOwned;
  }

  isActive(): boolean {
    return this.phase !== "idle" || this.overlayOwned;
  }

  start(): void {
    if (this.disposed || this.unsubscribers.length > 0) {
      return;
    }

    this.unsubscribers.push(
      this.deps.hotkeys.onHotkeyDown((action) => {
        if (action !== "dictate" || this.disposed) {
          return;
        }
        if (this.deps.isReadAloudActive?.()) {
          return;
        }
        const mode = this.deps.settingsStore.get().stt.activationMode;
        if (mode === "hold") {
          if (this.phase === "idle") {
            void this.beginRecording();
          }
          return;
        }
        if (this.phase === "idle") {
          void this.beginRecording();
        } else if (this.phase === "recording") {
          void this.finishRecordingAndTranscribe();
        }
      }),
    );

    this.unsubscribers.push(
      this.deps.hotkeys.onHotkeyUp((action) => {
        if (action !== "dictate" || this.disposed) {
          return;
        }
        const mode = this.deps.settingsStore.get().stt.activationMode;
        if (mode !== "hold") {
          return;
        }
        if (this.phase === "starting") {
          this.pendingStop = true;
        } else if (this.phase === "recording") {
          void this.finishRecordingAndTranscribe();
        }
      }),
    );
  }

  async beginRecording(): Promise<void> {
    if (this.disposed || this.phase !== "idle" || this.deps.isReadAloudActive?.()) {
      return;
    }
    const generation = ++this.generation;
    this.pendingStop = false;
    this.clearErrorTimer();
    if (this.overlayOwned) {
      this.emitIdleOverlay();
    }
    this.overlayOwned = true;
    this.phase = "starting";

    const sessionId = `dictation-${this.clock.now()}-${++this.sessionCounter}`;
    const language = this.deps.settingsStore.get().stt.language;
    const request: DictationEngineStartRequest = { sessionId, language };
    try {
      await this.deps.engine.start(request);
    } catch (error) {
      if (this.disposed || generation !== this.generation) {
        return;
      }
      if (this.isQuietStartError(error)) {
        this.emitIdleOverlay();
        return;
      }
      this.showEngineError(error);
      return;
    }

    if (this.disposed || generation !== this.generation) {
      return;
    }

    this.phase = "recording";
    if (this.pendingStop) {
      this.pendingStop = false;
      await this.finishRecordingAndTranscribe();
      return;
    }
    this.emitOverlay(overlayState("recording", DICTATION_RECORDING_SUBTITLE));
  }

  async finishRecordingAndTranscribe(): Promise<string | null> {
    if (this.disposed || this.phase !== "recording") {
      return null;
    }
    const generation = this.generation;
    this.phase = "transcribing";
    this.clearErrorTimer();
    this.overlayOwned = true;
    this.emitOverlay(overlayState("transcribing", DICTATION_TRANSCRIBING_SUBTITLE));

    let result: { text: string; emptyReason?: string };
    try {
      result = await this.deps.engine.stop();
    } catch (error) {
      if (this.disposed || generation !== this.generation) {
        return null;
      }
      if (this.isQuietStopError(error)) {
        this.emitIdleOverlay();
        return null;
      }
      this.showEngineError(error);
      return null;
    }

    if (this.disposed || generation !== this.generation) {
      return null;
    }

    const trimmed = (result.text ?? "").trim();
    if (result.emptyReason || trimmed.length === 0) {
      this.emitIdleOverlay();
      return null;
    }

    let injection: TextInjectionResult;
    try {
      injection = await this.deps.textInjector.injectText(trimmed);
    } catch (error) {
      if (this.disposed || generation !== this.generation) {
        return null;
      }
      this.showErrorCopy(textInjectionFailureCopy(injectionFailureReasonFrom(error)));
      return null;
    }

    if (this.disposed || generation !== this.generation) {
      return null;
    }

    if (injection && injection.status === "failed") {
      this.showErrorCopy(textInjectionFailureCopy(injection.reason));
      return null;
    }

    this.emitIdleOverlay();
    return trimmed;
  }

  cancelActive(): Promise<void> | void {
    this.clearErrorTimer();
    if (!this.disposed) {
      this.generation += 1;
    }
    const wasActive =
      this.phase === "starting" || this.phase === "recording" || this.phase === "transcribing";
    const hadOverlay = this.overlayOwned;
    this.phase = "idle";
    this.pendingStop = false;
    this.overlayOwned = false;
    if (hadOverlay) {
      this.emitOverlay(overlayState("idle", null));
    }
    if (wasActive) {
      try {
        const result = this.deps.engine.cancel();
        if (result && typeof (result as PromiseLike<void>).then === "function") {
          return Promise.resolve(result).catch(() => {});
        }
      } catch {
        // Cancellation discards any engine failure.
      }
    }
  }

  dispose(): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise;
    }
    const wasActive =
      this.phase === "starting" || this.phase === "recording" || this.phase === "transcribing";
    this.disposed = true;
    this.generation += 1;
    this.phase = "idle";
    this.pendingStop = false;
    this.overlayOwned = false;
    this.clearErrorTimer();
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
    const cleanups: Array<Promise<void>> = [];
    if (wasActive) {
      try {
        cleanups.push(
          Promise.resolve(this.deps.engine.cancel()).then(
            () => undefined,
            () => undefined,
          ),
        );
      } catch {
        // Cancellation discards any engine failure.
      }
    }
    try {
      cleanups.push(
        Promise.resolve(this.deps.engine.dispose()).then(
          () => undefined,
          () => undefined,
        ),
      );
    } catch {
      // Disposal is best-effort during shutdown.
    }
    const settled = Promise.all(cleanups).then(
      () => undefined,
      () => undefined,
    );
    this.disposePromise = new Promise<void>((resolve) => {
      let finished = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (): void => {
        if (finished) {
          return;
        }
        finished = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve();
      };
      timer = setTimeout(finish, DICTATION_SHUTDOWN_TIMEOUT_MS);
      void settled.then(finish);
    });
    return this.disposePromise;
  }
}
