import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SyncRecordsSchema, pronunciationEntryId } from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";

import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";

import type { SyncStoragePort } from "../src/main/core/sync-storage-port.js";

import { REMOTE_DEVICE, SYNC_FIXTURE_SEED } from "./helpers/sync-storage-fixtures.js";

describe("sync storage read aloud maturity", () => {
  const tempDirs: string[] = [];
  const openRepos: SqliteLibraryRepository[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-sync-storage-"));
    tempDirs.push(dir);
    return dir;
  };

  const openRepo = async (
    userDataDir = createTempDir(),
  ): Promise<{ repo: SqliteLibraryRepository; storage: SyncStoragePort; userDataDir: string }> => {
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
      seed: SYNC_FIXTURE_SEED,
    });
    openRepos.push(repo);
    return { repo, storage: repo, userDataDir };
  };

  afterEach(() => {
    while (openRepos.length > 0) {
      openRepos.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("does not advance the clock for ignored seed-targeted remote records", async () => {
    const { repo, storage } = await openRepo();
    const [realBook] = storage.exportSyncRecords().books;
    if (!realBook) {
      throw new Error("Expected exported real book");
    }

    storage.writeSyncMerge(
      SyncRecordsSchema.parse({
        books: [
          {
            ...realBook,
            id: "book-local-seed",
            title: "Hijacked Seed",
            updatedAt: "2099-09-01T00:00:00.000Z",
            deviceId: REMOTE_DEVICE,
          },
        ],
        collections: [
          {
            id: "col-written",
            name: "Written Collection",
            parentId: null,
            createdAt: "2099-08-01T00:00:00.000Z",
            updatedAt: "2099-08-01T00:00:00.000Z",
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
        ],
        bookCollections: [
          {
            id: "book-local-seed::col-real",
            bookId: "book-local-seed",
            collectionId: "col-real",
            createdAt: "2099-09-02T00:00:00.000Z",
            updatedAt: "2099-09-02T00:00:00.000Z",
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
        ],
        highlights: [
          {
            id: "hl-seed-ignored",
            bookId: "book-local-seed",
            color: "coral-rose",
            anchor: {
              cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
              chapterId: "chapter-1",
              pageNumber: 1,
              quote: "Early",
            },
            createdAt: "2099-09-03T00:00:00.000Z",
            updatedAt: "2099-09-03T00:00:00.000Z",
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
        ],
        notes: [],
        bookmarks: [],
      }),
    );

    const created = await repo.createCollection({ name: "After Ignored Seed Records" });
    expect(Date.parse(created.createdAt)).toBeGreaterThan(Date.parse("2099-08-01T00:00:00.000Z"));
    expect(Date.parse(created.createdAt)).toBeLessThan(Date.parse("2099-09-01T00:00:00.000Z"));
  });

  it("merges Read-Aloud Maturity records with strict-newer tombstones, equal-time live-wins, and device tie-breaking", async () => {
    const { repo, storage } = await openRepo();
    await repo.updateNarrationSettings("book-real", { speed: 1.25 });
    await repo.saveSpokenPlace("book-real", {
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "Local spoken sentence.",
      sectionIndex: 2,
    });
    await repo.createPronunciationEntry({ phrase: "Siobhan", respelling: "Shiv-awn" });
    const local = storage.exportSyncRecords();
    const localNarration = local.narrationSettings[0];
    const localSpoken = local.spokenPlaces[0];
    const localPronunciation = local.pronunciationEntries[0];
    if (!localNarration || !localSpoken || !localPronunciation) {
      throw new Error("Expected local Read-Aloud records");
    }
    const newerAt = "2099-02-01T00:00:00.000Z";

    storage.writeSyncMerge(
      SyncRecordsSchema.parse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        narrationSettings: [
          {
            ...localNarration,
            updatedAt: newerAt,
            deletedAt: newerAt,
            deviceId: REMOTE_DEVICE,
          },
        ],
        pronunciationEntries: [
          {
            ...localPronunciation,
            respelling: "SHIV-awn",
            deviceId: "zzzzzzzz",
          },
        ],
        spokenPlaces: [
          {
            ...localSpoken,
            deletedAt: localSpoken.updatedAt,
            deviceId: "zzzzzzzz",
          },
        ],
      }),
    );

    expect(await repo.getNarrationSettings("book-real")).toBeNull();
    const afterTombstone = storage.exportSyncRecords();
    expect(
      afterTombstone.narrationSettings.find((record) => record.id === "book-real"),
    ).toMatchObject({
      updatedAt: newerAt,
      deletedAt: newerAt,
      deviceId: REMOTE_DEVICE,
    });
    expect(await repo.getSpokenPlace("book-real")).toMatchObject({
      quote: "Local spoken sentence.",
    });
    expect(
      afterTombstone.pronunciationEntries.find((record) => record.id === localPronunciation.id),
    ).toMatchObject({
      respelling: "SHIV-awn",
      deviceId: "zzzzzzzz",
      updatedAt: localPronunciation.updatedAt,
    });

    storage.writeSyncMerge(
      SyncRecordsSchema.parse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        narrationSettings: [
          {
            ...localNarration,
            speed: 3.5,
            updatedAt: "2020-01-01T00:00:00.000Z",
            deviceId: "zzzzzzzz",
          },
        ],
      }),
    );
    expect(await repo.getNarrationSettings("book-real")).toBeNull();

    storage.writeSyncMerge(
      SyncRecordsSchema.parse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        narrationSettings: [
          {
            ...localNarration,
            speed: 4,
            updatedAt: newerAt,
            deletedAt: null,
            deviceId: "aaaa",
          },
        ],
      }),
    );
    await expect(repo.getNarrationSettings("book-real")).resolves.toMatchObject({ speed: 4 });
    expect(
      storage.exportSyncRecords().narrationSettings.find((record) => record.id === "book-real"),
    ).toMatchObject({
      speed: 4,
      updatedAt: newerAt,
      deletedAt: null,
      deviceId: "aaaa",
    });
  });

  it("exports, merges, and hides Read-Aloud Maturity entities with seed exclusions and preserved metadata", async () => {
    const { repo, storage, userDataDir } = await openRepo();
    await repo.updateNarrationSettings("book-real", {
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
      speed: 1.25,
    });
    await repo.updateNarrationSettings("book-local-seed", { speed: 1.5 });
    await repo.createPronunciationEntry({ phrase: "Siobhan", respelling: "Shiv-awn" });
    await repo.createPronunciationEntry({
      phrase: "Siobhan",
      respelling: "Shiv-ahn",
      bookId: "book-real",
    });
    await repo.createPronunciationEntry({
      phrase: "Kokoro",
      respelling: "ko-KO-ro",
      bookId: "book-local-seed",
    });
    await repo.saveSpokenPlace("book-real", {
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "A quiet desk.",
      sectionIndex: 2,
    });
    await repo.saveSpokenPlace("book-local-seed", {
      cfi: "epubcfi(/6/2!/4/2/1:0)",
      quote: "Seed sentence.",
      sectionIndex: 1,
    });

    const initial = storage.exportSyncRecords();
    expect(initial.narrationSettings.map((record) => record.id)).toEqual(["book-real"]);
    expect(initial.narrationSettings[0]).toMatchObject({
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
      speed: 1.25,
      expressiveness: null,
      deviceId: storage.deviceId,
    });
    expect(initial.pronunciationEntries.map((record) => record.id).sort()).toEqual(
      [pronunciationEntryId(null, "Siobhan"), pronunciationEntryId("book-real", "Siobhan")].sort(),
    );
    expect(initial.spokenPlaces.map((record) => record.id)).toEqual(["book-real"]);
    expect(initial.spokenPlaces[0]).toMatchObject({
      bookId: "book-real",
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "A quiet desk.",
      sectionIndex: 2,
      deviceId: storage.deviceId,
    });

    const remoteAt = "2099-03-01T00:00:00.000Z";
    const createdAt = "2026-12-20T00:00:00.000Z";
    const remoteMetadata = {
      createdAt,
      updatedAt: remoteAt,
      deletedAt: null,
      deviceId: REMOTE_DEVICE,
    };
    storage.writeSyncMerge(
      SyncRecordsSchema.parse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        narrationSettings: [
          {
            id: "book-missing",
            bookId: "book-missing",
            providerId: "apple-tts",
            modelId: "apple-system-voices",
            voiceId: "Samantha",
            speed: 0.75,
            expressiveness: null,
            ...remoteMetadata,
          },
          {
            id: "book-local-seed",
            bookId: "book-local-seed",
            providerId: "kokoro-tts",
            modelId: "mlx-community/Kokoro-82M-bf16",
            voiceId: "af_bella",
            speed: 2,
            expressiveness: null,
            ...remoteMetadata,
            updatedAt: "2099-09-01T00:00:00.000Z",
          },
        ],
        pronunciationEntries: [
          {
            id: pronunciationEntryId(null, "Kokoro"),
            bookId: null,
            phrase: "Kokoro",
            respelling: "Ko-ko-ro",
            ...remoteMetadata,
          },
          {
            id: pronunciationEntryId("book-missing", "Orphan"),
            bookId: "book-missing",
            phrase: "Orphan",
            respelling: "Or-fan",
            ...remoteMetadata,
          },
          {
            id: pronunciationEntryId("book-local-seed", "Seed"),
            bookId: "book-local-seed",
            phrase: "Seed",
            respelling: "Seed-oh",
            ...remoteMetadata,
            updatedAt: "2099-09-01T00:00:00.000Z",
          },
        ],
        spokenPlaces: [
          {
            id: "book-missing",
            bookId: "book-missing",
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            quote: "Orphan spoken sentence.",
            sectionIndex: 0,
            ...remoteMetadata,
          },
          {
            id: "book-local-seed",
            bookId: "book-local-seed",
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            quote: "Hijacked seed sentence.",
            sectionIndex: 4,
            ...remoteMetadata,
            updatedAt: "2099-09-01T00:00:00.000Z",
          },
        ],
      }),
    );

    const after = storage.exportSyncRecords();
    expect(after.narrationSettings.map((record) => record.id).sort()).toEqual([
      "book-missing",
      "book-real",
    ]);
    expect(after.narrationSettings.find((record) => record.id === "book-missing")).toMatchObject({
      updatedAt: remoteAt,
      deviceId: REMOTE_DEVICE,
      providerId: "apple-tts",
    });
    expect(after.pronunciationEntries.map((record) => record.id).sort()).toEqual(
      [
        pronunciationEntryId(null, "Kokoro"),
        pronunciationEntryId(null, "Siobhan"),
        pronunciationEntryId("book-real", "Siobhan"),
      ].sort(),
    );
    expect(
      after.pronunciationEntries.find(
        (record) => record.id === pronunciationEntryId(null, "Kokoro"),
      ),
    ).toMatchObject({
      respelling: "Ko-ko-ro",
      updatedAt: remoteAt,
      deviceId: REMOTE_DEVICE,
    });
    expect(after.spokenPlaces.map((record) => record.id).sort()).toEqual([
      "book-missing",
      "book-real",
    ]);

    expect(await repo.getNarrationSettings("book-missing")).toBeNull();
    expect(await repo.getSpokenPlace("book-missing")).toBeNull();
    expect(await repo.listPronunciationEntries("book-missing")).toEqual([]);

    await expect(repo.getNarrationSettings("book-real")).resolves.toMatchObject({
      speed: 1.25,
      voiceId: "af_heart",
    });
    const created = await repo.createCollection({ name: "After Read-Aloud Merge" });
    expect(Date.parse(created.createdAt)).toBeGreaterThan(Date.parse(remoteAt));
    expect(Date.parse(created.createdAt)).toBeLessThan(Date.parse("2099-09-01T00:00:00.000Z"));

    const inspect = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(
        inspect
          .prepare("SELECT speed, device_id, updated_at FROM narration_settings WHERE id = ?")
          .get("book-local-seed"),
      ).toMatchObject({ device_id: storage.deviceId });
      expect(
        inspect
          .prepare("SELECT quote, device_id FROM spoken_places WHERE id = ?")
          .get("book-local-seed"),
      ).toMatchObject({ quote: "Seed sentence.", device_id: storage.deviceId });
      expect(
        inspect
          .prepare("SELECT respelling, device_id FROM pronunciation_entries WHERE id = ?")
          .get(pronunciationEntryId("book-local-seed", "Kokoro")),
      ).toMatchObject({ respelling: "ko-KO-ro", device_id: storage.deviceId });
      expect(
        inspect
          .prepare("SELECT id FROM pronunciation_entries WHERE id = ?")
          .get(pronunciationEntryId("book-local-seed", "Seed")),
      ).toBeUndefined();
    } finally {
      inspect.close();
    }
  });
});
