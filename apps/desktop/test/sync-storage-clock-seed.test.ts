import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { LibraryRpcRequestSchema, SyncRecordsSchema } from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { dispatchLibraryRpc } from "../src/main/core/library-ipc.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import { SYNC_ENTITY_REGISTRY } from "../src/main/core/sync-registry.js";
import type { SyncStoragePort } from "../src/main/core/sync-storage-port.js";
import { createIpcLibraryRepository } from "../src/renderer/src/lib/ipc-library-repository.js";
import { REMOTE_DEVICE, SYNC_FIXTURE_SEED } from "./helpers/sync-storage-fixtures.js";

describe("sync storage clock seed", () => {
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
        .prepare(`
          INSERT INTO custom_voices (
            id, name, language, source, description, ref_text, orb_palette, orb_seed,
            duration_sec, created_with_provider_id, created_with_model_id, playback_engine,
            audio_sha256, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, NULL, ?)
        `)
        .run(
          "voice-future",
          "Future Voice",
          "en",
          "cloned",
          "sage",
          4.2,
          4.0,
          "qwen3-tts-base",
          "b".repeat(64),
          "2099-05-07T00:00:00.000Z",
          "2099-05-07T00:00:00.000Z",
          "device-local",
        );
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
      Date.parse("2099-05-07T00:00:00.000Z"),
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
      { entity: "voices", tableName: "custom_voices", createdAtColumn: "created_at" },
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
});
