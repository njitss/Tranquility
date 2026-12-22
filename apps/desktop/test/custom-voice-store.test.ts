import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { ORB_PALETTES } from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CustomVoiceStore } from "../src/main/core/custom-voice-store.js";
import { createTestVoiceWav, writeLegacyVoiceBundle } from "./helpers/custom-voice-fixtures.js";
import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";

const expectBytesEqual = (actual: Uint8Array, expected: Uint8Array): void => {
  expect(Buffer.from(actual).equals(Buffer.from(expected))).toBe(true);
};

describe("CustomVoiceStore", () => {
  const { openRepository, forgetRepository, cleanup } =
    createSqliteRepositoryHarness("tranquility-voices-");

  afterEach(cleanup);

  const openStore = async (userDataDir?: string) => {
    const opened = await openRepository(userDataDir ? { userDataDir } : {});
    const voicesDir = join(opened.userDataDir, "voices");
    const store = new CustomVoiceStore({ voicesDir, repository: opened.repo });
    return { ...opened, voicesDir, store };
  };

  it("validates 24 kHz mono 16-bit PCM WAV bounds and rejects invalid or oversized files", async () => {
    const { store } = await openStore();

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
        wavBytes: createTestVoiceWav({ sampleRate: 16000, durationSec: 4 }),
      }),
    ).toThrow(/24000|24 kHz/i);

    expect(() =>
      store.create({
        name: "Stereo",
        language: "en",
        source: "cloned",
        wavBytes: createTestVoiceWav({ channels: 2, durationSec: 4 }),
      }),
    ).toThrow(/mono/i);

    expect(() =>
      store.create({
        name: "Float32",
        language: "en",
        source: "cloned",
        wavBytes: createTestVoiceWav({ audioFormat: 3, bitsPerSample: 32, durationSec: 4 }),
      }),
    ).toThrow(/16-bit|PCM/i);

    expect(() =>
      store.create({
        name: "Too Short",
        language: "en",
        source: "cloned",
        wavBytes: createTestVoiceWav({ durationSec: 2.9 }),
      }),
    ).toThrow(/3.*30/);

    expect(() =>
      store.create({
        name: "Too Long",
        language: "en",
        source: "cloned",
        wavBytes: createTestVoiceWav({ durationSec: 30.1 }),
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

    const truncated = createTestVoiceWav({ durationSec: 4 }).slice(0, 1000);
    expect(() =>
      store.create({
        name: "Truncated",
        language: "en",
        source: "cloned",
        wavBytes: truncated,
      }),
    ).toThrow();

    // Small RIFF header payload size rejects before fmt/data
    const badRiffSize = createTestVoiceWav({ durationSec: 4 });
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

    const badSignature = createTestVoiceWav({ durationSec: 4 });
    badSignature[0] = 0;
    expect(() =>
      store.create({
        name: "Bad Signature",
        language: "en",
        source: "cloned",
        wavBytes: badSignature,
      }),
    ).toThrow(/missing RIFF\/WAVE/i);

    const truncatedChunk = createTestVoiceWav({ durationSec: 4 });
    new DataView(truncatedChunk.buffer).setUint32(40, truncatedChunk.byteLength, true);
    expect(() =>
      store.create({
        name: "Truncated Chunk",
        language: "en",
        source: "cloned",
        wavBytes: truncatedChunk,
      }),
    ).toThrow(/truncated payload/i);

    const shortFmt = createTestVoiceWav({ durationSec: 4 });
    new DataView(shortFmt.buffer).setUint32(16, 8, true);
    expect(() =>
      store.create({
        name: "Short Fmt",
        language: "en",
        source: "cloned",
        wavBytes: shortFmt,
      }),
    ).toThrow(/fmt/i);

    const badByteRate = createTestVoiceWav({ durationSec: 4 });
    new DataView(badByteRate.buffer).setUint32(28, 123, true);
    expect(() =>
      store.create({
        name: "Bad Byte Rate",
        language: "en",
        source: "cloned",
        wavBytes: badByteRate,
      }),
    ).toThrow(/byte rate|block alignment/i);

    const missingChunks = createTestVoiceWav({ durationSec: 4 });
    const missingView = new DataView(missingChunks.buffer);
    const writeChunkId = (offset: number, text: string) => {
      for (let i = 0; i < text.length; i += 1) {
        missingChunks[offset + i] = text.charCodeAt(i);
      }
    };
    writeChunkId(12, "JUNK");
    writeChunkId(36, "JUNK");
    missingView.setUint32(16, 0, true);
    missingView.setUint32(40, 0, true);
    expect(() =>
      store.create({
        name: "Missing Chunks",
        language: "en",
        source: "cloned",
        wavBytes: missingChunks,
      }),
    ).toThrow(/missing 'fmt ' or 'data'/i);

    const zeroData = createTestVoiceWav({ durationSec: 4 });
    new DataView(zeroData.buffer).setUint32(40, 0, true);
    expect(() =>
      store.create({
        name: "Zero Data",
        language: "en",
        source: "cloned",
        wavBytes: zeroData,
      }),
    ).toThrow(/data.*size/i);
  });

  it("persists metadata in SQLite, audio in the voice blob store, and the derived worker bundle projection", async () => {
    const { store, repo, blobStore, voicesDir, userDataDir } = await openStore();
    const wavBytes = createTestVoiceWav({ durationSec: 5.0, junkPayloadSize: 9 });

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

    const audioSha = createHash("sha256").update(wavBytes).digest("hex");
    expect(blobStore.hasVoice(audioSha)).toBe(true);
    expect(existsSync(join(userDataDir, "blobs", "voices", `${audioSha}.wav`))).toBe(true);

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspectDb.prepare("SELECT * FROM custom_voices WHERE id = ?").get(created.id) as
        | Record<string, unknown>
        | undefined;
      expect(row).toMatchObject({
        id: created.id,
        name: "Clara",
        language: "en",
        source: "cloned",
        description: "Soft evening voice",
        ref_text: null,
        orb_palette: created.orbPalette,
        orb_seed: created.orbSeed,
        duration_sec: 5,
        created_with_provider_id: null,
        created_with_model_id: null,
        playback_engine: "qwen3-tts-base",
        audio_sha256: audioSha,
        created_at: created.createdAt,
        updated_at: created.updatedAt,
        deleted_at: null,
        device_id: repo.deviceId,
      });
    } finally {
      inspectDb.close();
    }

    const bundleDir = join(voicesDir, created.id);
    expect(JSON.parse(readFileSync(join(bundleDir, "voice.json"), "utf-8"))).toEqual(created);
    expectBytesEqual(readFileSync(join(bundleDir, "reference.wav")), wavBytes);
  });

  it("updates SQLite and the projection, tombstones deletes, retains shared audio, and guards unsafe paths", async () => {
    const { store, repo, blobStore, voicesDir, userDataDir } = await openStore();

    const created = store.create({
      name: "Original",
      language: "en",
      source: "designed",
      description: "Warm narrator",
      refText: "Preview sentence.",
      orbPalette: "terra",
      wavBytes: createTestVoiceWav({ durationSec: 3.0 }),
    });
    expect(created.orbPalette).toBe("terra");
    expect(created.createdWith).toEqual({
      providerId: "qwen3-tts-voice-design",
      modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
    });
    expect(created.playbackEngine).toBe("qwen3-tts-base");
    const sharedWav = store.getAudio(created.id);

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
    expect(updated.updatedAt).not.toBe(created.updatedAt);
    expect(updated.createdWith).toEqual(created.createdWith);
    expect(updated.playbackEngine).toBe("qwen3-tts-base");
    expect(JSON.parse(readFileSync(join(voicesDir, created.id, "voice.json"), "utf-8"))).toEqual(
      updated,
    );

    const second = store.create(
      {
        name: "Shared Audio",
        language: "en",
        source: "cloned",
        wavBytes: sharedWav,
      },
      {
        createdWith: {
          providerId: "qwen3-tts-base",
          modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
        },
      },
    );
    const audioSha = createHash("sha256").update(sharedWav).digest("hex");
    expect(blobStore.hasVoice(audioSha)).toBe(true);

    expect(store.delete(created.id)).toBe(true);
    expect(store.get(created.id)).toBeNull();
    expect(store.list().map((voice) => voice.id)).toEqual([second.id]);
    expect(() => store.getAudio(created.id)).toThrow(/not found/i);
    expect(() => store.update({ id: created.id, name: "Ghost" })).toThrow(/not found/i);
    expect(store.delete(created.id)).toBe(false);
    expect(existsSync(join(voicesDir, created.id))).toBe(false);
    expect(blobStore.hasVoice(audioSha)).toBe(true);
    expectBytesEqual(store.getAudio(second.id), sharedWav);

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const tombstone = inspectDb
        .prepare("SELECT deleted_at, updated_at, audio_sha256 FROM custom_voices WHERE id = ?")
        .get(created.id) as
        | { deleted_at: string | null; updated_at: string; audio_sha256: string }
        | undefined;
      expect(tombstone?.deleted_at).not.toBeNull();
      expect(tombstone?.updated_at).toBe(tombstone?.deleted_at);
      expect(tombstone?.audio_sha256).toBe(audioSha);
    } finally {
      inspectDb.close();
    }

    expect(store.delete(second.id)).toBe(true);
    expect(store.list()).toEqual([]);
    expect(existsSync(join(voicesDir, second.id))).toBe(false);
    expect(blobStore.hasVoice(audioSha)).toBe(false);
    expect(existsSync(join(userDataDir, "blobs", "voices", `${audioSha}.wav`))).toBe(false);

    // Invalid IDs and symlinked bundle directories are rejected without touching outside files.
    expect(() => store.delete("../outside")).toThrow(/invalid custom voice id/i);
    expect(() => store.getAudio("a/b")).toThrow(/invalid custom voice id/i);
    const outsideRoot = join(userDataDir, "outside-voices");
    const outside = writeLegacyVoiceBundle(outsideRoot, { id: "escape" });
    mkdirSync(voicesDir, { recursive: true });
    symlinkSync(outside.bundleDir, join(voicesDir, "escape"));
    expect(store.get("escape")).toBeNull();
    expect(store.delete("escape")).toBe(false);
    expect(existsSync(outside.voiceJsonPath)).toBe(true);
    expect(store.delete("nonexistent")).toBe(false);
    expect(() => store.get("../bad")).toThrow(/invalid custom voice id/i);

    // Removing voicesDir externally does not crash reads, and update repairs the projection.
    const third = store.create({
      name: "Persistent",
      language: "en",
      source: "cloned",
      wavBytes: sharedWav,
    });
    const fourth = store.create({
      name: "Symlink Target",
      language: "en",
      source: "cloned",
      wavBytes: sharedWav,
    });
    rmSync(voicesDir, { recursive: true, force: true });
    expect(store.get(third.id)?.name).toBe("Persistent");
    expect(store.delete("nonexistent")).toBe(false);
    const repaired = store.update({ id: third.id, name: "Repaired" });
    expect(repaired.name).toBe("Repaired");
    expect(existsSync(join(voicesDir, third.id, "voice.json"))).toBe(true);
    expect(existsSync(join(voicesDir, third.id, "reference.wav"))).toBe(true);
    expect(repo.listCustomVoices().map((voice) => voice.name)).toEqual([
      "Repaired",
      "Symlink Target",
    ]);

    rmSync(join(voicesDir, fourth.id), { recursive: true, force: true });
    const outsideFourth = writeLegacyVoiceBundle(outsideRoot, {
      id: fourth.id,
      wavBytes: sharedWav,
    });
    symlinkSync(outsideFourth.bundleDir, join(voicesDir, fourth.id));
    expect(() => store.update({ id: fourth.id, name: "Escaped" })).toThrow(/not a safe directory/i);
    expect(existsSync(outsideFourth.voiceJsonPath)).toBe(true);
    expect(store.get(fourth.id)?.name).toBe("Symlink Target");
    expect(store.delete(fourth.id)).toBe(true);
    expect(existsSync(outsideFourth.voiceJsonPath)).toBe(true);

    // Missing blob audio surfaces as not found.
    const fifth = store.create({
      name: "Missing Blob",
      language: "en",
      source: "cloned",
      wavBytes: sharedWav,
    });
    rmSync(join(userDataDir, "blobs", "voices"), { recursive: true, force: true });
    expect(() => store.getAudio(fifth.id)).toThrow(/not found/i);

    rmSync(voicesDir, { recursive: true, force: true });
    expect(store.delete(third.id)).toBe(true);
    expect(store.delete(fifth.id)).toBe(true);
    expect(store.list()).toEqual([]);
  });

  it("reconciles synced tombstones idempotently even when local projection or blob cleanup fails", async () => {
    const { store, repo, blobStore, voicesDir } = await openStore();
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const created = store.create({
      name: "Remote Tombstone",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    const audioSha = createHash("sha256").update(wavBytes).digest("hex");
    const records = repo.exportSyncRecords();
    const voice = records.voices.find((record) => record.id === created.id);
    if (!voice) {
      throw new Error("Expected the created Custom Voice to be exported.");
    }
    const tombstoneAt = new Date(Date.parse(voice.updatedAt) + 1000).toISOString();
    expect(
      repo.writeSyncMerge({
        ...records,
        voices: [
          {
            ...voice,
            updatedAt: tombstoneAt,
            deletedAt: tombstoneAt,
            deviceId: "remote-device",
          },
        ],
      }),
    ).toBe(true);
    const projectionDir = join(voicesDir, created.id);
    expect(existsSync(projectionDir)).toBe(true);

    chmodSync(voicesDir, 0o500);
    chmodSync(blobStore.voicesDir, 0o500);
    try {
      expect(store.reconcileProjections()).toEqual({ tombstonedVoiceIds: [created.id] });
    } finally {
      chmodSync(voicesDir, 0o700);
      chmodSync(blobStore.voicesDir, 0o700);
    }
    expect(existsSync(projectionDir)).toBe(true);
    expect(blobStore.hasVoice(audioSha)).toBe(true);

    expect(store.reconcileProjections()).toEqual({ tombstonedVoiceIds: [created.id] });
    expect(existsSync(projectionDir)).toBe(false);
    expect(blobStore.hasVoice(audioSha)).toBe(false);
    expect(store.list()).toEqual([]);
  });

  it("backfills legacy bundles into SQLite and blobs idempotently, normalizes provenance, and skips malformed entries", async () => {
    const { repo, userDataDir, blobStore } = await openRepository();
    const voicesDir = join(userDataDir, "voices");
    const designedWav = createTestVoiceWav({ durationSec: 4 });
    const clonedWav = createTestVoiceWav({ durationSec: 5 });
    const designed = writeLegacyVoiceBundle(voicesDir, {
      id: "legacy-designed",
      wavBytes: designedWav,
      overrides: { name: "Legacy Designed", durationSec: 12 },
    });
    const cloned = writeLegacyVoiceBundle(voicesDir, {
      id: "legacy-cloned",
      wavBytes: clonedWav,
      overrides: { id: "legacy-cloned", name: "Legacy Cloned", source: "cloned" },
    });

    // Malformed entries match what the legacy list() ignored.
    mkdirSync(join(voicesDir, "bad-json"), { recursive: true });
    writeFileSync(join(voicesDir, "bad-json", "voice.json"), "{bad-json", "utf-8");
    writeFileSync(join(voicesDir, "bad-json", "reference.wav"), designedWav);
    const missingWav = writeLegacyVoiceBundle(voicesDir, {
      id: "missing-wav",
      wavBytes: designedWav,
    });
    rmSync(missingWav.wavPath);
    mkdirSync(join(voicesDir, "missing-meta"), { recursive: true });
    writeFileSync(join(voicesDir, "missing-meta", "reference.wav"), designedWav);
    const dirWav = writeLegacyVoiceBundle(voicesDir, {
      id: "dir-wav",
      wavBytes: designedWav,
    });
    rmSync(dirWav.wavPath);
    mkdirSync(dirWav.wavPath);
    writeFileSync(join(voicesDir, "not-a-directory"), "ignore me", "utf-8");
    mkdirSync(join(voicesDir, "bad..id"), { recursive: true });
    writeLegacyVoiceBundle(voicesDir, {
      id: "bad-wav",
      wavBytes: new Uint8Array([1, 2, 3, 4]),
    });
    writeLegacyVoiceBundle(voicesDir, {
      id: "wrong-id",
      wavBytes: designedWav,
      overrides: { id: "different-id" },
    });
    writeLegacyVoiceBundle(voicesDir, {
      id: "bad-provenance",
      wavBytes: designedWav,
      overrides: { createdWith: { providerId: "", modelId: "x" } },
    });
    writeLegacyVoiceBundle(voicesDir, {
      id: "bad-metadata",
      wavBytes: designedWav,
      overrides: { orbSeed: 99 },
    });
    const outsideRoot = join(userDataDir, "outside-voices");
    const outside = writeLegacyVoiceBundle(outsideRoot, { id: "escape", wavBytes: designedWav });
    symlinkSync(outside.bundleDir, join(voicesDir, "escape"));

    const book = (await repo.listBooks())[0];
    if (!book) {
      throw new Error("Expected a seeded book");
    }
    await repo.updateNarrationSettings(book.id, {
      providerId: "qwen3-tts-base",
      modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
      voiceId: "legacy-designed",
    });

    const store = new CustomVoiceStore({ voicesDir, repository: repo });
    const listed = store.list();
    expect(listed.map((voice) => voice.id)).toEqual(["legacy-cloned", "legacy-designed"]);
    const listedDesigned = listed.find((voice) => voice.id === "legacy-designed");
    const listedCloned = listed.find((voice) => voice.id === "legacy-cloned");
    expect(listedDesigned).toMatchObject({
      id: "legacy-designed",
      name: "Legacy Designed",
      source: "designed",
      createdWith: {
        providerId: "qwen3-tts-voice-design",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      },
      playbackEngine: "qwen3-tts-base",
      durationSec: 4,
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    });
    expect(listedCloned).toMatchObject({
      id: "legacy-cloned",
      source: "cloned",
      createdWith: null,
      playbackEngine: "qwen3-tts-base",
    });
    expectBytesEqual(store.getAudio("legacy-designed"), designedWav);
    expectBytesEqual(store.getAudio("legacy-cloned"), clonedWav);
    expect(blobStore.hasVoice(createHash("sha256").update(designedWav).digest("hex"))).toBe(true);
    expect(JSON.parse(readFileSync(designed.voiceJsonPath, "utf-8"))).toEqual(listedDesigned);
    expectBytesEqual(readFileSync(designed.wavPath), designedWav);
    expect(existsSync(outside.voiceJsonPath)).toBe(true);
    expect(await repo.getNarrationSettings(book.id)).toMatchObject({
      voiceId: "legacy-designed",
    });

    const inspectRows = () => {
      const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
      try {
        return inspectDb
          .prepare(
            "SELECT id, name, language, source, created_with_provider_id, created_with_model_id, playback_engine, audio_sha256, created_at, updated_at, deleted_at, device_id FROM custom_voices ORDER BY id ASC",
          )
          .all() as Array<Record<string, unknown>>;
      } finally {
        inspectDb.close();
      }
    };
    const firstRows = inspectRows();
    expect(firstRows).toHaveLength(2);
    expect(firstRows[0]).toMatchObject({
      id: "legacy-cloned",
      created_with_provider_id: null,
      created_with_model_id: null,
      playback_engine: "qwen3-tts-base",
      created_at: "2026-12-17T10:00:00.000Z",
      updated_at: "2026-12-17T10:00:00.000Z",
      deleted_at: null,
      device_id: repo.deviceId,
    });
    expect(firstRows[1]).toMatchObject({
      id: "legacy-designed",
      created_with_provider_id: "qwen3-tts-voice-design",
      created_with_model_id: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      playback_engine: "qwen3-tts-base",
    });

    // Repeated startup is idempotent: same rows, same normalized projection, no duplicate blobs.
    store.delete("legacy-designed");
    expect(store.list().map((voice) => voice.id)).toEqual(["legacy-cloned"]);
    writeLegacyVoiceBundle(voicesDir, {
      id: "legacy-designed",
      wavBytes: designedWav,
      overrides: { name: "Resurrect Attempt" },
    });
    repo.close();
    forgetRepository(repo);

    const reopened = await openRepository({ userDataDir });
    const reopenedStore = new CustomVoiceStore({
      voicesDir,
      repository: reopened.repo,
    });
    expect(reopenedStore.list().map((voice) => voice.id)).toEqual(["legacy-cloned"]);
    expect(existsSync(join(voicesDir, "legacy-designed"))).toBe(false);
    expect(JSON.parse(readFileSync(cloned.voiceJsonPath, "utf-8"))).toEqual(listedCloned);
    const reopenedRows = inspectRows();
    expect(reopenedRows).toHaveLength(2);
    expect(reopenedRows.find((row) => row.id === "legacy-designed")?.deleted_at).not.toBeNull();
    expect(reopenedRows.find((row) => row.id === "legacy-cloned")).toMatchObject({
      updated_at: listedCloned?.updatedAt,
      device_id: reopened.repo.deviceId,
    });

    // Stale, damaged, or missing projections for active rows are repaired from SQLite and the blob.
    writeFileSync(
      cloned.voiceJsonPath,
      JSON.stringify({ ...listedCloned, name: "Stale Name" }),
      "utf-8",
    );
    const repairedMetaStore = new CustomVoiceStore({ voicesDir, repository: reopened.repo });
    expect(JSON.parse(readFileSync(cloned.voiceJsonPath, "utf-8"))).toEqual(listedCloned);
    expect(repairedMetaStore.list().map((voice) => voice.id)).toEqual(["legacy-cloned"]);

    const corruptedWav = Buffer.from(readFileSync(cloned.wavPath));
    corruptedWav[100] = (corruptedWav[100] ?? 0) ^ 0xff;
    writeFileSync(cloned.wavPath, corruptedWav);
    new CustomVoiceStore({ voicesDir, repository: reopened.repo });
    expectBytesEqual(readFileSync(cloned.wavPath), clonedWav);

    rmSync(cloned.wavPath);
    new CustomVoiceStore({ voicesDir, repository: reopened.repo });
    expect(existsSync(cloned.wavPath)).toBe(true);
    expectBytesEqual(readFileSync(cloned.wavPath), clonedWav);

    rmSync(cloned.bundleDir, { recursive: true, force: true });
    new CustomVoiceStore({ voicesDir, repository: reopened.repo });
    expect(JSON.parse(readFileSync(cloned.voiceJsonPath, "utf-8"))).toEqual(listedCloned);
    expectBytesEqual(readFileSync(cloned.wavPath), clonedWav);
  });

  it("keeps SQLite, blob store, and projection coherent when projection writes or removals fail", async () => {
    const { store, repo, blobStore, voicesDir, userDataDir } = await openStore();
    const failingWav = createTestVoiceWav({ durationSec: 4 });
    const failingSha = createHash("sha256").update(failingWav).digest("hex");

    chmodSync(voicesDir, 0o500);
    try {
      expect(() =>
        store.create({
          name: "Failing Create",
          language: "en",
          source: "cloned",
          wavBytes: failingWav,
        }),
      ).toThrow();
    } finally {
      chmodSync(voicesDir, 0o700);
    }
    expect(store.list()).toEqual([]);
    expect(blobStore.hasVoice(failingSha)).toBe(false);
    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(
        inspectDb.prepare("SELECT COUNT(*) AS count FROM custom_voices").get() as {
          count: number;
        },
      ).toEqual({ count: 0 });
    } finally {
      inspectDb.close();
    }

    const created = store.create({
      name: "Stable Voice",
      language: "en",
      source: "cloned",
      wavBytes: failingWav,
    });
    const projectionDir = join(voicesDir, created.id);
    const originalProjection = readFileSync(join(projectionDir, "voice.json"), "utf-8");

    chmodSync(projectionDir, 0o500);
    try {
      expect(() => store.update({ id: created.id, name: "Must Roll Back" })).toThrow();
    } finally {
      chmodSync(projectionDir, 0o700);
    }
    expect(store.get(created.id)).toEqual(created);
    expect(readFileSync(join(projectionDir, "voice.json"), "utf-8")).toBe(originalProjection);
    expect(blobStore.hasVoice(failingSha)).toBe(true);

    chmodSync(projectionDir, 0o500);
    try {
      expect(() => store.delete(created.id)).toThrow();
    } finally {
      chmodSync(projectionDir, 0o700);
    }
    expect(store.get(created.id)).toEqual(created);
    expect(existsSync(join(projectionDir, "voice.json"))).toBe(true);
    expect(blobStore.hasVoice(failingSha)).toBe(true);
    const inspectDeleteDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(
        inspectDeleteDb
          .prepare("SELECT deleted_at, name FROM custom_voices WHERE id = ?")
          .get(created.id),
      ).toEqual({ deleted_at: null, name: "Stable Voice" });
    } finally {
      inspectDeleteDb.close();
    }

    expect(store.delete(created.id)).toBe(true);
    expect(store.list()).toEqual([]);
    expect(existsSync(projectionDir)).toBe(false);
    expect(blobStore.hasVoice(failingSha)).toBe(false);
    expect(repo.listCustomVoices()).toEqual([]);
  });

  it("reconciles tombstoned projections defensively without touching unrelated directories or failing when voicesDir is absent", async () => {
    const { store, repo, voicesDir } = await openStore();
    const created = store.create({
      name: "Tombstoned Voice",
      language: "en",
      source: "cloned",
      wavBytes: createTestVoiceWav({ durationSec: 4 }),
    });
    const projectionDir = join(voicesDir, created.id);
    expect(existsSync(join(projectionDir, "voice.json"))).toBe(true);
    expect(repo.deleteCustomVoiceRecord(created.id)).toBe(true);
    const unsafeDir = join(voicesDir, "bad..entry");
    mkdirSync(unsafeDir);

    chmodSync(projectionDir, 0o500);
    try {
      expect(() => store.reconcileProjections()).not.toThrow();
    } finally {
      chmodSync(projectionDir, 0o700);
    }
    expect(existsSync(join(projectionDir, "voice.json"))).toBe(true);
    expect(existsSync(unsafeDir)).toBe(true);

    store.reconcileProjections();
    expect(existsSync(projectionDir)).toBe(false);
    expect(existsSync(unsafeDir)).toBe(true);

    rmSync(voicesDir, { recursive: true, force: true });
    expect(() => store.reconcileProjections()).not.toThrow();
  });

  it("invalidates the projection cache when rollback recovery fails so later reconciliation repairs", async () => {
    const { store, repo, voicesDir } = await openStore();
    const wavBytes = createTestVoiceWav({ durationSec: 3 });
    const created = store.create({
      name: "Rollback Voice",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    const projectionDir = join(voicesDir, created.id);
    expect(existsSync(join(projectionDir, "voice.json"))).toBe(true);

    const deleteSpy = vi
      .spyOn(repo, "deleteCustomVoiceRecord")
      .mockImplementation((voiceId, onBeforeCommit) => {
        if (voiceId !== created.id) {
          return false;
        }
        const stored = repo.getStoredCustomVoice(created.id);
        if (!stored) {
          throw new Error("Expected stored Custom Voice");
        }
        const deletedAt = new Date(Date.parse(stored.voice.updatedAt) + 1000).toISOString();
        onBeforeCommit?.({ ...stored, deletedAt });
        throw new Error("simulated rollback");
      });
    const recoveryFailureSpy = vi.spyOn(repo, "readCustomVoiceAudio").mockImplementationOnce(() => {
      throw new Error("simulated recovery failure");
    });
    try {
      expect(() => store.delete(created.id)).toThrow("simulated rollback");
      expect(existsSync(projectionDir)).toBe(false);
    } finally {
      deleteSpy.mockRestore();
      recoveryFailureSpy.mockRestore();
    }

    expect(store.reconcileProjections()).toEqual({ tombstonedVoiceIds: [] });
    expect(JSON.parse(readFileSync(join(projectionDir, "voice.json"), "utf-8"))).toEqual(created);
    expectBytesEqual(readFileSync(join(projectionDir, "reference.wav")), wavBytes);
  });

  it("reconciles tombstone to active resurrection and re-deletion with cache transitions", async () => {
    const { store, repo, blobStore, voicesDir } = await openStore();
    const wavBytes = createTestVoiceWav({ durationSec: 3 });
    const created = store.create({
      name: "Revived Voice",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    const audioSha = createHash("sha256").update(wavBytes).digest("hex");
    const records = repo.exportSyncRecords();
    const active = records.voices.find((record) => record.id === created.id);
    if (!active) {
      throw new Error("Expected created Custom Voice in sync records.");
    }
    const tombstoneAt = new Date(Date.parse(active.updatedAt) + 1000).toISOString();
    expect(
      repo.writeSyncMerge({
        ...records,
        voices: records.voices.map((record) =>
          record.id === created.id
            ? {
                ...record,
                updatedAt: tombstoneAt,
                deletedAt: tombstoneAt,
                deviceId: "remote-device",
              }
            : record,
        ),
      }),
    ).toBe(true);
    expect(store.reconcileProjections()).toEqual({ tombstonedVoiceIds: [created.id] });
    expect(existsSync(join(voicesDir, created.id))).toBe(false);
    expect(blobStore.hasVoice(audioSha)).toBe(false);

    blobStore.putVoiceBytes(wavBytes);
    const resurrectedAt = new Date(Date.parse(tombstoneAt) + 1000).toISOString();
    const afterTombstone = repo.exportSyncRecords();
    expect(
      repo.writeSyncMerge({
        ...afterTombstone,
        voices: afterTombstone.voices.map((record) =>
          record.id === created.id
            ? {
                ...record,
                name: "Revived Voice Again",
                updatedAt: resurrectedAt,
                deletedAt: null,
                deviceId: "remote-device",
              }
            : record,
        ),
      }),
    ).toBe(true);
    expect(store.get(created.id)?.name).toBe("Revived Voice Again");
    expect(store.reconcileProjections()).toEqual({ tombstonedVoiceIds: [] });
    expect(
      JSON.parse(readFileSync(join(voicesDir, created.id, "voice.json"), "utf-8")),
    ).toMatchObject({ id: created.id, name: "Revived Voice Again" });
    expectBytesEqual(readFileSync(join(voicesDir, created.id, "reference.wav")), wavBytes);

    const redeleteAt = new Date(Date.parse(resurrectedAt) + 1000).toISOString();
    const afterResurrection = repo.exportSyncRecords();
    expect(
      repo.writeSyncMerge({
        ...afterResurrection,
        voices: afterResurrection.voices.map((record) =>
          record.id === created.id
            ? { ...record, updatedAt: redeleteAt, deletedAt: redeleteAt, deviceId: "remote-device" }
            : record,
        ),
      }),
    ).toBe(true);
    expect(store.reconcileProjections()).toEqual({ tombstonedVoiceIds: [created.id] });
    expect(existsSync(join(voicesDir, created.id))).toBe(false);
    expect(blobStore.hasVoice(audioSha)).toBe(false);
  });

  it("skips re-reading unchanged projections on repeated reconciliation while repairing changes, startup damage, and tombstones", async () => {
    const { store, repo, voicesDir } = await openStore();
    const wavBytes = createTestVoiceWav({ durationSec: 3 });
    const audioSha = createHash("sha256").update(wavBytes).digest("hex");
    const voice = store.create({
      name: "Cached Projection",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    const wavPath = join(voicesDir, voice.id, "reference.wav");
    const damagedWav = Buffer.from(readFileSync(wavPath));
    damagedWav[100] = (damagedWav[100] ?? 0) ^ 0xff;
    writeFileSync(wavPath, damagedWav);

    // An unrelated reconciliation of the same persisted row does not rehash or rewrite the projection.
    store.reconcileProjections();
    expectBytesEqual(readFileSync(wavPath), damagedWav);

    // A synced change to the row repairs metadata and audio from authoritative storage.
    const records = repo.exportSyncRecords();
    const record = records.voices.find((candidate) => candidate.id === voice.id);
    if (!record) {
      throw new Error("Expected created Custom Voice in sync records.");
    }
    const syncedUpdatedAt = new Date(Date.parse(record.updatedAt) + 1000).toISOString();
    repo.writeSyncMerge({
      ...records,
      voices: records.voices.map((candidate) =>
        candidate.id === voice.id
          ? {
              ...candidate,
              name: "Synced Rename",
              updatedAt: syncedUpdatedAt,
              deviceId: "remote-device",
            }
          : candidate,
      ),
    });
    store.reconcileProjections();
    expect(
      JSON.parse(readFileSync(join(voicesDir, voice.id, "voice.json"), "utf-8")),
    ).toMatchObject({ name: "Synced Rename", updatedAt: syncedUpdatedAt });
    expectBytesEqual(readFileSync(wavPath), wavBytes);

    // A fresh store startup verifies every projection from disk and repairs damage.
    const damagedAgain = Buffer.from(readFileSync(wavPath));
    damagedAgain[100] = (damagedAgain[100] ?? 0) ^ 0xff;
    writeFileSync(wavPath, damagedAgain);
    new CustomVoiceStore({ voicesDir, repository: repo });
    expectBytesEqual(readFileSync(wavPath), wavBytes);

    const cleanupSpy = vi.spyOn(repo, "deleteUnreferencedCustomVoiceAudio");
    expect(repo.deleteCustomVoiceRecord(voice.id)).toBe(true);
    cleanupSpy.mockClear();

    expect(store.reconcileProjections().tombstonedVoiceIds).toEqual([voice.id]);
    expect(cleanupSpy).toHaveBeenCalledTimes(1);
    expect(cleanupSpy).toHaveBeenCalledWith(audioSha);
    expect(store.reconcileProjections().tombstonedVoiceIds).toEqual([voice.id]);
    expect(cleanupSpy).toHaveBeenCalledTimes(1);
  });

  it("creates the voices directory when absent and rejects invalid create metadata", async () => {
    const { repo, userDataDir } = await openRepository();
    const voicesDir = join(userDataDir, "missing-voices-dir");
    const store = new CustomVoiceStore({ voicesDir, repository: repo });
    expect(store.list()).toEqual([]);
    expect(existsSync(voicesDir)).toBe(true);

    expect(() =>
      store.create({
        name: "   ",
        language: "en",
        source: "cloned",
        wavBytes: createTestVoiceWav(),
      }),
    ).toThrow();
  });
});
