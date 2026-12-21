import { describe, expect, it } from "vitest";
import {
  DICTATION_PROTOCOL_VERSION,
  DictationHelperCapabilitiesEventSchema,
  DictationHelperCommandSchema,
  DictationHelperErrorEventSchema,
  DictationHelperFinalEventSchema,
  DictationHelperInjectCommandSchema,
  DictationHelperInjectResultSchema,
  DictationHelperPartialEventSchema,
  DictationHelperPrepareEventSchema,
  DictationHelperPrepareProgressEventSchema,
  DictationHelperReadyEventSchema,
  DictationHelperSessionEventSchema,
  DictationHelperSpeechAuthorizationResultSchema,
} from "../src/index.js";

describe("Dictation helper protocol contracts", () => {
  it("validates start/stop/cancel/inject commands with protocol version and session ids", () => {
    expect(DICTATION_PROTOCOL_VERSION).toBe(1);
    expect(
      DictationHelperCommandSchema.parse({
        type: "start",
        protocolVersion: 1,
        sessionId: "dictation-1",
        locale: "auto",
      }),
    ).toMatchObject({ type: "start", locale: "auto" });
    expect(
      DictationHelperCommandSchema.parse({
        type: "stop",
        protocolVersion: 1,
        sessionId: "dictation-1",
      }),
    ).toMatchObject({ type: "stop" });
    expect(
      DictationHelperCommandSchema.parse({
        type: "cancel",
        protocolVersion: 1,
        sessionId: "dictation-1",
      }),
    ).toMatchObject({ type: "cancel" });
    expect(
      DictationHelperInjectCommandSchema.parse({
        type: "inject",
        protocolVersion: 1,
        text: "Dictated words",
      }),
    ).toMatchObject({ type: "inject", text: "Dictated words" });

    for (const invalid of [
      { type: "start", sessionId: "s", locale: "auto" },
      { type: "start", protocolVersion: 2, sessionId: "s", locale: "auto" },
      { type: "start", protocolVersion: 1, sessionId: "", locale: "auto" },
      { type: "start", protocolVersion: 1, sessionId: "s", locale: "" },
      { type: "stop", protocolVersion: 1 },
      { type: "inject", protocolVersion: 1, text: "" },
      { type: "unknown", protocolVersion: 1 },
    ]) {
      expect(DictationHelperCommandSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(
        false,
      );
    }
  });

  it("validates capabilities events for modern and fallback engines with asset and permission statuses", () => {
    const modern = DictationHelperCapabilitiesEventSchema.parse({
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
      speechRecognitionStatus: "prompt",
      maxReservedLocales: 5,
      reason: null,
      supportedLanguages: [
        {
          id: "en-US",
          label: "English (United States)",
          onDevice: true,
          assetStatus: "supported",
        },
      ],
    });
    expect(modern.api).toBe("speech-analyzer");
    expect(modern.supportedLanguages[0]?.assetStatus).toBe("supported");

    const fallback = DictationHelperCapabilitiesEventSchema.parse({
      type: "capabilities",
      protocolVersion: 1,
      requestedLocale: "en-NL",
      locale: "en-US",
      engine: "apple-speech",
      api: "sf-speech",
      engineAvailable: false,
      localeSupported: true,
      localeInstalled: false,
      assetStatus: "n/a",
      microphoneStatus: "denied",
      speechRecognitionStatus: "denied",
      maxReservedLocales: 0,
      reason: "assets-missing",
      supportedLanguages: [],
    });
    expect(fallback.reason).toBe("assets-missing");
    expect(
      DictationHelperCapabilitiesEventSchema.safeParse({
        ...fallback,
        api: "unknown-engine",
      }).success,
    ).toBe(false);
  });

  it("validates session events and requires protocol version, session id, and stable error codes", () => {
    expect(
      DictationHelperSessionEventSchema.parse({
        type: "ready",
        protocolVersion: 1,
        sessionId: "s1",
        engine: "apple-speech",
        api: "speech-analyzer",
        locale: "en-US",
      }),
    ).toMatchObject({ type: "ready", sessionId: "s1" });
    expect(
      DictationHelperSessionEventSchema.parse({
        type: "partial",
        protocolVersion: 1,
        sessionId: "s1",
        text: "hello",
      }),
    ).toMatchObject({ type: "partial" });
    expect(
      DictationHelperFinalEventSchema.parse({
        type: "final",
        protocolVersion: 1,
        sessionId: "s1",
        text: "",
        emptyReason: "no-speech",
      }),
    ).toEqual({
      type: "final",
      protocolVersion: 1,
      sessionId: "s1",
      text: "",
      emptyReason: "no-speech",
    });
    expect(
      DictationHelperErrorEventSchema.parse({
        type: "error",
        protocolVersion: 1,
        sessionId: "s1",
        code: "microphone-permission-needed",
      }),
    ).toMatchObject({ code: "microphone-permission-needed" });

    expect(
      DictationHelperReadyEventSchema.safeParse({ type: "ready", sessionId: "s1" }).success,
    ).toBe(false);
    expect(
      DictationHelperPartialEventSchema.safeParse({
        type: "partial",
        protocolVersion: 1,
        text: "missing session id",
      }).success,
    ).toBe(false);
    expect(
      DictationHelperErrorEventSchema.safeParse({
        type: "error",
        protocolVersion: 1,
        sessionId: "s1",
        code: "raw-error-message",
      }).success,
    ).toBe(false);
  });

  it("validates versioned dictation-prepare progress/installed/error events and bounds progress", () => {
    expect(
      DictationHelperPrepareEventSchema.parse({
        type: "progress",
        protocolVersion: 1,
        locale: "en-US",
        progress: 48,
      }),
    ).toEqual({
      type: "progress",
      protocolVersion: 1,
      locale: "en-US",
      progress: 48,
    });
    expect(
      DictationHelperPrepareEventSchema.parse({
        type: "installed",
        protocolVersion: 1,
        locale: "en-US",
      }),
    ).toEqual({ type: "installed", protocolVersion: 1, locale: "en-US" });
    expect(
      DictationHelperPrepareEventSchema.parse({
        type: "error",
        protocolVersion: 1,
        locale: "en-US",
        code: "assets-missing",
      }),
    ).toEqual({
      type: "error",
      protocolVersion: 1,
      locale: "en-US",
      code: "assets-missing",
    });

    for (const invalid of [
      { type: "progress", protocolVersion: 1, locale: "en-US", progress: -1 },
      { type: "progress", protocolVersion: 1, locale: "en-US", progress: 101 },
      { type: "progress", protocolVersion: 1, locale: "en-US", progress: 48.5 },
      { type: "progress", protocolVersion: 2, locale: "en-US", progress: 48 },
      { type: "progress", protocolVersion: 1, locale: "", progress: 48 },
      { type: "installed", protocolVersion: 1 },
      { type: "error", protocolVersion: 1, locale: "en-US", code: "raw-error" },
    ]) {
      expect(
        DictationHelperPrepareEventSchema.safeParse(invalid).success,
        JSON.stringify(invalid),
      ).toBe(false);
    }
    expect(
      DictationHelperPrepareProgressEventSchema.safeParse({
        type: "progress",
        protocolVersion: 1,
        locale: "en-US",
        progress: 0,
      }).success,
    ).toBe(true);
  });

  it("validates speech authorization and injection results", () => {
    expect(
      DictationHelperSpeechAuthorizationResultSchema.parse({
        type: "result",
        protocolVersion: 1,
        status: "granted",
      }),
    ).toMatchObject({ status: "granted" });
    expect(
      DictationHelperSpeechAuthorizationResultSchema.safeParse({
        type: "result",
        protocolVersion: 1,
        status: "prompt",
      }).success,
    ).toBe(false);

    expect(
      DictationHelperInjectResultSchema.parse({
        type: "result",
        protocolVersion: 1,
        status: "injected",
      }),
    ).toMatchObject({ status: "injected" });
    expect(
      DictationHelperInjectResultSchema.parse({
        type: "result",
        protocolVersion: 1,
        status: "failed",
        reason: "permission-denied",
      }),
    ).toMatchObject({ status: "failed", reason: "permission-denied" });
    expect(
      DictationHelperInjectResultSchema.safeParse({
        type: "result",
        protocolVersion: 1,
        status: "failed",
      }).success,
    ).toBe(false);
    expect(
      DictationHelperInjectResultSchema.safeParse({
        type: "result",
        protocolVersion: 1,
        status: "failed",
        reason: "raw stderr",
      }).success,
    ).toBe(false);
  });
});
