import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Book, LibrarySeedData, SyncRecords } from "@tranquility/shared";
import {
  LibraryRpcRequestSchema,
  SyncRecordsSchema,
  pronunciationEntryId,
} from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { dispatchLibraryRpc } from "../src/main/core/library-ipc.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import { SYNC_ENTITY_REGISTRY } from "../src/main/core/sync-registry.js";
import type { SyncStoragePort } from "../src/main/core/sync-storage-port.js";
import { createIpcLibraryRepository } from "../src/renderer/src/lib/ipc-library-repository.js";

const REAL_SHA = "a".repeat(64);
const REMOTE_DEVICE = "device-remote";

const REAL_BOOK: Book = {
  id: "book-real",
  title: "Real Imported Book",
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256: REAL_SHA,
  coverSha256: null,
  coverExt: null,
  collectionIds: ["col-real"],
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "chapter-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  pendingBlobs: [],
  resumeQuote: "A quiet desk.",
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

const LOCAL_SEED_BOOK: Book = {
  ...REAL_BOOK,
  id: "book-local-seed",
  title: "Starter Seed Book",
  epubSha256: null,
  collectionIds: [],
};

const SYNC_FIXTURE_SEED: LibrarySeedData = {
  books: [REAL_BOOK, LOCAL_SEED_BOOK],
  collections: [
    {
      id: "col-real",
      name: "Field Notes",
      parentId: null,
      createdAt: "2026-11-15T10:00:00.000Z",
    },
  ],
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
  ],
  notes: [
    {
      id: "note-real",
      type: "note",
      bookId: "book-real",
      highlightId: "hl-real",
      body: "Opening image.",
      createdAt: "2026-12-09T19:12:00.000Z",
      updatedAt: "2026-12-09T19:12:00.000Z",
    },
  ],
  bookmarks: [
    {
      id: "bm-real",
      type: "bookmark",
      bookId: "book-real",
      anchor: {
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        chapterId: "chapter-1",
        pageNumber: 12,
      },
      label: "Chapter stop",
      createdAt: "2026-12-10T09:30:00.000Z",
    },
  ],
};

describe("SQLite sync storage port", () => {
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

  it("exports only the explicit syncable allowlist with raw metadata and tombstones", async () => {
    const { repo, storage, userDataDir } = await openRepo();
    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    let deviceId = "";
    try {
      const meta = inspectDb.prepare("SELECT value FROM meta WHERE key = 'device_id'").get() as {
        value: string;
      };
      deviceId = meta.value;
    } finally {
      inspectDb.close();
    }

    const exported = SyncRecordsSchema.parse(storage.exportSyncRecords());
    expect(storage.deviceId).toBe(deviceId);
    expect(Object.keys(exported).sort()).toEqual([
      "bookCollections",
      "bookmarks",
      "books",
      "collections",
      "highlightPalette",
      "highlights",
      "narrationSettings",
      "notes",
      "pronunciationEntries",
      "spokenPlaces",
    ]);

    expect(exported.books.map((book) => book.id)).toEqual(["book-real"]);
    const exportedBook = exported.books[0];
    expect(exportedBook).toMatchObject({
      id: "book-real",
      epubSha256: REAL_SHA,
      addedAt: "2026-11-16T08:00:00.000Z",
      deletedAt: null,
      deviceId,
    });
    expect("collectionIds" in (exportedBook as Record<string, unknown>)).toBe(false);
    expect("annotationCount" in (exportedBook as Record<string, unknown>)).toBe(false);
    expect("updatedAt" in (exportedBook as Record<string, unknown>)).toBe(true);

    expect(exported.collections.map((collection) => collection.id)).toEqual(["col-real"]);
    expect(exported.bookCollections).toEqual([
      expect.objectContaining({
        id: "book-real::col-real",
        bookId: "book-real",
        collectionId: "col-real",
        deletedAt: null,
        deviceId,
      }),
    ]);
    expect(exported.highlights.map((highlight) => highlight.id)).toEqual(["hl-real"]);
    expect(exported.notes.map((note) => note.id)).toEqual(["note-real"]);
    expect(exported.bookmarks.map((bookmark) => bookmark.id)).toEqual(["bm-real"]);
    expect(JSON.stringify(exported)).not.toContain("book-local-seed");
    expect(JSON.stringify(exported)).not.toContain("reader_formatting");
    expect(JSON.stringify(exported)).not.toContain("seeded_v1");

    await repo.deleteBookmark("bm-real");
    await repo.deleteHighlight("hl-real");
    await repo.removeBook("book-real");
    await repo.removeBook("book-local-seed");

    const withTombstones = SyncRecordsSchema.parse(storage.exportSyncRecords());
    expect(withTombstones.books.map((book) => book.id)).toEqual(["book-real"]);
    expect(withTombstones.books[0]?.deletedAt).not.toBeNull();
    expect(withTombstones.books[0]?.epubSha256).toBe(REAL_SHA);
    expect(withTombstones.bookCollections[0]?.deletedAt).not.toBeNull();
    expect(withTombstones.collections[0]?.deletedAt).toBeNull();
    expect(withTombstones.highlights[0]?.deletedAt).not.toBeNull();
    expect(withTombstones.notes[0]?.deletedAt).not.toBeNull();
    expect(withTombstones.bookmarks[0]?.deletedAt).not.toBeNull();
    expect(JSON.stringify(withTombstones)).not.toContain("book-local-seed");
  });

  it("projects Highlight palette active/tombstone rows, merges them by LWW, and uses palette timestamps in the watermark", async () => {
    const { repo, storage, userDataDir } = await openRepo();
    const initial = storage.exportSyncRecords().highlightPalette;
    expect(initial.map((entry) => entry.id)).toEqual([
      "botanical-sage",
      "cerulean",
      "coral-rose",
      "iris-plum",
      "seafoam-teal",
    ]);
    expect(initial.find((entry) => entry.id === "botanical-sage")).toEqual({
      id: "botanical-sage",
      name: "Botanical Sage",
      color: "#597D58",
      sortOrder: 0,
      createdAt: "2000-01-01T00:00:00.000Z",
      updatedAt: "2000-01-01T00:00:00.000Z",
      deletedAt: null,
      deviceId: "00000000-0000-0000-0000-000000000000",
    });

    const custom = await repo.createHighlightPaletteEntry({
      name: "Study Blue",
      color: "#3a7d44",
    });
    await repo.updateHighlightPaletteEntry(custom.id, { name: "Ocean", color: "#224466" });
    await repo.deleteHighlightPaletteEntry(custom.id);
    const exported = storage.exportSyncRecords().highlightPalette;
    const tombstone = exported.find((entry) => entry.id === custom.id);
    expect(Object.keys(tombstone ?? {}).sort()).toEqual([
      "color",
      "createdAt",
      "deletedAt",
      "deviceId",
      "id",
      "name",
      "sortOrder",
      "updatedAt",
    ]);
    expect(tombstone).toMatchObject({
      id: custom.id,
      name: "Ocean",
      color: "#224466",
      sortOrder: 5,
      deviceId: storage.deviceId,
    });
    expect(tombstone?.deletedAt).toBe(tombstone?.updatedAt);

    const remoteUpdate = SyncRecordsSchema.parse({
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      highlightPalette: [
        {
          ...tombstone,
          name: "Remote Ocean",
          color: "#112233",
          updatedAt: "2099-08-01T00:00:00.000Z",
          deletedAt: null,
          deviceId: "device-remote",
        },
      ],
    });
    expect(storage.writeSyncMerge(remoteUpdate)).toBe(true);
    expect(
      (await repo.listHighlightPalette()).find((entry) => entry.id === custom.id),
    ).toMatchObject({ name: "Remote Ocean", color: "#112233" });
    const staleUpdate = SyncRecordsSchema.parse({
      ...remoteUpdate,
      highlightPalette: [
        {
          ...remoteUpdate.highlightPalette[0],
          name: "Stale",
          updatedAt: "2020-01-01T00:00:00.000Z",
          deviceId: "other-device",
        },
      ],
    });
    expect(storage.writeSyncMerge(staleUpdate)).toBe(false);
    expect((await repo.listHighlightPalette()).find((entry) => entry.id === custom.id)?.name).toBe(
      "Remote Ocean",
    );

    repo.close();
    openRepos.splice(openRepos.indexOf(repo), 1);
    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      rawDb
        .prepare("UPDATE highlight_palette SET updated_at = ?, deleted_at = ? WHERE id = ?")
        .run("2099-10-01T00:00:00.000Z", "2099-10-01T00:00:00.000Z", custom.id);
    } finally {
      rawDb.close();
    }
    const reopened = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
      seed: SYNC_FIXTURE_SEED,
    });
    openRepos.push(reopened);
    const created = await reopened.createCollection({ name: "After Palette Watermark" });
    expect(Date.parse(created.createdAt)).toBeGreaterThan(Date.parse("2099-10-01T00:00:00.000Z"));
  });

  it("writes merge winners transactionally preserving timestamps and device IDs, then advances the local clock", async () => {
    const { repo, storage, userDataDir } = await openRepo();
    const localDeviceId = storage.deviceId;
    const remoteMaxUpdatedAt = "2099-02-01T00:00:00.000Z";

    const inspectBefore = new Database(join(userDataDir, "library.db"), { readonly: true });
    let seedBookBefore: Record<string, unknown> | undefined;
    let formattingBefore: Record<string, unknown> | undefined;
    try {
      seedBookBefore = inspectBefore
        .prepare("SELECT title, updated_at, deleted_at, device_id FROM books WHERE id = ?")
        .get("book-local-seed") as Record<string, unknown>;
      formattingBefore = inspectBefore
        .prepare(
          "SELECT formatting_json, updated_at, device_id FROM reader_formatting WHERE id = 'default'",
        )
        .get() as Record<string, unknown>;
    } finally {
      inspectBefore.close();
    }

    const remoteBook = {
      id: "book-remote",
      title: "Remote Arrival",
      author: "Remote Author",
      category: "Fiction",
      coverTone: "plum" as const,
      epubSha256: "c".repeat(64),
      coverSha256: "d".repeat(64),
      coverExt: "webp" as const,
      totalPages: 40,
      currentPage: 20,
      progressPercent: 50,
      currentChapterId: "remote-ch-1",
      currentCfi: "epubcfi(/6/2!/4/2/1:0)",
      chapters: [
        {
          id: "remote-ch-1",
          title: "Remote Chapter",
          order: 0,
          startPage: 1,
          endPage: 40,
          parentChapterId: null,
          pages: [
            {
              pageNumber: 1,
              cfi: "epubcfi(/6/2!/4/2/1:0)",
              paragraphs: ["Remote paragraph."],
            },
          ],
        },
      ],
      addedAt: "2099-01-01T00:00:00.000Z",
      lastOpenedAt: "2099-01-02T00:00:00.000Z",
      updatedAt: "2099-01-02T00:00:00.000Z",
      deletedAt: null,
      deviceId: REMOTE_DEVICE,
    };

    const records = SyncRecordsSchema.parse({
      books: [
        {
          ...remoteBook,
          id: "book-real",
          title: "Updated by Remote",
          updatedAt: "2099-01-05T00:00:00.000Z",
          lastOpenedAt: "2099-01-05T00:00:00.000Z",
        },
        remoteBook,
        {
          ...remoteBook,
          id: "book-local-seed",
          title: "Hijacked Seed",
          epubSha256: "e".repeat(64),
          updatedAt: remoteMaxUpdatedAt,
        },
      ],
      collections: [
        {
          id: "col-real",
          name: "Remote Collection Name",
          parentId: null,
          createdAt: "2026-11-15T10:00:00.000Z",
          updatedAt: "2099-01-10T00:00:00.000Z",
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
        {
          id: "col-remote-tombstone",
          name: "Deleted Remote Collection",
          parentId: null,
          createdAt: "2099-01-01T00:00:00.000Z",
          updatedAt: remoteMaxUpdatedAt,
          deletedAt: remoteMaxUpdatedAt,
          deviceId: REMOTE_DEVICE,
        },
      ],
      bookCollections: [
        {
          id: "book-real::col-real",
          bookId: "book-real",
          collectionId: "col-real",
          createdAt: "2026-11-15T10:00:00.000Z",
          updatedAt: "2099-01-11T00:00:00.000Z",
          deletedAt: "2099-01-11T00:00:00.000Z",
          deviceId: REMOTE_DEVICE,
        },
        {
          id: "book-remote::col-real",
          bookId: "book-remote",
          collectionId: "col-real",
          createdAt: "2099-01-01T00:00:00.000Z",
          updatedAt: "2099-01-12T00:00:00.000Z",
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
      ],
      highlights: [
        {
          id: "hl-real",
          bookId: "book-real",
          color: "coral-rose",
          anchor: {
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
            chapterId: "chapter-1",
            pageNumber: 1,
            quote: "Early light",
          },
          createdAt: "2026-12-09T19:10:00.000Z",
          updatedAt: "2099-01-13T00:00:00.000Z",
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
      ],
      notes: [
        {
          id: "note-real",
          bookId: "book-real",
          highlightId: "hl-real",
          body: "Remote note body.",
          createdAt: "2026-12-09T19:12:00.000Z",
          updatedAt: "2099-01-14T00:00:00.000Z",
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
      ],
      bookmarks: [
        {
          id: "bm-real",
          bookId: "book-real",
          anchor: {
            cfi: "epubcfi(/6/4!/4/2/1:0)",
            chapterId: "chapter-1",
            pageNumber: 12,
          },
          label: null,
          createdAt: "2026-12-10T09:30:00.000Z",
          updatedAt: "2099-01-15T00:00:00.000Z",
          deletedAt: "2099-01-15T00:00:00.000Z",
          deviceId: REMOTE_DEVICE,
        },
      ],
    });

    let committedCount = 0;
    let titleObservedAfterCommit = "";
    storage.writeSyncMerge(records, {
      onCommitted: () => {
        committedCount += 1;
        titleObservedAfterCommit =
          storage.exportSyncRecords().books.find((book) => book.id === "book-real")?.title ?? "";
      },
    });
    expect(committedCount).toBe(1);
    expect(titleObservedAfterCommit).toBe("Updated by Remote");

    const inspectAfter = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const realBookRow = inspectAfter
        .prepare("SELECT title, updated_at, deleted_at, device_id FROM books WHERE id = ?")
        .get("book-real") as Record<string, unknown>;
      expect(realBookRow).toEqual({
        title: "Updated by Remote",
        updated_at: "2099-01-05T00:00:00.000Z",
        deleted_at: null,
        device_id: REMOTE_DEVICE,
      });

      const remoteCollection = inspectAfter
        .prepare("SELECT name, updated_at, deleted_at, device_id FROM collections WHERE id = ?")
        .get("col-remote-tombstone") as Record<string, unknown>;
      expect(remoteCollection).toEqual({
        name: "Deleted Remote Collection",
        updated_at: remoteMaxUpdatedAt,
        deleted_at: remoteMaxUpdatedAt,
        device_id: REMOTE_DEVICE,
      });

      const linkRow = inspectAfter
        .prepare("SELECT updated_at, deleted_at, device_id FROM book_collections WHERE id = ?")
        .get("book-real::col-real") as Record<string, unknown>;
      expect(linkRow).toEqual({
        updated_at: "2099-01-11T00:00:00.000Z",
        deleted_at: "2099-01-11T00:00:00.000Z",
        device_id: REMOTE_DEVICE,
      });

      const highlightRow = inspectAfter
        .prepare("SELECT color, updated_at, device_id FROM highlights WHERE id = ?")
        .get("hl-real") as Record<string, unknown>;
      expect(highlightRow).toEqual({
        color: "coral-rose",
        updated_at: "2099-01-13T00:00:00.000Z",
        device_id: REMOTE_DEVICE,
      });

      const noteRow = inspectAfter
        .prepare("SELECT body, updated_at, device_id FROM notes WHERE id = ?")
        .get("note-real") as Record<string, unknown>;
      expect(noteRow).toEqual({
        body: "Remote note body.",
        updated_at: "2099-01-14T00:00:00.000Z",
        device_id: REMOTE_DEVICE,
      });

      const bookmarkRow = inspectAfter
        .prepare("SELECT label, updated_at, deleted_at, device_id FROM bookmarks WHERE id = ?")
        .get("bm-real") as Record<string, unknown>;
      expect(bookmarkRow).toEqual({
        label: null,
        updated_at: "2099-01-15T00:00:00.000Z",
        deleted_at: "2099-01-15T00:00:00.000Z",
        device_id: REMOTE_DEVICE,
      });

      expect(
        inspectAfter
          .prepare("SELECT title, updated_at, deleted_at, device_id FROM books WHERE id = ?")
          .get("book-local-seed"),
      ).toEqual(seedBookBefore);
      expect(
        inspectAfter
          .prepare(
            "SELECT formatting_json, updated_at, device_id FROM reader_formatting WHERE id = 'default'",
          )
          .get(),
      ).toEqual(formattingBefore);
    } finally {
      inspectAfter.close();
    }

    expect(() =>
      storage.writeSyncMerge({
        ...records,
        books: [
          {
            ...remoteBook,
            id: "book-local-seed",
            epubSha256: null,
          },
        ],
      } as unknown as SyncRecords),
    ).toThrow();

    const localCollection = await repo.createCollection({ name: "After Merge" });
    expect(Date.parse(localCollection.createdAt)).toBeGreaterThan(Date.parse(remoteMaxUpdatedAt));

    const renamed = await repo.updateCollection("col-real", { name: "Local Rename" });
    expect(renamed.name).toBe("Local Rename");
    const inspectLocalEdit = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const renamedRow = inspectLocalEdit
        .prepare("SELECT name, updated_at, device_id FROM collections WHERE id = ?")
        .get("col-real") as { name: string; updated_at: string; device_id: string };
      expect(renamedRow.name).toBe("Local Rename");
      expect(Date.parse(renamedRow.updated_at)).toBeGreaterThan(Date.parse(remoteMaxUpdatedAt));
      expect(renamedRow.device_id).toBe(localDeviceId);
      const seedRowAfter = inspectLocalEdit
        .prepare("SELECT title, updated_at, deleted_at, device_id FROM books WHERE id = ?")
        .get("book-local-seed");
      expect(seedRowAfter).toEqual(seedBookBefore);
    } finally {
      inspectLocalEdit.close();
    }

    const remoteHighlight = await repo.createHighlight({
      bookId: "book-remote",
      color: "seafoam-teal",
      anchor: {
        cfi: "epubcfi(/6/2!/4/2,/1:0,/1:6)",
        chapterId: "remote-ch-1",
        pageNumber: 1,
        quote: "Remote",
      },
    });
    const remoteNote = await repo.createNote({
      bookId: "book-remote",
      highlightId: remoteHighlight.id,
      body: "Cascade check.",
    });
    await repo.removeBook("book-remote");
    const inspectCascade = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      for (const [table, id] of [
        ["books", "book-remote"],
        ["highlights", remoteHighlight.id],
        ["notes", remoteNote.id],
      ] as const) {
        const row = inspectCascade
          .prepare(`SELECT deleted_at, updated_at, device_id FROM ${table} WHERE id = ?`)
          .get(id) as { deleted_at: string | null; updated_at: string; device_id: string };
        expect(row.deleted_at).not.toBeNull();
        expect(Date.parse(row.updated_at)).toBeGreaterThan(Date.parse(remoteMaxUpdatedAt));
        expect(row.device_id).toBe(localDeviceId);
      }
    } finally {
      inspectCascade.close();
    }
  });

  it("rolls back the merge transaction and leaves the clock untouched on failure", async () => {
    const { repo, storage, userDataDir } = await openRepo();
    const db = new Database(join(userDataDir, "library.db"));
    db.exec(`
      CREATE TRIGGER fail_remote_note BEFORE INSERT ON notes
      BEGIN
        SELECT RAISE(ABORT, 'simulated merge failure');
      END;
    `);
    db.close();

    const records = SyncRecordsSchema.parse({
      books: [],
      collections: [
        {
          id: "col-should-rollback",
          name: "Rollback Collection",
          parentId: null,
          createdAt: "2099-03-01T00:00:00.000Z",
          updatedAt: "2099-03-01T00:00:00.000Z",
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
      ],
      bookCollections: [],
      highlights: [],
      notes: [
        {
          id: "note-should-rollback",
          bookId: "book-real",
          highlightId: "missing-highlight",
          body: "Will fail trigger.",
          createdAt: "2099-03-01T00:00:00.000Z",
          updatedAt: "2099-03-01T00:00:00.000Z",
          deletedAt: null,
          deviceId: REMOTE_DEVICE,
        },
      ],
      bookmarks: [],
    });

    let committed = false;
    expect(() =>
      storage.writeSyncMerge(records, {
        onCommitted: () => {
          committed = true;
        },
      }),
    ).toThrow(/simulated merge failure/);
    expect(committed).toBe(false);

    const inspect = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(
        inspect.prepare("SELECT id FROM collections WHERE id = ?").get("col-should-rollback"),
      ).toBeUndefined();
      expect(
        inspect.prepare("SELECT id FROM notes WHERE id = ?").get("note-should-rollback"),
      ).toBeUndefined();
    } finally {
      inspect.close();
    }

    const localCollection = await repo.createCollection({ name: "Clock Unchanged" });
    expect(Date.parse(localCollection.createdAt)).toBeLessThan(
      Date.parse("2099-03-01T00:00:00.000Z"),
    );
  });

  it("initializes the monotonic clock on open from all registered syncable tables including tombstones", async () => {
    const userDataDir = createTempDir();
    const first = await openRepo(userDataDir);
    const mergedTombstoneAt = "2099-04-01T00:00:00.000Z";
    first.storage.writeSyncMerge(
      SyncRecordsSchema.parse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [
          {
            id: "bm-real",
            bookId: "book-real",
            anchor: {
              cfi: "epubcfi(/6/4!/4/2/1:0)",
              chapterId: "chapter-1",
              pageNumber: 12,
            },
            label: "Chapter stop",
            createdAt: "2026-12-10T09:30:00.000Z",
            updatedAt: mergedTombstoneAt,
            deletedAt: mergedTombstoneAt,
            deviceId: REMOTE_DEVICE,
          },
        ],
      }),
    );
    first.repo.close();
    openRepos.splice(openRepos.indexOf(first.repo), 1);

    const second = await openRepo(userDataDir);
    expect(second.storage.deviceId).toBe(first.storage.deviceId);
    const afterReopen = await second.repo.createCollection({ name: "After Reopen" });
    expect(Date.parse(afterReopen.createdAt)).toBeGreaterThan(Date.parse(mergedTombstoneAt));
    second.repo.close();
    openRepos.splice(openRepos.indexOf(second.repo), 1);

    const futureByTable: Array<[string, string, boolean]> = [
      ["books", "2099-05-01T00:00:00.000Z", false],
      ["collections", "2099-05-02T00:00:00.000Z", false],
      ["book_collections", "2099-05-03T00:00:00.000Z", false],
      ["highlights", "2099-05-04T00:00:00.000Z", false],
      ["notes", "2099-05-05T00:00:00.000Z", false],
      ["bookmarks", "2099-05-06T00:00:00.000Z", true],
    ];
    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      for (const [table, updatedAt, tombstone] of futureByTable) {
        if (table === "books") {
          rawDb
            .prepare("UPDATE books SET updated_at = ?, deleted_at = NULL WHERE id = ?")
            .run(updatedAt, "book-real");
        } else if (table === "collections") {
          rawDb
            .prepare("UPDATE collections SET updated_at = ? WHERE id = ?")
            .run(updatedAt, "col-real");
        } else if (table === "book_collections") {
          rawDb
            .prepare("UPDATE book_collections SET updated_at = ? WHERE id = ?")
            .run(updatedAt, "book-real::col-real");
        } else if (table === "highlights") {
          rawDb
            .prepare("UPDATE highlights SET updated_at = ? WHERE id = ?")
            .run(updatedAt, "hl-real");
        } else if (table === "notes") {
          rawDb.prepare("UPDATE notes SET updated_at = ? WHERE id = ?").run(updatedAt, "note-real");
        } else if (table === "bookmarks") {
          rawDb
            .prepare("UPDATE bookmarks SET updated_at = ?, deleted_at = ? WHERE id = ?")
            .run(updatedAt, tombstone ? updatedAt : null, "bm-real");
        }
      }
      rawDb
        .prepare("UPDATE reader_formatting SET updated_at = ? WHERE id = 'default'")
        .run("2099-12-01T00:00:00.000Z");
    } finally {
      rawDb.close();
    }

    const third = await openRepo(userDataDir);
    expect(third.storage.deviceId).toBe(first.storage.deviceId);
    const afterRawReopen = await third.repo.createCollection({ name: "After Raw Reopen" });
    expect(Date.parse(afterRawReopen.createdAt)).toBeGreaterThan(
      Date.parse("2099-05-06T00:00:00.000Z"),
    );
    expect(Date.parse(afterRawReopen.createdAt)).toBeLessThan(
      Date.parse("2099-12-01T00:00:00.000Z"),
    );
  });

  it("registers only the explicit syncable tables with sync-ready columns", () => {
    expect(
      SYNC_ENTITY_REGISTRY.map((registration) => ({
        entity: registration.entity,
        tableName: registration.tableName,
        createdAtColumn: registration.createdAtColumn,
      })),
    ).toEqual([
      { entity: "books", tableName: "books", createdAtColumn: "added_at" },
      { entity: "collections", tableName: "collections", createdAtColumn: "created_at" },
      {
        entity: "bookCollections",
        tableName: "book_collections",
        createdAtColumn: "created_at",
      },
      { entity: "highlights", tableName: "highlights", createdAtColumn: "created_at" },
      { entity: "notes", tableName: "notes", createdAtColumn: "created_at" },
      { entity: "bookmarks", tableName: "bookmarks", createdAtColumn: "created_at" },
      {
        entity: "highlightPalette",
        tableName: "highlight_palette",
        createdAtColumn: "created_at",
      },
      {
        entity: "pronunciationEntries",
        tableName: "pronunciation_entries",
        createdAtColumn: "created_at",
      },
      {
        entity: "narrationSettings",
        tableName: "narration_settings",
        createdAtColumn: "created_at",
      },
      { entity: "spokenPlaces", tableName: "spoken_places", createdAtColumn: "created_at" },
    ]);
    for (const registration of SYNC_ENTITY_REGISTRY) {
      expect(registration.requiredColumns).toEqual(
        expect.arrayContaining([
          "id",
          registration.createdAtColumn,
          "updated_at",
          "deleted_at",
          "device_id",
        ]),
      );
      expect(registration.tableName).not.toBe("reader_formatting");
      expect(registration.tableName).not.toBe("meta");
    }
    expect(
      SYNC_ENTITY_REGISTRY.find((registration) => registration.entity === "collections")
        ?.requiredColumns,
    ).toEqual([
      "id",
      "created_at",
      "parent_id",
      "icon_json",
      "updated_at",
      "deleted_at",
      "device_id",
    ]);
  });

  it("keeps raw sync metadata and tombstones out of renderer-facing Library seams", async () => {
    const { repo, storage } = await openRepo();
    const books = await repo.listBooks();
    expect(books.length).toBeGreaterThan(0);
    for (const book of books) {
      expect("deviceId" in book).toBe(false);
      expect("deletedAt" in book).toBe(false);
      expect("updatedAt" in book).toBe(false);
    }
    const annotations = await repo.listAnnotations("book-real");
    expect(annotations.length).toBeGreaterThan(0);
    for (const annotation of annotations) {
      expect("deviceId" in annotation).toBe(false);
      expect("deletedAt" in annotation).toBe(false);
    }

    const [realBook] = storage.exportSyncRecords().books;
    if (!realBook) {
      throw new Error("Expected exported real book");
    }
    storage.writeSyncMerge(
      SyncRecordsSchema.parse({
        books: [
          {
            ...realBook,
            updatedAt: "2099-06-01T00:00:00.000Z",
            deletedAt: "2099-06-01T00:00:00.000Z",
            deviceId: REMOTE_DEVICE,
          },
        ],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
      }),
    );
    expect(await repo.getBook("book-real")).toBeNull();
    expect((await repo.listBooks()).some((book) => book.id === "book-real")).toBe(false);
    await expect(repo.listAnnotations("book-real")).rejects.toThrow(/not found/i);

    expect(LibraryRpcRequestSchema.safeParse({ method: "exportSyncRecords" }).success).toBe(false);
    expect(LibraryRpcRequestSchema.safeParse({ method: "writeSyncMerge" }).success).toBe(false);
    const bridgeRepo = createIpcLibraryRepository({});
    expect(Object.keys(bridgeRepo)).not.toContain("exportSyncRecords");
    expect(Object.keys(bridgeRepo)).not.toContain("writeSyncMerge");
    expect(Object.keys(bridgeRepo)).not.toContain("deviceId");
    await expect(
      Promise.resolve().then(() =>
        dispatchLibraryRpc(repo, { method: "exportSyncRecords" }, () => undefined),
      ),
    ).rejects.toThrow();
  });

  it("excludes child records tied to local-only seed books and ignores remote children targeting them", async () => {
    const { repo, storage, userDataDir } = await openRepo();
    await repo.assignBookToCollection("book-local-seed", "col-real");
    const seedHighlight = await repo.createHighlight({
      bookId: "book-local-seed",
      color: "cerulean",
      anchor: {
        cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
        chapterId: "chapter-1",
        pageNumber: 1,
        quote: "Early",
      },
    });
    const seedNote = await repo.createNote({
      bookId: "book-local-seed",
      highlightId: seedHighlight.id,
      body: "Seed note.",
    });
    const seedBookmark = await repo.createBookmark({
      bookId: "book-local-seed",
      anchor: {
        cfi: "epubcfi(/6/2!/4/2/1:0)",
        chapterId: "chapter-1",
        pageNumber: 1,
      },
      label: "Seed bookmark",
    });

    const exported = storage.exportSyncRecords();
    expect(exported.books.map((book) => book.id)).toEqual(["book-real"]);
    expect(exported.bookCollections.every((link) => link.bookId !== "book-local-seed")).toBe(true);
    expect(exported.highlights.every((highlight) => highlight.bookId !== "book-local-seed")).toBe(
      true,
    );
    expect(exported.notes.every((note) => note.bookId !== "book-local-seed")).toBe(true);
    expect(exported.bookmarks.every((bookmark) => bookmark.bookId !== "book-local-seed")).toBe(
      true,
    );
    expect(exported.bookCollections.some((link) => link.bookId === "book-real")).toBe(true);
    expect(exported.highlights.some((highlight) => highlight.bookId === "book-real")).toBe(true);
    expect(exported.notes.some((note) => note.bookId === "book-real")).toBe(true);
    expect(exported.bookmarks.some((bookmark) => bookmark.bookId === "book-real")).toBe(true);

    storage.writeSyncMerge(
      SyncRecordsSchema.parse({
        books: [],
        collections: [],
        bookCollections: [
          {
            id: "book-local-seed::col-real",
            bookId: "book-local-seed",
            collectionId: "col-real",
            createdAt: "2099-01-01T00:00:00.000Z",
            updatedAt: "2099-01-02T00:00:00.000Z",
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
        ],
        highlights: [
          {
            id: "hl-seed-remote",
            bookId: "book-local-seed",
            color: "coral-rose",
            anchor: {
              cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
              chapterId: "chapter-1",
              pageNumber: 1,
              quote: "Early",
            },
            createdAt: "2099-01-03T00:00:00.000Z",
            updatedAt: "2099-01-03T00:00:00.000Z",
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
          {
            id: "hl-real-remote",
            bookId: "book-real",
            color: "seafoam-teal",
            anchor: {
              cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
              chapterId: "chapter-1",
              pageNumber: 1,
              quote: "Early",
            },
            createdAt: "2099-01-04T00:00:00.000Z",
            updatedAt: "2099-01-04T00:00:00.000Z",
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
        ],
        notes: [
          {
            id: "note-seed-remote",
            bookId: "book-local-seed",
            highlightId: "hl-seed-remote",
            body: "Remote seed note.",
            createdAt: "2099-01-05T00:00:00.000Z",
            updatedAt: "2099-01-05T00:00:00.000Z",
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
        ],
        bookmarks: [
          {
            id: "bm-seed-remote",
            bookId: "book-local-seed",
            anchor: {
              cfi: "epubcfi(/6/2!/4/2/1:0)",
              chapterId: "chapter-1",
              pageNumber: 1,
            },
            label: "Remote seed bookmark.",
            createdAt: "2099-01-06T00:00:00.000Z",
            updatedAt: "2099-01-06T00:00:00.000Z",
            deletedAt: null,
            deviceId: REMOTE_DEVICE,
          },
        ],
      }),
    );

    const inspect = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(
        inspect.prepare("SELECT id FROM highlights WHERE id = ?").get("hl-seed-remote"),
      ).toBeUndefined();
      expect(
        inspect.prepare("SELECT id FROM notes WHERE id = ?").get("note-seed-remote"),
      ).toBeUndefined();
      expect(
        inspect.prepare("SELECT id FROM bookmarks WHERE id = ?").get("bm-seed-remote"),
      ).toBeUndefined();
      const seedLink = inspect
        .prepare("SELECT updated_at, deleted_at, device_id FROM book_collections WHERE id = ?")
        .get("book-local-seed::col-real") as {
        updated_at: string;
        deleted_at: string | null;
        device_id: string;
      };
      expect(seedLink.deleted_at).toBeNull();
      expect(seedLink.device_id).toBe(storage.deviceId);
      expect(seedLink.updated_at).not.toBe("2099-01-02T00:00:00.000Z");

      expect(
        inspect
          .prepare("SELECT updated_at, device_id FROM highlights WHERE id = ?")
          .get("hl-real-remote"),
      ).toEqual({ updated_at: "2099-01-04T00:00:00.000Z", device_id: REMOTE_DEVICE });
      expect(
        inspect.prepare("SELECT id FROM highlights WHERE id = ?").get(seedHighlight.id),
      ).toBeDefined();
      expect(inspect.prepare("SELECT id FROM notes WHERE id = ?").get(seedNote.id)).toBeDefined();
      expect(
        inspect.prepare("SELECT id FROM bookmarks WHERE id = ?").get(seedBookmark.id),
      ).toBeDefined();
    } finally {
      inspect.close();
    }
  });

  it("initializes the clock from parsed timestamps when a table mixes formats", async () => {
    const userDataDir = createTempDir();
    const first = await openRepo(userDataDir);
    first.repo.close();
    openRepos.splice(openRepos.indexOf(first.repo), 1);

    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      rawDb
        .prepare("UPDATE highlights SET updated_at = ? WHERE id = ?")
        .run("2099-06-01T00:00:00Z", "hl-real");
      rawDb
        .prepare(`
          INSERT INTO highlights (
            id, book_id, anchor_json, color, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
        `)
        .run(
          "hl-mixed-format",
          "book-real",
          JSON.stringify({
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            chapterId: "chapter-1",
            pageNumber: 1,
          }),
          "seafoam-teal",
          "2099-06-01T00:00:00.000Z",
          "2099-06-01T00:00:00.500Z",
          "device-remote",
        );
    } finally {
      rawDb.close();
    }

    const second = await openRepo(userDataDir);
    const created = await second.repo.createCollection({ name: "Mixed Timestamp Clock" });
    expect(Date.parse(created.createdAt)).toBeGreaterThan(Date.parse("2099-06-01T00:00:00.500Z"));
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
