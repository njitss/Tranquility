import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Book,
  LibraryBackupRecords,
  LibrarySeedData,
  SyncBookRecord,
  SyncCollectionRecord,
} from "@tranquility/shared";
import { pronunciationEntryId } from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const EPUB_BYTES = Buffer.from("local-restore-epub-bytes");
const COVER_BYTES = Buffer.from("local-restore-cover-bytes");
const ARCHIVE_EPUB_BYTES = Buffer.from("archive-restore-epub-bytes");
const ARCHIVE_COVER_BYTES = Buffer.from("archive-restore-cover-bytes");
const LOCAL_EPUB_SHA = sha256(EPUB_BYTES);
const LOCAL_COVER_SHA = sha256(COVER_BYTES);
const ARCHIVE_EPUB_SHA = sha256(ARCHIVE_EPUB_BYTES);
const ARCHIVE_COVER_SHA = sha256(ARCHIVE_COVER_BYTES);
const REMOTE_DEVICE = "archive-device";

const makeBook = (id: string, overrides: Partial<Book> = {}): Book => ({
  id,
  title: `Book ${id}`,
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256: LOCAL_EPUB_SHA,
  coverSha256: LOCAL_COVER_SHA,
  coverExt: "png",
  collectionIds: [],
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "chapter-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  pendingBlobs: [],
  annotationCount: 0,
  addedAt: "2026-11-16T08:00:00.000Z",
  lastOpenedAt: "2026-12-10T09:30:00.000Z",
  chapters: [
    {
      id: "chapter-1",
      title: "I. Morning Light",
      order: 0,
      startPage: 1,
      endPage: 60,
      parentChapterId: null,
      pages: [
        {
          pageNumber: 1,
          cfi: "epubcfi(/6/2!/4/2/1:0)",
          paragraphs: ["Early light enters the room."],
        },
      ],
    },
  ],
  ...overrides,
});

const makeArchiveBook = (id: string, overrides: Partial<SyncBookRecord> = {}): SyncBookRecord => {
  const book = makeBook(id, {
    title: `Archive ${id}`,
    epubSha256: ARCHIVE_EPUB_SHA,
    coverSha256: ARCHIVE_COVER_SHA,
    coverExt: "png",
  });
  return {
    id: book.id,
    title: book.title,
    author: book.author,
    category: book.category,
    coverTone: book.coverTone,
    epubSha256: book.epubSha256 as string,
    coverSha256: book.coverSha256,
    coverExt: book.coverExt,
    totalPages: book.totalPages,
    currentPage: book.currentPage,
    progressPercent: book.progressPercent,
    currentChapterId: book.currentChapterId,
    currentCfi: book.currentCfi,
    ...(book.resumeQuote ? { resumeQuote: book.resumeQuote } : {}),
    chapters: book.chapters,
    addedAt: "2026-11-01T08:00:00.000Z",
    lastOpenedAt: "2026-11-02T09:30:00.000Z",
    updatedAt: "2026-11-03T09:30:00.000Z",
    deletedAt: null,
    deviceId: REMOTE_DEVICE,
    ...overrides,
  };
};

const makeArchiveCollection = (
  id: string,
  overrides: Partial<SyncCollectionRecord> = {},
): SyncCollectionRecord => ({
  id,
  name: `Archive Collection ${id}`,
  parentId: null,
  icon: null,
  createdAt: "2026-11-04T10:00:00.000Z",
  updatedAt: "2026-11-05T10:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
  ...overrides,
});

const emptyRecords = (overrides: Partial<LibraryBackupRecords> = {}): LibraryBackupRecords => ({
  books: [],
  collections: [],
  bookCollections: [],
  highlights: [],
  notes: [],
  bookmarks: [],
  highlightPalette: [],
  narrationSettings: [],
  pronunciationEntries: [],
  spokenPlaces: [],
  ...overrides,
});

describe("SQLite Library restore transaction", () => {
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

    repo.restoreLibraryBackup(archiveRecords);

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
    repo.restoreLibraryBackup(v1Archive as unknown as LibraryBackupRecords);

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
    repo.restoreLibraryBackup(legacyArchive as unknown as LibraryBackupRecords);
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

  it("stages archive blobs locally and removes only old local blobs unreferenced after commit", async () => {
    const sharedEpubBytes = Buffer.from("shared-epub-local-and-restored");
    const sharedEpubSha = sha256(sharedEpubBytes);
    const oldCoverBytes = Buffer.from("old-local-only-cover");
    const oldCoverSha = sha256(oldCoverBytes);
    const oldEpubBytes = Buffer.from("old-local-only-epub");
    const oldEpubSha = sha256(oldEpubBytes);

    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    blobStore.putEpubBytes(sharedEpubBytes);
    blobStore.putEpubBytes(oldEpubBytes);
    blobStore.putCover(oldCoverBytes, "jpg");
    const sharedFolderDir = createTempDir();
    const sharedEpubDir = join(sharedFolderDir, "Tranquility", "blobs", "epubs");
    const sharedCoverDir = join(sharedFolderDir, "Tranquility", "blobs", "covers");
    mkdirSync(sharedEpubDir, { recursive: true });
    mkdirSync(sharedCoverDir, { recursive: true });
    const sharedFolderEpubPath = join(sharedEpubDir, `${oldEpubSha}.epub`);
    const sharedFolderCoverPath = join(sharedCoverDir, `${oldCoverSha}.jpg`);
    writeFileSync(sharedFolderEpubPath, oldEpubBytes);
    writeFileSync(sharedFolderCoverPath, oldCoverBytes);
    const seed: LibrarySeedData = {
      books: [
        makeBook("book-old-shared", {
          epubSha256: sharedEpubSha,
          coverSha256: null,
          coverExt: null,
        }),
        makeBook("book-old-unique", {
          epubSha256: oldEpubSha,
          coverSha256: oldCoverSha,
          coverExt: "jpg",
        }),
      ],
      collections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore, seed });
    repos.push(repo);

    const stagedDir = createTempDir();
    const stagedEpubPath = join(stagedDir, `${ARCHIVE_EPUB_SHA}.epub`);
    const stagedCoverPath = join(stagedDir, `${ARCHIVE_COVER_SHA}.png`);
    writeFileSync(stagedEpubPath, ARCHIVE_EPUB_BYTES);
    writeFileSync(stagedCoverPath, ARCHIVE_COVER_BYTES);
    const sharedArchivePath = join(stagedDir, `${sharedEpubSha}.epub`);
    writeFileSync(sharedArchivePath, sharedEpubBytes);

    repo.stageLibraryRestoreBlob({
      kind: "epub",
      sha256: ARCHIVE_EPUB_SHA,
      path: stagedEpubPath,
    });
    repo.stageLibraryRestoreBlob({
      kind: "cover",
      sha256: ARCHIVE_COVER_SHA,
      ext: "png",
      path: stagedCoverPath,
    });
    repo.stageLibraryRestoreBlob({
      kind: "epub",
      sha256: sharedEpubSha,
      path: sharedArchivePath,
    });
    expect(blobStore.hasEpub(ARCHIVE_EPUB_SHA)).toBe(true);
    expect(blobStore.hasCover(ARCHIVE_COVER_SHA, "png")).toBe(true);

    repo.restoreLibraryBackup(
      emptyRecords({
        books: [
          makeArchiveBook("book-archive", {
            epubSha256: sharedEpubSha,
            coverSha256: null,
            coverExt: null,
          }),
        ],
      }),
    );

    expect(blobStore.hasEpub(sharedEpubSha)).toBe(true);
    expect(blobStore.hasCover(ARCHIVE_COVER_SHA, "png")).toBe(true);
    expect(blobStore.hasEpub(oldEpubSha)).toBe(false);
    expect(blobStore.hasCover(oldCoverSha, "jpg")).toBe(false);
    expect(readFileSync(sharedFolderEpubPath)).toEqual(oldEpubBytes);
    expect(readFileSync(sharedFolderCoverPath)).toEqual(oldCoverBytes);
    expect(existsSync(join(userDataDir, "backups"))).toBe(false);
    const records = repo.exportSyncRecords();
    expect(records.books.every((book) => book.deviceId === repo.deviceId)).toBe(true);
  });

  it("keeps the restored Library committed when post-commit old-local-blob cleanup fails", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const oldBytes = Buffer.from("old-local-blob-cleanup-failure");
    const oldSha = blobStore.putEpubBytes(oldBytes).sha256;
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: {
        books: [
          makeBook("book-old", {
            epubSha256: oldSha,
            coverSha256: null,
            coverExt: null,
          }),
        ],
        collections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
      },
    });
    repos.push(repo);
    const deleteSpy = vi
      .spyOn(blobStore, "deleteIfUnreferenced")
      .mockImplementation((kind, sha256, _isReferenced, _ext) => {
        if (sha256 === oldSha) {
          throw new Error("old blob delete failed");
        }
        return false;
      });

    expect(() =>
      repo.restoreLibraryBackup(
        emptyRecords({
          books: [
            makeArchiveBook("book-archive", {
              coverSha256: null,
              coverExt: null,
            }),
          ],
        }),
      ),
    ).not.toThrow();

    expect(deleteSpy).toHaveBeenCalledWith("epub", oldSha, false, undefined);
    await expect(repo.getBook("book-archive")).resolves.toMatchObject({
      title: "Archive book-archive",
    });
    await expect(repo.getBook("book-old")).resolves.toBeNull();
    expect(blobStore.hasEpub(oldSha)).toBe(true);
    deleteSpy.mockRestore();
  });

  it("rolls back the database transaction on failure and keeps existing Library and blobs intact", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    blobStore.putEpubBytes(EPUB_BYTES);
    blobStore.putCover(COVER_BYTES, "png");
    const seed: LibrarySeedData = {
      books: [makeBook("book-local-active", { title: "Untouched Local" })],
      collections: [
        {
          id: "col-local",
          name: "Local Collection",
          parentId: null,
          createdAt: "2026-11-10T10:00:00.000Z",
        },
      ],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore, seed });
    repos.push(repo);
    const beforeRecords = repo.exportSyncRecords();
    const beforeBook = await repo.getBook("book-local-active");
    expect(beforeBook?.title).toBe("Untouched Local");

    const failDb = new Database(join(userDataDir, "library.db"));
    try {
      failDb.exec(`
        CREATE TRIGGER fail_restore_notes
        BEFORE INSERT ON notes
        BEGIN
          SELECT RAISE(ABORT, 'restore failed');
        END;
      `);
    } finally {
      failDb.close();
    }

    expect(() =>
      repo.restoreLibraryBackup(
        emptyRecords({
          books: [makeArchiveBook("book-archive")],
          collections: [makeArchiveCollection("col-archive")],
          notes: [
            {
              id: "note-archive",
              bookId: "book-archive",
              highlightId: "hl-archive",
              body: "Will fail mid-transaction",
              createdAt: "2026-11-07T19:12:00.000Z",
              updatedAt: "2026-11-07T19:12:00.000Z",
              deletedAt: null,
              deviceId: REMOTE_DEVICE,
            },
          ],
        }),
      ),
    ).toThrow();

    expect(repo.exportSyncRecords()).toEqual(beforeRecords);
    expect((await repo.getBook("book-local-active"))?.title).toBe("Untouched Local");
    expect(await repo.getBook("book-archive")).toBeNull();
    expect(blobStore.hasEpub(LOCAL_EPUB_SHA)).toBe(true);
    expect(blobStore.hasCover(LOCAL_COVER_SHA, "png")).toBe(true);
    expect(readFileSync(blobStore.getEpubPath(LOCAL_EPUB_SHA))).toEqual(EPUB_BYTES);

    const cleanupDb = new Database(join(userDataDir, "library.db"));
    try {
      cleanupDb.exec("DROP TRIGGER fail_restore_notes");
    } finally {
      cleanupDb.close();
    }
  });

  it("converges across simulated devices so restored content outranks prior cloud tombstones and absent tombstones propagate", async () => {
    const deviceA = await openSeededRepo({
      books: [makeBook("book-local-absent", { title: "Device A Local" })],
      collections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    });
    const deviceBUserData = createTempDir();
    const deviceB = await SqliteLibraryRepository.open({
      userDataDir: deviceBUserData,
      blobStore: new BookBlobStore(deviceBUserData),
      seed: { books: [], collections: [], highlights: [], notes: [], bookmarks: [] },
    });
    repos.push(deviceB);

    deviceB.writeSyncMerge({
      books: [
        makeArchiveBook("book-archive", {
          title: "Cloud Tombstone",
          updatedAt: "2026-12-15T00:00:00.000Z",
          deletedAt: "2026-12-15T00:00:00.000Z",
        }),
        makeArchiveBook("book-local-absent", {
          title: "Device B Active",
          updatedAt: "2026-12-15T00:00:00.000Z",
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

    deviceA.repo.restoreLibraryBackup(
      emptyRecords({
        books: [makeArchiveBook("book-archive", { title: "Restored Content" })],
      }),
    );

    deviceB.writeSyncMerge(deviceA.repo.exportSyncRecords());

    const restoredOnB = deviceB.exportSyncRecords();
    const archiveBook = restoredOnB.books.find((book) => book.id === "book-archive");
    expect(archiveBook).toMatchObject({
      title: "Restored Content",
      deletedAt: null,
      deviceId: deviceA.repo.deviceId,
    });
    const absentBook = restoredOnB.books.find((book) => book.id === "book-local-absent");
    expect(absentBook?.deletedAt).not.toBeNull();
    expect(absentBook?.deletedAt).toBe(absentBook?.updatedAt);
    expect(JSON.stringify(restoredOnB)).toBe(JSON.stringify(deviceA.repo.exportSyncRecords()));
  });
});
