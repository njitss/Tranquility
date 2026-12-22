import { describe, expect, it } from "vitest";
import {
  CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME,
  CUSTOM_VOICE_ARCHIVE_FORMAT_VERSION,
  CUSTOM_VOICE_ARCHIVE_METADATA_FILE_NAME,
  CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  CUSTOM_VOICE_DESIGN_MODEL_ID,
  CUSTOM_VOICE_DESIGN_PROVIDER_ID,
  CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
  CUSTOM_VOICE_IMPORT_FAILED_MESSAGE,
  CUSTOM_VOICE_PLAYBACK_ENGINE,
  CreateCustomVoiceRequestSchema,
  CustomVoiceArchiveMetadataSchema,
  CustomVoiceExportResultSchema,
  CustomVoiceImportOutcomeSchema,
  CustomVoiceImportResultSchema,
  CustomVoiceSchema,
  IPC_CHANNELS,
  ORB_PALETTES,
  OrbPaletteSchema,
  UpdateCustomVoiceRequestSchema,
  VoiceDesignPreviewRequestSchema,
  VoiceDesignPreviewResponseSchema,
  customVoiceImportApplied,
  pickOrbPaletteAndSeed,
} from "../src/index.js";
import { IPC_CHANNELS as DirectIpcChannels } from "../src/ipc-channels.js";

describe("@tranquility/shared custom voices contracts", () => {
  it("validates OrbPaletteSchema and deterministic pickOrbPaletteAndSeed", () => {
    expect(ORB_PALETTES).toEqual(["sage", "slate", "terra", "plum", "eucalyptus"]);
    for (const palette of ORB_PALETTES) {
      expect(OrbPaletteSchema.parse(palette)).toBe(palette);
    }
    expect(() => OrbPaletteSchema.parse("crimson")).toThrow();

    const a1 = pickOrbPaletteAndSeed("voice-alpha");
    const a2 = pickOrbPaletteAndSeed("voice-alpha");
    expect(a1).toEqual(a2);
    expect(ORB_PALETTES).toContain(a1.orbPalette);
    expect(a1.orbSeed).toBeGreaterThanOrEqual(1.0);
    expect(a1.orbSeed).toBeLessThanOrEqual(12.0);

    const seenPalettes = new Set<string>();
    const seenSeeds = new Set<number>();
    for (let i = 0; i < 40; i += 1) {
      const picked = pickOrbPaletteAndSeed(`sample-voice-${i}`);
      expect(ORB_PALETTES).toContain(picked.orbPalette);
      expect(picked.orbSeed).toBeGreaterThanOrEqual(1.0);
      expect(picked.orbSeed).toBeLessThanOrEqual(12.0);
      seenPalettes.add(picked.orbPalette);
      seenSeeds.add(picked.orbSeed);
    }
    expect(seenPalettes.size).toBeGreaterThanOrEqual(4);
    expect(seenSeeds.size).toBeGreaterThan(20);
  });

  it("validates CustomVoiceSchema, create/update/preview schemas, and rejects unsafe IDs", () => {
    const voice = CustomVoiceSchema.parse({
      id: "voice-1",
      name: "Warm Narrator",
      language: "en",
      source: "designed",
      description: "Calm British narrator",
      refText: "Hello from Tranquility.",
      orbPalette: "sage",
      orbSeed: 4.25,
      durationSec: 5.5,
      createdAt: "2026-12-17T12:00:00.000Z",
      updatedAt: "2026-12-17T12:00:00.000Z",
    });
    expect(voice.id).toBe("voice-1");
    expect(voice.createdWith).toEqual({
      providerId: CUSTOM_VOICE_DESIGN_PROVIDER_ID,
      modelId: CUSTOM_VOICE_DESIGN_MODEL_ID,
    });
    expect(voice.playbackEngine).toBe(CUSTOM_VOICE_PLAYBACK_ENGINE);

    expect(() =>
      CustomVoiceSchema.parse({
        ...voice,
        id: "../escape",
      }),
    ).toThrow();
    expect(() =>
      CustomVoiceSchema.parse({
        ...voice,
        id: "nested/id",
      }),
    ).toThrow();

    expect(CUSTOM_VOICE_DESIGN_PROVIDER_ID).toBe("qwen3-tts-voice-design");
    expect(CUSTOM_VOICE_DESIGN_MODEL_ID).toBe("mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit");
    expect(CUSTOM_VOICE_BASE_PROVIDER_ID).toBe("qwen3-tts-base");
    expect(CUSTOM_VOICE_BASE_1_7B_MODEL_ID).toBe("mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit");
    expect(CUSTOM_VOICE_PLAYBACK_ENGINE).toBe("qwen3-tts-base");

    const clonedCreate = CreateCustomVoiceRequestSchema.parse({
      name: "  My Cloned Voice ",
      language: "en",
      source: "cloned",
      refText: "   ",
      wavBytes: new Uint8Array([82, 73, 70, 70]),
    });
    expect(clonedCreate.name).toBe("My Cloned Voice");
    expect(clonedCreate.refText).toBeUndefined();
    expect(clonedCreate.wavBytes).toBeInstanceOf(Uint8Array);
    expect(() =>
      CreateCustomVoiceRequestSchema.parse({
        name: "Injected Provenance",
        language: "en",
        source: "cloned",
        wavBytes: new Uint8Array([82, 73, 70, 70]),
        createdWith: {
          providerId: "qwen3-tts-base",
          modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
        },
      }),
    ).toThrow();

    const updated = UpdateCustomVoiceRequestSchema.parse({
      id: "voice-1",
      name: "Updated Name",
      description: null,
      orbPalette: "plum",
    });
    expect(updated.description).toBeNull();
    expect(updated.orbPalette).toBe("plum");

    const previewReq = VoiceDesignPreviewRequestSchema.parse({
      text: "Hello world.",
      instruct: "Warm calm voice",
      language: "en",
      expressiveness: 0.35,
    });
    expect(previewReq.expressiveness).toBe(0.35);
    expect(() =>
      VoiceDesignPreviewRequestSchema.parse({
        text: "   ",
        instruct: "Warm calm voice",
      }),
    ).toThrow();

    const previewRes = VoiceDesignPreviewResponseSchema.parse({
      audio_base64: "UklGRg==",
      sample_rate: 24000,
      channels: 1,
      duration_sec: 3.5,
    });
    expect(previewRes.sample_rate).toBe(24000);
  });

  it("normalizes legacy Custom Voice provenance and playback engine and rejects malformed provenance", () => {
    const base = {
      id: "voice-legacy",
      name: "Legacy Voice",
      language: "en",
      orbPalette: "sage",
      orbSeed: 4.25,
      durationSec: 5.5,
      createdAt: "2026-12-17T12:00:00.000Z",
      updatedAt: "2026-12-17T12:00:00.000Z",
    };

    const legacyDesigned = CustomVoiceSchema.parse({ ...base, source: "designed" });
    expect(legacyDesigned.createdWith).toEqual({
      providerId: "qwen3-tts-voice-design",
      modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
    });
    expect(legacyDesigned.playbackEngine).toBe("qwen3-tts-base");

    const legacyCloned = CustomVoiceSchema.parse({ ...base, source: "cloned" });
    expect(legacyCloned.createdWith).toBeNull();
    expect(legacyCloned.playbackEngine).toBe("qwen3-tts-base");

    const explicitCloned = CustomVoiceSchema.parse({
      ...base,
      source: "cloned",
      createdWith: {
        providerId: "qwen3-tts-base",
        modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
      },
      playbackEngine: "qwen3-tts-base",
    });
    expect(explicitCloned.createdWith).toEqual({
      providerId: "qwen3-tts-base",
      modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
    });

    for (const malformed of [
      { createdWith: "qwen3-tts-base" },
      { createdWith: { providerId: "", modelId: "model" } },
      { createdWith: { providerId: "provider", modelId: "   " } },
      { createdWith: { providerId: "provider" } },
      { createdWith: { providerId: "provider", modelId: "model", extra: true } },
      { playbackEngine: "qwen3-tts" },
      { playbackEngine: null },
    ]) {
      expect(() =>
        CustomVoiceSchema.parse({ ...base, source: "designed", ...malformed }),
      ).toThrow();
    }
  });

  it("requires ISO timestamp offsets and finite positive durations for Custom Voices", () => {
    const base = {
      id: "voice-timestamps",
      name: "Timestamp Voice",
      language: "en",
      source: "designed",
      orbPalette: "sage",
      orbSeed: 4.25,
      durationSec: 5.5,
      createdAt: "2026-12-17T12:00:00.000Z",
      updatedAt: "2026-12-17T12:00:00.000Z",
    };
    expect(
      CustomVoiceSchema.parse({
        ...base,
        createdAt: "2026-12-17T12:00:00+02:00",
        updatedAt: "2026-12-17T12:00:00+02:00",
      }).createdAt,
    ).toBe("2026-12-17T12:00:00+02:00");

    for (const invalid of [
      { createdAt: "not-a-date" },
      { updatedAt: "not-a-date" },
      { createdAt: "" },
      { updatedAt: "2026-12-17" },
      { durationSec: Number.POSITIVE_INFINITY },
      { durationSec: Number.NaN },
    ]) {
      expect(() => CustomVoiceSchema.parse({ ...base, ...invalid })).toThrow();
    }
  });

  it("validates portable Custom Voice archive metadata and export results", () => {
    expect(CUSTOM_VOICE_ARCHIVE_FORMAT_VERSION).toBe(1);
    expect(CUSTOM_VOICE_ARCHIVE_METADATA_FILE_NAME).toBe("voice.json");
    expect(CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME).toBe("reference.wav");
    expect(CUSTOM_VOICE_EXPORT_FAILED_MESSAGE).toBe(
      "Couldn't export this Custom Voice. Try again.",
    );

    const metadata = {
      formatVersion: 1,
      id: "voice-archive",
      name: "Archive Voice",
      language: "en",
      source: "designed",
      description: "Warm studio voice",
      refText: "Good evening.",
      orbPalette: "sage",
      orbSeed: 4.25,
      durationSec: 5.5,
      createdAt: "2026-12-17T12:00:00.000Z",
      updatedAt: "2026-12-18T09:30:00.000Z",
      createdWith: {
        providerId: CUSTOM_VOICE_DESIGN_PROVIDER_ID,
        modelId: CUSTOM_VOICE_DESIGN_MODEL_ID,
      },
      playbackEngine: CUSTOM_VOICE_PLAYBACK_ENGINE,
    };
    expect(CustomVoiceArchiveMetadataSchema.parse(metadata)).toEqual(metadata);

    const clonedWithoutOptionalText = CustomVoiceArchiveMetadataSchema.parse({
      ...metadata,
      source: "cloned",
      description: "   ",
      refText: undefined,
      createdWith: null,
    });
    expect(clonedWithoutOptionalText.description).toBeUndefined();
    expect(clonedWithoutOptionalText.refText).toBeUndefined();
    expect(clonedWithoutOptionalText.createdWith).toBeNull();

    for (const invalid of [
      { formatVersion: 2 },
      { formatVersion: 1, playbackEngine: "qwen3-tts" },
      { formatVersion: 1, createdWith: undefined },
      { formatVersion: 1, createdWith: { providerId: "provider" } },
      { formatVersion: 1, id: "../escape" },
      { formatVersion: 1, createdAt: "not-a-date" },
      { formatVersion: 1, updatedAt: "not-a-date" },
      { formatVersion: 1, durationSec: Number.POSITIVE_INFINITY },
      { formatVersion: 1, extra: true },
    ]) {
      expect(() => CustomVoiceArchiveMetadataSchema.parse({ ...metadata, ...invalid })).toThrow();
    }

    expect(CustomVoiceExportResultSchema.parse({ status: "exported" })).toEqual({
      status: "exported",
    });
    expect(CustomVoiceExportResultSchema.parse({ status: "cancelled" })).toEqual({
      status: "cancelled",
    });
    expect(
      CustomVoiceExportResultSchema.parse({
        status: "error",
        message: CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
      }),
    ).toEqual({ status: "error", message: CUSTOM_VOICE_EXPORT_FAILED_MESSAGE });
    expect(() => CustomVoiceExportResultSchema.parse({ status: "error", message: "" })).toThrow();
  });

  it("validates per-file Custom Voice import outcomes and results", () => {
    expect(CUSTOM_VOICE_IMPORT_FAILED_MESSAGE).toBe("Couldn't import Custom Voices. Try again.");

    const outcomes = [
      {
        status: "imported",
        fileName: "Calm Clara.zip",
        voiceId: "voice-1",
        voiceName: "Calm Clara",
      },
      {
        status: "imported-copy",
        fileName: "Copy.zip",
        voiceId: "voice-2",
        voiceName: "Copy",
      },
      { status: "skipped-identical", fileName: "Same.zip", voiceName: "Same" },
      { status: "rejected", fileName: "Bad.zip", message: "This archive is invalid." },
    ];
    for (const outcome of outcomes) {
      expect(CustomVoiceImportOutcomeSchema.parse(outcome)).toEqual(outcome);
    }

    for (const invalid of [
      { status: "imported", fileName: "a.zip", voiceId: "../escape", voiceName: "A" },
      { status: "imported", fileName: "a.zip", voiceId: "voice-1", voiceName: "" },
      { status: "imported-copy", fileName: "", voiceId: "voice-1", voiceName: "A" },
      { status: "skipped-identical", fileName: "a.zip" },
      { status: "rejected", fileName: "a.zip", message: "" },
      { status: "rejected", fileName: "a.zip", message: "bad", extra: true },
    ]) {
      expect(() => CustomVoiceImportOutcomeSchema.parse(invalid)).toThrow();
    }

    expect(
      CustomVoiceImportResultSchema.parse({
        status: "completed",
        outcomes,
      }),
    ).toEqual({ status: "completed", outcomes });
    expect(CustomVoiceImportResultSchema.parse({ status: "cancelled" })).toEqual({
      status: "cancelled",
    });
    expect(
      CustomVoiceImportResultSchema.parse({
        status: "error",
        message: CUSTOM_VOICE_IMPORT_FAILED_MESSAGE,
      }),
    ).toEqual({ status: "error", message: CUSTOM_VOICE_IMPORT_FAILED_MESSAGE });
    expect(() => CustomVoiceImportResultSchema.parse({ status: "error", message: "" })).toThrow();
    expect(() =>
      CustomVoiceImportResultSchema.parse({ status: "completed", outcomes: [{}] }),
    ).toThrow();

    expect(
      customVoiceImportApplied(
        CustomVoiceImportResultSchema.parse({ status: "completed", outcomes }),
      ),
    ).toBe(true);
    expect(
      customVoiceImportApplied(
        CustomVoiceImportResultSchema.parse({
          status: "completed",
          outcomes: outcomes.slice(2),
        }),
      ),
    ).toBe(false);
    expect(customVoiceImportApplied({ status: "cancelled" })).toBe(false);
    expect(
      customVoiceImportApplied({
        status: "error",
        message: CUSTOM_VOICE_IMPORT_FAILED_MESSAGE,
      }),
    ).toBe(false);
  });

  it("exposes Custom Voice and mic permission channels in Zod-free ipc-channels", () => {
    expect(DirectIpcChannels).toEqual(IPC_CHANNELS);
    expect(DirectIpcChannels.VOICES_LIST).toBe("tranquility:voices:list");
    expect(DirectIpcChannels.VOICES_CREATE).toBe("tranquility:voices:create");
    expect(DirectIpcChannels.VOICES_UPDATE).toBe("tranquility:voices:update");
    expect(DirectIpcChannels.VOICES_DELETE).toBe("tranquility:voices:delete");
    expect(DirectIpcChannels.VOICES_GET_AUDIO).toBe("tranquility:voices:get-audio");
    expect(DirectIpcChannels.VOICES_EXPORT).toBe("tranquility:voices:export");
    expect(DirectIpcChannels.VOICES_IMPORT).toBe("tranquility:voices:import");
    expect(DirectIpcChannels.VOICE_DESIGN_PREVIEW).toBe("tranquility:voice-design:preview");
    expect(DirectIpcChannels.PERMISSIONS_REQUEST_MIC).toBe("tranquility:permissions:request-mic");
    expect(DirectIpcChannels.PERMISSIONS_REQUEST_ACCESSIBILITY).toBe(
      "tranquility:permissions:request-accessibility",
    );
    expect(DirectIpcChannels.PERMISSIONS_REQUEST_INPUT_MONITORING).toBe(
      "tranquility:permissions:request-input-monitoring",
    );
    expect(DirectIpcChannels.PERMISSIONS_REQUEST_SPEECH_RECOGNITION).toBe(
      "tranquility:permissions:request-speech-recognition",
    );
    expect(DirectIpcChannels.PERMISSIONS_REFRESH).toBe("tranquility:permissions:refresh");
    expect(DirectIpcChannels.DICTATION_DOWNLOAD_LANGUAGE).toBe(
      "tranquility:dictation:download-language",
    );
  });
});
