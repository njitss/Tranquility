import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  CUSTOM_VOICE_DESIGN_MODEL_ID,
  CUSTOM_VOICE_DESIGN_PROVIDER_ID,
  CustomVoiceArchiveMetadataSchema,
  CustomVoiceSchema,
} from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import { writeCustomVoiceArchive } from "../src/main/core/voice-transfer.js";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";
import { createTestCustomVoice } from "./helpers/voice-design-fixtures.js";
import { readZipEntries } from "./helpers/zip-test-helper.js";

describe("Custom Voice archive writer", () => {
  const tempDirs: string[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-voice-archive-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes exactly voice.json and reference.wav with formatVersion 1 and full normalized metadata", async () => {
    const dir = createTempDir();
    const targetPath = join(dir, "Archive Voice.zip");
    const voice = createTestCustomVoice({
      id: "voice-archive",
      name: "Archive Voice",
      language: "de",
      source: "designed",
      description: "Warm studio voice",
      refText: "Guten Abend.",
      orbPalette: "terra",
      orbSeed: 7.25,
      durationSec: 4.5,
      createdAt: "2026-12-17T12:00:00.000Z",
      updatedAt: "2026-12-18T09:30:00.000Z",
    });
    const wavBytes = createTestVoiceWav({ durationSec: 4.5 });

    await writeCustomVoiceArchive({
      targetPath,
      voice,
      audio: { kind: "bytes", bytes: wavBytes },
    });

    const entries = await readZipEntries(readFileSync(targetPath));
    expect(entries.map((entry) => entry.name)).toEqual(["voice.json", "reference.wav"]);
    const voiceEntry = entries.find((entry) => entry.name === "voice.json");
    const wavEntry = entries.find((entry) => entry.name === "reference.wav");
    expect(Buffer.from(wavBytes)).toEqual(wavEntry?.data);

    const metadata = CustomVoiceArchiveMetadataSchema.parse(
      JSON.parse(voiceEntry?.data.toString("utf8") ?? "{}"),
    );
    expect(metadata).toEqual({
      formatVersion: 1,
      id: "voice-archive",
      name: "Archive Voice",
      language: "de",
      source: "designed",
      description: "Warm studio voice",
      refText: "Guten Abend.",
      orbPalette: "terra",
      orbSeed: 7.25,
      durationSec: 4.5,
      createdAt: "2026-12-17T12:00:00.000Z",
      updatedAt: "2026-12-18T09:30:00.000Z",
      createdWith: {
        providerId: CUSTOM_VOICE_DESIGN_PROVIDER_ID,
        modelId: CUSTOM_VOICE_DESIGN_MODEL_ID,
      },
      playbackEngine: "qwen3-tts-base",
    });
    expect(Object.keys(metadata).sort()).toEqual(
      [
        "formatVersion",
        "id",
        "name",
        "language",
        "source",
        "description",
        "refText",
        "orbPalette",
        "orbSeed",
        "durationSec",
        "createdAt",
        "updatedAt",
        "createdWith",
        "playbackEngine",
      ].sort(),
    );
  });

  it("normalizes legacy designed and cloned Custom Voice provenance in exported metadata", async () => {
    const dir = createTempDir();
    const legacyBase = {
      language: "en",
      orbPalette: "sage" as const,
      orbSeed: 4.25,
      durationSec: 4,
      createdAt: "2026-12-17T12:00:00.000Z",
      updatedAt: "2026-12-17T12:00:00.000Z",
    };
    const wavBytes = createTestVoiceWav({ durationSec: 4 });

    const cases = [
      {
        voice: CustomVoiceSchema.parse({
          ...legacyBase,
          id: "legacy-designed",
          name: "Legacy Designed",
          source: "designed",
        }),
        expectedCreatedWith: {
          providerId: CUSTOM_VOICE_DESIGN_PROVIDER_ID,
          modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
        },
      },
      {
        voice: CustomVoiceSchema.parse({
          ...legacyBase,
          id: "legacy-cloned",
          name: "Legacy Cloned",
          source: "cloned",
        }),
        expectedCreatedWith: null,
      },
    ];

    for (const { voice, expectedCreatedWith } of cases) {
      const targetPath = join(dir, `${voice.id}.zip`);
      await writeCustomVoiceArchive({
        targetPath,
        voice,
        audio: { kind: "bytes", bytes: wavBytes },
      });
      const entries = await readZipEntries(readFileSync(targetPath));
      const voiceEntry = entries.find((entry) => entry.name === "voice.json");
      const metadata = CustomVoiceArchiveMetadataSchema.parse(
        JSON.parse(voiceEntry?.data.toString("utf8") ?? "{}"),
      );
      expect(metadata.createdWith).toEqual(expectedCreatedWith);
      expect(metadata.playbackEngine).toBe("qwen3-tts-base");
      expect(metadata.source).toBe(voice.source);
    }
  });

  it("accepts reference audio from a file path", async () => {
    const dir = createTempDir();
    const wavPath = join(dir, "input.wav");
    const wavBytes = createTestVoiceWav({ durationSec: 5 });
    writeFileSync(wavPath, wavBytes);
    const targetPath = join(dir, "from-path.zip");
    const voice = createTestCustomVoice({
      source: "cloned",
      createdWith: { providerId: CUSTOM_VOICE_BASE_PROVIDER_ID, modelId: "base-model" },
    });

    await writeCustomVoiceArchive({
      targetPath,
      voice,
      audio: { kind: "path", path: wavPath },
    });

    const entries = await readZipEntries(readFileSync(targetPath));
    expect(entries.map((entry) => entry.name)).toEqual(["voice.json", "reference.wav"]);
    expect(entries.find((entry) => entry.name === "reference.wav")?.data).toEqual(
      Buffer.from(wavBytes),
    );
  });

  it("writes deterministic archive bytes for identical voice and audio inputs", async () => {
    const dir = createTempDir();
    const voice = createTestCustomVoice({
      id: "deterministic-voice",
      updatedAt: "2026-12-18T09:30:00.000Z",
    });
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const firstPath = join(dir, "first.zip");
    const secondPath = join(dir, "second.zip");

    await writeCustomVoiceArchive({
      targetPath: firstPath,
      voice,
      audio: { kind: "bytes", bytes: wavBytes },
    });
    await writeCustomVoiceArchive({
      targetPath: secondPath,
      voice,
      audio: { kind: "bytes", bytes: wavBytes },
    });

    expect(readFileSync(firstPath)).toEqual(readFileSync(secondPath));
  });

  it("leaves no partial file or temp artifact behind on failure and preserves an existing target", async () => {
    const dir = createTempDir();
    const targetPath = join(dir, "Voice.zip");
    writeFileSync(targetPath, "existing-archive");
    const voice = createTestCustomVoice();

    await expect(
      writeCustomVoiceArchive({
        targetPath,
        voice,
        audio: { kind: "path", path: join(dir, "missing.wav") },
      }),
    ).rejects.toThrow();

    expect(readFileSync(targetPath, "utf8")).toBe("existing-archive");
    expect(readdirSync(dir)).toEqual(["Voice.zip"]);

    const missingDirTarget = join(dir, "missing-dir", "Voice.zip");
    await expect(
      writeCustomVoiceArchive({
        targetPath: missingDirTarget,
        voice,
        audio: { kind: "bytes", bytes: createTestVoiceWav() },
      }),
    ).rejects.toThrow();
    expect(existsSync(missingDirTarget)).toBe(false);
  });

  it("leaves no temporary archive behind across repeated asynchronous write failures", async () => {
    const dir = createTempDir();
    const targetPath = join(dir, "out.zip");
    const voice = createTestCustomVoice();

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await expect(
        writeCustomVoiceArchive({
          targetPath,
          voice,
          audio: { kind: "path", path: join(dir, "missing.wav") },
        }),
      ).rejects.toThrow();
      expect(readdirSync(dir)).toEqual([]);
    }
  });
});
