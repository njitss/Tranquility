import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LibraryBackupRecords, LibrarySeedData } from "@tranquility/shared";
import { pronunciationEntryId } from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import {
  REMOTE_DEVICE,
  emptyRecords,
  makeArchiveBook,
  makeArchiveCollection,
  makeBook,
} from "./helpers/library-backup-restore-fixtures.js";

describe("library backup restore read aloud", () => {
  const tempDirs: string[] = [];
  const repos: SqliteLibraryRepository[] = [];

  const createTempDir = (prefix = "tranquility-restore-repo-"): string => {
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

  const seedLibraryData = (): LibrarySeedData => ({
    books: [
      makeBook("book-seed", {
        title: "Starter Seed",
        epubSha256: null,
        coverSha256: null,
        coverExt: null,
      }),
      makeBook("book-local-absent", { title: "Local Absent" }),
      makeBook("book-local-replaced", { title: "Old Local Title" }),
      makeBook("book-local-tombstone", { title: "Local Tombstone" }),
    ],
    collections: [
      {
        id: "col-local-absent",
        name: "Local Absent Collection",
        parentId: null,
        createdAt: "2026-11-10T10:00:00.000Z",
      },
      {
        id: "col-local-tombstone",
        name: "Local Tombstone Collection",
        parentId: null,
        createdAt: "2026-11-11T10:00:00.000Z",
      },
    ],
    highlights: [
      {
        id: "hl-local-absent",
        type: "highlight",
        bookId: "book-local-absent",
        color: "botanical-sage",
        anchor: {
          cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
          chapterId: "chapter-1",
          pageNumber: 1,
          quote: "Early light",
        },
        createdAt: "2026-12-09T19:10:00.000Z",
        updatedAt: "2026-12-09T19:10:00.000Z",
      },
      {
        id: "hl-local-only-seed",
        type: "highlight",
        bookId: "book-seed",
        color: "botanical-sage",
        anchor: {
          cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
          chapterId: "chapter-1",
          pageNumber: 1,
          quote: "Seed passage",
        },
        createdAt: "2026-12-09T19:10:00.000Z",
        updatedAt: "2026-12-09T19:10:00.000Z",
      },
    ],
    notes: [],
    bookmarks: [],
  });

  const openSeededRepo = async (
    seed = seedLibraryData(),
  ): Promise<{
    userDataDir: string;
    blobStore: BookBlobStore;
    repo: SqliteLibraryRepository;
  }> => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore, seed });
    repos.push(repo);
    if (seed.books.some((book) => book.id === "book-local-tombstone")) {
      await repo.removeBook("book-local-tombstone");
    }
    if (seed.collections.some((collection) => collection.id === "col-local-tombstone")) {
      await repo.deleteCollection("col-local-tombstone");
    }
    return { userDataDir, blobStore, repo };
  };

  const withRawDb = <T>(userDataDir: string, fn: (db: Database.Database) => T): T => {
    const db = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      return fn(db);
    } finally {
      db.close();
    }
  };

  const readRawRows = (userDataDir: string) => ({
    book: (id: string) =>
      withRawDb(userDataDir, (db) => db.prepare("SELECT * FROM books WHERE id = ?").get(id)) as
        | Record<string, unknown>
        | undefined,
    collection: (id: string) =>
      withRawDb(userDataDir, (db) =>
        db.prepare("SELECT * FROM collections WHERE id = ?").get(id),
      ) as Record<string, unknown> | undefined,
    highlight: (id: string) =>
      withRawDb(userDataDir, (db) => db.prepare("SELECT * FROM highlights WHERE id = ?").get(id)) as
        | Record<string, unknown>
        | undefined,
    meta: (key: string) =>
      withRawDb(userDataDir, (db) => db.prepare("SELECT value FROM meta WHERE key = ?").get(key)) as
        | { value: string }
        | undefined,
    formatting: () =>
      withRawDb(userDataDir, (db) =>
        db.prepare("SELECT * FROM reader_formatting WHERE id = 'default'").get(),
      ) as Record<string, unknown> | undefined,
  });

  it("restores Read-Aloud Maturity active/tombstone/absent records with fresh stamps, preserves seed rows, and applies v1 replace semantics", async () => {
    const { repo, userDataDir } = await openSeededRepo({
      books: [
        makeBook("book-real", { title: "Local Real" }),
        makeBook("book-local-replaced", { title: "Local Replaced" }),
        makeBook("book-seed", {
          title: "Starter Seed",
          epubSha256: null,
          coverSha256: null,
          coverExt: null,
        }),
      ],
      collections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    });
    await repo.createHighlightPaletteEntry({ name: "Restore Palette", color: "#123456" });
    await repo.updateNarrationSettings("book-real", { speed: 1.25, voiceId: "af_heart" });
    await repo.updateNarrationSettings("book-seed", { speed: 1.5 });
    await repo.createPronunciationEntry({ phrase: "Local", respelling: "Lo-kal" });
    await repo.createPronunciationEntry({
      phrase: "PerBook",
      respelling: "Per-book",
      bookId: "book-real",
    });
    await repo.createPronunciationEntry({
      phrase: "Seedword",
      respelling: "Seed-word",
      bookId: "book-seed",
    });
    await repo.saveSpokenPlace("book-real", {
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "Local spoken sentence.",
      sectionIndex: 2,
    });
    await repo.saveSpokenPlace("book-seed", {
      cfi: "epubcfi(/6/2!/4/2/1:0)",
      quote: "Seed spoken sentence.",
      sectionIndex: 1,
    });
    const paletteBefore = repo.exportSyncRecords().highlightPalette;
    const customPaletteBefore = paletteBefore.find((entry) => entry.name === "Restore Palette");
    expect(customPaletteBefore).toBeDefined();

    const archiveMax = "2099-12-31T23:59:59.999Z";
    const archiveCreatedAt = "2025-05-01T00:00:00.000Z";
    repo.restoreLibraryBackup(
      emptyRecords({
        books: [
          makeArchiveBook("book-archive", { updatedAt: archiveMax, deletedAt: null }),
          makeArchiveBook("book-archive-tombstone", {
            updatedAt: archiveMax,
            deletedAt: archiveMax,
          }),
        ],
        narrationSettings: [
          {
            id: "book-archive",
            bookId: "book-archive",
            providerId: "kokoro-tts",
            modelId: "mlx-community/Kokoro-82M-bf16",
            voiceId: "af_bella",
            speed: 0.75,
            expressiveness: null,
            createdAt: archiveCreatedAt,
            updatedAt: archiveMax,
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
          {
            id: "book-archive-tombstone",
            bookId: "book-archive-tombstone",
            providerId: null,
            modelId: null,
            voiceId: null,
            speed: null,
            expressiveness: null,
            createdAt: archiveCreatedAt,
            updatedAt: archiveMax,
            deletedAt: archiveMax,
            deviceId: REMOTE_DEVICE,
          },
        ],
        pronunciationEntries: [
          {
            id: pronunciationEntryId(null, "Archive"),
            bookId: null,
            phrase: "Archive",
            respelling: "Ar-kive",
            createdAt: archiveCreatedAt,
            updatedAt: archiveMax,
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
          {
            id: pronunciationEntryId("book-archive", "ArchiveName"),
            bookId: "book-archive",
            phrase: "ArchiveName",
            respelling: "Ar-kive-name",
            createdAt: archiveCreatedAt,
            updatedAt: archiveMax,
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
          {
            id: pronunciationEntryId(null, "Gone"),
            bookId: null,
            phrase: "Gone",
            respelling: "Gawn",
            createdAt: archiveCreatedAt,
            updatedAt: archiveMax,
            deletedAt: archiveMax,
            deviceId: REMOTE_DEVICE,
          },
        ],
        spokenPlaces: [
          {
            id: "book-archive",
            bookId: "book-archive",
            cfi: "epubcfi(/6/4!/4/2/1:0)",
            quote: "Archive spoken sentence.",
            sectionIndex: 3,
            createdAt: archiveCreatedAt,
            updatedAt: archiveMax,
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
          {
            id: "book-archive-tombstone",
            bookId: "book-archive-tombstone",
            cfi: "epubcfi(/6/4!/4/2/1:0)",
            quote: "Tombstoned spoken sentence.",
            sectionIndex: 1,
            createdAt: archiveCreatedAt,
            updatedAt: archiveMax,
            deletedAt: archiveMax,
            deviceId: REMOTE_DEVICE,
          },
        ],
      }),
      { formatVersion: 6 },
    );

    const records = repo.exportSyncRecords();
    const restoredRows = [
      ...records.narrationSettings,
      ...records.pronunciationEntries,
      ...records.spokenPlaces,
    ];
    expect(restoredRows.length).toBeGreaterThan(0);
    for (const row of restoredRows) {
      expect(row.deviceId).toBe(repo.deviceId);
      expect(Date.parse(row.updatedAt)).toBeGreaterThan(Date.parse(archiveMax));
      if (row.deletedAt !== null) {
        expect(row.deletedAt).toBe(row.updatedAt);
      }
    }
    expect(new Set(restoredRows.map((row) => row.updatedAt)).size).toBe(restoredRows.length);
    expect(
      records.highlightPalette.find((row) => row.id === customPaletteBefore?.id),
    ).toMatchObject({
      name: "Restore Palette",
      color: "#123456",
      deviceId: repo.deviceId,
    });
    expect(
      records.highlightPalette.find((row) => row.id === customPaletteBefore?.id)?.deletedAt,
    ).not.toBeNull();

    expect(records.narrationSettings.find((row) => row.id === "book-archive")).toMatchObject({
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_bella",
      speed: 0.75,
      createdAt: archiveCreatedAt,
      deletedAt: null,
      deviceId: repo.deviceId,
    });
    const archiveNarrationTombstone = records.narrationSettings.find(
      (row) => row.id === "book-archive-tombstone",
    );
    expect(archiveNarrationTombstone?.deletedAt).not.toBeNull();
    expect(archiveNarrationTombstone?.deletedAt).toBe(archiveNarrationTombstone?.updatedAt);
    const absentNarration = records.narrationSettings.find((row) => row.id === "book-real");
    expect(absentNarration).toMatchObject({ speed: 1.25, voiceId: "af_heart" });
    expect(absentNarration?.deletedAt).not.toBeNull();
    expect(absentNarration?.deletedAt).toBe(absentNarration?.updatedAt);

    expect(
      records.pronunciationEntries.find((row) => row.id === pronunciationEntryId(null, "Archive")),
    ).toMatchObject({
      respelling: "Ar-kive",
      createdAt: archiveCreatedAt,
      deletedAt: null,
      deviceId: repo.deviceId,
    });
    const goneEntry = records.pronunciationEntries.find(
      (row) => row.id === pronunciationEntryId(null, "Gone"),
    );
    expect(goneEntry?.deletedAt).not.toBeNull();
    expect(goneEntry?.deletedAt).toBe(goneEntry?.updatedAt);
    const absentLocalPronunciation = records.pronunciationEntries.find(
      (row) => row.id === pronunciationEntryId(null, "Local"),
    );
    expect(absentLocalPronunciation).toMatchObject({ respelling: "Lo-kal" });
    expect(absentLocalPronunciation?.deletedAt).not.toBeNull();
    expect(absentLocalPronunciation?.deletedAt).toBe(absentLocalPronunciation?.updatedAt);
    expect(
      records.pronunciationEntries.find(
        (row) => row.id === pronunciationEntryId("book-real", "PerBook"),
      )?.deletedAt,
    ).not.toBeNull();
    expect(
      records.pronunciationEntries.some(
        (row) => row.id === pronunciationEntryId("book-seed", "Seedword"),
      ),
    ).toBe(false);

    expect(records.spokenPlaces.find((row) => row.id === "book-archive")).toMatchObject({
      quote: "Archive spoken sentence.",
      sectionIndex: 3,
      createdAt: archiveCreatedAt,
      deletedAt: null,
      deviceId: repo.deviceId,
    });
    expect(records.spokenPlaces.find((row) => row.id === "book-archive-tombstone")?.deletedAt).toBe(
      records.spokenPlaces.find((row) => row.id === "book-archive-tombstone")?.updatedAt,
    );
    const absentSpoken = records.spokenPlaces.find((row) => row.id === "book-real");
    expect(absentSpoken).toMatchObject({ quote: "Local spoken sentence." });
    expect(absentSpoken?.deletedAt).not.toBeNull();
    expect(absentSpoken?.deletedAt).toBe(absentSpoken?.updatedAt);

    await expect(repo.getNarrationSettings("book-seed")).resolves.toMatchObject({
      speed: 1.5,
    });
    expect(await repo.listPronunciationEntries("book-seed")).toEqual([
      expect.objectContaining({ phrase: "Seedword", respelling: "Seed-word" }),
    ]);
    await expect(repo.getSpokenPlace("book-seed")).resolves.toMatchObject({
      quote: "Seed spoken sentence.",
    });

    const v1Archive = {
      books: [makeArchiveBook("book-v1-archive", { updatedAt: archiveMax, deletedAt: null })],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    repo.restoreLibraryBackup(v1Archive as unknown as LibraryBackupRecords, { formatVersion: 1 });

    const afterV1 = repo.exportSyncRecords();
    for (const row of [
      ...afterV1.narrationSettings,
      ...afterV1.pronunciationEntries,
      ...afterV1.spokenPlaces,
    ]) {
      expect(row.deletedAt).not.toBeNull();
      expect(row.deletedAt).toBe(row.updatedAt);
      expect(row.deviceId).toBe(repo.deviceId);
    }
    await expect(repo.getNarrationSettings("book-real")).resolves.toBeNull();
    expect(await repo.listPronunciationEntries(null)).toEqual([]);
    await expect(repo.getSpokenPlace("book-archive")).resolves.toBeNull();
    await expect(repo.getNarrationSettings("book-seed")).resolves.toMatchObject({ speed: 1.5 });
    expect(await repo.listPronunciationEntries("book-seed")).toHaveLength(1);
    await expect(repo.getSpokenPlace("book-seed")).resolves.toMatchObject({
      quote: "Seed spoken sentence.",
    });
    expect(readRawRows(userDataDir).book("book-seed")).toBeDefined();

    const created = await repo.createCollection({ name: "After Read-Aloud Restore" });
    expect(Date.parse(created.createdAt)).toBeGreaterThan(
      Date.parse(
        [...afterV1.narrationSettings, ...afterV1.pronunciationEntries, ...afterV1.spokenPlaces]
          .map((row) => row.updatedAt)
          .sort()
          .at(-1) ?? archiveMax,
      ),
    );
  });

  it("preserves v3 stored Collection parentId with fresh stamps/current device and nulls legacy v1-v2 missing parentId", async () => {
    const { userDataDir, repo } = await openSeededRepo({
      books: [],
      collections: [
        {
          id: "col-local-parent",
          name: "Local Parent",
          parentId: null,
          createdAt: "2026-11-08T10:00:00.000Z",
        },
        {
          id: "col-local-child",
          name: "Local Child",
          parentId: "col-local-parent",
          createdAt: "2026-11-09T10:00:00.000Z",
        },
      ],
      highlights: [],
      notes: [],
      bookmarks: [],
    });
    const archiveMax = "2099-12-31T23:59:59.999Z";
    const archiveCreatedAt = "2025-05-01T00:00:00.000Z";
    repo.restoreLibraryBackup(
      emptyRecords({
        collections: [
          makeArchiveCollection("col-parent", {
            createdAt: archiveCreatedAt,
            updatedAt: archiveMax,
            deletedAt: null,
          }),
          makeArchiveCollection("col-child", {
            parentId: "col-parent",
            createdAt: archiveCreatedAt,
            updatedAt: archiveMax,
            deletedAt: null,
          }),
          makeArchiveCollection("col-tombstone-child", {
            parentId: "col-parent",
            createdAt: archiveCreatedAt,
            updatedAt: archiveMax,
            deletedAt: archiveMax,
          }),
        ],
      }),
      { formatVersion: 6 },
    );

    const restored = repo.exportSyncRecords().collections;
    for (const row of restored) {
      expect(row.deviceId).toBe(repo.deviceId);
      expect(Date.parse(row.updatedAt)).toBeGreaterThan(Date.parse(archiveMax));
      if (row.deletedAt !== null) {
        expect(row.deletedAt).toBe(row.updatedAt);
      }
    }
    expect(new Set(restored.map((row) => row.updatedAt)).size).toBe(restored.length);
    expect(restored.find((row) => row.id === "col-parent")).toMatchObject({
      parentId: null,
      createdAt: archiveCreatedAt,
      deletedAt: null,
    });
    expect(restored.find((row) => row.id === "col-child")).toMatchObject({
      parentId: "col-parent",
      createdAt: archiveCreatedAt,
      deletedAt: null,
    });
    expect(restored.find((row) => row.id === "col-tombstone-child")).toMatchObject({
      parentId: "col-parent",
      updatedAt: restored.find((row) => row.id === "col-tombstone-child")?.updatedAt,
      deletedAt: restored.find((row) => row.id === "col-tombstone-child")?.updatedAt,
    });
    expect(restored.find((row) => row.id === "col-local-parent")).toMatchObject({
      parentId: null,
    });
    expect(restored.find((row) => row.id === "col-local-parent")?.deletedAt).not.toBeNull();
    expect(restored.find((row) => row.id === "col-local-child")).toMatchObject({
      parentId: "col-local-parent",
    });
    expect(restored.find((row) => row.id === "col-local-child")?.deletedAt).not.toBeNull();
    expect(readRawRows(userDataDir).collection("col-child")?.parent_id).toBe("col-parent");
    expect(readRawRows(userDataDir).collection("col-tombstone-child")?.parent_id).toBe(
      "col-parent",
    );
    expect(readRawRows(userDataDir).collection("col-local-child")).toMatchObject({
      parent_id: "col-local-parent",
    });
    expect(readRawRows(userDataDir).collection("col-local-child")?.deleted_at).not.toBeNull();
    expect((await repo.listCollections()).map(({ id, parentId }) => ({ id, parentId }))).toEqual(
      expect.arrayContaining([
        { id: "col-parent", parentId: null },
        { id: "col-child", parentId: "col-parent" },
      ]),
    );

    const legacyArchive = {
      books: [],
      collections: [
        {
          id: "col-v2-legacy",
          name: "Legacy Flat Collection",
          createdAt: archiveCreatedAt,
          updatedAt: archiveMax,
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
        {
          id: "col-child",
          name: "Legacy Replaced Child",
          createdAt: archiveCreatedAt,
          updatedAt: archiveMax,
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
      ],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      narrationSettings: [],
      pronunciationEntries: [],
      spokenPlaces: [],
    };
    repo.restoreLibraryBackup(legacyArchive as unknown as LibraryBackupRecords, {
      formatVersion: 2,
    });
    const afterLegacy = repo.exportSyncRecords().collections;
    const legacyRow = afterLegacy.find((row) => row.id === "col-v2-legacy");
    expect(legacyRow).toMatchObject({
      parentId: null,
      createdAt: archiveCreatedAt,
      deletedAt: null,
      deviceId: repo.deviceId,
    });
    expect(Date.parse(legacyRow?.updatedAt ?? "")).toBeGreaterThan(Date.parse(archiveMax));
    expect(readRawRows(userDataDir).collection("col-v2-legacy")?.parent_id).toBeNull();
    expect(
      (await repo.listCollections()).find((collection) => collection.id === "col-v2-legacy")
        ?.parentId,
    ).toBeNull();
    expect(afterLegacy.find((row) => row.id === "col-child")).toMatchObject({
      name: "Legacy Replaced Child",
      parentId: null,
      deletedAt: null,
    });
    expect(readRawRows(userDataDir).collection("col-child")?.parent_id).toBeNull();
    expect(
      (await repo.listCollections()).find((collection) => collection.id === "col-child")?.parentId,
    ).toBeNull();
  });

  it("projects restored orphan and cycle stored Collection parentId deterministically without rewriting stored rows", async () => {
    const { userDataDir, repo } = await openSeededRepo({
      books: [],
      collections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    });
    const createdAt = "2025-05-01T00:00:00.000Z";
    const updatedAt = "2099-12-31T23:59:59.999Z";
    repo.restoreLibraryBackup(
      emptyRecords({
        collections: [
          makeArchiveCollection("col-cycle-b", {
            parentId: "col-cycle-a",
            createdAt,
            updatedAt,
          }),
          makeArchiveCollection("col-cycle-a", {
            parentId: "col-cycle-b",
            createdAt,
            updatedAt,
          }),
          makeArchiveCollection("col-orphan", {
            parentId: "col-missing-parent",
            createdAt,
            updatedAt,
          }),
        ],
      }),
      { formatVersion: 6 },
    );

    const raw = repo.exportSyncRecords().collections;
    expect(raw.find((row) => row.id === "col-cycle-a")?.parentId).toBe("col-cycle-b");
    expect(raw.find((row) => row.id === "col-cycle-b")?.parentId).toBe("col-cycle-a");
    expect(raw.find((row) => row.id === "col-orphan")?.parentId).toBe("col-missing-parent");
    expect(readRawRows(userDataDir).collection("col-cycle-a")?.parent_id).toBe("col-cycle-b");
    expect(readRawRows(userDataDir).collection("col-cycle-b")?.parent_id).toBe("col-cycle-a");
    expect(readRawRows(userDataDir).collection("col-orphan")?.parent_id).toBe("col-missing-parent");

    const effective = await repo.listCollections();
    expect(
      effective
        .map(({ id, parentId }) => ({ id, parentId }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([
      { id: "col-cycle-a", parentId: null },
      { id: "col-cycle-b", parentId: "col-cycle-a" },
      { id: "col-orphan", parentId: null },
    ]);
  });
});
