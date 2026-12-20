import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PRONUNCIATION_ERROR_COPY,
  SYNC_ENTITY_NAMES,
  SyncRecordsSchema,
  pronunciationEntryId,
} from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { dispatchLibraryRpc } from "../src/main/core/library-ipc.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import { CURRENT_SCHEMA_VERSION } from "../src/main/core/sqlite-migrations.js";
import { createIpcLibraryRepository } from "../src/renderer/src/lib/ipc-library-repository.js";
import { createLegacyLibraryDatabase, insertLegacyBook } from "./helpers/legacy-library-fixture.js";
import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

describe("Pronunciation Lexicon SQLite migration, repository, and sync seams", () => {
  const tempDirs: string[] = [];
  const openRepos: SqliteLibraryRepository[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-pronunciation-"));
    tempDirs.push(dir);
    return dir;
  };

  const openRepo = async (userDataDir = createTempDir()) => {
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);
    return { repo, userDataDir };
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

  it("migrates a v1 Library to the current schema with a verified pre-migration backup and pronunciation table/indexes", async () => {
    const userDataDir = createTempDir();
    createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 1,
      journalMode: "delete",
      populate: (db) => {
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
      },
    });

    const { repo } = await openRepo(userDataDir);
    expect((await repo.listBooks()).map((book) => book.id)).toEqual(["legacy-book"]);

    const backups = readdirSync(join(userDataDir, "backups"));
    expect(backups).toHaveLength(1);
    const backupName = backups[0] ?? "";
    expect(backupName).toMatch(
      new RegExp(
        `^library-pre-v1-to-v${CURRENT_SCHEMA_VERSION}-\\d{8}T\\d{9}Z(?:-[0-9a-f]+)?\\.db$`,
      ),
    );
    const backupDb = new Database(join(userDataDir, "backups", backupName), { readonly: true });
    try {
      expect(backupDb.pragma("user_version", { simple: true })).toBe(1);
      expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(
        backupDb
          .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
          .get("pronunciation_entries"),
      ).toBeUndefined();
    } finally {
      backupDb.close();
    }

    const liveDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(liveDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      const collectionColumns = liveDb.prepare("PRAGMA table_info(collections)").all() as Array<{
        name: string;
      }>;
      expect(collectionColumns.map((column) => column.name)).toContain("parent_id");
      const columns = liveDb.prepare("PRAGMA table_info(pronunciation_entries)").all() as Array<{
        name: string;
      }>;
      expect(columns.map((column) => column.name)).toEqual([
        "id",
        "book_id",
        "phrase",
        "respelling",
        "created_at",
        "updated_at",
        "deleted_at",
        "device_id",
      ]);
      const indexes = liveDb.prepare("PRAGMA index_list(pronunciation_entries)").all() as Array<{
        name: string;
      }>;
      expect(indexes.map((index) => index.name)).toEqual(
        expect.arrayContaining([
          "idx_pronunciation_entries_scope",
          "idx_pronunciation_entries_phrase",
        ]),
      );
    } finally {
      liveDb.close();
    }
  });

  it("migrates a frozen v2 Library with collections.parent_id and preserves a verified pre-migration backup", async () => {
    const userDataDir = createTempDir();
    createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 2,
      journalMode: "delete",
      populate: (db) => {
        db.exec("ALTER TABLE collections ADD COLUMN parent_id TEXT");
        const insertCollection = db.prepare(`
          INSERT INTO collections (
            id, name, parent_id, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, NULL, ?)
        `);
        insertCollection.run(
          "col-root",
          "Root",
          null,
          "2026-12-01T00:00:00.000Z",
          "2026-12-01T00:00:00.000Z",
          "legacy-v2-device",
        );
        insertCollection.run(
          "col-child",
          "Child",
          "col-root",
          "2026-12-01T00:00:00.000Z",
          "2026-12-01T00:00:00.000Z",
          "legacy-v2-device",
        );
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
      },
    });

    const { repo } = await openRepo(userDataDir);
    expect((await repo.listBooks()).map((book) => book.id)).toEqual(["legacy-book"]);
    expect(
      (await repo.listCollections()).map((collection) => ({
        id: collection.id,
        parentId: collection.parentId,
      })),
    ).toEqual(
      expect.arrayContaining([
        { id: "col-root", parentId: null },
        { id: "col-child", parentId: "col-root" },
      ]),
    );

    const backups = readdirSync(join(userDataDir, "backups"));
    expect(backups).toHaveLength(1);
    const backupName = backups[0] ?? "";
    expect(backupName).toMatch(
      new RegExp(
        `^library-pre-v2-to-v${CURRENT_SCHEMA_VERSION}-\\d{8}T\\d{9}Z(?:-[0-9a-f]+)?\\.db$`,
      ),
    );
    const backupDb = new Database(join(userDataDir, "backups", backupName), { readonly: true });
    try {
      expect(backupDb.pragma("user_version", { simple: true })).toBe(2);
      expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(
        backupDb
          .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
          .get("pronunciation_entries"),
      ).toBeUndefined();
      const parentColumns = backupDb.prepare("PRAGMA table_info(collections)").all() as Array<{
        name: string;
      }>;
      expect(parentColumns.map((column) => column.name)).toContain("parent_id");
      const child = backupDb
        .prepare("SELECT parent_id FROM collections WHERE id = ?")
        .get("col-child") as { parent_id: string | null };
      expect(child.parent_id).toBe("col-root");
    } finally {
      backupDb.close();
    }

    const liveDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(liveDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      expect(
        liveDb
          .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
          .get("pronunciation_entries"),
      ).toBeTruthy();
      const indexes = liveDb.prepare("PRAGMA index_list(pronunciation_entries)").all() as Array<{
        name: string;
      }>;
      expect(indexes.map((index) => index.name)).toEqual(
        expect.arrayContaining([
          "idx_pronunciation_entries_scope",
          "idx_pronunciation_entries_phrase",
        ]),
      );
      const child = liveDb
        .prepare("SELECT parent_id FROM collections WHERE id = ?")
        .get("col-child") as { parent_id: string | null };
      expect(child.parent_id).toBe("col-root");
    } finally {
      liveDb.close();
    }
  });

  it("migrates a frozen v3 Library without altering highlight_palette and adds pronunciation_entries with a verified backup", async () => {
    const userDataDir = createTempDir();
    createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 3,
      journalMode: "delete",
      deviceId: "legacy-v3-device",
      populate: (db) => {
        db.exec("ALTER TABLE collections ADD COLUMN parent_id TEXT");
        db.exec(`
          CREATE TABLE highlight_palette (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            color TEXT NOT NULL,
            sort_order INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            device_id TEXT NOT NULL
          );
          CREATE INDEX idx_highlight_palette_active
            ON highlight_palette(deleted_at, sort_order, id);
        `);
        db.prepare(`
          INSERT INTO highlight_palette (
            id, name, color, sort_order, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
        `).run(
          "hlc-legacy",
          "Legacy Palette",
          "#123456",
          7,
          "2026-12-01T00:00:00.000Z",
          "2026-12-02T00:00:00.000Z",
          "legacy-v3-device",
        );
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
      },
    });

    const { repo } = await openRepo(userDataDir);
    expect((await repo.listBooks()).map((book) => book.id)).toEqual(["legacy-book"]);
    expect(await repo.listHighlightPalette()).toEqual([
      {
        id: "hlc-legacy",
        name: "Legacy Palette",
        color: "#123456",
        sortOrder: 7,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-02T00:00:00.000Z",
      },
    ]);

    const backups = readdirSync(join(userDataDir, "backups"));
    expect(backups).toHaveLength(1);
    const backupName = backups[0] ?? "";
    expect(backupName).toMatch(
      new RegExp(
        `^library-pre-v3-to-v${CURRENT_SCHEMA_VERSION}-\\d{8}T\\d{9}Z(?:-[0-9a-f]+)?\\.db$`,
      ),
    );
    const backupDb = new Database(join(userDataDir, "backups", backupName), { readonly: true });
    try {
      expect(backupDb.pragma("user_version", { simple: true })).toBe(3);
      expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(
        backupDb
          .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
          .get("pronunciation_entries"),
      ).toBeUndefined();
      const paletteRow = backupDb
        .prepare("SELECT id, name, color, sort_order FROM highlight_palette WHERE id = ?")
        .get("hlc-legacy");
      expect(paletteRow).toEqual({
        id: "hlc-legacy",
        name: "Legacy Palette",
        color: "#123456",
        sort_order: 7,
      });
    } finally {
      backupDb.close();
    }

    const liveDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(liveDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      expect(
        liveDb
          .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
          .get("pronunciation_entries"),
      ).toBeTruthy();
      const paletteRow = liveDb
        .prepare("SELECT id, name, color, sort_order FROM highlight_palette WHERE id = ?")
        .get("hlc-legacy");
      expect(paletteRow).toEqual({
        id: "hlc-legacy",
        name: "Legacy Palette",
        color: "#123456",
        sort_order: 7,
      });
    } finally {
      liveDb.close();
    }
  });

  it("creates, lists, edits, renames with tombstones, deletes, and revives deterministic global entries", async () => {
    const { repo, userDataDir } = await openRepo();

    const created = await repo.createPronunciationEntry({
      phrase: "  Siobhan ",
      respelling: " Shiv-awn ",
    });
    expect(created).toMatchObject({
      id: "pronunciation::global::siobhan",
      bookId: null,
      phrase: "Siobhan",
      respelling: "Shiv-awn",
    });
    expect("deviceId" in created).toBe(false);
    expect("deletedAt" in created).toBe(false);
    expect(await repo.listPronunciationEntries()).toEqual([created]);

    await expect(
      repo.createPronunciationEntry({ phrase: "SIOBHAN", respelling: "Shiv-ahn" }),
    ).rejects.toThrow("“SIOBHAN” already has a respelling here. Edit the existing entry instead.");

    const updated = await repo.updatePronunciationEntry(created.id, {
      respelling: "Shiv-awn-n",
    });
    expect(updated.id).toBe(created.id);
    expect(updated.respelling).toBe("Shiv-awn-n");
    expect(updated.createdAt).toBe(created.createdAt);
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(created.updatedAt));

    const renamed = await repo.updatePronunciationEntry(created.id, {
      phrase: "Siobhan Ní Bhriain",
      respelling: "Shiv-awn nee vree-an",
    });
    expect(renamed.id).toBe(pronunciationEntryId(null, "Siobhan Ní Bhriain"));
    expect(renamed.phrase).toBe("Siobhan Ní Bhriain");
    expect((await repo.listPronunciationEntries()).map((entry) => entry.id)).toEqual([renamed.id]);

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const oldRow = inspectDb
        .prepare("SELECT deleted_at, device_id FROM pronunciation_entries WHERE id = ?")
        .get(created.id) as { deleted_at: string | null; device_id: string };
      expect(oldRow.deleted_at).not.toBeNull();
      expect(oldRow.device_id).toBeTruthy();
      const newRow = inspectDb
        .prepare("SELECT deleted_at FROM pronunciation_entries WHERE id = ?")
        .get(renamed.id) as { deleted_at: string | null };
      expect(newRow.deleted_at).toBeNull();
    } finally {
      inspectDb.close();
    }

    const other = await repo.createPronunciationEntry({
      phrase: "Oneiric",
      respelling: "oh-nye-rik",
    });
    await expect(
      repo.updatePronunciationEntry(other.id, { phrase: "Siobhan Ní Bhriain" }),
    ).rejects.toThrow(/already has a respelling here/);

    await repo.deletePronunciationEntry(renamed.id);
    expect(await repo.listPronunciationEntries()).toEqual([other]);
    const rowAfterDelete = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const tombstone = rowAfterDelete
        .prepare("SELECT deleted_at, updated_at FROM pronunciation_entries WHERE id = ?")
        .get(renamed.id) as { deleted_at: string | null; updated_at: string };
      expect(tombstone.deleted_at).not.toBeNull();
      expect(tombstone.updated_at).toBe(tombstone.deleted_at);
    } finally {
      rowAfterDelete.close();
    }

    const revived = await repo.createPronunciationEntry({
      phrase: "Siobhan Ní Bhriain",
      respelling: "Shiv-awn nee bree-an",
    });
    expect(revived.id).toBe(renamed.id);
    expect(revived.respelling).toBe("Shiv-awn nee bree-an");
    expect((await repo.listPronunciationEntries()).map((entry) => entry.id)).toEqual([
      other.id,
      revived.id,
    ]);

    await expect(repo.deletePronunciationEntry("missing-id")).rejects.toThrow(/not found/i);
    await expect(
      repo.updatePronunciationEntry("missing-id", { respelling: "Nope" }),
    ).rejects.toThrow(/not found/i);
  });

  it("rejects invalid rows, never silently truncates at 2,000 entries, and enforces limit", async () => {
    const { repo, userDataDir } = await openRepo();
    await expect(
      repo.createPronunciationEntry({ phrase: "bad.", respelling: "ok" }),
    ).rejects.toThrow();
    await expect(
      repo.createPronunciationEntry({ phrase: "Good", respelling: "bad1" }),
    ).rejects.toThrow();
    await expect(
      repo.createPronunciationEntry({ phrase: "Good", respelling: "<phoneme>bad</phoneme>" }),
    ).rejects.toThrow();

    const tombstoned = await repo.createPronunciationEntry({
      phrase: "Revive Me",
      respelling: "Ree-vive",
    });
    await repo.deletePronunciationEntry(tombstoned.id);

    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      const insert = rawDb.prepare(`
        INSERT INTO pronunciation_entries (
          id, book_id, phrase, respelling, created_at, updated_at, deleted_at, device_id
        ) VALUES (?, NULL, ?, ?, ?, ?, NULL, ?)
      `);
      const insertAll = rawDb.transaction(() => {
        for (let index = 0; index < 2000; index += 1) {
          const phrase = `Term ${index}`;
          insert.run(
            pronunciationEntryId(null, phrase),
            phrase,
            "Resp-a",
            "2026-12-10T09:30:00.000Z",
            "2026-12-10T09:30:00.000Z",
            "seed-device",
          );
        }
      });
      insertAll();
    } finally {
      rawDb.close();
    }

    expect((await repo.listPronunciationEntries()).length).toBe(2000);
    await expect(
      repo.createPronunciationEntry({ phrase: "Overflow", respelling: "Oh-ver-flow" }),
    ).rejects.toThrow("2,000 entry limit reached.");
    await expect(
      repo.createPronunciationEntry({ phrase: "Revive Me", respelling: "Ree-vive" }),
    ).rejects.toThrow("2,000 entry limit reached.");
    expect((await repo.listPronunciationEntries()).length).toBe(2000);
    expect(
      (await repo.listPronunciationEntries()).some((entry) => entry.phrase === "Revive Me"),
    ).toBe(false);
  });

  it("exports and merges sync records with tombstones while keeping seed-book overrides local", async () => {
    expect(SYNC_ENTITY_NAMES).toContain("pronunciationEntries");
    const { repo, userDataDir } = await openRepo();
    const created = await repo.createPronunciationEntry({
      phrase: "Siobhan",
      respelling: "Shiv-awn",
    });
    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      rawDb
        .prepare(`
          INSERT INTO pronunciation_entries (
            id, book_id, phrase, respelling, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
        `)
        .run(
          pronunciationEntryId("book-sample-1", "Seed"),
          "book-sample-1",
          "Seed",
          "Seed-respelling",
          "2026-12-10T09:30:00.000Z",
          "2026-12-10T09:30:00.000Z",
          "local-device",
        );
    } finally {
      rawDb.close();
    }

    const exported = SyncRecordsSchema.parse(repo.exportSyncRecords());
    expect(exported.pronunciationEntries).toEqual([
      expect.objectContaining({
        id: created.id,
        bookId: null,
        phrase: "Siobhan",
        respelling: "Shiv-awn",
        deletedAt: null,
        deviceId: repo.deviceId,
      }),
    ]);
    expect(JSON.stringify(exported.pronunciationEntries)).not.toContain("Seed");

    await repo.deletePronunciationEntry(created.id);
    const withTombstone = SyncRecordsSchema.parse(repo.exportSyncRecords());
    expect(withTombstone.pronunciationEntries[0]?.deletedAt).not.toBeNull();

    const remoteEntry = {
      id: pronunciationEntryId(null, "Oneiric"),
      bookId: null,
      phrase: "Oneiric",
      respelling: "oh-nye-rik",
      createdAt: "2026-12-11T10:00:00.000Z",
      updatedAt: "2026-12-11T10:00:00.000Z",
      deletedAt: null,
      deviceId: "remote-device",
    };
    const seedEntry = {
      id: pronunciationEntryId("book-sample-1", "Seed"),
      bookId: "book-sample-1",
      phrase: "Seed",
      respelling: "Seed-respelling",
      createdAt: "2026-12-12T10:00:00.000Z",
      updatedAt: "2026-12-12T10:00:00.000Z",
      deletedAt: null,
      deviceId: "remote-device",
    };
    let committed = false;
    repo.writeSyncMerge(
      SyncRecordsSchema.parse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        pronunciationEntries: [remoteEntry, seedEntry],
      }),
      {
        onCommitted: () => {
          committed = true;
        },
      },
    );
    expect(committed).toBe(true);
    expect(await repo.listPronunciationEntries()).toEqual([
      expect.objectContaining({ id: remoteEntry.id, phrase: "Oneiric" }),
    ]);
    const afterMerge = SyncRecordsSchema.parse(repo.exportSyncRecords());
    expect(afterMerge.pronunciationEntries.map((entry) => entry.id)).toEqual([
      remoteEntry.id,
      created.id,
    ]);
    expect(
      afterMerge.pronunciationEntries.find((entry) => entry.id === created.id)?.deletedAt,
    ).not.toBeNull();
    expect(JSON.stringify(afterMerge)).not.toContain("Seed");
  });

  it("rejects sync merges with over-cap active global entries instead of silently truncating", async () => {
    const { repo, userDataDir } = await openRepo();
    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      const insert = rawDb.prepare(`
        INSERT INTO pronunciation_entries (
          id, book_id, phrase, respelling, created_at, updated_at, deleted_at, device_id
        ) VALUES (?, NULL, ?, ?, ?, ?, NULL, ?)
      `);
      const insertAll = rawDb.transaction(() => {
        for (let index = 0; index < 2000; index += 1) {
          const phrase = `Term ${index}`;
          insert.run(
            pronunciationEntryId(null, phrase),
            phrase,
            "Resp-a",
            "2026-12-10T09:30:00.000Z",
            "2026-12-10T09:30:00.000Z",
            "seed-device",
          );
        }
      });
      insertAll();
    } finally {
      rawDb.close();
    }

    const makeRemoteEntry = (phrase: string) => ({
      id: pronunciationEntryId(null, phrase),
      bookId: null,
      phrase,
      respelling: "Resp-b",
      createdAt: "2026-12-11T10:00:00.000Z",
      updatedAt: "2026-12-11T10:00:00.000Z",
      deletedAt: null,
      deviceId: "remote-device",
    });
    const overCapIncoming = SyncRecordsSchema.safeParse({
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      pronunciationEntries: Array.from({ length: 2001 }, (_, index) =>
        makeRemoteEntry(`Incoming ${index}`),
      ),
    });
    expect(overCapIncoming.success).toBe(false);

    let committed = false;
    expect(() =>
      repo.writeSyncMerge(
        SyncRecordsSchema.parse({
          books: [],
          collections: [],
          bookCollections: [],
          highlights: [],
          notes: [],
          bookmarks: [],
          pronunciationEntries: [makeRemoteEntry("Overflow")],
        }),
        {
          onCommitted: () => {
            committed = true;
          },
        },
      ),
    ).toThrow(PRONUNCIATION_ERROR_COPY.limit);
    expect(committed).toBe(false);
    const afterMerge = SyncRecordsSchema.parse(repo.exportSyncRecords());
    expect(afterMerge.pronunciationEntries).toHaveLength(2000);
    expect(afterMerge.pronunciationEntries.some((entry) => entry.phrase === "Overflow")).toBe(
      false,
    );
  });

  it("deduplicates conflicting remote pronunciation entries deterministically during sync merge", async () => {
    const { repo } = await openRepo();
    const id = pronunciationEntryId(null, "Oneiric");
    const older = {
      id,
      bookId: null,
      phrase: "Oneiric",
      respelling: "Old-respelling",
      createdAt: "2026-12-11T10:00:00.000Z",
      updatedAt: "2026-12-11T10:00:00.000Z",
      deletedAt: null,
      deviceId: "remote-device-a",
    };
    const newer = {
      id,
      bookId: null,
      phrase: "Oneiric",
      respelling: "New-respelling",
      createdAt: "2026-12-11T10:00:00.000Z",
      updatedAt: "2026-12-12T10:00:00.000Z",
      deletedAt: null,
      deviceId: "remote-device-b",
    };
    // Put the older duplicate last so raw input order would otherwise overwrite the winner.
    repo.writeSyncMerge(
      SyncRecordsSchema.parse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        pronunciationEntries: [newer, older],
      }),
    );
    expect(await repo.listPronunciationEntries()).toEqual([
      expect.objectContaining({
        id,
        phrase: "Oneiric",
        respelling: "New-respelling",
      }),
    ]);
    const exported = SyncRecordsSchema.parse(repo.exportSyncRecords());
    expect(exported.pronunciationEntries).toEqual([
      expect.objectContaining({
        id,
        respelling: "New-respelling",
        updatedAt: "2026-12-12T10:00:00.000Z",
        deviceId: "remote-device-b",
      }),
    ]);
  });

  it("supports per-book scopes with deterministic IDs, override coexistence, key-edit tombstones, cascade, orphans, and seed exclusion", async () => {
    const { repo, userDataDir } = await openRepo();

    const global = await repo.createPronunciationEntry({
      phrase: "Siobhan",
      respelling: "Shiv-awn",
    });
    const bookOverride = await repo.createPronunciationEntry({
      phrase: "SIOBHAN",
      respelling: "Sho-vawn",
      bookId: "book-sample-1",
    });
    expect(bookOverride).toMatchObject({
      id: "pronunciation::book:book-sample-1::siobhan",
      bookId: "book-sample-1",
      phrase: "SIOBHAN",
      respelling: "Sho-vawn",
    });
    expect("deviceId" in bookOverride).toBe(false);
    expect("deletedAt" in bookOverride).toBe(false);
    expect(await repo.listPronunciationEntries()).toEqual([global]);
    expect(await repo.listPronunciationEntries(null)).toEqual([global]);
    expect(await repo.listPronunciationEntries("book-sample-1")).toEqual([bookOverride]);

    await expect(
      repo.createPronunciationEntry({
        phrase: "siobhan",
        respelling: "Sho-vawn",
        bookId: "book-sample-1",
      }),
    ).rejects.toThrow("“siobhan” already has a respelling here. Edit the existing entry instead.");
    await expect(
      repo.createPronunciationEntry({
        phrase: "Orphan",
        respelling: "Or-fan",
        bookId: "missing-book",
      }),
    ).rejects.toThrow(/not found/i);

    const renamed = await repo.updatePronunciationEntry(bookOverride.id, {
      phrase: "Siobhan Ní Bhriain",
      respelling: "Sho-vawn nee vree-an",
    });
    expect(renamed.id).toBe(pronunciationEntryId("book-sample-1", "Siobhan Ní Bhriain"));
    expect(renamed.bookId).toBe("book-sample-1");
    expect(await repo.listPronunciationEntries("book-sample-1")).toEqual([renamed]);
    expect(await repo.listPronunciationEntries()).toEqual([global]);

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const oldRow = inspectDb
        .prepare("SELECT deleted_at FROM pronunciation_entries WHERE id = ?")
        .get(bookOverride.id) as { deleted_at: string | null };
      expect(oldRow.deleted_at).not.toBeNull();
      const newRow = inspectDb
        .prepare("SELECT deleted_at, book_id FROM pronunciation_entries WHERE id = ?")
        .get(renamed.id) as { deleted_at: string | null; book_id: string | null };
      expect(newRow).toEqual({ deleted_at: null, book_id: "book-sample-1" });
    } finally {
      inspectDb.close();
    }

    // Deleting a per-book override leaves the global entry live.
    await repo.deletePronunciationEntry(renamed.id);
    expect(await repo.listPronunciationEntries("book-sample-1")).toEqual([]);
    expect(await repo.listPronunciationEntries()).toEqual([global]);

    // Deleting global leaves per-book overrides live.
    const otherBook = await repo.createPronunciationEntry({
      phrase: "Oneiric",
      respelling: "oh-nye-rik",
      bookId: "book-sample-2",
    });
    const globalOneiric = await repo.createPronunciationEntry({
      phrase: "Oneiric",
      respelling: "OH-nye-rik",
    });
    await repo.deletePronunciationEntry(globalOneiric.id);
    expect(await repo.listPronunciationEntries()).toEqual([global]);
    expect(await repo.listPronunciationEntries("book-sample-2")).toEqual([otherBook]);

    // Seeded synthetic books stay device-local and excluded from sync export/merge.
    expect(
      repo
        .exportSyncRecords()
        .pronunciationEntries.some((entry) => entry.bookId === "book-sample-2"),
    ).toBe(false);
    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      rawDb
        .prepare("UPDATE books SET epub_sha256 = ? WHERE id = ?")
        .run("b".repeat(64), "book-sample-2");
      rawDb
        .prepare(`
          INSERT INTO pronunciation_entries (
            id, book_id, phrase, respelling, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
        `)
        .run(
          pronunciationEntryId("orphan-book", "Hidden"),
          "orphan-book",
          "Hidden",
          "Hid-den",
          "2026-12-10T09:30:00.000Z",
          "2026-12-10T09:30:00.000Z",
          "local-device",
        );
    } finally {
      rawDb.close();
    }
    expect(await repo.listPronunciationEntries("orphan-book")).toEqual([]);
    await expect(
      repo.updatePronunciationEntry(pronunciationEntryId("orphan-book", "Hidden"), {
        respelling: "Hid-dun",
      }),
    ).rejects.toThrow(/not found/i);
    const exported = SyncRecordsSchema.parse(repo.exportSyncRecords());
    expect(
      exported.pronunciationEntries.find((entry) => entry.bookId === "book-sample-2")?.id,
    ).toBe(otherBook.id);
    expect(exported.pronunciationEntries.some((entry) => entry.bookId === "orphan-book")).toBe(
      false,
    );

    // Book deletion cascades local tombstones for book-scoped entries.
    await repo.removeBook("book-sample-2");
    expect(await repo.listPronunciationEntries("book-sample-2")).toEqual([]);
    const afterDeleteDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const tombstone = afterDeleteDb
        .prepare("SELECT deleted_at FROM pronunciation_entries WHERE id = ?")
        .get(otherBook.id) as { deleted_at: string | null };
      expect(tombstone.deleted_at).not.toBeNull();
    } finally {
      afterDeleteDb.close();
    }
  });

  it("supports per-book list/create/update/delete through the shared RPC and preload seams", async () => {
    const { repo } = await openRepo();
    const events: Array<{ kind: string; bookId?: string }> = [];
    const libraryCall = async (request: unknown) =>
      dispatchLibraryRpc(repo, request, (event) => events.push(event));
    const bridgeRepo = createIpcLibraryRepository({
      libraryCall: libraryCall as never,
    });

    const created = await bridgeRepo.createPronunciationEntry({
      phrase: "Bachelard",
      respelling: "Bah-shuh-lar",
      bookId: "book-sample-1",
    });
    expect(created).toMatchObject({
      id: "pronunciation::book:book-sample-1::bachelard",
      bookId: "book-sample-1",
    });
    expect(await bridgeRepo.listPronunciationEntries("book-sample-1")).toEqual([created]);
    const updated = await bridgeRepo.updatePronunciationEntry(created.id, {
      respelling: "Bah-shuh-lard",
    });
    expect(updated.respelling).toBe("Bah-shuh-lard");
    await bridgeRepo.deletePronunciationEntry(created.id);
    expect(await bridgeRepo.listPronunciationEntries("book-sample-1")).toEqual([]);
    expect(events).toEqual([
      { kind: "pronunciation" },
      { kind: "pronunciation" },
      { kind: "pronunciation" },
    ]);

    const rawCall = vi.fn(async () => []);
    const ipcRepo = createIpcLibraryRepository({ libraryCall: rawCall as never });
    await ipcRepo.listPronunciationEntries();
    expect(rawCall).toHaveBeenCalledWith({ method: "listPronunciationEntries" });
    await ipcRepo.listPronunciationEntries("book-1");
    expect(rawCall).toHaveBeenLastCalledWith({
      method: "listPronunciationEntries",
      bookId: "book-1",
    });
  });

  it("exposes only clean CRUD RPC/preload seams without raw sync metadata", async () => {
    const { repo } = await openRepo();
    const events: Array<{ kind: string }> = [];
    const libraryCall = async (request: unknown) =>
      dispatchLibraryRpc(repo, request, (event) => events.push(event));
    const bridgeRepo = createIpcLibraryRepository({
      libraryCall: libraryCall as never,
    });

    expect(Object.keys(bridgeRepo)).toEqual(
      expect.arrayContaining([
        "listPronunciationEntries",
        "createPronunciationEntry",
        "updatePronunciationEntry",
        "deletePronunciationEntry",
      ]),
    );
    expect(Object.keys(bridgeRepo)).not.toContain("exportSyncRecords");
    expect(Object.keys(bridgeRepo)).not.toContain("writeSyncMerge");
    expect(Object.keys(bridgeRepo)).not.toContain("deviceId");

    const created = await bridgeRepo.createPronunciationEntry({
      phrase: "Siobhan",
      respelling: "Shiv-awn",
    });
    expect(created).toMatchObject({ phrase: "Siobhan", respelling: "Shiv-awn" });
    expect("deviceId" in created).toBe(false);
    expect("deletedAt" in created).toBe(false);
    expect(await bridgeRepo.listPronunciationEntries()).toHaveLength(1);
    const updated = await bridgeRepo.updatePronunciationEntry(created.id, {
      respelling: "Shiv-awn-n",
    });
    expect(updated.respelling).toBe("Shiv-awn-n");
    await bridgeRepo.deletePronunciationEntry(created.id);
    expect(await bridgeRepo.listPronunciationEntries()).toEqual([]);
    expect(events).toEqual([
      { kind: "pronunciation" },
      { kind: "pronunciation" },
      { kind: "pronunciation" },
    ]);
  });
});
