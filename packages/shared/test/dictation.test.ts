import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_DICTATION_STATUS,
  DICTATION_ERROR_CLEAR_MS,
  DICTATION_ERROR_CODES,
  DesktopAppStateSchema,
  DictationEmptyReasonSchema,
  DictationEngineError,
  DictationEngineSchema,
  DictationErrorCodeSchema,
  DictationStatusSchema,
  PartialAppSettingsSchema,
  TextInjectionResultSchema,
  dictationErrorCodeFrom,
  dictationErrorCopy,
  textInjectionFailureCopy,
} from "../src/index.js";

describe("Dictation shared contracts", () => {
  it("defaults speechRecognition permission to prompt in desktop state and accepts explicit statuses", () => {
    const baseState = {
      workerConnected: false,
      workerHealth: null,
      providers: { stt: [], tts: [] },
      overlay: {
        phase: "idle",
        subtitle: null,
        sessionId: null,
        sentenceIndex: null,
        totalSentences: null,
        errorMessage: null,
      },
      permissions: {
        microphone: "granted",
        accessibility: "prompt",
      },
    };

    const parsed = DesktopAppStateSchema.parse(baseState);
    expect(parsed.permissions.speechRecognition).toBe("prompt");

    for (const status of ["granted", "denied", "prompt"] as const) {
      const explicit = DesktopAppStateSchema.parse({
        ...baseState,
        permissions: { ...baseState.permissions, speechRecognition: status },
      });
      expect(explicit.permissions.speechRecognition).toBe(status);
    }
  });

  it("defines safe, backward-compatible desktop dictation defaults and shapes", () => {
    const state = DesktopAppStateSchema.parse({
      workerConnected: false,
      workerHealth: null,
      providers: { stt: [], tts: [] },
      overlay: {
        phase: "idle",
        subtitle: null,
        sessionId: null,
        sentenceIndex: null,
        totalSentences: null,
        errorMessage: null,
      },
      permissions: {
        microphone: "prompt",
        accessibility: "prompt",
      },
    });

    expect(state.dictation).toEqual(DEFAULT_DICTATION_STATUS);
    expect(state.dictation.engine).toBe("mock");
    expect(state.dictation.api).toBe("mock");
    expect(state.dictation.state).toBe("checking");
    expect(state.dictation.reason).toBeNull();
    expect(state.dictation.requestedLanguage).toBe("auto");
    expect(state.dictation.resolvedLocale).toBeNull();
    expect(state.dictation.supportedLanguages).toEqual([]);
    expect(state.dictation.shortcut).toEqual({
      status: "unavailable",
      accelerator: "Alt+Space",
      unavailableReason: null,
    });
    expect(state.dictation.downloadProgress).toBeNull();
    expect(state.dictation.downloadError).toBe(false);

    expect(DictationEngineSchema.options).toEqual(["apple-speech", "mock"]);
    const ready = DictationStatusSchema.parse({
      engine: "apple-speech",
      api: "speech-analyzer",
      state: "ready",
      reason: null,
      requestedLanguage: "en-NL",
      resolvedLocale: "en-US",
      supportedLanguages: [
        { id: "en-US", label: "English (United States)", onDevice: true, assetStatus: "installed" },
      ],
      shortcut: { status: "registered", accelerator: "Alt+Space", unavailableReason: null },
    });
    expect(ready.resolvedLocale).toBe("en-US");
    expect(ready.supportedLanguages[0]?.assetStatus).toBe("installed");

    const unavailable = DictationStatusSchema.parse({
      state: "unavailable",
      reason: "assets-downloading",
      downloadProgress: 48,
      downloadError: false,
    });
    expect(unavailable.reason).toBe("assets-downloading");
    expect(unavailable.shortcut.accelerator).toBe("Alt+Space");
    expect(unavailable.downloadProgress).toBe(48);
    expect(unavailable.downloadError).toBe(false);
    expect(
      DictationStatusSchema.safeParse({
        state: "unavailable",
        reason: "assets-missing",
        downloadProgress: 120,
      }).success,
    ).toBe(false);
  });

  it("keeps STT activation/language and legacy provider fields parse-compatible with no engine selector", () => {
    const legacy = PartialAppSettingsSchema.parse({
      stt: {
        providerId: "faster-whisper",
        modelId: "large-v3",
        providerConfig: { "faster-whisper": { device: "cpu" } },
      },
    });
    expect(legacy.stt).toEqual({
      providerId: "faster-whisper",
      modelId: "large-v3",
      providerConfig: { "faster-whisper": { device: "cpu" } },
    });
    expect(DEFAULT_APP_SETTINGS.stt.language).toBe("auto");
    expect(DEFAULT_APP_SETTINGS.stt.activationMode).toBe("hold");
    expect("engine" in DEFAULT_APP_SETTINGS.stt).toBe(false);
    expect(PartialAppSettingsSchema.parse({ stt: { activationMode: "toggle" } }).stt).toEqual({
      activationMode: "toggle",
    });
  });

  it("defines stable dictation/injection error unions and copy for every stable code", () => {
    expect(DICTATION_ERROR_CODES).toEqual(
      expect.arrayContaining([
        "locale-unsupported",
        "assets-missing",
        "assets-downloading",
        "microphone-permission-needed",
        "microphone-permission-denied",
        "speech-permission-needed",
        "speech-permission-denied",
        "no-speech",
        "canceled",
        "timeout",
        "recognition-failed",
        "helper-crash",
        "helper-unavailable",
        "audio-engine-failed",
        "bad-request",
      ]),
    );
    expect(DictationErrorCodeSchema.options).toEqual([...DICTATION_ERROR_CODES]);
    expect(DictationEmptyReasonSchema.options).toEqual(["no-speech", "canceled"]);
    expect(DICTATION_ERROR_CLEAR_MS).toBe(4000);

    for (const code of DICTATION_ERROR_CODES) {
      expect(dictationErrorCopy(code).length).toBeGreaterThan(0);
      expect(dictationErrorCopy(code)).not.toContain(code);
    }
    expect(dictationErrorCopy("microphone-permission-needed")).toBe(
      "Microphone access is off. Check Dictation permissions.",
    );
    expect(dictationErrorCopy("speech-permission-denied")).toBe(
      "Speech Recognition access is off. Check Dictation permissions.",
    );
    expect(dictationErrorCopy("helper-crash")).toBe(
      "Dictation is unavailable right now. Try again.",
    );
    expect(dictationErrorCopy("recognition-failed")).toBe(
      "Couldn’t transcribe that dictation. Try again.",
    );
    expect(dictationErrorCopy("locale-unsupported")).toBe(
      "On-device Dictation isn’t available for this language on this Mac.",
    );
    expect(dictationErrorCopy("assets-missing")).toBe(
      "On-device speech isn’t installed yet. Check Dictation settings.",
    );
    expect(dictationErrorCopy("assets-downloading")).toBe("On-device speech is still downloading.");
    expect(dictationErrorCopy("timeout")).toBe("Dictation timed out. Try again.");
    expect(dictationErrorCopy("audio-engine-failed")).toBe(
      "Couldn’t start the microphone. Try again.",
    );

    expect(textInjectionFailureCopy("permission-denied")).toBe(
      "Couldn’t paste the dictated text. Check Accessibility permissions.",
    );
    for (const reason of ["timeout", "pasteboard-error", "helper-unavailable"] as const) {
      expect(textInjectionFailureCopy(reason)).toBe("Couldn’t paste the dictated text.");
    }

    expect(TextInjectionResultSchema.parse({ status: "injected" })).toEqual({
      status: "injected",
    });
    expect(
      TextInjectionResultSchema.parse({ status: "failed", reason: "pasteboard-error" }),
    ).toEqual({ status: "failed", reason: "pasteboard-error" });
  });

  it("derives stable error codes from engine errors without leaking raw messages", () => {
    const error = new DictationEngineError("timeout", "raw stderr detail");
    expect(error.code).toBe("timeout");
    expect(dictationErrorCodeFrom(error)).toBe("timeout");
    expect(dictationErrorCodeFrom(Object.assign(new Error("x"), { code: "helper-crashed" }))).toBe(
      "helper-crashed",
    );
    expect(dictationErrorCodeFrom(new Error("unexpected raw detail"))).toBe("recognition-failed");
  });
});
