import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CustomVoice, SyncCustomVoiceRecord, TTSSettings } from "@tranquility/shared";
import {
  CustomVoiceSchema,
  DEFAULT_APP_SETTINGS,
  LIBRARY_BACKUP_FORMAT,
  LibraryBackupManifestSchema,
  LibraryBackupRecordsSchema,
  SyncRecordsSchema,
  resolveEffectiveNarrationSettings,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { reconcileSyncedCustomVoices } from "../src/main/core/custom-voice-reconciliation.js";
import { CustomVoiceStore } from "../src/main/core/custom-voice-store.js";
import {
  exportLibraryBackup,
  stageLibraryBackupArchive,
  validateLibraryBackupArchive,
} from "../src/main/core/library-backup-archive.js";
import { LibraryBackupRestoreService } from "../src/main/core/library-backup-restore.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";
import { makeArchiveVoice, sha256 } from "./helpers/library-backup-restore-fixtures.js";
import {
  type RawZipEntry,
  buildRawZip,
  entriesWithManifest,
  entriesWithRecords,
  makeParts,
  makeRecords,
} from "./helpers/library-backup-validation-fixtures.js";
import { createTestProviders } from "./helpers/provider-fixtures.js";
import { createTestWorkerHealth } from "./helpers/voice-design-fixtures.js";
import { readZipEntries } from "./helpers/zip-test-helper.js";

const toCustomVoice = (record: SyncCustomVoiceRecord): CustomVoice =>
  CustomVoiceSchema.parse({
    id: record.id,
    name: record.name,
    language: record.language,
    source: record.source,
    ...(record.description !== undefined ? { description: record.description } : {}),
    ...(record.refText !== undefined ? { refText: record.refText } : {}),
    orbPalette: record.orbPalette,
    orbSeed: record.orbSeed,
    durationSec: record.durationSec,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    createdWith: record.createdWith,
    playbackEngine: record.playbackEngine,
  });

const emptySeed = {
  books: [],
  collections: [],
  highlights: [],
  notes: [],
  bookmarks: [],
};

const expectBytesEqual = (actual: Uint8Array, expected: Uint8Array): void => {
  expect(Buffer.from(actual).equals(Buffer.from(expected))).toBe(true);
};

describe("Library backup Custom Voices", () => {
  const tempDirs: string[] = [];
  const repos: SqliteLibraryRepository[] = [];

  const createTempDir = (prefix = "tranquility-backup-voices-"): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (repos.length > 0) {
      repos.pop()?.close();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const openRepo = async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: emptySeed,
    });
    repos.push(repo);
    return { userDataDir, blobStore, repo };
  };

  const insertVoice = (
    repo: SqliteLibraryRepository,
    record: SyncCustomVoiceRecord,
    wavBytes: Uint8Array,
  ): void => {
    repo.insertCustomVoiceRecord(toCustomVoice(record), wavBytes);
  };

  const requireVoice = (
    voices: readonly SyncCustomVoiceRecord[],
    id: string,
  ): SyncCustomVoiceRecord => {
    const voice = voices.find((candidate) => candidate.id === id);
    if (!voice) {
      throw new Error(`Missing Custom Voice ${id}`);
    }
    return voice;
  };

  const exportRepo = async (
    repo: SqliteLibraryRepository,
    root: string,
    fileName = "backup.zip",
  ): Promise<string> => {
    const archivePath = join(root, fileName);
    await expect(
      exportLibraryBackup({
        source: repo,
        documentsDir: join(root, "Documents"),
        appVersion: "0.1.0",
        now: () => new Date("2026-12-20T10:00:00.000Z"),
        pickSavePath: async () => archivePath,
      }),
    ).resolves.toEqual({ status: "exported" });
    return archivePath;
  };

  const writeRawArchive = (dir: string, name: string, entries: readonly RawZipEntry[]) => {
    const path = join(dir, name);
    writeFileSync(path, buildRawZip(entries));
    return path;
  };

  it("exports active Custom Voice records and deduplicated audio blobs in a format-6 archive", async () => {
    const { repo } = await openRepo();
    const sharedWav = createTestVoiceWav({ durationSec: 4, noise: true });
    const retiredWav = createTestVoiceWav({ durationSec: 3 });
    const sharedSha = sha256(sharedWav);

    insertVoice(
      repo,
      makeArchiveVoice("voice-designed", sharedSha, {
        createdAt: "2026-12-17T10:00:00.000Z",
        updatedAt: "2026-12-18T10:00:00.000Z",
      }),
      sharedWav,
    );
    insertVoice(
      repo,
      makeArchiveVoice("voice-cloned", sharedSha, {
        name: "Cloned Shared Audio",
        source: "cloned",
        description: "Same audio",
        refText: "Good morning.",
        orbPalette: "plum",
        orbSeed: 5.5,
        createdWith: null,
        createdAt: "2026-12-17T11:00:00.000Z",
        updatedAt: "2026-12-18T11:00:00.000Z",
      }),
      sharedWav,
    );
    insertVoice(repo, makeArchiveVoice("voice-retired", sha256(retiredWav)), retiredWav);
    expect(repo.deleteCustomVoiceRecord("voice-retired")).toBe(true);
    const sourceRecords = repo.exportSyncRecords();

    const root = createTempDir();
    const archivePath = await exportRepo(repo, root);
    const entries = await readZipEntries(readFileSync(archivePath));
    expect(entries.map(({ name }) => name)).toEqual([
      "manifest.json",
      "records.json",
      `blobs/voices/${sharedSha}.wav`,
    ]);
    const manifestEntry = entries[0];
    const recordsEntry = entries[1];
    const voiceEntry = entries[2];
    if (!manifestEntry || !recordsEntry || !voiceEntry) {
      throw new Error("Expected archive entries");
    }
    const manifest = LibraryBackupManifestSchema.parse(
      JSON.parse(manifestEntry.data.toString("utf8")),
    );
    expect(manifest).toMatchObject({
      format: LIBRARY_BACKUP_FORMAT,
      formatVersion: 6,
      createdAt: "2026-12-20T10:00:00.000Z",
      appVersion: "0.1.0",
    });
    expect(manifest.blobs).toEqual([
      {
        kind: "voice",
        path: `blobs/voices/${sharedSha}.wav`,
        sha256: sharedSha,
        bytes: sharedWav.byteLength,
      },
    ]);
    expectBytesEqual(voiceEntry.data, sharedWav);

    const records = LibraryBackupRecordsSchema.parse(
      JSON.parse(recordsEntry.data.toString("utf8")),
    );
    expect(records).toEqual(sourceRecords);
    expect(records.voices.map((voice) => voice.id)).toEqual([
      "voice-cloned",
      "voice-designed",
      "voice-retired",
    ]);
    expect(requireVoice(records.voices, "voice-retired").deletedAt).not.toBeNull();
    expect(requireVoice(records.voices, "voice-designed")).toMatchObject({
      source: "designed",
      createdWith: {
        providerId: "qwen3-tts-voice-design",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      },
      playbackEngine: "qwen3-tts-base",
      audioSha256: sharedSha,
    });
    expect(requireVoice(records.voices, "voice-cloned")).toMatchObject({
      source: "cloned",
      createdWith: null,
      audioSha256: sharedSha,
    });

    const validated = await validateLibraryBackupArchive(archivePath);
    if (validated.status !== "valid") {
      throw new Error(`Expected valid archive: ${JSON.stringify(validated)}`);
    }
    expect(validated.manifest.formatVersion).toBe(6);
    expect(validated.records).toEqual(records);

    const stagingDir = join(root, "staging");
    mkdirSync(stagingDir);
    const staged = await stageLibraryBackupArchive(archivePath, { stagingDir });
    expect(staged.status).toBe("valid");
    if (staged.status !== "valid") {
      throw new Error("Expected staged archive");
    }
    expect(staged.stagedBlobs).toEqual([
      {
        kind: "voice",
        sha256: sharedSha,
        bytes: sharedWav.byteLength,
        path: join(stagingDir, "blobs", "voices", `${sharedSha}.wav`),
      },
    ]);
    const [stagedVoice] = staged.stagedBlobs;
    if (!stagedVoice) {
      throw new Error("Expected staged voice blob");
    }
    expectBytesEqual(readFileSync(stagedVoice.path), sharedWav);
  });

  it("aborts export with pending-blobs when an active Custom Voice audio blob is missing", async () => {
    const { repo, blobStore } = await openRepo();
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const audioSha = sha256(wavBytes);
    insertVoice(repo, makeArchiveVoice("voice-missing-audio", audioSha), wavBytes);
    rmSync(blobStore.getVoicePath(audioSha));

    const root = createTempDir();
    const targetPath = join(root, "missing-voice.zip");
    const result = await exportLibraryBackup({
      source: repo,
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async () => targetPath,
    });

    expect(result).toMatchObject({ status: "error", reason: "pending-blobs" });
    if (result.status !== "error") {
      throw new Error("Expected pending error");
    }
    expect(result.message).toMatch(/book or voice files are still downloading/i);
    expect(existsSync(targetPath)).toBe(false);
    expect(readdirSync(root)).toEqual([]);
  });

  it("validates voice blob manifest entries and rejects missing, unreferenced, malformed, and traversal voice data", async () => {
    const dir = createTempDir();
    const voiceWav = Buffer.from(createTestVoiceWav({ durationSec: 4 }));
    const voiceSha = sha256(voiceWav);
    const activeVoice = makeArchiveVoice("voice-archive", voiceSha);
    const parts = makeParts({ records: makeRecords({ voices: [activeVoice] }) });
    const manifestWithVoice = {
      ...parts.manifest,
      blobs: [
        ...parts.manifest.blobs,
        {
          kind: "voice",
          path: `blobs/voices/${voiceSha}.wav`,
          sha256: voiceSha,
          bytes: voiceWav.length,
        },
      ],
    };
    const validPath = writeRawArchive(dir, "valid-voice.zip", [
      {
        name: "manifest.json",
        data: Buffer.from(JSON.stringify(manifestWithVoice)),
      },
      ...parts.entries.slice(1),
      { name: `blobs/voices/${voiceSha}.wav`, data: voiceWav },
    ]);
    const valid = await validateLibraryBackupArchive(validPath);
    expect(valid.status).toBe("valid");
    if (valid.status !== "valid") {
      throw new Error("Expected valid archive");
    }
    expect(valid.records.voices).toEqual([activeVoice]);

    const missingBlobPath = writeRawArchive(
      dir,
      "missing-voice-blob.zip",
      entriesWithManifest(parts, manifestWithVoice),
    );
    await expect(validateLibraryBackupArchive(missingBlobPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "missing-blob",
    });

    const unreferencedVoice = makeArchiveVoice("voice-retired", voiceSha, {
      updatedAt: "2026-12-19T10:00:00.000Z",
      deletedAt: "2026-12-19T10:00:00.000Z",
    });
    const tombstoneParts = makeParts({
      records: makeRecords({ voices: [activeVoice, unreferencedVoice] }),
    });
    const tombstoneManifest = {
      ...tombstoneParts.manifest,
      blobs: [
        ...tombstoneParts.manifest.blobs,
        {
          kind: "epub",
          path: `blobs/voices/${voiceSha}.wav`,
          sha256: voiceSha,
          bytes: voiceWav.length,
        },
      ],
    };
    const wrongKindPath = writeRawArchive(
      dir,
      "wrong-kind.zip",
      entriesWithManifest(tombstoneParts, tombstoneManifest),
    );
    await expect(validateLibraryBackupArchive(wrongKindPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-manifest",
    });

    const unreferencedWav = Buffer.from(createTestVoiceWav({ durationSec: 3 }));
    const unreferencedSha = sha256(unreferencedWav);
    const extraVoiceManifest = {
      ...parts.manifest,
      blobs: [
        ...manifestWithVoice.blobs,
        {
          kind: "voice",
          path: `blobs/voices/${unreferencedSha}.wav`,
          sha256: unreferencedSha,
          bytes: unreferencedWav.length,
        },
      ],
    };
    const extraVoicePath = writeRawArchive(dir, "extra-voice.zip", [
      { name: "manifest.json", data: Buffer.from(JSON.stringify(extraVoiceManifest)) },
      ...parts.entries.slice(1),
      { name: `blobs/voices/${voiceSha}.wav`, data: voiceWav },
      { name: `blobs/voices/${unreferencedSha}.wav`, data: unreferencedWav },
    ]);
    await expect(validateLibraryBackupArchive(extraVoicePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "extra-blob",
    });

    const malformedRecordsBytes = Buffer.from(
      JSON.stringify({
        ...parts.records,
        voices: [
          {
            ...activeVoice,
            createdWith: { providerId: "qwen3-tts-voice-design" },
          },
        ],
      }),
      "utf8",
    );
    const malformedPath = writeRawArchive(
      dir,
      "malformed-voice.zip",
      entriesWithRecords(parts, malformedRecordsBytes),
    );
    await expect(validateLibraryBackupArchive(malformedPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-records",
    });

    const traversalPath = writeRawArchive(
      dir,
      "traversal-voice.zip",
      entriesWithManifest(parts, manifestWithVoice, [{ name: "../evil.wav", data: voiceWav }]),
    );
    await expect(validateLibraryBackupArchive(traversalPath)).resolves.toMatchObject({
      status: "invalid",
    });
    const unexpectedVoicePath = writeRawArchive(
      dir,
      "unexpected-voice.zip",
      entriesWithManifest(parts, manifestWithVoice, [
        { name: "blobs/voices/not-a-sha.wav", data: voiceWav },
      ]),
    );
    await expect(validateLibraryBackupArchive(unexpectedVoicePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "unexpected-entry",
    });
  });

  it("restores voices with audio, provenance, fresh stamps, projections, and shared-hash-aware blob cleanup", async () => {
    const source = await openRepo();
    const sharedWav = createTestVoiceWav({ durationSec: 4, noise: true });
    const sharedSha = sha256(sharedWav);
    const sourceDesigned = makeArchiveVoice("voice-restored-designed", sharedSha, {
      name: "Restored Designed",
      description: "Calm narrator",
      refText: "Good evening.",
      orbPalette: "plum",
      orbSeed: 7.5,
      createdAt: "2026-12-15T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    });
    const sourceCloned = makeArchiveVoice("voice-restored-cloned", sharedSha, {
      name: "Restored Cloned",
      source: "cloned",
      description: "Cloned voice",
      refText: "Good morning.",
      orbPalette: "slate",
      orbSeed: 3.25,
      createdWith: {
        providerId: "qwen3-tts-base",
        modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
      },
      createdAt: "2026-12-15T11:00:00.000Z",
      updatedAt: "2026-12-16T11:00:00.000Z",
    });
    insertVoice(source.repo, sourceDesigned, sharedWav);
    insertVoice(source.repo, sourceCloned, sharedWav);
    const retiredWav = createTestVoiceWav({ durationSec: 5, noise: true });
    insertVoice(source.repo, makeArchiveVoice("voice-retired", sha256(retiredWav)), retiredWav);
    expect(source.repo.deleteCustomVoiceRecord("voice-retired")).toBe(true);
    const sourceRecords = source.repo.exportSyncRecords();
    const archiveRoot = createTempDir();
    const archivePath = await exportRepo(source.repo, archiveRoot);

    const target = await openRepo();
    const voicesDir = join(target.userDataDir, "voices");
    const voiceStore = new CustomVoiceStore({ voicesDir, repository: target.repo });
    const oldWav = createTestVoiceWav({ durationSec: 3.5, noise: true });
    const oldSha = sha256(oldWav);
    const oldLocal = voiceStore.create({
      name: "Old Local Voice",
      language: "en",
      source: "cloned",
      wavBytes: oldWav,
    });
    const sharedLocal = voiceStore.create({
      name: "Shared Hash Local Voice",
      language: "en",
      source: "cloned",
      wavBytes: sharedWav,
    });
    const beforeLocalVoices = target.repo.exportSyncRecords().voices;
    const oldLocalBefore = requireVoice(beforeLocalVoices, oldLocal.id);
    expect(target.blobStore.hasVoice(oldSha)).toBe(true);
    expect(target.blobStore.hasVoice(sharedSha)).toBe(true);
    expect(existsSync(join(voicesDir, oldLocal.id, "voice.json"))).toBe(true);

    const service = new LibraryBackupRestoreService({
      storage: target.repo,
      userDataDir: target.userDataDir,
      pickArchivePath: async () => archivePath,
      closeReadingRoomWindows: vi.fn(),
      onLibraryChanged: vi.fn(),
      reconcileCustomVoices: () => voiceStore.reconcileProjections(),
    });
    const prepared = await service.prepareLibraryRestore();
    expect(prepared.status).toBe("ready");
    if (prepared.status !== "ready") {
      throw new Error("Expected ready restore");
    }
    await expect(service.confirmLibraryRestore(prepared.restoreToken)).resolves.toEqual({
      status: "restored",
    });

    const restoredRecords = target.repo.exportSyncRecords();
    const designed = requireVoice(restoredRecords.voices, "voice-restored-designed");
    const cloned = requireVoice(restoredRecords.voices, "voice-restored-cloned");
    expect(designed).toMatchObject({
      name: "Restored Designed",
      language: "en",
      source: "designed",
      description: "Calm narrator",
      refText: "Good evening.",
      orbPalette: "plum",
      orbSeed: 7.5,
      durationSec: 4,
      createdAt: "2026-12-15T10:00:00.000Z",
      createdWith: {
        providerId: "qwen3-tts-voice-design",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      },
      playbackEngine: "qwen3-tts-base",
      audioSha256: sharedSha,
      deletedAt: null,
      deviceId: target.repo.deviceId,
    });
    expect(cloned).toMatchObject({
      name: "Restored Cloned",
      source: "cloned",
      createdWith: {
        providerId: "qwen3-tts-base",
        modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
      },
      playbackEngine: "qwen3-tts-base",
      audioSha256: sharedSha,
      deletedAt: null,
      deviceId: target.repo.deviceId,
    });
    expect(designed.updatedAt).not.toBe(sourceDesigned.updatedAt);
    expect(Date.parse(designed.updatedAt)).toBeGreaterThan(Date.parse(oldLocalBefore.updatedAt));

    expect(
      voiceStore
        .list()
        .map((voice) => voice.id)
        .sort(),
    ).toEqual(["voice-restored-cloned", "voice-restored-designed"]);
    for (const voiceId of ["voice-restored-designed", "voice-restored-cloned"]) {
      const projectionDir = join(voicesDir, voiceId);
      const projected = JSON.parse(readFileSync(join(projectionDir, "voice.json"), "utf8"));
      expect(projected).toEqual(voiceStore.get(voiceId));
      expectBytesEqual(readFileSync(join(projectionDir, "reference.wav")), sharedWav);
      expectBytesEqual(voiceStore.getAudio(voiceId), sharedWav);
    }

    const retiredRestored = requireVoice(restoredRecords.voices, "voice-retired");
    expect(retiredRestored.deletedAt).not.toBeNull();
    expect(retiredRestored.deletedAt).toBe(retiredRestored.updatedAt);
    expect(retiredRestored.deviceId).toBe(target.repo.deviceId);
    expect(new Set(restoredRecords.voices.map((voice) => voice.updatedAt)).size).toBe(
      restoredRecords.voices.length,
    );
    expect(existsSync(join(voicesDir, "voice-retired"))).toBe(false);

    for (const localId of [oldLocal.id, sharedLocal.id]) {
      const tombstoned = requireVoice(restoredRecords.voices, localId);
      expect(tombstoned.deletedAt).not.toBeNull();
      expect(tombstoned.deletedAt).toBe(tombstoned.updatedAt);
      expect(tombstoned.deviceId).toBe(target.repo.deviceId);
      expect(existsSync(join(voicesDir, localId))).toBe(false);
    }
    expect(target.blobStore.hasVoice(oldSha)).toBe(false);
    expect(target.blobStore.hasVoice(sharedSha)).toBe(true);
    expect(restoredRecords.voices.map((voice) => voice.id).sort()).toEqual(
      [...sourceRecords.voices.map((voice) => voice.id), oldLocal.id, sharedLocal.id].sort(),
    );
  });

  it("restores legacy format-5 backups while preserving local Custom Voices and rejecting newer formats", async () => {
    const target = await openRepo();
    const voicesDir = join(target.userDataDir, "voices");
    const voiceStore = new CustomVoiceStore({ voicesDir, repository: target.repo });
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const audioSha = sha256(wavBytes);
    const localVoice = voiceStore.create({
      name: "Surviving Voice",
      language: "en",
      source: "designed",
      description: "Warm voice",
      refText: "Good evening.",
      wavBytes,
    });
    const before = target.repo.exportSyncRecords().voices;
    expect(before).toHaveLength(1);

    const parts = makeParts();
    const { voices: _voices, ...v5Records } = parts.records;
    void _voices;
    const v5Bytes = Buffer.from(JSON.stringify(v5Records), "utf8");
    const v5Manifest = {
      ...parts.manifest,
      formatVersion: 5,
      records: {
        path: "records.json",
        bytes: v5Bytes.length,
        sha256: sha256(v5Bytes),
      },
    };
    const archiveRoot = createTempDir();
    const v5Archive = writeRawArchive(archiveRoot, "v5.zip", [
      { name: "manifest.json", data: Buffer.from(JSON.stringify(v5Manifest)) },
      { name: "records.json", data: v5Bytes },
      ...parts.entries.slice(2),
    ]);
    const validated = await validateLibraryBackupArchive(v5Archive);
    expect(validated.status).toBe("valid");
    if (validated.status !== "valid") {
      throw new Error("Expected valid v5 archive");
    }
    expect(validated.records.voices).toEqual([]);

    const service = new LibraryBackupRestoreService({
      storage: target.repo,
      userDataDir: target.userDataDir,
      pickArchivePath: async () => v5Archive,
      closeReadingRoomWindows: vi.fn(),
      onLibraryChanged: vi.fn(),
      reconcileCustomVoices: () => voiceStore.reconcileProjections(),
    });
    const prepared = await service.prepareLibraryRestore();
    if (prepared.status !== "ready") {
      throw new Error("Expected ready v5 restore");
    }
    await expect(service.confirmLibraryRestore(prepared.restoreToken)).resolves.toEqual({
      status: "restored",
    });
    expect(target.repo.exportSyncRecords().voices).toEqual(before);
    expect(voiceStore.list()).toEqual([localVoice]);
    expect(target.blobStore.hasVoice(audioSha)).toBe(true);
    expect(JSON.parse(readFileSync(join(voicesDir, localVoice.id, "voice.json"), "utf8"))).toEqual(
      localVoice,
    );
    expect(readFileSync(join(voicesDir, localVoice.id, "reference.wav"))).toEqual(
      Buffer.from(wavBytes),
    );

    const newerManifest = {
      ...parts.manifest,
      formatVersion: 7,
      futureField: true,
    };
    const newerArchive = writeRawArchive(
      archiveRoot,
      "newer.zip",
      entriesWithManifest(parts, newerManifest),
    );
    const newerService = new LibraryBackupRestoreService({
      storage: target.repo,
      userDataDir: target.userDataDir,
      pickArchivePath: async () => newerArchive,
      closeReadingRoomWindows: vi.fn(),
      onLibraryChanged: vi.fn(),
    });
    await expect(newerService.prepareLibraryRestore()).resolves.toMatchObject({
      status: "error",
      reason: "newer-format",
    });
    expect(target.repo.exportSyncRecords().voices).toEqual(before);
  });

  it("rejects a malformed voice archive without changing the existing Library", async () => {
    const target = await openRepo();
    const voicesDir = join(target.userDataDir, "voices");
    const voiceStore = new CustomVoiceStore({ voicesDir, repository: target.repo });
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const localVoice = voiceStore.create({
      name: "Untouched Voice",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    const beforeRecords = target.repo.exportSyncRecords();
    const beforeProjection = readFileSync(join(voicesDir, localVoice.id, "voice.json"), "utf8");

    const archiveRoot = createTempDir();
    const parts = makeParts();
    const malformedBytes = Buffer.from(
      JSON.stringify({
        ...parts.records,
        voices: [
          {
            ...makeArchiveVoice("voice-malformed", sha256(wavBytes)),
            playbackEngine: "unsupported-engine",
          },
        ],
      }),
      "utf8",
    );
    const archivePath = writeRawArchive(
      archiveRoot,
      "malformed.zip",
      entriesWithRecords(parts, malformedBytes),
    );
    const service = new LibraryBackupRestoreService({
      storage: target.repo,
      userDataDir: target.userDataDir,
      pickArchivePath: async () => archivePath,
      closeReadingRoomWindows: vi.fn(),
      onLibraryChanged: vi.fn(),
      reconcileCustomVoices: () => voiceStore.reconcileProjections(),
    });

    await expect(service.prepareLibraryRestore()).resolves.toMatchObject({
      status: "error",
      reason: "invalid",
    });
    expect(SyncRecordsSchema.parse(target.repo.exportSyncRecords())).toEqual(beforeRecords);
    expect(voiceStore.list()).toEqual([localVoice]);
    expect(readFileSync(join(voicesDir, localVoice.id, "voice.json"), "utf8")).toBe(
      beforeProjection,
    );
    expect(existsSync(join(voicesDir, "voice-malformed"))).toBe(false);

    const missingBlobParts = makeParts({
      records: makeRecords({
        voices: [makeArchiveVoice("voice-missing-blob", sha256(wavBytes))],
      }),
    });
    const missingBlobPath = writeRawArchive(
      archiveRoot,
      "missing-voice-blob.zip",
      missingBlobParts.entries,
    );
    const missingService = new LibraryBackupRestoreService({
      storage: target.repo,
      userDataDir: target.userDataDir,
      pickArchivePath: async () => missingBlobPath,
      closeReadingRoomWindows: vi.fn(),
      onLibraryChanged: vi.fn(),
      reconcileCustomVoices: () => voiceStore.reconcileProjections(),
    });
    await expect(missingService.prepareLibraryRestore()).resolves.toMatchObject({
      status: "error",
      reason: "invalid",
    });
    expect(SyncRecordsSchema.parse(target.repo.exportSyncRecords())).toEqual(beforeRecords);
    expect(voiceStore.list()).toEqual([localVoice]);
    expect(readFileSync(join(voicesDir, localVoice.id, "voice.json"), "utf8")).toBe(
      beforeProjection,
    );
    expect(target.blobStore.hasVoice(sha256(wavBytes))).toBe(true);
  });

  it("applies active Read-Aloud fallback and keeps Narration Settings unavailable when a format-6 restore tombstones the active Custom Voice", async () => {
    const scenarios: Array<{
      readonly label: string;
      readonly makeCurrentTts: (voiceId: string) => TTSSettings;
      readonly mockMode: boolean;
      readonly expectedTts: Partial<TTSSettings>;
    }> = [
      {
        label: "kokoro",
        makeCurrentTts: (voiceId) => ({
          ...DEFAULT_APP_SETTINGS.tts,
          providerId: "qwen3-tts-base",
          modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
          voiceId,
        }),
        mockMode: false,
        expectedTts: {
          providerId: "kokoro-tts",
          modelId: "mlx-community/Kokoro-82M-bf16",
          voiceId: "af_heart",
        },
      },
      {
        label: "mock",
        makeCurrentTts: (voiceId) => ({
          ...DEFAULT_APP_SETTINGS.tts,
          providerId: "mock-tts",
          modelId: "mock-tts-qwen-warm",
          voiceId,
        }),
        mockMode: true,
        expectedTts: {
          providerId: "mock-tts",
          modelId: "mock-tts-qwen-warm",
          voiceId: "alba-en",
        },
      },
    ];

    for (const scenario of scenarios) {
      const target = await openRepo();
      const voicesDir = join(target.userDataDir, "voices");
      const voiceStore = new CustomVoiceStore({ voicesDir, repository: target.repo });
      const wavBytes = createTestVoiceWav({ durationSec: 4 });
      const localVoice = voiceStore.create({
        name: `${scenario.label} Active Voice`,
        language: "en",
        source: "designed",
        wavBytes,
      });
      const audioSha = sha256(wavBytes);
      const existingNarrationSettings = {
        id: "book-real",
        bookId: "book-real",
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: localVoice.id,
        speed: 1.25,
        expressiveness: null,
        createdAt: "2026-12-15T10:00:00.000Z",
        updatedAt: "2026-12-18T10:00:00.000Z",
        deletedAt: null,
        deviceId: "archive-device",
      };
      const parts = makeParts({
        records: makeRecords({
          narrationSettings: [existingNarrationSettings],
          voices: [],
        }),
      });
      const archiveRoot = createTempDir();
      const archivePath = writeRawArchive(
        archiveRoot,
        `format6-no-voices-${scenario.label}.zip`,
        parts.entries,
      );
      let currentTts = scenario.makeCurrentTts(localVoice.id);
      const workerHealth = createTestWorkerHealth({ mock_mode: scenario.mockMode });
      const providers = createTestProviders();
      const service = new LibraryBackupRestoreService({
        storage: target.repo,
        userDataDir: target.userDataDir,
        pickArchivePath: async () => archivePath,
        closeReadingRoomWindows: vi.fn(),
        onLibraryChanged: vi.fn(),
        reconcileCustomVoices: async () => {
          await reconcileSyncedCustomVoices({
            customVoiceStore: voiceStore,
            getCurrentTts: () => currentTts,
            getRuntimeState: () => ({ workerHealth, providers }),
            updateSettings: async (patch) => {
              if (patch.tts) {
                currentTts = patch.tts;
              }
            },
          });
        },
      });
      const prepared = await service.prepareLibraryRestore();
      expect(prepared.status).toBe("ready");
      if (prepared.status !== "ready") {
        throw new Error(`Expected ready restore for ${scenario.label}`);
      }
      await expect(service.confirmLibraryRestore(prepared.restoreToken)).resolves.toEqual({
        status: "restored",
      });

      expect(currentTts).toMatchObject(scenario.expectedTts);
      const restoredRecords = target.repo.exportSyncRecords();
      const tombstoned = requireVoice(restoredRecords.voices, localVoice.id);
      expect(tombstoned.deletedAt).not.toBeNull();
      expect(existsSync(join(voicesDir, localVoice.id))).toBe(false);
      expect(target.blobStore.hasVoice(audioSha)).toBe(false);

      const narration = restoredRecords.narrationSettings.find((row) => row.id === "book-real");
      expect(narration).toMatchObject({
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: localVoice.id,
        speed: 1.25,
        deletedAt: null,
      });
      const resolved = resolveEffectiveNarrationSettings({
        override: narration ?? null,
        global: currentTts,
        providers: providers.tts,
      });
      expect(resolved).toMatchObject({
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: "alba-en",
        speed: 1.25,
        fallback: {
          kind: "voice",
          requested: localVoice.id,
          resolved: "alba-en",
        },
      });
    }
  });

  it("rejects invalid Custom Voice WAV audio in format-6 backups without changing the Library", async () => {
    const target = await openRepo();
    const voicesDir = join(target.userDataDir, "voices");
    const voiceStore = new CustomVoiceStore({ voicesDir, repository: target.repo });
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const localVoice = voiceStore.create({
      name: "Untouched Voice",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    const beforeRecords = target.repo.exportSyncRecords();
    const beforeProjection = readFileSync(join(voicesDir, localVoice.id, "voice.json"), "utf8");
    const archiveRoot = createTempDir();

    const invalidVoiceWavs: Array<{ name: string; bytes: Buffer }> = [
      { name: "not-wav", bytes: Buffer.from("not-a-wav-file") },
      {
        name: "wrong-rate",
        bytes: Buffer.from(createTestVoiceWav({ sampleRate: 16000, durationSec: 4 })),
      },
      {
        name: "wrong-bits",
        bytes: Buffer.from(createTestVoiceWav({ bitsPerSample: 8, durationSec: 4 })),
      },
      {
        name: "too-short",
        bytes: Buffer.from(createTestVoiceWav({ durationSec: 2 })),
      },
    ];

    const writeVoiceArchive = (name: string, voiceBytes: Buffer): string => {
      const voiceSha = sha256(voiceBytes);
      const parts = makeParts({
        records: makeRecords({
          voices: [makeArchiveVoice(`voice-${name}`, voiceSha)],
        }),
      });
      const manifest = {
        ...parts.manifest,
        blobs: [
          ...parts.manifest.blobs,
          {
            kind: "voice",
            path: `blobs/voices/${voiceSha}.wav`,
            sha256: voiceSha,
            bytes: voiceBytes.length,
          },
        ],
      };
      return writeRawArchive(archiveRoot, `${name}.zip`, [
        { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest)) },
        ...parts.entries.slice(1),
        { name: `blobs/voices/${voiceSha}.wav`, data: voiceBytes },
      ]);
    };

    let firstInvalidArchive = "";
    for (const invalid of invalidVoiceWavs) {
      const archivePath = writeVoiceArchive(invalid.name, invalid.bytes);
      if (!firstInvalidArchive) {
        firstInvalidArchive = archivePath;
      }
      await expect(validateLibraryBackupArchive(archivePath)).resolves.toMatchObject({
        status: "invalid",
        reason: "invalid-voice-audio",
      });
    }

    const service = new LibraryBackupRestoreService({
      storage: target.repo,
      userDataDir: target.userDataDir,
      pickArchivePath: async () => firstInvalidArchive,
      closeReadingRoomWindows: vi.fn(),
      onLibraryChanged: vi.fn(),
      reconcileCustomVoices: () => voiceStore.reconcileProjections(),
    });
    await expect(service.prepareLibraryRestore()).resolves.toMatchObject({
      status: "error",
      reason: "invalid",
    });
    expect(SyncRecordsSchema.parse(target.repo.exportSyncRecords())).toEqual(beforeRecords);
    expect(voiceStore.list()).toEqual([localVoice]);
    expect(readFileSync(join(voicesDir, localVoice.id, "voice.json"), "utf8")).toBe(
      beforeProjection,
    );
    expect(existsSync(join(voicesDir, "voice-not-wav"))).toBe(false);
    expect(target.blobStore.hasVoice(sha256(invalidVoiceWavs[0]?.bytes ?? Buffer.alloc(0)))).toBe(
      false,
    );
  });
});
