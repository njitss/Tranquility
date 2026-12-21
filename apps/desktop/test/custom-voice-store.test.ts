import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ORB_PALETTES } from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import { CustomVoiceStore } from "../src/main/core/custom-voice-store.js";

function buildPcmWav(options: {
  sampleRate?: number;
  channels?: number;
  bitsPerSample?: number;
  audioFormat?: number;
  durationSec?: number;
  junkPayloadSize?: number;
}): Uint8Array {
  const sampleRate = options.sampleRate ?? 24000;
  const channels = options.channels ?? 1;
  const bitsPerSample = options.bitsPerSample ?? 16;
  const audioFormat = options.audioFormat ?? 1;
  const durationSec = options.durationSec ?? 3.5;

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const frameCount = Math.round(sampleRate * durationSec);
  const dataSize = frameCount * blockAlign;

  const junkPayloadSize = options.junkPayloadSize ?? 0;
  const paddedJunkPayload = junkPayloadSize + (junkPayloadSize % 2);
  const junkChunkSize = junkPayloadSize > 0 ? 8 + paddedJunkPayload : 0;
  const totalSize = 12 + junkChunkSize + 24 + 8 + dataSize;
  const buffer = new ArrayBuffer(totalSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      bytes[offset + i] = text.charCodeAt(i);
    }
  };

  let offset = 0;
  writeAscii(offset, "RIFF");
  view.setUint32(offset + 4, totalSize - 8, true);
  writeAscii(offset + 8, "WAVE");
  offset += 12;

  if (junkPayloadSize > 0) {
    writeAscii(offset, "JUNK");
    view.setUint32(offset + 4, junkPayloadSize, true);
    offset += junkChunkSize;
  }

  writeAscii(offset, "fmt ");
  view.setUint32(offset + 4, 16, true);
  view.setUint16(offset + 8, audioFormat, true);
  view.setUint16(offset + 10, channels, true);
  view.setUint32(offset + 12, sampleRate, true);
  view.setUint32(offset + 16, byteRate, true);
  view.setUint16(offset + 20, blockAlign, true);
  view.setUint16(offset + 22, bitsPerSample, true);
  offset += 24;

  writeAscii(offset, "data");
  view.setUint32(offset + 4, dataSize, true);
  return bytes;
}

describe("CustomVoiceStore", () => {
  const tempDirs: string[] = [];

  const makeVoicesDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-voices-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validates 24 kHz mono 16-bit PCM WAV bounds and rejects invalid or oversized files", () => {
    const voicesDir = makeVoicesDir();
    const store = new CustomVoiceStore({ voicesDir });

    expect(() =>
      store.create({
        name: "Not WAV",
        language: "en",
        source: "cloned",
        wavBytes: new Uint8Array([1, 2, 3, 4]),
      }),
    ).toThrow(/RIFF|WAV/i);

    expect(() =>
      store.create({
        name: "Wrong Rate",
        language: "en",
        source: "cloned",
        wavBytes: buildPcmWav({ sampleRate: 16000, durationSec: 4 }),
      }),
    ).toThrow(/24000|24 kHz/i);

    expect(() =>
      store.create({
        name: "Stereo",
        language: "en",
        source: "cloned",
        wavBytes: buildPcmWav({ channels: 2, durationSec: 4 }),
      }),
    ).toThrow(/mono/i);

    expect(() =>
      store.create({
        name: "Float32",
        language: "en",
        source: "cloned",
        wavBytes: buildPcmWav({ audioFormat: 3, bitsPerSample: 32, durationSec: 4 }),
      }),
    ).toThrow(/16-bit|PCM/i);

    expect(() =>
      store.create({
        name: "Too Short",
        language: "en",
        source: "cloned",
        wavBytes: buildPcmWav({ durationSec: 2.9 }),
      }),
    ).toThrow(/3.*30/);

    expect(() =>
      store.create({
        name: "Too Long",
        language: "en",
        source: "cloned",
        wavBytes: buildPcmWav({ durationSec: 30.1 }),
      }),
    ).toThrow(/3.*30/);

    const oversized = new Uint8Array(10 * 1024 * 1024 + 1);
    expect(() =>
      store.create({
        name: "Too Big",
        language: "en",
        source: "cloned",
        wavBytes: oversized,
      }),
    ).toThrow(/10 MB/i);

    const truncated = buildPcmWav({ durationSec: 4 }).slice(0, 1000);
    expect(() =>
      store.create({
        name: "Truncated",
        language: "en",
        source: "cloned",
        wavBytes: truncated,
      }),
    ).toThrow();

    // Small RIFF header payload size rejects before fmt/data
    const badRiffSize = buildPcmWav({ durationSec: 4 });
    new DataView(badRiffSize.buffer).setUint32(4, 16, true);
    expect(() =>
      store.create({
        name: "Bad RIFF",
        language: "en",
        source: "cloned",
        wavBytes: badRiffSize,
      }),
    ).toThrow();

    // data chunk before fmt chunk rejected (parity with Python wave.open)
    const dataFirst = new Uint8Array(12 + 12 + 24);
    const dataFirstView = new DataView(dataFirst.buffer);
    const write = (off: number, s: string) => {
      for (let i = 0; i < s.length; i += 1) dataFirst[off + i] = s.charCodeAt(i);
    };
    write(0, "RIFF");
    dataFirstView.setUint32(4, dataFirst.byteLength - 8, true);
    write(8, "WAVE");
    write(12, "data");
    dataFirstView.setUint32(16, 4, true);
    write(24, "fmt ");
    dataFirstView.setUint32(28, 16, true);
    dataFirstView.setUint16(32, 1, true);
    dataFirstView.setUint16(34, 1, true);
    dataFirstView.setUint32(36, 24000, true);
    dataFirstView.setUint32(40, 48000, true);
    dataFirstView.setUint16(44, 2, true);
    dataFirstView.setUint16(46, 16, true);
    expect(() =>
      store.create({
        name: "Data First",
        language: "en",
        source: "cloned",
        wavBytes: dataFirst,
      }),
    ).toThrow(/ordering|fmt/i);
  });

  it("persists Custom Voice bundle with odd-padded chunks and 24 kHz reference.wav across reloads", () => {
    const voicesDir = makeVoicesDir();
    const store = new CustomVoiceStore({ voicesDir });
    const wavBytes = buildPcmWav({ durationSec: 5.0, junkPayloadSize: 9 });

    const created = store.create({
      name: "  Clara  ",
      language: "en",
      source: "cloned",
      description: "Soft evening voice",
      wavBytes,
    });

    expect(created.name).toBe("Clara");
    expect(created.source).toBe("cloned");
    expect(created.refText).toBeUndefined();
    expect(created.createdWith).toBeNull();
    expect(created.playbackEngine).toBe("qwen3-tts-base");
    expect(created.durationSec).toBe(5);
    expect(ORB_PALETTES).toContain(created.orbPalette);
    expect(created.orbSeed).toBeGreaterThanOrEqual(1.0);
    expect(created.orbSeed).toBeLessThanOrEqual(12.0);

    const bundleDir = join(voicesDir, created.id);
    expect(existsSync(join(bundleDir, "voice.json"))).toBe(true);
    expect(existsSync(join(bundleDir, "reference.wav"))).toBe(true);
    expect(JSON.parse(readFileSync(join(bundleDir, "voice.json"), "utf-8"))).toEqual(created);

    const reloaded = new CustomVoiceStore({ voicesDir });
    expect(reloaded.list()).toEqual([created]);
    expect(reloaded.get(created.id)).toEqual(created);
    expect(Buffer.from(reloaded.getAudio(created.id))).toEqual(Buffer.from(wavBytes));
  });

  it("updates metadata, deletes voice bundles cleanly, and guards against corrupt entries or traversal", () => {
    const voicesDir = makeVoicesDir();
    const store = new CustomVoiceStore({ voicesDir });

    const created = store.create({
      name: "Original",
      language: "en",
      source: "designed",
      description: "Warm narrator",
      refText: "Preview sentence.",
      orbPalette: "terra",
      wavBytes: buildPcmWav({ durationSec: 3.0 }),
    });
    expect(created.orbPalette).toBe("terra");
    expect(created.createdWith).toEqual({
      providerId: "qwen3-tts-voice-design",
      modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
    });
    expect(created.playbackEngine).toBe("qwen3-tts-base");

    const updated = store.update({
      id: created.id,
      name: "Renamed",
      description: null,
      orbPalette: "eucalyptus",
    });
    expect(updated.name).toBe("Renamed");
    expect(updated.description).toBeUndefined();
    expect(updated.refText).toBe("Preview sentence.");
    expect(updated.orbPalette).toBe("eucalyptus");
    expect(updated.createdAt).toBe(created.createdAt);
    expect(updated.createdWith).toEqual(created.createdWith);
    expect(updated.playbackEngine).toBe("qwen3-tts-base");

    // Corrupt / incomplete bundle and symlink escape should be ignored by list()
    const incompleteDir = join(voicesDir, "incomplete-voice");
    mkdirSync(incompleteDir, { recursive: true });
    writeFileSync(join(incompleteDir, "voice.json"), "{bad-json", "utf-8");

    const outsideDir = makeVoicesDir();
    writeFileSync(join(outsideDir, "voice.json"), JSON.stringify({ ...created, id: "escape" }));
    writeFileSync(join(outsideDir, "reference.wav"), buildPcmWav({ durationSec: 3.0 }));
    symlinkSync(outsideDir, join(voicesDir, "escape"));

    // Symlinked directory escape and directory-named reference.wav are ignored, and delete("escape") must not delete symlink
    expect(store.list()).toEqual([updated]);
    expect(store.get("escape")).toBeNull();
    expect(store.delete("escape")).toBe(false);
    expect(existsSync(join(outsideDir, "voice.json"))).toBe(true);

    const dirAsWav = join(voicesDir, "dir-wav-voice");
    mkdirSync(join(dirAsWav, "reference.wav"), { recursive: true });
    writeFileSync(
      join(dirAsWav, "voice.json"),
      JSON.stringify({ ...created, id: "dir-wav-voice" }),
    );
    expect(store.get("dir-wav-voice")).toBeNull();

    expect(() => store.delete("../outside")).toThrow();
    expect(store.delete("nonexistent")).toBe(false);
    expect(store.delete(created.id)).toBe(true);
    expect(existsSync(join(voicesDir, created.id))).toBe(false);
    expect(store.list()).toEqual([]);

    // Removing voicesDir externally does not crash get/update/delete
    rmSync(voicesDir, { recursive: true, force: true });
    expect(store.get("nonexistent")).toBeNull();
    expect(store.delete("nonexistent")).toBe(false);
  });

  it("records cloned provenance, preserves it on update, and normalizes legacy bundles without rewriting files", () => {
    const voicesDir = makeVoicesDir();
    const store = new CustomVoiceStore({ voicesDir });
    const wavBytes = buildPcmWav({ durationSec: 4.0 });

    const clonedWithModel = store.create(
      {
        name: "Base Voice",
        language: "en",
        source: "cloned",
        wavBytes,
      },
      {
        createdWith: {
          providerId: "qwen3-tts-base",
          modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
        },
      },
    );
    expect(clonedWithModel.createdWith).toEqual({
      providerId: "qwen3-tts-base",
      modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
    });
    expect(clonedWithModel.playbackEngine).toBe("qwen3-tts-base");

    const updatedCloned = store.update({
      id: clonedWithModel.id,
      name: "Renamed Base Voice",
      language: "de",
      refText: "Transcript.",
    });
    expect(updatedCloned.createdWith).toEqual(clonedWithModel.createdWith);
    expect(updatedCloned.playbackEngine).toBe("qwen3-tts-base");

    // Legacy bundles without provenance or playbackEngine normalize on read without file writes.
    const legacyDesignedDir = join(voicesDir, "legacy-designed");
    mkdirSync(legacyDesignedDir, { recursive: true });
    const legacyDesignedPayload = {
      id: "legacy-designed",
      name: "Legacy Designed",
      language: "en",
      source: "designed",
      description: "Old bundle",
      orbPalette: "sage",
      orbSeed: 4.2,
      durationSec: 4,
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    };
    const legacyDesignedPath = join(legacyDesignedDir, "voice.json");
    const legacyDesignedRaw = JSON.stringify(legacyDesignedPayload, null, 2);
    writeFileSync(legacyDesignedPath, legacyDesignedRaw, "utf-8");
    writeFileSync(join(legacyDesignedDir, "reference.wav"), wavBytes);

    const legacyClonedDir = join(voicesDir, "legacy-cloned");
    mkdirSync(legacyClonedDir, { recursive: true });
    const legacyClonedPayload = {
      ...legacyDesignedPayload,
      id: "legacy-cloned",
      name: "Legacy Cloned",
      source: "cloned",
    };
    const legacyClonedPath = join(legacyClonedDir, "voice.json");
    const legacyClonedRaw = JSON.stringify(legacyClonedPayload, null, 2);
    writeFileSync(legacyClonedPath, legacyClonedRaw, "utf-8");
    writeFileSync(join(legacyClonedDir, "reference.wav"), wavBytes);

    const listed = store.list();
    const designed = listed.find((voice) => voice.id === "legacy-designed");
    const cloned = listed.find((voice) => voice.id === "legacy-cloned");
    expect(designed?.createdWith).toEqual({
      providerId: "qwen3-tts-voice-design",
      modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
    });
    expect(designed?.playbackEngine).toBe("qwen3-tts-base");
    expect(cloned?.createdWith).toBeNull();
    expect(cloned?.playbackEngine).toBe("qwen3-tts-base");
    expect(readFileSync(legacyDesignedPath, "utf-8")).toBe(legacyDesignedRaw);
    expect(readFileSync(legacyClonedPath, "utf-8")).toBe(legacyClonedRaw);

    const updatedLegacy = store.update({ id: "legacy-designed", name: "Still Designed" });
    expect(updatedLegacy.createdWith).toEqual(designed?.createdWith);
    expect(updatedLegacy.playbackEngine).toBe("qwen3-tts-base");

    // Malformed provenance shapes are ignored just like other corrupt bundles.
    const malformedDir = join(voicesDir, "malformed-provenance");
    mkdirSync(malformedDir, { recursive: true });
    writeFileSync(
      join(malformedDir, "voice.json"),
      JSON.stringify({
        ...legacyDesignedPayload,
        id: "malformed-provenance",
        createdWith: { providerId: "", modelId: "x" },
      }),
      "utf-8",
    );
    writeFileSync(join(malformedDir, "reference.wav"), wavBytes);
    expect(store.get("malformed-provenance")).toBeNull();
  });
});
