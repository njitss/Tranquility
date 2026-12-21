import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LibraryBackupRecords, LibrarySeedData } from "@tranquility/shared";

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

describe("library backup restore rows", () => {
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

  it("applies archive active/tombstone state, tombstones absent local syncable rows, and preserves local-only rows", async () => {
    const { userDataDir, repo } = await openSeededRepo();
    await repo.createHighlightPaletteEntry({ name: "Restore Palette", color: "#123456" });
    await repo.createPronunciationEntry({ phrase: "Kokoro", respelling: "ko-KO-ro" });
    const paletteBefore = repo.exportSyncRecords().highlightPalette;
    const pronunciationBefore = repo.exportSyncRecords().pronunciationEntries;
    expect(pronunciationBefore).toHaveLength(1);
    const beforeRaw = readRawRows(userDataDir);
    const metaDeviceId = beforeRaw.meta("device_id")?.value;
    const seedBookBefore = beforeRaw.book("book-seed");
    const seedHighlightBefore = beforeRaw.highlight("hl-local-only-seed");
    const formattingBefore = beforeRaw.formatting();
    expect(metaDeviceId).toEqual(expect.any(String));
    expect(seedBookBefore).toBeDefined();
    expect(seedHighlightBefore).toBeDefined();
    expect(formattingBefore).toBeDefined();

    repo.restoreLibraryBackup(
      emptyRecords({
        books: [
          makeArchiveBook("book-archive", { title: "Restored Archive Active" }),
          makeArchiveBook("book-archive-tombstone", {
            deletedAt: "2026-11-06T00:00:00.000Z",
          }),
          makeArchiveBook("book-local-replaced", {
            title: "Restored Replacement",
            addedAt: "2026-10-01T00:00:00.000Z",
            currentPage: 33,
          }),
        ],
        collections: [
          makeArchiveCollection("col-archive", {
            icon: { kind: "lucide", name: "book-heart", color: "#3a7d44" },
          }),
          makeArchiveCollection("col-archive-tombstone", {
            deletedAt: "2026-11-06T00:00:00.000Z",
          }),
        ],
        highlights: [
          {
            id: "hl-archive",
            bookId: "book-archive",
            color: "botanical-sage",
            anchor: {
              cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
              chapterId: "chapter-1",
              pageNumber: 1,
              quote: "Restored highlight",
            },
            createdAt: "2026-11-07T19:10:00.000Z",
            updatedAt: "2026-11-07T19:10:00.000Z",
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
        ],
      }),
      { formatVersion: 6 },
    );

    const records = repo.exportSyncRecords();
    const byId = <T extends { id: string }>(items: T[], id: string): T => {
      const found = items.find((item) => item.id === id);
      if (!found) {
        throw new Error(`Missing record ${id}`);
      }
      return found;
    };

    const activeBook = byId(records.books, "book-archive");
    expect(activeBook).toMatchObject({
      id: "book-archive",
      title: "Restored Archive Active",
      addedAt: "2026-11-01T08:00:00.000Z",
      deletedAt: null,
      deviceId: repo.deviceId,
    });
    expect(activeBook.updatedAt > "2026-12-01T00:00:00.000Z").toBe(true);

    const archiveTombstone = byId(records.books, "book-archive-tombstone");
    expect(archiveTombstone.deletedAt).not.toBeNull();
    expect(archiveTombstone.deletedAt).toBe(archiveTombstone.updatedAt);
    expect(archiveTombstone.deviceId).toBe(repo.deviceId);

    const replaced = byId(records.books, "book-local-replaced");
    expect(replaced).toMatchObject({
      title: "Restored Replacement",
      addedAt: "2026-10-01T00:00:00.000Z",
      currentPage: 33,
      deletedAt: null,
      deviceId: repo.deviceId,
    });

    const absentBook = byId(records.books, "book-local-absent");
    expect(absentBook.deletedAt).not.toBeNull();
    expect(absentBook.deletedAt).toBe(absentBook.updatedAt);
    expect(absentBook.title).toBe("Local Absent");
    expect(absentBook.deviceId).toBe(repo.deviceId);

    const localTombstoneBook = byId(records.books, "book-local-tombstone");
    expect(localTombstoneBook.deletedAt).toBe(localTombstoneBook.updatedAt);
    expect(localTombstoneBook.deviceId).toBe(repo.deviceId);

    const archiveCollection = byId(records.collections, "col-archive");
    expect(archiveCollection).toMatchObject({
      name: "Archive Collection col-archive",
      icon: { kind: "lucide", name: "book-heart", color: "#3a7d44" },
      createdAt: "2026-11-04T10:00:00.000Z",
      deletedAt: null,
      deviceId: repo.deviceId,
    });
    const absentCollection = byId(records.collections, "col-local-absent");
    expect(absentCollection.deletedAt).toBe(absentCollection.updatedAt);
    expect(absentCollection.name).toBe("Local Absent Collection");

    const restoredHighlight = byId(records.highlights, "hl-archive");
    expect(restoredHighlight.deletedAt).toBeNull();
    expect(restoredHighlight.deviceId).toBe(repo.deviceId);
    const absentHighlight = byId(records.highlights, "hl-local-absent");
    expect(absentHighlight.deletedAt).toBe(absentHighlight.updatedAt);

    const afterRaw = readRawRows(userDataDir);
    expect(afterRaw.meta("device_id")?.value).toBe(metaDeviceId);
    expect(afterRaw.book("book-seed")).toEqual(seedBookBefore);
    expect(afterRaw.highlight("hl-local-only-seed")).toEqual(seedHighlightBefore);
    expect(afterRaw.formatting()).toEqual(formattingBefore);
    const restoredPalette = repo.exportSyncRecords().highlightPalette;
    expect(restoredPalette.map((entry) => entry.id).sort()).toEqual(
      paletteBefore.map((entry) => entry.id).sort(),
    );
    for (const entry of restoredPalette) {
      const prior = paletteBefore.find((candidate) => candidate.id === entry.id);
      expect(entry).toMatchObject({
        name: prior?.name,
        color: prior?.color,
        sortOrder: prior?.sortOrder,
        createdAt: prior?.createdAt,
        deviceId: repo.deviceId,
      });
      expect(entry.deletedAt).not.toBeNull();
      expect(entry.deletedAt).toBe(entry.updatedAt);
      expect(Date.parse(entry.updatedAt)).toBeGreaterThan(Date.parse(prior?.updatedAt ?? ""));
    }
    const restoredPronunciation = repo
      .exportSyncRecords()
      .pronunciationEntries.find((entry) => entry.id === pronunciationBefore[0]?.id);
    expect(restoredPronunciation).toMatchObject({
      id: pronunciationBefore[0]?.id,
      bookId: pronunciationBefore[0]?.bookId,
      phrase: pronunciationBefore[0]?.phrase,
      respelling: pronunciationBefore[0]?.respelling,
      createdAt: pronunciationBefore[0]?.createdAt,
      deviceId: repo.deviceId,
    });
    expect(restoredPronunciation?.deletedAt).not.toBeNull();
    expect(restoredPronunciation?.deletedAt).toBe(restoredPronunciation?.updatedAt);
    expect(restoredPronunciation?.updatedAt).not.toBe(pronunciationBefore[0]?.updatedAt);
  });

  it("stamps every restored syncable row with fresh monotonic timestamps and the current local device without adopting archive device IDs", async () => {
    const { userDataDir, repo } = await openSeededRepo({
      books: [makeBook("book-local-absent", { title: "Local Absent" })],
      collections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    });
    const metaBefore = readRawRows(userDataDir).meta("device_id")?.value;
    await repo.writeSyncMerge({
      books: [
        makeArchiveBook("book-local-watermark", {
          updatedAt: "2099-06-01T00:00:00.000Z",
          addedAt: "2026-01-01T00:00:00.000Z",
        }),
      ],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      highlightPalette: [],
      pronunciationEntries: [],
    });
    const restoredBookLocalId = "book-local-absent";
    const localBefore = repo
      .exportSyncRecords()
      .books.find((book) => book.id === restoredBookLocalId);
    expect(localBefore).toBeDefined();

    const archiveRecords: LibraryBackupRecords = {
      books: [
        makeArchiveBook("book-archive", { updatedAt: "2099-12-31T23:59:59.999Z" }),
        makeArchiveBook("book-archive-tombstone", {
          updatedAt: "2099-12-31T23:59:59.999Z",
          deletedAt: "2099-12-31T23:59:59.999Z",
        }),
      ],
      collections: [
        makeArchiveCollection("col-archive", {
          updatedAt: "2099-12-31T23:59:59.999Z",
        }),
        makeArchiveCollection("col-archive-tombstone", {
          updatedAt: "2099-12-31T23:59:59.999Z",
          deletedAt: "2099-12-31T23:59:59.999Z",
        }),
      ],
      bookCollections: [
        {
          id: "book-archive::col-archive",
          bookId: "book-archive",
          collectionId: "col-archive",
          createdAt: "2026-11-01T00:00:00.000Z",
          updatedAt: "2099-12-31T23:59:59.999Z",
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
      ],
      highlights: [
        {
          id: "hl-archive",
          bookId: "book-archive",
          color: "botanical-sage",
          anchor: {
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
            chapterId: "chapter-1",
            pageNumber: 1,
            quote: "Restored highlight",
          },
          createdAt: "2026-11-07T19:10:00.000Z",
          updatedAt: "2099-12-31T23:59:59.999Z",
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
      ],
      notes: [
        {
          id: "note-archive",
          bookId: "book-archive",
          highlightId: "hl-archive",
          body: "Restored note",
          createdAt: "2026-11-07T19:12:00.000Z",
          updatedAt: "2099-12-31T23:59:59.999Z",
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
      ],
      bookmarks: [
        {
          id: "bm-archive",
          bookId: "book-archive",
          anchor: {
            cfi: "epubcfi(/6/4!/4/2/1:0)",
            chapterId: "chapter-1",
            pageNumber: 12,
          },
          label: "Restored mark",
          createdAt: "2026-11-07T19:13:00.000Z",
          updatedAt: "2099-12-31T23:59:59.999Z",
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
      ],
    };

    repo.restoreLibraryBackup(archiveRecords, { formatVersion: 6 });

    const watermark = "2099-12-31T23:59:59.999Z";
    const records = repo.exportSyncRecords();
    const restoredRows = [
      ...records.books,
      ...records.collections,
      ...records.bookCollections,
      ...records.highlights,
      ...records.notes,
      ...records.bookmarks,
    ];
    expect(restoredRows.length).toBeGreaterThan(0);
    for (const row of restoredRows) {
      expect(row.deviceId).toBe(repo.deviceId);
      expect(row.deviceId).not.toBe(REMOTE_DEVICE);
      expect(Date.parse(row.updatedAt)).toBeGreaterThan(Date.parse(watermark));
      if (row.deletedAt !== null) {
        expect(row.deletedAt).toBe(row.updatedAt);
      }
    }
    const archiveActiveBook = records.books.find((book) => book.id === "book-archive");
    expect(archiveActiveBook).toMatchObject({
      deletedAt: null,
      addedAt: "2026-11-01T08:00:00.000Z",
    });
    const absentBook = records.books.find((book) => book.id === "book-local-absent");
    expect(absentBook).toMatchObject({
      title: "Local Absent",
      addedAt: localBefore?.addedAt,
    });
    expect(absentBook?.deletedAt).toBe(absentBook?.updatedAt);
    expect(new Set(restoredRows.map((row) => row.updatedAt)).size).toBe(restoredRows.length);

    const maxRestoredUpdatedAt = Math.max(...restoredRows.map((row) => Date.parse(row.updatedAt)));
    const created = await repo.createCollection({ name: "After Restore" });
    expect(Date.parse(created.createdAt)).toBeGreaterThan(maxRestoredUpdatedAt);
    expect(readRawRows(userDataDir).meta("device_id")?.value).toBe(metaBefore);
  });
});
