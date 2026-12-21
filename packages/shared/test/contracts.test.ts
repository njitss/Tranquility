import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  AppRouteSchema,
  AppSettingsSchema,
  CancelModelDownloadRequestSchema,
  CancelModelDownloadResponseSchema,
  DEFAULT_APP_SETTINGS,
  DeleteModelCacheRequestSchema,
  DeleteModelCacheResponseSchema,
  DesktopAppStateSchema,
  HealthResponseSchema,
  IPC_CHANNELS,
  LoadModelRequestSchema,
  ModelEventSchema,
  ModelStateResponseSchema,
  PartialAppSettingsSchema,
  ProvidersResponseSchema,
  ReadAloudCommandMessageSchema,
  ReadAloudCommandSchema,
  ReadAloudStopRequestSchema,
  STTTranscribeRequestSchema,
  STTTranscribeResponseSchema,
  SettingsSectionSchema,
  TTSControlRequestSchema,
  TTSControlResponseSchema,
  TTSPlaybackConfigSchema,
  TTSSpeakRequestSchema,
  TTSSpeakResponseSchema,
  TTSStreamAckSchema,
  TTSStreamEventSchema,
  UnloadModelRequestSchema,
  repairLastHighlightColorSetting,
} from "../src/index.js";
import { IPC_CHANNELS as DirectIpcChannels } from "../src/ipc-channels.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(__dirname, "..", "fixtures");

function loadFixture<T>(filename: string): T {
  const raw = readFileSync(join(fixturesDir, filename), "utf-8");
  return JSON.parse(raw) as T;
}

describe("@tranquility/shared contracts and fixtures", () => {
  it("validates health fixture", () => {
    const parsed = HealthResponseSchema.parse(loadFixture("health.json"));
    expect(parsed.status).toBe("ok");
    expect(parsed.voice_design_model_installed).toBe(false);
    expect(parsed.active_stt.state).toBe("ready");
    expect(parsed.active_tts.state).toBe("unloaded");
  });

  it("validates providers fixture", () => {
    const parsed = ProvidersResponseSchema.parse(loadFixture("providers.json"));
    expect(parsed.stt).toHaveLength(1);
    expect(parsed.tts).toHaveLength(1);
    expect(parsed.tts[0]?.voices).toHaveLength(2);
    expect(parsed.tts[0]?.models[0]?.size_bytes).toBeNull();
    expect(parsed.stt[0]?.capabilities.native_pitch).toBe(false);
    expect(parsed.stt[0]?.capabilities.expressiveness).toBe(false);
    expect(parsed.tts[0]?.capabilities.native_pitch).toBe(true);
    expect(parsed.tts[0]?.capabilities.expressiveness).toBe(true);
  });

  it("validates model lifecycle fixture", () => {
    const fixture = loadFixture<{
      load_request: unknown;
      unload_request: unknown;
      state_response: unknown;
      cancel_download_request: unknown;
      cancel_download_response: unknown;
      delete_cache_request: unknown;
      delete_cache_response: unknown;
    }>("model-lifecycle.json");

    expect(LoadModelRequestSchema.parse(fixture.load_request).provider_id).toBe("mock-tts");
    expect(UnloadModelRequestSchema.parse(fixture.unload_request).kind).toBe("tts");
    expect(ModelStateResponseSchema.parse(fixture.state_response).state).toBe("ready");
    expect(
      CancelModelDownloadRequestSchema.parse(fixture.cancel_download_request).provider_id,
    ).toBe("kokoro-tts");
    expect(
      CancelModelDownloadResponseSchema.parse(fixture.cancel_download_response).cancelled,
    ).toBe(true);
    expect(DeleteModelCacheRequestSchema.parse(fixture.delete_cache_request).provider_id).toBe(
      "kokoro-tts",
    );
    expect(DeleteModelCacheResponseSchema.parse(fixture.delete_cache_response).freed_bytes).toBe(
      163840000,
    );
  });

  it("validates model SSE events fixture", () => {
    const events = loadFixture<unknown[]>("model-events.json");
    const parsed = events.map((event) => ModelEventSchema.parse(event));
    expect(parsed.map((e) => e.type)).toEqual(["model_state", "model_download_progress"]);
  });

  it("validates stt transcribe fixture", () => {
    const fixture = loadFixture<{ request: unknown; response: unknown }>("stt-transcribe.json");
    expect(STTTranscribeRequestSchema.parse(fixture.request).sample_rate).toBe(16000);
    expect(STTTranscribeResponseSchema.parse(fixture.response).text).toBe(
      "Hello from Tranquility.",
    );
  });

  it("validates tts speak and control fixture", () => {
    const fixture = loadFixture<{
      speak_request: unknown;
      speak_request_append: unknown;
      speak_response: unknown;
      control_request: unknown;
      control_response: unknown;
      ack: unknown;
    }>("tts-speak-and-control.json");

    expect(TTSSpeakRequestSchema.parse(fixture.speak_request).sentence_pause_ms).toBe(200);
    expect(TTSSpeakRequestSchema.parse(fixture.speak_request).instruct).toBe("warm and calm");
    expect(TTSSpeakRequestSchema.parse(fixture.speak_request_append).policy).toBe("append");
    expect(TTSSpeakResponseSchema.parse(fixture.speak_response).sentence_count).toBe(2);
    expect(TTSControlRequestSchema.parse(fixture.control_request).action).toBe("pause");
    expect(TTSControlResponseSchema.parse(fixture.control_response).status).toBe("paused");
    expect(TTSStreamAckSchema.parse(fixture.ack).sentence_index).toBe(0);
  });

  it("validates pronunciation rewrite display_text, preview overlay, and spoken sentence fields", () => {
    const fixture = loadFixture<{
      speak_request: unknown;
      speak_request_preview: unknown;
      speak_response: unknown;
      sentence_event: unknown;
    }>("tts-pronunciation-rewrite.json");
    const request = TTSSpeakRequestSchema.parse(fixture.speak_request);
    expect(request.text).toBe("Shiv-awn reads. Second sentence.");
    expect(request.display_text).toBe("Siobhan reads. Second sentence.");
    const preview = TTSSpeakRequestSchema.parse(fixture.speak_request_preview);
    expect(preview.pronunciation_overlay).toEqual({
      phrase: "Siobhan",
      respelling: "Shiv-awn",
    });
    expect(TTSSpeakResponseSchema.parse(fixture.speak_response).sentence_count).toBe(2);
    const event = TTSStreamEventSchema.parse(fixture.sentence_event);
    expect(event).toMatchObject({
      type: "sentence",
      text: "Siobhan reads.",
      spoken_text: "Shiv-awn reads.",
    });
    expect(() =>
      TTSSpeakRequestSchema.parse({
        text: "Siobhan reads.",
        pronunciation_overlay: { phrase: "Siobhan", respelling: "Shiv-4wn" },
      }),
    ).toThrow();
    expect(() =>
      TTSSpeakRequestSchema.parse({
        text: "Siobhan reads.",
        pronunciation_overlay: { phrase: "Siobhan.", respelling: "Shiv-awn" },
      }),
    ).toThrow();
  });

  it("validates preview_book_id for per-book Preview speech requests", () => {
    const request = TTSSpeakRequestSchema.parse({
      text: "Siobhan previews.",
      preview_book_id: "book-1",
    });
    expect(request.preview_book_id).toBe("book-1");
    expect(() =>
      TTSSpeakRequestSchema.parse({ text: "Siobhan previews.", preview_book_id: "   " }),
    ).toThrow();
  });

  it("validates effective TTS playback config bounds and owner context", () => {
    expect(
      TTSPlaybackConfigSchema.parse({
        speed: 1.5,
        volume: 0.8,
        nativeSpeed: false,
        ownerBookId: "book-a",
      }),
    ).toEqual({
      speed: 1.5,
      volume: 0.8,
      nativeSpeed: false,
      ownerBookId: "book-a",
    });
    expect(
      TTSPlaybackConfigSchema.parse({
        speed: 1.0,
        volume: 1.0,
        nativeSpeed: true,
        ownerBookId: null,
      }),
    ).toEqual({ speed: 1.0, volume: 1.0, nativeSpeed: true, ownerBookId: null });
    expect(() =>
      TTSPlaybackConfigSchema.parse({
        speed: 4.01,
        volume: 1.0,
        nativeSpeed: true,
        ownerBookId: null,
      }),
    ).toThrow();
    expect(() =>
      TTSPlaybackConfigSchema.parse({
        speed: 1.0,
        volume: 1.0,
        nativeSpeed: true,
        ownerBookId: "",
      }),
    ).toThrow();
  });

  it("requires a session_id when appending and a sentence_index when seeking", () => {
    expect(() => TTSSpeakRequestSchema.parse({ text: "Hi.", policy: "append" })).toThrow();
    expect(() =>
      TTSSpeakRequestSchema.parse({
        text: "Hi.",
        policy: "append",
        session_id: "sess-001",
      }),
    ).not.toThrow();
    expect(() => TTSControlRequestSchema.parse({ action: "seek_sentence" })).toThrow();
  });

  it("validates all seven tts stream event variants", () => {
    const events = loadFixture<unknown[]>("tts-stream-events.json");
    const parsed = events.map((event) => TTSStreamEventSchema.parse(event));
    expect(parsed.map((e) => e.type)).toEqual([
      "started",
      "sentence",
      "paused",
      "resumed",
      "completed",
      "cancelled",
      "error",
    ]);
    expect(
      TTSStreamEventSchema.parse({
        type: "sentence",
        session_id: "sess-001",
        sentence_index: 0,
        total_sentences: 1,
        text: "Chunked.",
        sample_rate: 24000,
        channels: 1,
        sample_format: "f32le",
        byte_length: 4,
        timestamp_ms: 1010,
        chunk_index: 1,
        is_final_chunk: false,
      }),
    ).toMatchObject({ chunk_index: 1, is_final_chunk: false });
  });

  it("validates all six Read-Aloud commands and command messages with expectedSessionId", () => {
    expect(ReadAloudCommandSchema.options).toEqual([
      "toggle_play_pause",
      "stop",
      "previous_sentence",
      "next_sentence",
      "previous_paragraph",
      "next_paragraph",
    ]);
    for (const command of ReadAloudCommandSchema.options) {
      expect(ReadAloudCommandSchema.parse(command)).toBe(command);
      expect(ReadAloudCommandMessageSchema.parse({ command, expectedSessionId: "sess-1" })).toEqual(
        { command, expectedSessionId: "sess-1" },
      );
    }
    expect(() => ReadAloudCommandSchema.parse("pause")).toThrow();
    expect(() =>
      ReadAloudCommandMessageSchema.parse({ command: "stop", expectedSessionId: "" }),
    ).toThrow();
    expect(() => ReadAloudCommandMessageSchema.parse({ command: "stop" })).toThrow();
    expect(DirectIpcChannels.READ_ALOUD_COMMAND).toBe("tranquility:read-aloud:command");

    expect(ReadAloudStopRequestSchema.parse({})).toEqual({});
    expect(ReadAloudStopRequestSchema.parse({ expectedSessionId: " sess-1 " })).toEqual({
      expectedSessionId: "sess-1",
    });
    expect(() => ReadAloudStopRequestSchema.parse({ expectedSessionId: "" })).toThrow();
    expect(() => ReadAloudStopRequestSchema.parse({ ownerBookId: "book-1" })).toThrow();
    expect(DirectIpcChannels.READ_ALOUD_STOP).toBe("tranquility:read-aloud:stop");
  });

  it("validates settings fixture and default settings", () => {
    const parsed = AppSettingsSchema.parse(loadFixture("settings.json"));
    expect(parsed).toEqual(DEFAULT_APP_SETTINGS);
    expect(parsed.general.preloadReadAloudModel).toBe(false);
    expect(parsed.tts.providerId).toBe("kokoro-tts");
    expect(parsed.tts.modelId).toBe("mlx-community/Kokoro-82M-bf16");
    expect(parsed.tts.voiceId).toBe("af_heart");
    expect(parsed.stt.providerId).toBe("apple-speech");
    expect(parsed.stt.modelId).toBe("apple-speech");
    expect(parsed.tts.expressiveness).toBe(0.35);
    expect(() =>
      AppSettingsSchema.parse({
        ...DEFAULT_APP_SETTINGS,
        tts: { ...DEFAULT_APP_SETTINGS.tts, expressiveness: 1.5 },
      }),
    ).toThrow();
    expect(() =>
      AppSettingsSchema.parse({
        ...DEFAULT_APP_SETTINGS,
        tts: { ...DEFAULT_APP_SETTINGS.tts, expressiveness: -0.1 },
      }),
    ).toThrow();
  });

  it("validates desktop app state schema", () => {
    const providers = ProvidersResponseSchema.parse(loadFixture("providers.json"));
    const health = HealthResponseSchema.parse(loadFixture("health.json"));
    const state = DesktopAppStateSchema.parse({
      workerConnected: true,
      workerHealth: health,
      providers,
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
    });
    expect(state.workerConnected).toBe(true);
  });

  it("rejects malformed payloads cleanly", () => {
    expect(() => TTSSpeakRequestSchema.parse({ text: "   " })).toThrow();
    expect(() => TTSSpeakRequestSchema.parse({ text: "hi", speed: 10 })).toThrow();
    expect(() =>
      TTSStreamEventSchema.parse({
        type: "unknown_event",
        session_id: "s1",
        timestamp_ms: 0,
      }),
    ).toThrow();
    expect(() =>
      AppSettingsSchema.parse({
        ...DEFAULT_APP_SETTINGS,
        tts: { ...DEFAULT_APP_SETTINGS.tts, volume: 9.9 },
      }),
    ).toThrow();
  });

  it("exports IPC_CHANNELS from the ./ipc-channels subpath", () => {
    expect(DirectIpcChannels).toEqual(IPC_CHANNELS);
    expect(DirectIpcChannels.SETTINGS_GET).toBe("tranquility:settings:get");
    expect(DirectIpcChannels.OVERLAY_TOGGLE).toBe("tranquility:overlay:toggle");
    expect(DirectIpcChannels.NAVIGATE).toBe("tranquility:window:navigate");
    expect(DirectIpcChannels.WINDOW_OPEN_BOOK).toBe("tranquility:window:open-book");
    expect(DirectIpcChannels.LIBRARY_CALL).toBe("tranquility:library:call");
    expect(DirectIpcChannels.LIBRARY_CHANGED).toBe("tranquility:library:changed");
    expect(AppRouteSchema.parse("home")).toBe("home");
    expect(AppRouteSchema.parse("library")).toBe("library");
    expect(AppRouteSchema.parse("voice-design")).toBe("voice-design");
    expect(() => AppRouteSchema.parse("settings")).toThrow();
    expect(() => AppRouteSchema.parse("unknown")).toThrow();
    expect(SettingsSectionSchema.parse("read-aloud")).toBe("read-aloud");
    expect(SettingsSectionSchema.parse("mcp-server")).toBe("mcp-server");

    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf-8")) as {
      exports?: Record<string, unknown>;
    };
    expect(pkg.exports?.["./ipc-channels"]).toEqual({
      types: "./dist/ipc-channels.d.ts",
      import: "./dist/ipc-channels.js",
      default: "./dist/ipc-channels.js",
    });
  });

  it("strips undefined entries in PartialAppSettingsSchema and defaults omitted AppSettingsSchema sections", () => {
    const partial = PartialAppSettingsSchema.parse({
      general: { theme: "dark", launchAtLogin: undefined },
    });
    expect(partial.general).toEqual({ theme: "dark" });
    expect("launchAtLogin" in (partial.general ?? {})).toBe(false);

    const topLevelUndefined = PartialAppSettingsSchema.parse({ general: undefined });
    expect(topLevelUndefined).toEqual({});
    expect("general" in topLevelUndefined).toBe(false);

    expect(AppSettingsSchema.parse(undefined)).toEqual(DEFAULT_APP_SETTINGS);
    expect(AppSettingsSchema.parse({})).toEqual(DEFAULT_APP_SETTINGS);
    expect(AppSettingsSchema.parse({ general: {} })).toEqual(DEFAULT_APP_SETTINGS);

    expect(DEFAULT_APP_SETTINGS.general.lastHighlightColor).toBe("botanical-sage");
    expect(
      AppSettingsSchema.parse({ general: { lastHighlightColor: "coral-rose" } }).general
        .lastHighlightColor,
    ).toBe("coral-rose");
    const stalePaletteId = "hlc-123e4567-e89b-12d3-a456-426614174000";
    expect(
      AppSettingsSchema.parse({ general: { lastHighlightColor: stalePaletteId } }).general
        .lastHighlightColor,
    ).toBe(stalePaletteId);
    expect(PartialAppSettingsSchema.parse({ general: { lastHighlightColor: "cerulean" } })).toEqual(
      { general: { lastHighlightColor: "cerulean" } },
    );
    expect(() =>
      AppSettingsSchema.parse({ general: { lastHighlightColor: "Not A Color" } }),
    ).toThrow();
    expect(() =>
      PartialAppSettingsSchema.parse({ general: { lastHighlightColor: "bad_color" } }),
    ).toThrow();
    expect(repairLastHighlightColorSetting(undefined)).toEqual({
      value: "botanical-sage",
      repaired: false,
    });
    expect(repairLastHighlightColorSetting(stalePaletteId)).toEqual({
      value: stalePaletteId,
      repaired: false,
    });
    expect(repairLastHighlightColorSetting("Bad Color!")).toEqual({
      value: "botanical-sage",
      repaired: true,
    });
  });
});
