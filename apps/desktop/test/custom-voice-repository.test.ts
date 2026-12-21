import { createHash } from "node:crypto";
import { join } from "node:path";
import type { SyncRecords } from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";
import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";

describe("SQLite Custom Voice storage", () => {
  const { openRepository, cleanup } = createSqliteRepositoryHarness("tranquility-voice-repo-");

  afterEach(cleanup);

  it("cleans up an unreferenced voice blob when a record insert fails", async () => {
    const { repo, blobStore } = await openRepository();
    const originalWav = createTestVoiceWav({ durationSec: 3.5 });
    const created = repo.createCustomVoiceRecord({
      name: "Original",
      language: "en",
      source: "cloned",
      createdWith: null,
      durationSec: 3.5,
      wavBytes: originalWav,
    });
    const originalSha = createHash("sha256").update(originalWav).digest("hex");
    const replacementWav = createTestVoiceWav({ durationSec: 4.5 });
    const replacementSha = createHash("sha256").update(replacementWav).digest("hex");

    expect(() => repo.insertCustomVoiceRecord(created.voice, replacementWav)).toThrow();
    expect(blobStore.hasVoice(originalSha)).toBe(true);
    expect(blobStore.hasVoice(replacementSha)).toBe(false);
    expect(repo.listCustomVoices().map((voice) => voice.id)).toEqual([created.voice.id]);
  });

  it("retains a failing insert's audio when another active voice already references it", async () => {
    const { repo, blobStore } = await openRepository();
    const wavBytes = createTestVoiceWav({ durationSec: 3.5 });
    const created = repo.createCustomVoiceRecord({
      name: "Original",
      language: "en",
      source: "cloned",
      createdWith: null,
      durationSec: 3.5,
      wavBytes,
    });
    const audioSha = createHash("sha256").update(wavBytes).digest("hex");

    expect(() => repo.insertCustomVoiceRecord(created.voice, wavBytes)).toThrow();
    expect(blobStore.hasVoice(audioSha)).toBe(true);
  });

  it("validates voice IDs and reports missing rows for update, delete, and audio reads", async () => {
    const { repo } = await openRepository();
    expect(() => repo.getStoredCustomVoice("../bad")).toThrow(/invalid custom voice id/i);
    expect(() => repo.deleteCustomVoiceRecord("../bad")).toThrow(/invalid custom voice id/i);
    expect(() => repo.readCustomVoiceAudio("../bad")).toThrow(/invalid custom voice id/i);
    expect(repo.updateCustomVoiceRecord("missing", { name: "Renamed" })).toBeNull();
    expect(repo.deleteCustomVoiceRecord("missing")).toBe(false);
    expect(() => repo.readCustomVoiceAudio("missing")).toThrow(/not found/i);
  });

  it("stamps the local device ID when a synced voice is updated or deleted", async () => {
    const { repo, userDataDir } = await openRepository();
    const wavBytes = createTestVoiceWav({ durationSec: 3.5 });
    const created = repo.createCustomVoiceRecord({
      name: "Synced Voice",
      language: "en",
      source: "cloned",
      createdWith: null,
      durationSec: 3.5,
      wavBytes,
    });
    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      rawDb
        .prepare("UPDATE custom_voices SET device_id = ? WHERE id = ?")
        .run("foreign-device", created.voice.id);

      const updated = repo.updateCustomVoiceRecord(created.voice.id, { name: "Locally Renamed" });
      expect(updated?.deviceId).toBe(repo.deviceId);
      expect(updated?.voice.name).toBe("Locally Renamed");
      expect(
        rawDb
          .prepare("SELECT device_id, name FROM custom_voices WHERE id = ?")
          .get(created.voice.id),
      ).toEqual({ device_id: repo.deviceId, name: "Locally Renamed" });

      rawDb
        .prepare("UPDATE custom_voices SET device_id = ? WHERE id = ?")
        .run("foreign-device", created.voice.id);
      expect(repo.deleteCustomVoiceRecord(created.voice.id)).toBe(true);
      const tombstone = rawDb
        .prepare("SELECT device_id, deleted_at FROM custom_voices WHERE id = ?")
        .get(created.voice.id) as { device_id: string; deleted_at: string | null };
      expect(tombstone.device_id).toBe(repo.deviceId);
      expect(tombstone.deleted_at).not.toBeNull();
    } finally {
      rawDb.close();
    }
  });

  it("exports Custom Voices with sync metadata and merges remote voice records, tombstones, and provenance by LWW", async () => {
    const { repo, blobStore } = await openRepository();
    const wavBytes = createTestVoiceWav({ durationSec: 3.5 });
    const created = repo.createCustomVoiceRecord({
      name: "Local Designed",
      language: "en",
      source: "designed",
      description: "Warm voice",
      refText: "Good evening.",
      createdWith: {
        providerId: "qwen3-tts-voice-design",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      },
      durationSec: 3.5,
      wavBytes,
    });
    const audioSha = createHash("sha256").update(wavBytes).digest("hex");

    const exported = repo.exportSyncRecords();
    expect(exported.voices).toEqual([
      {
        id: created.voice.id,
        name: "Local Designed",
        language: "en",
        source: "designed",
        description: "Warm voice",
        refText: "Good evening.",
        orbPalette: created.voice.orbPalette,
        orbSeed: created.voice.orbSeed,
        durationSec: 3.5,
        createdAt: created.voice.createdAt,
        createdWith: {
          providerId: "qwen3-tts-voice-design",
          modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
        },
        playbackEngine: "qwen3-tts-base",
        audioSha256: audioSha,
        updatedAt: created.voice.updatedAt,
        deletedAt: null,
        deviceId: repo.deviceId,
      },
    ]);

    const remoteVoice = {
      id: "voice-remote",
      name: "Remote Clone",
      language: "de",
      source: "cloned" as const,
      description: "From another device",
      refText: "Guten Abend",
      orbPalette: "plum" as const,
      orbSeed: 5.5,
      durationSec: 4.25,
      createdAt: "2026-12-17T10:00:00.000Z",
      createdWith: null,
      playbackEngine: "qwen3-tts-base" as const,
      audioSha256: "d".repeat(64),
      updatedAt: "2026-12-18T10:00:00.000Z",
      deletedAt: null,
      deviceId: "device-remote",
    };
    const makeRecords = (voices: typeof exported.voices) => ({
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      highlightPalette: [],
      pronunciationEntries: [],
      narrationSettings: [],
      spokenPlaces: [],
      voices,
    });
    expect(repo.writeSyncMerge(makeRecords([remoteVoice]))).toBe(true);
    expect(repo.getStoredCustomVoice("voice-remote")).toMatchObject({
      voice: {
        id: "voice-remote",
        name: "Remote Clone",
        language: "de",
        source: "cloned",
        description: "From another device",
        refText: "Guten Abend",
        orbPalette: "plum",
        orbSeed: 5.5,
        durationSec: 4.25,
        createdWith: null,
        playbackEngine: "qwen3-tts-base",
        createdAt: "2026-12-17T10:00:00.000Z",
        updatedAt: "2026-12-18T10:00:00.000Z",
      },
      audioSha256: "d".repeat(64),
      deletedAt: null,
      deviceId: "device-remote",
    });

    const staleUpdate = {
      ...remoteVoice,
      name: "Stale Name",
      updatedAt: "2026-12-16T10:00:00.000Z",
      deviceId: "device-stale",
    };
    expect(repo.writeSyncMerge(makeRecords([staleUpdate]))).toBe(false);
    expect(repo.getStoredCustomVoice("voice-remote")?.voice.name).toBe("Remote Clone");

    const tombstone = {
      ...remoteVoice,
      name: "Renamed Before Delete",
      updatedAt: "2026-12-19T10:00:00.000Z",
      deletedAt: "2026-12-19T10:00:00.000Z",
      deviceId: "device-remote-2",
    };
    expect(repo.writeSyncMerge(makeRecords([tombstone]))).toBe(true);
    expect(repo.listCustomVoices().map((voice) => voice.id)).toEqual([created.voice.id]);
    expect(repo.getStoredCustomVoice("voice-remote")).toMatchObject({
      voice: {
        name: "Renamed Before Delete",
        updatedAt: "2026-12-19T10:00:00.000Z",
        createdWith: null,
        playbackEngine: "qwen3-tts-base",
      },
      deletedAt: "2026-12-19T10:00:00.000Z",
      deviceId: "device-remote-2",
    });

    expect(repo.deleteCustomVoiceRecord(created.voice.id)).toBe(true);
    expect(blobStore.hasVoice(audioSha)).toBe(false);
    expect(
      repo.exportSyncRecords().voices.find((voice) => voice.id === created.voice.id),
    ).toMatchObject({
      id: created.voice.id,
      deletedAt: expect.any(String),
      audioSha256: audioSha,
      createdWith: {
        providerId: "qwen3-tts-voice-design",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      },
      playbackEngine: "qwen3-tts-base",
    });
  });

  it("normalizes whitespace in merged Custom Voice records and converges on repeat merges", async () => {
    const { repo } = await openRepository();
    const rawVoice = {
      id: "voice-canonical",
      name: "  Spaced Voice  ",
      language: " de ",
      source: "cloned" as const,
      description: "  Warm studio voice  ",
      refText: "  Guten Abend.  ",
      orbPalette: "sage" as const,
      orbSeed: 4.2,
      durationSec: 4,
      createdAt: "2026-12-17T10:00:00.000Z",
      createdWith: null,
      playbackEngine: "qwen3-tts-base" as const,
      audioSha256: "c".repeat(64),
      updatedAt: "2026-12-18T10:00:00.000Z",
      deletedAt: null,
      deviceId: "device-remote",
    };
    const makeRecords = (voices: SyncRecords["voices"]): SyncRecords => ({
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      highlightPalette: [],
      pronunciationEntries: [],
      narrationSettings: [],
      spokenPlaces: [],
      voices,
    });

    expect(repo.writeSyncMerge(makeRecords([rawVoice]))).toBe(true);
    const stored = repo.getStoredCustomVoice("voice-canonical");
    expect(stored?.voice).toMatchObject({
      id: "voice-canonical",
      name: "Spaced Voice",
      language: "de",
      description: "Warm studio voice",
      refText: "Guten Abend.",
    });
    const canonical = repo
      .exportSyncRecords()
      .voices.find((voice) => voice.id === "voice-canonical");
    expect(canonical).toEqual({
      id: "voice-canonical",
      name: "Spaced Voice",
      language: "de",
      source: "cloned",
      description: "Warm studio voice",
      refText: "Guten Abend.",
      orbPalette: "sage",
      orbSeed: 4.2,
      durationSec: 4,
      createdAt: "2026-12-17T10:00:00.000Z",
      createdWith: null,
      playbackEngine: "qwen3-tts-base",
      audioSha256: "c".repeat(64),
      updatedAt: "2026-12-18T10:00:00.000Z",
      deletedAt: null,
      deviceId: "device-remote",
    });
    expect(
      repo.writeSyncMerge(makeRecords([{ ...rawVoice, updatedAt: "2026-12-18T10:00:00.000Z" }])),
    ).toBe(false);

    const clearedOptionals = {
      ...rawVoice,
      name: "  Spaced Voice Updated ",
      description: "   ",
      refText: "  ",
      updatedAt: "2026-12-19T10:00:00.000Z",
      deviceId: "device-remote",
    };
    expect(repo.writeSyncMerge(makeRecords([clearedOptionals]))).toBe(true);
    const cleared = repo.getStoredCustomVoice("voice-canonical");
    expect(cleared?.voice).toMatchObject({ name: "Spaced Voice Updated" });
    expect(cleared?.voice.description).toBeUndefined();
    expect(cleared?.voice.refText).toBeUndefined();
    const exportedCleared = repo
      .exportSyncRecords()
      .voices.find((voice) => voice.id === "voice-canonical");
    expect(exportedCleared).not.toHaveProperty("description");
    expect(exportedCleared).not.toHaveProperty("refText");
    if (!exportedCleared) {
      throw new Error("Expected canonical voice export");
    }
    expect(repo.writeSyncMerge(makeRecords([exportedCleared]))).toBe(false);
  });
});
