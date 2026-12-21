import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  CustomVoiceSchema,
} from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomVoiceStore } from "../src/main/core/custom-voice-store.js";
import {
  importCustomVoiceArchivePaths,
  writeCustomVoiceArchive,
} from "../src/main/core/voice-transfer.js";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";
import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";
import { createTestCustomVoice } from "./helpers/voice-design-fixtures.js";

describe("Custom Voice archive import", () => {
  const tempDirs: string[] = [];
  const { openRepository, cleanup } = createSqliteRepositoryHarness("tranquility-voice-import-");

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T12:00:00.000Z"));
  });

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-voice-import-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const openStore = async () => {
    const opened = await openRepository();
    const voicesDir = join(opened.userDataDir, "voices");
    const store = new CustomVoiceStore({ voicesDir, repository: opened.repo });
    return { ...opened, voicesDir, store };
  };

  const writeArchive = async (
    dir: string,
    fileName: string,
    voice: ReturnType<typeof createTestCustomVoice>,
    wavBytes = createTestVoiceWav({ durationSec: 4 }),
  ): Promise<string> => {
    const archivePath = join(dir, fileName);
    await writeCustomVoiceArchive({
      targetPath: archivePath,
      voice,
      audio: { kind: "bytes", bytes: wavBytes },
    });
    return archivePath;
  };

  it("round-trips a free-ID archive preserving ID, timestamps, provenance, audio, and worker projection", async () => {
    const dir = createTempDir();
    const { repo, blobStore, voicesDir, store } = await openStore();
    const voice = createTestCustomVoice({
      id: "shared-voice",
      name: "Shared Voice",
      language: "de",
      source: "cloned",
      description: "A friend's cloned voice",
      refText: "Guten Abend.",
      orbPalette: "plum",
      orbSeed: 9.5,
      durationSec: 4,
      createdAt: "2026-12-15T08:00:00.000Z",
      updatedAt: "2026-12-16T09:30:00.000Z",
      createdWith: {
        providerId: CUSTOM_VOICE_BASE_PROVIDER_ID,
        modelId: CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
      },
    });
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const archivePath = await writeArchive(dir, "Shared Voice.zip", voice, wavBytes);

    const outcomes = await importCustomVoiceArchivePaths({
      archivePaths: [archivePath],
      customVoiceStore: store,
    });

    expect(outcomes).toEqual([
      {
        status: "imported",
        fileName: "Shared Voice.zip",
        voiceId: "shared-voice",
        voiceName: "Shared Voice",
      },
    ]);

    const persisted = CustomVoiceSchema.parse(voice);
    expect(store.list()).toEqual([persisted]);
    expect(store.get("shared-voice")).toEqual(persisted);
    expect(persisted.createdAt).toBe("2026-12-15T08:00:00.000Z");
    expect(persisted.updatedAt).toBe("2026-12-16T09:30:00.000Z");
    expect(persisted.createdWith).toEqual(voice.createdWith);
    expect(persisted.playbackEngine).toBe("qwen3-tts-base");
    expect(Buffer.from(store.getAudio("shared-voice"))).toEqual(Buffer.from(wavBytes));

    const audioSha = createHash("sha256").update(wavBytes).digest("hex");
    const stored = repo.getStoredCustomVoice("shared-voice");
    expect(stored?.audioSha256).toBe(audioSha);
    expect(stored?.deletedAt).toBeNull();
    expect(blobStore.hasVoice(audioSha)).toBe(true);

    const exported = repo.exportSyncRecords();
    expect(exported.voices).toContainEqual(
      expect.objectContaining({
        id: "shared-voice",
        createdAt: "2026-12-15T08:00:00.000Z",
        updatedAt: "2026-12-16T09:30:00.000Z",
        audioSha256: audioSha,
      }),
    );

    const projectedVoice = CustomVoiceSchema.parse(
      JSON.parse(readFileSync(join(voicesDir, "shared-voice", "voice.json"), "utf-8")),
    );
    expect(projectedVoice).toEqual(persisted);
    expect(readFileSync(join(voicesDir, "shared-voice", "reference.wav"))).toEqual(
      Buffer.from(wavBytes),
    );
  });

  it("skips importing an archive identical to an existing active Custom Voice", async () => {
    const dir = createTempDir();
    const { store, voicesDir } = await openStore();
    const voice = createTestCustomVoice({ id: "same-voice", name: "Same Voice" });
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const archivePath = await writeArchive(dir, "Same Voice.zip", voice, wavBytes);

    const first = await importCustomVoiceArchivePaths({
      archivePaths: [archivePath],
      customVoiceStore: store,
    });
    expect(first).toEqual([
      {
        status: "imported",
        fileName: "Same Voice.zip",
        voiceId: "same-voice",
        voiceName: "Same Voice",
      },
    ]);
    const afterFirst = store.list();

    const second = await importCustomVoiceArchivePaths({
      archivePaths: [archivePath],
      customVoiceStore: store,
    });
    expect(second).toEqual([
      {
        status: "skipped-identical",
        fileName: "Same Voice.zip",
        voiceName: "Same Voice",
      },
    ]);
    expect(store.list()).toEqual(afterFirst);
    expect(existsSync(join(voicesDir, "same-voice"))).toBe(true);
  });

  it("imports a conflicting same-ID archive as a new-ID copy with fresh timestamps without altering the existing voice", async () => {
    const dir = createTempDir();
    const { store, voicesDir } = await openStore();
    const original = createTestCustomVoice({
      id: "collision-voice",
      name: "Original Voice",
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: "2020-01-02T00:00:00.000Z",
      durationSec: 4,
    });
    const originalWav = createTestVoiceWav({ durationSec: 4 });
    const originalArchive = await writeArchive(dir, "Original Voice.zip", original, originalWav);
    await importCustomVoiceArchivePaths({
      archivePaths: [originalArchive],
      customVoiceStore: store,
    });

    const incoming = createTestCustomVoice({
      id: "collision-voice",
      name: "Incoming Voice",
      language: "de",
      source: "cloned",
      description: "Different voice",
      refText: "Andere Stimme.",
      orbPalette: "terra",
      orbSeed: 2.5,
      durationSec: 5,
      createdAt: "2021-03-04T00:00:00.000Z",
      updatedAt: "2021-03-05T00:00:00.000Z",
      createdWith: null,
    });
    const incomingWav = createTestVoiceWav({ durationSec: 5 });
    const incomingArchive = await writeArchive(dir, "Incoming Voice.zip", incoming, incomingWav);

    const outcomes = await importCustomVoiceArchivePaths({
      archivePaths: [incomingArchive],
      customVoiceStore: store,
    });
    expect(outcomes).toHaveLength(1);
    const outcome = outcomes[0];
    expect(outcome?.status).toBe("imported-copy");
    if (outcome?.status !== "imported-copy") {
      throw new Error("Expected imported-copy outcome");
    }
    expect(outcome.fileName).toBe("Incoming Voice.zip");
    expect(outcome.voiceName).toBe("Incoming Voice");
    expect(outcome.voiceId).not.toBe("collision-voice");

    const voices = store.list();
    expect(voices).toHaveLength(2);
    const persistedOriginal = voices.find((voice) => voice.id === "collision-voice");
    expect(persistedOriginal).toEqual(CustomVoiceSchema.parse(original));
    expect(Buffer.from(store.getAudio("collision-voice"))).toEqual(Buffer.from(originalWav));

    const copy = voices.find((voice) => voice.id === outcome.voiceId);
    expect(copy).toBeDefined();
    expect(copy).toMatchObject({
      id: outcome.voiceId,
      name: "Incoming Voice",
      language: "de",
      source: "cloned",
      description: "Different voice",
      refText: "Andere Stimme.",
      orbPalette: "terra",
      orbSeed: 2.5,
      durationSec: 5,
      createdWith: null,
      playbackEngine: "qwen3-tts-base",
    });
    expect(copy?.createdAt).toBe("2026-12-21T12:00:00.001Z");
    expect(copy?.updatedAt).toBe("2026-12-21T12:00:00.001Z");
    expect(Date.parse(copy?.createdAt ?? "")).toBeGreaterThan(Date.parse(original.updatedAt));
    expect(Date.parse(copy?.createdAt ?? "")).toBeGreaterThan(Date.parse(incoming.updatedAt));
    expect(copy?.createdAt).not.toBe(original.createdAt);
    expect(copy?.createdAt).not.toBe(incoming.createdAt);
    expect(Buffer.from(store.getAudio(outcome.voiceId))).toEqual(Buffer.from(incomingWav));
    expect(existsSync(join(voicesDir, outcome.voiceId, "voice.json"))).toBe(true);
  });

  it("treats a tombstoned same-ID voice as a collision and imports an identical archive as a new-ID copy", async () => {
    const dir = createTempDir();
    const { store } = await openStore();
    const voice = createTestCustomVoice({ id: "tombstoned-voice", name: "Tombstoned Voice" });
    const archivePath = await writeArchive(dir, "Tombstoned.zip", voice);

    await importCustomVoiceArchivePaths({
      archivePaths: [archivePath],
      customVoiceStore: store,
    });
    expect(store.delete("tombstoned-voice")).toBe(true);
    expect(store.list()).toEqual([]);

    const outcomes = await importCustomVoiceArchivePaths({
      archivePaths: [archivePath],
      customVoiceStore: store,
    });
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      status: "imported-copy",
      fileName: "Tombstoned.zip",
      voiceName: "Tombstoned Voice",
    });
    const copy = store.list()[0];
    expect(copy?.id).not.toBe("tombstoned-voice");
    expect(copy?.name).toBe("Tombstoned Voice");
    expect(store.get("tombstoned-voice")).toBeNull();
  });

  it("applies same-batch duplicate archives sequentially using the collision rules", async () => {
    const dir = createTempDir();
    const { store } = await openStore();
    const firstVoice = createTestCustomVoice({ id: "batch-voice", name: "Batch Voice" });
    const firstArchive = await writeArchive(dir, "first.zip", firstVoice);
    const duplicateArchive = await writeArchive(dir, "second.zip", firstVoice);
    const differentVoice = createTestCustomVoice({ id: "batch-voice", name: "Batch Variant" });
    const differentArchive = await writeArchive(dir, "third.zip", differentVoice);

    const outcomes = await importCustomVoiceArchivePaths({
      archivePaths: [firstArchive, duplicateArchive, differentArchive],
      customVoiceStore: store,
    });
    expect(outcomes).toEqual([
      {
        status: "imported",
        fileName: "first.zip",
        voiceId: "batch-voice",
        voiceName: "Batch Voice",
      },
      {
        status: "skipped-identical",
        fileName: "second.zip",
        voiceName: "Batch Voice",
      },
      expect.objectContaining({
        status: "imported-copy",
        fileName: "third.zip",
        voiceName: "Batch Variant",
      }),
    ]);
    const copyOutcome = outcomes[2];
    if (copyOutcome?.status !== "imported-copy") {
      throw new Error("Expected imported-copy outcome");
    }
    expect(copyOutcome.voiceId).not.toBe("batch-voice");
    expect(store.list().map((voice) => voice.id)).toEqual(["batch-voice", copyOutcome.voiceId]);
  });
});
