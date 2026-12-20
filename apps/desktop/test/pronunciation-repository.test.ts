import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SYNC_ENTITY_NAMES, SyncRecordsSchema, pronunciationEntryId } from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { dispatchLibraryRpc } from "../src/main/core/library-ipc.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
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
    expect(backupName).toMatch(/^library-pre-v1-to-v3-\d{8}T\d{9}Z(?:-[0-9a-f]+)?\.db$/);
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
      expect(liveDb.pragma("user_version", { simple: true })).toBe(3);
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
    expect((await repo.listPronunciationEntries()).length).toBe(2000);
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
