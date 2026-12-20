import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CreateCustomVoiceRequestSchema,
  CustomVoiceSchema,
  IPC_CHANNELS,
  ORB_PALETTES,
  OrbPaletteSchema,
  UpdateCustomVoiceRequestSchema,
  VoiceDesignPreviewRequestSchema,
  VoiceDesignPreviewResponseSchema,
  pickOrbPaletteAndSeed,
} from "../src/index.js";
import { IPC_CHANNELS as DirectIpcChannels } from "../src/ipc-channels.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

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

  it("exposes Custom Voice and mic permission channels in Zod-free ipc-channels", () => {
    expect(DirectIpcChannels).toEqual(IPC_CHANNELS);
    expect(DirectIpcChannels.VOICES_LIST).toBe("tranquility:voices:list");
    expect(DirectIpcChannels.VOICES_CREATE).toBe("tranquility:voices:create");
    expect(DirectIpcChannels.VOICES_UPDATE).toBe("tranquility:voices:update");
    expect(DirectIpcChannels.VOICES_DELETE).toBe("tranquility:voices:delete");
    expect(DirectIpcChannels.VOICES_GET_AUDIO).toBe("tranquility:voices:get-audio");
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

    const ipcChannelsSource = readFileSync(
      join(__dirname, "..", "src", "ipc-channels.ts"),
      "utf-8",
    );
    expect(ipcChannelsSource).not.toMatch(/\bzod\b/i);
  });
});
