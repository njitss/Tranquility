import { createHash } from "node:crypto";
import { join } from "node:path";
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
});
