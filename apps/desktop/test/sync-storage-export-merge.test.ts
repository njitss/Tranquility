import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SyncRecords } from "@tranquility/shared";
import { SyncRecordsSchema } from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";

import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";

import type { SyncStoragePort } from "../src/main/core/sync-storage-port.js";

import { REAL_SHA, REMOTE_DEVICE, SYNC_FIXTURE_SEED } from "./helpers/sync-storage-fixtures.js";

describe("sync storage export merge", () => {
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
      "voices",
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
});
