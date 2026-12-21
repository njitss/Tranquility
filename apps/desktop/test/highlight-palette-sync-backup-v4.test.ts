import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Book,
  LibraryBackupRecords,
  LibrarySeedData,
  SyncHighlightPaletteRecord,
  SyncHighlightRecord,
  SyncRecords,
} from "@tranquility/shared";
import {
  HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
  createLegacyHighlightPaletteArchiveRecords,
} from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import {
  exportLibraryBackup,
  validateLibraryBackupArchive,
} from "../src/main/core/library-backup-archive.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import {
  applyRemoteSyncSnapshots,
  deviceSnapshotFileName,
  serializeSyncSnapshot,
} from "../src/main/core/sync-snapshot.js";

const REMOTE_DEVICE = "device-remote";
const ARCHIVE_MAX = "2099-12-31T23:59:59.999Z";

const REAL_BOOK: Book = {
  id: "book-real",
  title: "Real Book",
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256: "a".repeat(64),
  coverSha256: null,
  coverExt: null,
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
};

const SEED_BOOK: Book = {
  ...REAL_BOOK,
  id: "book-local-seed",
  title: "Starter Seed Book",
  epubSha256: null,
};

const SEED_DATA: LibrarySeedData = {
  books: [REAL_BOOK, SEED_BOOK],
  collections: [],
  highlights: [
    {
      id: "hl-real",
      type: "highlight",
      bookId: "book-real",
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
      id: "hl-seed",
      type: "highlight",
      bookId: "book-local-seed",
      color: "botanical-sage",
      anchor: {
        cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
        chapterId: "chapter-1",
        pageNumber: 1,
        quote: "Seed light",
      },
      createdAt: "2026-12-09T19:10:00.000Z",
      updatedAt: "2026-12-09T19:10:00.000Z",
    },
  ],
  notes: [],
  bookmarks: [],
};

const EMPTY_SEED: LibrarySeedData = {
  books: [],
  collections: [],
  highlights: [],
  notes: [],
  bookmarks: [],
};

const makeArchiveBook = (id: string, overrides: Partial<SyncRecords["books"][number]> = {}) => ({
  id,
  title: `Archive ${id}`,
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage" as const,
  epubSha256: "b".repeat(64),
  coverSha256: null,
  coverExt: null,
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "chapter-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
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
  addedAt: "2025-01-01T00:00:00.000Z",
  lastOpenedAt: "2025-01-02T00:00:00.000Z",
  updatedAt: ARCHIVE_MAX,
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
  ...overrides,
});

const makeArchiveHighlight = (
  id: string,
  color: string,
  overrides: Partial<SyncHighlightRecord> = {},
): SyncHighlightRecord => ({
  id,
  bookId: "book-archive",
  color,
  anchor: {
    cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
    chapterId: "chapter-1",
    pageNumber: 1,
    quote: "Archive passage",
  },
  createdAt: "2025-01-03T00:00:00.000Z",
  updatedAt: ARCHIVE_MAX,
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
  ...overrides,
});

const makePaletteRecord = (
  overrides: Partial<SyncHighlightPaletteRecord> & Pick<SyncHighlightPaletteRecord, "id">,
): SyncHighlightPaletteRecord => ({
  name: "Archive Blue",
  color: "#112233",
  sortOrder: 7,
  createdAt: "2025-01-01T00:00:00.000Z",
  updatedAt: ARCHIVE_MAX,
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

describe("Cloud Sync and Library Backup v4 Highlight palette", () => {
  const tempDirs: string[] = [];
  const repos: SqliteLibraryRepository[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-palette-sync-"));
    tempDirs.push(dir);
    return dir;
  };

  const openRepo = async (seed: LibrarySeedData = SEED_DATA) => {
    const userDataDir = createTempDir();
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
      seed,
    });
    repos.push(repo);
    return { repo, userDataDir };
  };

  const applySnapshot = (
    from: SqliteLibraryRepository,
    to: SqliteLibraryRepository,
    exportedAt = "2026-12-20T05:00:00.000Z",
  ) =>
    applyRemoteSyncSnapshots(to, [
      {
        fileName: deviceSnapshotFileName(from.deviceId),
        content: serializeSyncSnapshot({
          writerDeviceId: from.deviceId,
          appVersion: "0.1.0",
          exportedAt,
          records: from.exportSyncRecords(),
        }),
      },
    ]);

  const withRawDb = <T>(userDataDir: string, fn: (db: Database.Database) => T): T => {
    const db = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      return fn(db);
    } finally {
      db.close();
    }
  };

  afterEach(() => {
    while (repos.length > 0) {
      repos.pop()?.close();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("round-trips v4 snapshot active/tombstone palette records across simulated devices and never resurrects a deleted seed default", async () => {
    const deviceA = await openRepo(EMPTY_SEED);
    const deviceB = await openRepo(EMPTY_SEED);
    await deviceA.repo.deleteHighlightPaletteEntry("coral-rose");
    const custom = await deviceA.repo.createHighlightPaletteEntry({
      name: "Study Blue",
      color: "#3a7d44",
    });
    await deviceA.repo.updateHighlightPaletteEntry(custom.id, {
      name: "Ocean Blue",
      color: "#224466",
    });
    const retired = await deviceA.repo.createHighlightPaletteEntry({
      name: "Retired Mint",
      color: "#55aa88",
    });
    await deviceA.repo.deleteHighlightPaletteEntry(retired.id);

    const snapshotRecords = deviceA.repo.exportSyncRecords();
    expect(snapshotRecords.highlightPalette).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "coral-rose",
          deletedAt: expect.any(String),
          deviceId: deviceA.repo.deviceId,
        }),
        expect.objectContaining({
          id: custom.id,
          name: "Ocean Blue",
          color: "#224466",
          deletedAt: null,
        }),
        expect.objectContaining({
          id: retired.id,
          name: "Retired Mint",
          color: "#55aa88",
          deletedAt: expect.any(String),
        }),
      ]),
    );

    const result = applySnapshot(deviceA.repo, deviceB.repo);
    expect(result.status).toBe("merged");
    expect(deviceB.repo.exportSyncRecords()).toEqual(snapshotRecords);
    expect(await deviceB.repo.listHighlightPalette()).toEqual(
      await deviceA.repo.listHighlightPalette(),
    );

    const freshDevice = await openRepo(EMPTY_SEED);
    expect(
      (await freshDevice.repo.listHighlightPalette()).some((entry) => entry.id === "coral-rose"),
    ).toBe(true);
    expect(applySnapshot(deviceA.repo, freshDevice.repo).status).toBe("merged");
    const freshRecords = freshDevice.repo.exportSyncRecords();
    expect(freshRecords.highlightPalette.find((entry) => entry.id === "coral-rose")).toMatchObject({
      deletedAt: expect.any(String),
      deviceId: deviceA.repo.deviceId,
    });
    expect(
      (await freshDevice.repo.listHighlightPalette()).some((entry) => entry.id === "coral-rose"),
    ).toBe(false);
    expect(freshRecords).toEqual(snapshotRecords);
  });

  it("round-trips v4 backup active/tombstone palette records and exports/imports deterministically", async () => {
    const source = await openRepo(EMPTY_SEED);
    const target = await openRepo(EMPTY_SEED);
    await source.repo.deleteHighlightPaletteEntry("iris-plum");
    const custom = await source.repo.createHighlightPaletteEntry({
      name: "Backup Blue",
      color: "#224466",
    });
    const retired = await source.repo.createHighlightPaletteEntry({
      name: "Backup Retired",
      color: "#445566",
    });
    await source.repo.deleteHighlightPaletteEntry(retired.id);
    const sourceRecords = source.repo.exportSyncRecords();

    const exportDir = createTempDir();
    const archivePath = join(exportDir, "palette-v4.zip");
    const exported = await exportLibraryBackup({
      source: source.repo,
      documentsDir: join(exportDir, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async () => archivePath,
    });
    expect(exported).toEqual({ status: "exported" });

    const validated = await validateLibraryBackupArchive(archivePath);
    expect(validated.status).toBe("valid");
    if (validated.status !== "valid") {
      throw new Error("Expected valid archive");
    }
    expect(validated.manifest.formatVersion).toBe(6);
    expect(validated.records.highlightPalette).toEqual(
      [...sourceRecords.highlightPalette].sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
    expect(validated.summary).toEqual({
      createdAt: "2026-12-20T10:00:00.000Z",
      books: 0,
      collections: 0,
      annotations: 0,
    });

    target.repo.restoreLibraryBackup(validated.records, { formatVersion: 6 });
    const restored = target.repo.exportSyncRecords();
    expect(restored.highlightPalette).toHaveLength(sourceRecords.highlightPalette.length);
    const restoredCustom = restored.highlightPalette.find((entry) => entry.id === custom.id);
    expect(restoredCustom).toMatchObject({
      name: "Backup Blue",
      color: "#224466",
      sortOrder: 5,
      createdAt: sourceRecords.highlightPalette.find((entry) => entry.id === custom.id)?.createdAt,
      deletedAt: null,
      deviceId: target.repo.deviceId,
    });
    const sourceMaxPaletteUpdatedAt = Math.max(
      ...sourceRecords.highlightPalette.map((entry) => Date.parse(entry.updatedAt)),
    );
    expect(Date.parse(restoredCustom?.updatedAt ?? "")).toBeGreaterThan(sourceMaxPaletteUpdatedAt);
    const restoredRetired = restored.highlightPalette.find((entry) => entry.id === retired.id);
    expect(restoredRetired).toMatchObject({
      name: "Backup Retired",
      deletedAt: restoredRetired?.updatedAt,
      deviceId: target.repo.deviceId,
    });
    expect(await target.repo.listHighlightPalette()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: custom.id, name: "Backup Blue" })]),
    );
  });

  it("merges v1/v2/v3 snapshots missing highlightPalette as no palette records while merging Highlights by ID", async () => {
    for (const version of [1, 2, 3] as const) {
      const { repo } = await openRepo(SEED_DATA);
      const custom = await repo.createHighlightPaletteEntry({
        name: "Local Custom",
        color: "#3a7d44",
      });
      await repo.deleteHighlightPaletteEntry("coral-rose");
      const paletteBefore = repo.exportSyncRecords().highlightPalette;
      expect(paletteBefore.some((entry) => entry.id === custom.id)).toBe(true);
      expect(paletteBefore.find((entry) => entry.id === "coral-rose")?.deletedAt).not.toBeNull();

      const records =
        version === 1
          ? {
              books: [],
              collections: [],
              bookCollections: [],
              highlights: [
                makeArchiveHighlight("hl-real", "cerulean", {
                  bookId: "book-real",
                  updatedAt: "2099-02-01T00:00:00.000Z",
                }),
              ],
              notes: [],
              bookmarks: [],
            }
          : {
              books: [],
              collections: [],
              bookCollections: [],
              highlights: [
                makeArchiveHighlight("hl-real", "cerulean", {
                  bookId: "book-real",
                  updatedAt: "2099-02-01T00:00:00.000Z",
                }),
              ],
              notes: [],
              bookmarks: [],
              narrationSettings: [],
              pronunciationEntries: [],
              spokenPlaces: [],
            };
      const content = JSON.stringify({
        formatVersion: version,
        writerDeviceId: REMOTE_DEVICE,
        appVersion: "0.1.0",
        exportedAt: "2026-12-20T05:00:00.000Z",
        records,
      });
      const applied = applyRemoteSyncSnapshots(repo, [
        { fileName: `${REMOTE_DEVICE}.json`, content },
      ]);
      expect(applied.status).toBe("merged");
      const after = repo.exportSyncRecords();
      expect(after.highlightPalette).toEqual(paletteBefore);
      expect(after.highlights.find((highlight) => highlight.id === "hl-real")).toMatchObject({
        color: "cerulean",
        updatedAt: "2099-02-01T00:00:00.000Z",
        deviceId: REMOTE_DEVICE,
      });
    }
  });

  it("restores v1/v2/v3 backups by synthesizing active default palette records and tombstoning absent local custom entries", async () => {
    for (const version of [1, 2, 3] as const) {
      const { repo } = await openRepo(SEED_DATA);
      const custom = await repo.createHighlightPaletteEntry({
        name: "Local Custom",
        color: "#3a7d44",
      });
      await repo.deleteHighlightPaletteEntry("coral-rose");
      const localBefore = repo.exportSyncRecords().highlightPalette;
      const customBefore = localBefore.find((entry) => entry.id === custom.id);
      const deletedDefaultBefore = localBefore.find((entry) => entry.id === "coral-rose");
      expect(customBefore).toBeDefined();
      expect(deletedDefaultBefore?.deletedAt).not.toBeNull();

      const legacyArchive = {
        books: [makeArchiveBook("book-archive")],
        collections: [],
        bookCollections: [],
        highlights: [makeArchiveHighlight("hl-legacy", "botanical-sage")],
        notes: [],
        bookmarks: [],
        ...(version === 1
          ? {}
          : {
              narrationSettings: [],
              pronunciationEntries: [],
              spokenPlaces: [],
            }),
      };
      repo.restoreLibraryBackup(legacyArchive as unknown as LibraryBackupRecords, {
        formatVersion: version,
      });

      const records = repo.exportSyncRecords();
      const expectedDefaults = createLegacyHighlightPaletteArchiveRecords();
      expect(records.highlightPalette).toHaveLength(6);
      for (const expected of expectedDefaults) {
        const restored = records.highlightPalette.find((entry) => entry.id === expected.id);
        expect(restored).toMatchObject({
          id: expected.id,
          name: expected.name,
          color: expected.color,
          sortOrder: expected.sortOrder,
          createdAt: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
          deletedAt: null,
          deviceId: repo.deviceId,
        });
        expect(Date.parse(restored?.updatedAt ?? "")).toBeGreaterThan(Date.parse(ARCHIVE_MAX));
      }
      const restoredDefault = records.highlightPalette.find((entry) => entry.id === "coral-rose");
      expect(Date.parse(restoredDefault?.updatedAt ?? "")).toBeGreaterThan(
        Date.parse(deletedDefaultBefore?.updatedAt ?? ""),
      );
      const restoredCustom = records.highlightPalette.find((entry) => entry.id === custom.id);
      expect(restoredCustom).toMatchObject({
        name: "Local Custom",
        color: "#3a7d44",
        createdAt: customBefore?.createdAt,
        deviceId: repo.deviceId,
      });
      expect(restoredCustom?.deletedAt).not.toBeNull();
      expect(restoredCustom?.deletedAt).toBe(restoredCustom?.updatedAt);
      expect(Date.parse(restoredCustom?.updatedAt ?? "")).toBeGreaterThan(Date.parse(ARCHIVE_MAX));

      const legacyHighlight = records.highlights.find((highlight) => highlight.id === "hl-legacy");
      expect(legacyHighlight).toMatchObject({
        color: "botanical-sage",
        deletedAt: null,
        deviceId: repo.deviceId,
      });
      const activePalette = await repo.listHighlightPalette();
      expect(activePalette.some((entry) => entry.id === "botanical-sage")).toBe(true);
      expect(activePalette.some((entry) => entry.id === custom.id)).toBe(false);
      const annotations = await repo.listAnnotations("book-archive");
      expect(annotations.map((annotation) => annotation.id)).toEqual(["hl-legacy"]);
      const created = await repo.createCollection({ name: "After Legacy Palette Restore" });
      const maxRestoredUpdatedAt = Math.max(
        ...records.highlightPalette.map((entry) => Date.parse(entry.updatedAt)),
      );
      expect(Date.parse(created.createdAt)).toBeGreaterThan(maxRestoredUpdatedAt);
    }
  });

  it("restores v4 active/tombstone/absent palette rows with fresh stamps, current device, preserved content/meta/seeds/formatting, and tolerates orphan Highlights", async () => {
    const { repo, userDataDir } = await openRepo(SEED_DATA);
    await repo.updateReaderFormatting({ surfaceTheme: "warm", fontSizePx: 22 });
    const custom = await repo.createHighlightPaletteEntry({
      name: "Local Custom",
      color: "#3a7d44",
    });
    await repo.deleteHighlightPaletteEntry("iris-plum");
    const paletteBefore = repo.exportSyncRecords().highlightPalette;
    const customBefore = paletteBefore.find((entry) => entry.id === custom.id);
    const metaBefore = withRawDb(userDataDir, (db) =>
      db.prepare("SELECT value FROM meta WHERE key = 'device_id'").get(),
    ) as { value: string };
    const seedBookBefore = withRawDb(userDataDir, (db) =>
      db.prepare("SELECT * FROM books WHERE id = 'book-local-seed'").get(),
    );
    const seedHighlightBefore = withRawDb(userDataDir, (db) =>
      db.prepare("SELECT * FROM highlights WHERE id = 'hl-seed'").get(),
    );
    const formattingBefore = withRawDb(userDataDir, (db) =>
      db.prepare("SELECT * FROM reader_formatting WHERE id = 'default'").get(),
    );

    const archivePaletteActive = makePaletteRecord({
      id: "hlc-archive-active",
      name: "Archive Active",
      color: "#112233",
      sortOrder: 7,
      createdAt: "2025-01-01T00:00:00.000Z",
    });
    const archivePaletteTombstone = makePaletteRecord({
      id: "hlc-archive-tombstone",
      name: "Archive Retired",
      color: "#445566",
      sortOrder: 8,
      createdAt: "2025-01-02T00:00:00.000Z",
      updatedAt: ARCHIVE_MAX,
      deletedAt: ARCHIVE_MAX,
    });
    repo.restoreLibraryBackup(
      emptyRecords({
        books: [makeArchiveBook("book-archive")],
        highlights: [
          makeArchiveHighlight("hl-orphan-missing", "hlc-missing"),
          makeArchiveHighlight("hl-orphan-tombstoned", "hlc-archive-tombstone"),
        ],
        highlightPalette: [archivePaletteTombstone, archivePaletteActive],
      }),
      { formatVersion: 4 },
    );

    const records = repo.exportSyncRecords();
    const restoredActive = records.highlightPalette.find(
      (entry) => entry.id === archivePaletteActive.id,
    );
    expect(restoredActive).toMatchObject({
      name: "Archive Active",
      color: "#112233",
      sortOrder: 7,
      createdAt: "2025-01-01T00:00:00.000Z",
      deletedAt: null,
      deviceId: repo.deviceId,
    });
    expect(Date.parse(restoredActive?.updatedAt ?? "")).toBeGreaterThan(Date.parse(ARCHIVE_MAX));

    const restoredTombstone = records.highlightPalette.find(
      (entry) => entry.id === archivePaletteTombstone.id,
    );
    expect(restoredTombstone).toMatchObject({
      name: "Archive Retired",
      color: "#445566",
      sortOrder: 8,
      createdAt: "2025-01-02T00:00:00.000Z",
      deletedAt: restoredTombstone?.updatedAt,
      deviceId: repo.deviceId,
    });
    expect(Date.parse(restoredTombstone?.updatedAt ?? "")).toBeGreaterThan(Date.parse(ARCHIVE_MAX));

    const absentPalette = records.highlightPalette.filter(
      (entry) => entry.id !== archivePaletteActive.id && entry.id !== archivePaletteTombstone.id,
    );
    expect(absentPalette.map((entry) => entry.id).sort()).toEqual(
      paletteBefore.map((entry) => entry.id).sort(),
    );
    for (const entry of absentPalette) {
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
      expect(Date.parse(entry.updatedAt)).toBeGreaterThan(Date.parse(ARCHIVE_MAX));
    }
    expect(customBefore).toBeDefined();
    expect(records.highlightPalette.map((entry) => entry.updatedAt)).toHaveLength(
      new Set(records.highlightPalette.map((entry) => entry.updatedAt)).size,
    );
    expect(await repo.listHighlightPalette()).toEqual([
      expect.objectContaining({ id: archivePaletteActive.id, name: "Archive Active" }),
    ]);

    const orphanAnnotations = await repo.listAnnotations("book-archive");
    expect(orphanAnnotations.map((annotation) => annotation.id).sort()).toEqual([
      "hl-orphan-missing",
      "hl-orphan-tombstoned",
    ]);
    expect(
      orphanAnnotations.find((annotation) => annotation.id === "hl-orphan-missing"),
    ).toMatchObject({ color: "hlc-missing" });
    expect(
      orphanAnnotations.find((annotation) => annotation.id === "hl-orphan-tombstoned"),
    ).toMatchObject({ color: "hlc-archive-tombstone" });

    expect(
      withRawDb(userDataDir, (db) =>
        db.prepare("SELECT value FROM meta WHERE key = 'device_id'").get(),
      ),
    ).toEqual(metaBefore);
    expect(
      withRawDb(userDataDir, (db) =>
        db.prepare("SELECT * FROM books WHERE id = 'book-local-seed'").get(),
      ),
    ).toEqual(seedBookBefore);
    expect(
      withRawDb(userDataDir, (db) =>
        db.prepare("SELECT * FROM highlights WHERE id = 'hl-seed'").get(),
      ),
    ).toEqual(seedHighlightBefore);
    expect(
      withRawDb(userDataDir, (db) =>
        db.prepare("SELECT * FROM reader_formatting WHERE id = 'default'").get(),
      ),
    ).toEqual(formattingBefore);
    await expect(repo.getReaderFormatting()).resolves.toMatchObject({
      surfaceTheme: "warm",
      fontSizePx: 22,
    });

    const created = await repo.createCollection({ name: "After v4 Palette Restore" });
    const maxRestoredUpdatedAt = Math.max(
      ...records.highlightPalette.map((entry) => Date.parse(entry.updatedAt)),
      ...(records.highlights
        .filter((highlight) => highlight.bookId === "book-archive")
        .map((highlight) => Date.parse(highlight.updatedAt)) ?? []),
    );
    expect(Date.parse(created.createdAt)).toBeGreaterThan(maxRestoredUpdatedAt);
  });

  it("accepts zero-active/tombstone-only palette restores and rejects invalid palette records before mutation", async () => {
    const { repo } = await openRepo(SEED_DATA);
    const custom = await repo.createHighlightPaletteEntry({
      name: "Local Custom",
      color: "#3a7d44",
    });
    const tombstoneOnly = emptyRecords({
      highlightPalette: [
        makePaletteRecord({
          id: "hlc-only-tombstone",
          name: "Only Tombstone",
          color: "#112233",
          sortOrder: 9,
          updatedAt: ARCHIVE_MAX,
          deletedAt: ARCHIVE_MAX,
        }),
      ],
    });
    repo.restoreLibraryBackup(tombstoneOnly, { formatVersion: 4 });
    expect(await repo.listHighlightPalette()).toEqual([]);
    const afterTombstoneOnly = repo.exportSyncRecords().highlightPalette;
    expect(afterTombstoneOnly.every((entry) => entry.deletedAt !== null)).toBe(true);
    expect(afterTombstoneOnly.find((entry) => entry.id === custom.id)?.deletedAt).not.toBeNull();
    expect(
      afterTombstoneOnly.find((entry) => entry.id === "botanical-sage")?.deletedAt,
    ).not.toBeNull();

    repo.restoreLibraryBackup(emptyRecords({ highlightPalette: [] }), { formatVersion: 4 });
    expect(await repo.listHighlightPalette()).toEqual([]);
    const afterEmpty = repo.exportSyncRecords().highlightPalette;
    expect(afterEmpty.every((entry) => entry.deletedAt !== null)).toBe(true);
    expect(afterEmpty.map((entry) => entry.id).sort()).toEqual(
      afterTombstoneOnly.map((entry) => entry.id).sort(),
    );

    const beforeInvalid = repo.exportSyncRecords();
    expect(() =>
      repo.restoreLibraryBackup(
        emptyRecords({
          highlightPalette: [
            makePaletteRecord({
              id: "hlc-invalid",
              color: "#ABCDEF",
            }),
          ],
        }),
        { formatVersion: 4 },
      ),
    ).toThrow();
    expect(repo.exportSyncRecords()).toEqual(beforeInvalid);

    const overCap = Array.from({ length: 257 }, (_, index) =>
      makePaletteRecord({ id: `hlc-${String(index).padStart(3, "0")}` }),
    );
    expect(() =>
      repo.restoreLibraryBackup(emptyRecords({ highlightPalette: overCap }), { formatVersion: 4 }),
    ).toThrow();
    expect(repo.exportSyncRecords()).toEqual(beforeInvalid);
  });

  it("rolls back palette and Highlight rows together when a v4 restore transaction fails", async () => {
    const { repo, userDataDir } = await openRepo(SEED_DATA);
    const before = repo.exportSyncRecords();
    const failDb = new Database(join(userDataDir, "library.db"));
    try {
      failDb.exec(`
        CREATE TRIGGER fail_restore_palette
        BEFORE INSERT ON highlight_palette
        WHEN NEW.id = 'hlc-archive-active'
        BEGIN
          SELECT RAISE(ABORT, 'restore palette failed');
        END;
      `);
    } finally {
      failDb.close();
    }

    expect(() =>
      repo.restoreLibraryBackup(
        emptyRecords({
          books: [makeArchiveBook("book-archive")],
          highlights: [makeArchiveHighlight("hl-archive", "hlc-archive-active")],
          highlightPalette: [
            makePaletteRecord({
              id: "hlc-archive-active",
              name: "Archive Active",
              color: "#112233",
            }),
          ],
        }),
        { formatVersion: 4 },
      ),
    ).toThrow();
    expect(repo.exportSyncRecords()).toEqual(before);

    const cleanupDb = new Database(join(userDataDir, "library.db"));
    try {
      cleanupDb.exec("DROP TRIGGER fail_restore_palette");
    } finally {
      cleanupDb.close();
    }
  });

  it("propagates atomic palette reassignment metadata so simulated devices converge Highlights consistently", async () => {
    const deviceA = await openRepo(SEED_DATA);
    const deviceB = await openRepo(SEED_DATA);
    const custom = await deviceA.repo.createHighlightPaletteEntry({
      name: "Reassign Blue",
      color: "#3a7d44",
    });
    await deviceA.repo.updateHighlight("hl-real", { color: custom.id });
    expect(applySnapshot(deviceA.repo, deviceB.repo).status).toBe("merged");
    expect(
      (await deviceB.repo.listAnnotations("book-real")).find(
        (annotation) => annotation.id === "hl-real",
      ),
    ).toMatchObject({ color: custom.id });

    const deleteResult = await deviceA.repo.deleteHighlightPaletteEntry(custom.id, {
      reassignTo: "cerulean",
    });
    expect(deleteResult).toEqual({ status: "reassigned", reassignedHighlightCount: 1 });
    applySnapshot(deviceA.repo, deviceB.repo, "2026-12-21T05:00:00.000Z");

    const deviceARecords = deviceA.repo.exportSyncRecords();
    const deviceBRecords = deviceB.repo.exportSyncRecords();
    expect(deviceBRecords.highlightPalette).toEqual(deviceARecords.highlightPalette);
    expect(deviceBRecords.highlights.find((highlight) => highlight.id === "hl-real")).toEqual(
      deviceARecords.highlights.find((highlight) => highlight.id === "hl-real"),
    );
    const convergedHighlight = (await deviceB.repo.listAnnotations("book-real")).find(
      (annotation) => annotation.id === "hl-real",
    );
    expect(convergedHighlight).toMatchObject({
      color: "cerulean",
      updatedAt: expect.any(String),
    });
    expect(convergedHighlight?.updatedAt).toBe(
      (await deviceA.repo.listAnnotations("book-real")).find(
        (annotation) => annotation.id === "hl-real",
      )?.updatedAt,
    );
    expect(await deviceB.repo.listHighlightPalette()).toEqual(
      await deviceA.repo.listHighlightPalette(),
    );
    expect(
      deviceB.repo.exportSyncRecords().highlightPalette.find((entry) => entry.id === custom.id)
        ?.deletedAt,
    ).not.toBeNull();
  });
});
