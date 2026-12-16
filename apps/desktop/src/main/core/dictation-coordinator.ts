import type { OverlayViewState } from "@tranquility/shared";
import type {
  AudioCaptureAdapter,
  HotkeyAdapter,
  TextInjectorAdapter,
} from "../adapters/interfaces.js";
import type { SettingsStore } from "./settings-store.js";
import type { InferenceWorkerClientPort } from "./worker-client.js";

export interface DictationCoordinatorDeps {
  settingsStore: SettingsStore;
  workerClient: InferenceWorkerClientPort;
  hotkeys: HotkeyAdapter;
  audioCapture: AudioCaptureAdapter;
  textInjector: TextInjectorAdapter;
  onOverlayUpdate: (overlay: OverlayViewState) => void;
}

export class DictationCoordinator {
  private readonly deps: DictationCoordinatorDeps;
  private readonly unsubscribers: Array<() => void> = [];
  private busy = false;
  private starting = false;
  private pendingStop = false;

  constructor(deps: DictationCoordinatorDeps) {
    this.deps = deps;
  }

  private reportError(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    this.deps.onOverlayUpdate({
      phase: "error",
      subtitle: null,
      sessionId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: message,
    });
  }

  start(): void {
    if (this.unsubscribers.length > 0) {
      return;
    }

    this.unsubscribers.push(
      this.deps.hotkeys.onHotkeyDown((action) => {
        if (action !== "dictate") {
          return;
        }
        const mode = this.deps.settingsStore.get().stt.activationMode;
        if (mode === "hold") {
          void this.beginRecording().catch((err) => this.reportError(err));
        } else if (this.deps.audioCapture.isCapturing()) {
          void this.finishRecordingAndTranscribe().catch(() => {
            // Error overlay state is already updated inside finishRecordingAndTranscribe.
          });
        } else {
          void this.beginRecording().catch((err) => this.reportError(err));
        }
      }),
    );

    this.unsubscribers.push(
      this.deps.hotkeys.onHotkeyUp((action) => {
        if (action !== "dictate") {
          return;
        }
        const mode = this.deps.settingsStore.get().stt.activationMode;
        if (mode !== "hold") {
          return;
        }
        if (this.starting) {
          this.pendingStop = true;
        } else if (this.deps.audioCapture.isCapturing()) {
          void this.finishRecordingAndTranscribe().catch(() => {
            // Error overlay state is already updated inside finishRecordingAndTranscribe.
          });
        }
      }),
    );
  }

  async beginRecording(): Promise<void> {
    if (this.busy || this.starting || this.deps.audioCapture.isCapturing()) {
      return;
    }
    this.starting = true;
    this.pendingStop = false;
    try {
      await this.deps.audioCapture.startCapture();
    } finally {
      this.starting = false;
    }

    if (this.pendingStop) {
      this.pendingStop = false;
      await this.finishRecordingAndTranscribe();
      return;
    }

    this.deps.onOverlayUpdate({
      phase: "recording",
      subtitle: "Listening...",
      sessionId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    });
  }

  async finishRecordingAndTranscribe(): Promise<string | null> {
    if (this.busy || !this.deps.audioCapture.isCapturing()) {
      return null;
    }
    this.busy = true;
    try {
      const captured = await this.deps.audioCapture.stopCapture();
      this.deps.onOverlayUpdate({
        phase: "transcribing",
        subtitle: "Transcribing...",
        sessionId: null,
        sentenceIndex: null,
        totalSentences: null,
        activeWord: null,
        errorMessage: null,
      });

      const settings = this.deps.settingsStore.get();
      const health = await this.deps.workerClient.health();
      if (
        health.active_stt.state !== "ready" ||
        health.active_stt.provider_id !== settings.stt.providerId ||
        health.active_stt.model_id !== settings.stt.modelId
      ) {
        await this.deps.workerClient.loadModel({
          kind: "stt",
          provider_id: settings.stt.providerId,
          model_id: settings.stt.modelId,
          config: settings.stt.providerConfig[settings.stt.providerId] ?? {},
        });
      }

      const audioBase64 = Buffer.from(captured.pcmBytes).toString("base64");
      const result = await this.deps.workerClient.transcribe({
        audio_base64: audioBase64,
        sample_rate: captured.sampleRate,
        language: settings.stt.language,
        options: settings.stt.providerConfig[settings.stt.providerId] ?? {},
      });

      await this.deps.textInjector.injectText(result.text);
      this.deps.onOverlayUpdate({
        phase: "idle",
        subtitle: null,
        sessionId: null,
        sentenceIndex: null,
        totalSentences: null,
        activeWord: null,
        errorMessage: null,
      });
      return result.text;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.deps.onOverlayUpdate({
        phase: "error",
        subtitle: null,
        sessionId: null,
        sentenceIndex: null,
        totalSentences: null,
        activeWord: null,
        errorMessage: message,
      });
      throw err;
    } finally {
      this.busy = false;
    }
  }

  dispose(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
  }
}
