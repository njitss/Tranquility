import { createHash } from "node:crypto";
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
});
