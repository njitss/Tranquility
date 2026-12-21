import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";

import { basename, join } from "node:path";
import {
  DEFAULT_HIGHLIGHT_PALETTE,
  HIGHLIGHT_PALETTE_SEED_DEVICE_ID,
  HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
} from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import {
  CURRENT_SCHEMA_VERSION,
  SqliteLibraryRepository,
} from "../src/main/core/sqlite-library-repository.js";
import {
  SQLITE_MIGRATIONS,
  runPendingMigrations,
  verifyPreMigrationBackup,
} from "../src/main/core/sqlite-migrations.js";
import {
  createFrozenV7LibraryDatabase,
  createLegacyLibraryDatabase,
  insertLegacyBook,
} from "./helpers/legacy-library-fixture.js";
import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";

describe("Library database migrations and pre-migration backups", () => {
  const { createTempDir, openRepository, forgetRepository, cleanup } =
    createSqliteRepositoryHarness("tranquility-migrations-");

  afterEach(cleanup);

  const listBackups = (userDataDir: string): string[] => {
    const backupsDir = join(userDataDir, "backups");
    if (!existsSync(backupsDir)) {
      return [];
    }
    return readdirSync(backupsDir).sort();
  };

  it("initializes a fresh Library database to the current schema without creating a pre-migration backup", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const { repo } = await openRepository({ userDataDir, blobStore });

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      expect(inspectDb.pragma("journal_mode", { simple: true })).toBe("wal");
      const seeded = inspectDb.prepare("SELECT value FROM meta WHERE key = 'seeded_v1'").get() as
        | { value: string }
        | undefined;
      expect(seeded?.value).toBe("1");
      const device = inspectDb.prepare("SELECT value FROM meta WHERE key = 'device_id'").get() as
        | { value: string }
        | undefined;
      expect(device?.value).toBeTruthy();
    } finally {
      inspectDb.close();
    }

    expect(listBackups(userDataDir)).toEqual([]);
    expect(existsSync(join(userDataDir, "backups"))).toBe(false);
    expect((await repo.listBooks()).length).toBeGreaterThan(0);
  });

  it("migrates frozen v1 Collections with nullable parent_id and preserves pre-migration backups", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 1,
      journalMode: "delete",
      deviceId: "legacy-v1-device",
      seeded: true,
      populate: (db) => {
        db.prepare(`
          INSERT INTO collections (id, name, created_at, updated_at, deleted_at, device_id)
          VALUES (?, ?, ?, ?, NULL, ?)
        `).run(
          "legacy-collection",
          "Legacy Collection",
          "2025-01-01T00:00:00.000Z",
          "2025-01-02T00:00:00.000Z",
          "legacy-v1-device",
        );
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
      },
    });

    const { repo } = await openRepository({ userDataDir, blobStore });

    expect(await repo.listCollections()).toEqual([
      {
        id: "legacy-collection",
        name: "Legacy Collection",
        parentId: null,
        icon: null,
        createdAt: "2025-01-01T00:00:00.000Z",
      },
    ]);

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      const columns = inspectDb.prepare("PRAGMA table_info(collections)").all() as Array<{
        name: string;
        notnull: number;
      }>;
      expect(columns.find((column) => column.name === "parent_id")).toMatchObject({
        name: "parent_id",
        notnull: 0,
      });
      expect(columns.find((column) => column.name === "icon_json")).toMatchObject({
        name: "icon_json",
        notnull: 0,
      });
      const legacyRow = inspectDb
        .prepare("SELECT parent_id, icon_json FROM collections WHERE id = ?")
        .get("legacy-collection") as
        | { parent_id: string | null; icon_json: string | null }
        | undefined;
      expect(legacyRow?.parent_id).toBeNull();
      expect(legacyRow?.icon_json).toBeNull();
    } finally {
      inspectDb.close();
    }

    const backups = listBackups(userDataDir);
    expect(backups).toHaveLength(1);
    const backupName = backups[0] ?? "";
    expect(backupName).toMatch(
      new RegExp(
        `^library-pre-v1-to-v${CURRENT_SCHEMA_VERSION}-\\d{8}T\\d{9}Z(?:-[0-9a-f]+)?\\.db$`,
      ),
    );
    const backupDb = new Database(join(userDataDir, "backups", backupName), { readonly: true });
    try {
      expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(backupDb.pragma("user_version", { simple: true })).toBe(1);
      const backupCols = backupDb.prepare("PRAGMA table_info(collections)").all() as Array<{
        name: string;
      }>;
      expect(backupCols.map((column) => column.name)).not.toContain("parent_id");
      expect(backupCols.map((column) => column.name)).not.toContain("icon_json");
      const legacyBackupRow = backupDb
        .prepare("SELECT name FROM collections WHERE id = ?")
        .get("legacy-collection") as { name: string } | undefined;
      expect(legacyBackupRow?.name).toBe("Legacy Collection");
    } finally {
      backupDb.close();
    }
  });

  it("migrates a frozen v2 Library to add highlight_palette defaults with fixed seed metadata without rewriting Highlights", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const dbPath = createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 1,
      journalMode: "delete",
      deviceId: "legacy-v2-device",
      seeded: true,
      populate: (db) => {
        db.exec("ALTER TABLE collections ADD COLUMN parent_id TEXT");
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
        db.prepare(`
          INSERT INTO highlights (id, book_id, anchor_json, color, created_at, updated_at, deleted_at, device_id)
          VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
        `).run(
          "legacy-highlight",
          "legacy-book",
          JSON.stringify({
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            chapterId: "legacy-chapter",
            pageNumber: 1,
            quote: "Legacy quote",
          }),
          "botanical-sage",
          "2025-01-03T00:00:00.000Z",
          "2025-01-04T00:00:00.000Z",
          "legacy-v2-device",
        );
      },
    });
    const frozen = new Database(dbPath);
    frozen.pragma("user_version = 2");
    frozen.close();

    const { repo } = await openRepository({ userDataDir, blobStore });

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      const columns = inspectDb.prepare("PRAGMA table_info(highlight_palette)").all() as Array<{
        name: string;
        notnull: number;
      }>;
      expect(columns.map((column) => column.name)).toEqual([
        "id",
        "name",
        "color",
        "sort_order",
        "created_at",
        "updated_at",
        "deleted_at",
        "device_id",
      ]);
      const indexList = inspectDb.prepare("PRAGMA index_list(highlight_palette)").all() as Array<{
        name: string;
      }>;
      const activeIndex = indexList.find((index) => index.name === "idx_highlight_palette_active");
      expect(activeIndex).toBeTruthy();
      const indexColumns = inspectDb
        .prepare("PRAGMA index_info(idx_highlight_palette_active)")
        .all() as Array<{ name: string }>;
      expect(indexColumns.map((column) => column.name)).toEqual(["deleted_at", "sort_order", "id"]);

      const paletteRows = inspectDb
        .prepare(
          "SELECT id, name, color, sort_order, created_at, updated_at, deleted_at, device_id FROM highlight_palette ORDER BY sort_order ASC, id ASC",
        )
        .all();
      expect(paletteRows).toEqual(
        DEFAULT_HIGHLIGHT_PALETTE.map((entry) => ({
          id: entry.id,
          name: entry.name,
          color: entry.color,
          sort_order: entry.sortOrder,
          created_at: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
          updated_at: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
          deleted_at: null,
          device_id: HIGHLIGHT_PALETTE_SEED_DEVICE_ID,
        })),
      );

      const highlightRow = inspectDb
        .prepare("SELECT id, color, created_at, updated_at, device_id FROM highlights WHERE id = ?")
        .get("legacy-highlight");
      expect(highlightRow).toEqual({
        id: "legacy-highlight",
        color: "botanical-sage",
        created_at: "2025-01-03T00:00:00.000Z",
        updated_at: "2025-01-04T00:00:00.000Z",
        device_id: "legacy-v2-device",
      });
    } finally {
      inspectDb.close();
    }

    expect(await repo.listHighlightPalette()).toEqual(
      DEFAULT_HIGHLIGHT_PALETTE.map((entry) => ({
        ...entry,
        createdAt: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
        updatedAt: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
      })),
    );

    const backups = listBackups(userDataDir);
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(
      new RegExp(
        `^library-pre-v2-to-v${CURRENT_SCHEMA_VERSION}-\\d{8}T\\d{9}Z(?:-[0-9a-f]+)?\\.db$`,
      ),
    );
    const backupDb = new Database(join(userDataDir, "backups", backups[0] ?? ""), {
      readonly: true,
    });
    try {
      expect(backupDb.pragma("user_version", { simple: true })).toBe(2);
      const paletteTable = backupDb
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
        .get("highlight_palette");
      expect(paletteTable).toBeUndefined();
    } finally {
      backupDb.close();
    }
  });

  it("keeps the Highlight palette migration idempotent without resurrecting deleted defaults", async () => {
    const userDataDir = createTempDir();
    const dbPath = join(userDataDir, "library.db");
    const db = new Database(dbPath);
    try {
      runPendingMigrations(db, 0);
      db.prepare(
        "UPDATE highlight_palette SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ?",
      ).run(
        "2026-12-20T00:00:00.000Z",
        "2026-12-20T00:00:00.000Z",
        "device-local",
        "botanical-sage",
      );
      const paletteMigration = SQLITE_MIGRATIONS.find((migration) => migration.to === 3);
      expect(paletteMigration?.to).toBe(3);
      paletteMigration?.up(db);
      const rows = db
        .prepare(
          "SELECT id, deleted_at, updated_at, device_id FROM highlight_palette ORDER BY sort_order ASC",
        )
        .all() as Array<{
        id: string;
        deleted_at: string | null;
        updated_at: string;
        device_id: string;
      }>;
      expect(rows).toHaveLength(DEFAULT_HIGHLIGHT_PALETTE.length);
      expect(rows[0]).toEqual({
        id: "botanical-sage",
        deleted_at: "2026-12-20T00:00:00.000Z",
        updated_at: "2026-12-20T00:00:00.000Z",
        device_id: "device-local",
      });
      expect(rows.slice(1).every((row) => row.deleted_at === null)).toBe(true);
    } finally {
      db.close();
    }
  });

  it("appends the sync-ready custom_voices migration with verified backup for frozen v7 libraries and preserves data", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    createFrozenV7LibraryDatabase({
      userDataDir,
      journalMode: "delete",
      deviceId: "legacy-v7-device",
      seeded: true,
      populate: (db) => {
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
        db.prepare(`
          INSERT INTO narration_settings (
            id, book_id, provider_id, model_id, voice_id, speed, expressiveness,
            created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?)
        `).run(
          "legacy-book",
          "legacy-book",
          "qwen3-tts-base",
          "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
          "legacy-voice-id",
          1.0,
          "2025-01-03T00:00:00.000Z",
          "2025-01-04T00:00:00.000Z",
          "legacy-v7-device",
        );
      },
    });

    const { repo } = await openRepository({ userDataDir, blobStore });
    expect((await repo.listBooks()).map((book) => book.id)).toEqual(["legacy-book"]);
    expect(await repo.getNarrationSettings("legacy-book")).toMatchObject({
      providerId: "qwen3-tts-base",
      voiceId: "legacy-voice-id",
    });

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(8);
      const columns = inspectDb.prepare("PRAGMA table_info(custom_voices)").all() as Array<{
        name: string;
      }>;
      expect(columns.map((column) => column.name)).toEqual([
        "id",
        "name",
        "language",
        "source",
        "description",
        "ref_text",
        "orb_palette",
        "orb_seed",
        "duration_sec",
        "created_with_provider_id",
        "created_with_model_id",
        "playback_engine",
        "audio_sha256",
        "created_at",
        "updated_at",
        "deleted_at",
        "device_id",
      ]);
      const row = inspectDb
        .prepare("SELECT voice_id FROM narration_settings WHERE book_id = ?")
        .get("legacy-book") as { voice_id: string } | undefined;
      expect(row?.voice_id).toBe("legacy-voice-id");
    } finally {
      inspectDb.close();
    }

    const backups = listBackups(userDataDir);
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(
      new RegExp(
        `^library-pre-v7-to-v${CURRENT_SCHEMA_VERSION}-\\d{8}T\\d{9}Z(?:-[0-9a-f]+)?\\.db$`,
      ),
    );
    const backupDb = new Database(join(userDataDir, "backups", backups[0] ?? ""), {
      readonly: true,
    });
    try {
      expect(backupDb.pragma("user_version", { simple: true })).toBe(7);
      const voiceTable = backupDb
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
        .get("custom_voices");
      expect(voiceTable).toBeUndefined();
    } finally {
      backupDb.close();
    }
  });

  it("refuses a Library database written by a newer app version without modifying it", async () => {
    const userDataDir = createTempDir();
    const dbPath = join(userDataDir, "library.db");
    const futureVersion = CURRENT_SCHEMA_VERSION + 1;
    const fixture = new Database(dbPath);
    fixture.pragma("journal_mode = DELETE");
    fixture.exec("CREATE TABLE future_data (id TEXT PRIMARY KEY, value TEXT NOT NULL)");
    fixture.prepare("INSERT INTO future_data (id, value) VALUES (?, ?)").run("sentinel", "keep-me");
    fixture.pragma(`user_version = ${futureVersion}`);
    fixture.close();

    const beforeBytes = readFileSync(dbPath);

    await expect(
      SqliteLibraryRepository.open({
        userDataDir,
        blobStore: new BookBlobStore(userDataDir),
      }),
    ).rejects.toThrow(/newer/i);

    expect(readFileSync(dbPath).equals(beforeBytes)).toBe(true);
    expect(existsSync(`${dbPath}-wal`)).toBe(false);
    expect(listBackups(userDataDir)).toEqual([]);

    const inspectDb = new Database(dbPath, { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(futureVersion);
      const row = inspectDb.prepare("SELECT value FROM future_data WHERE id = ?").get("sentinel") as
        | { value: string }
        | undefined;
      expect(row?.value).toBe("keep-me");
    } finally {
      inspectDb.close();
    }
  });

  it("backs up an unversioned legacy Library, adopts baseline v1, and preserves data and seeding-once", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 0,
      seeded: true,
      deviceId: "legacy-device-id",
      populate: (db) => {
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
      },
    });
    mkdirSync(join(userDataDir, "blobs", "epubs"), { recursive: true });
    writeFileSync(join(userDataDir, "blobs", "epubs", "sentinel.epub"), "epub blob bytes");

    const { repo } = await openRepository({ userDataDir, blobStore });

    const books = await repo.listBooks();
    expect(books.map((book) => book.id)).toEqual(["legacy-book"]);
    expect(books[0]?.title).toBe("Legacy Book");

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      const device = inspectDb.prepare("SELECT value FROM meta WHERE key = 'device_id'").get() as
        | { value: string }
        | undefined;
      expect(device?.value).toBe("legacy-device-id");
      const seeded = inspectDb.prepare("SELECT value FROM meta WHERE key = 'seeded_v1'").get() as
        | { value: string }
        | undefined;
      expect(seeded?.value).toBe("1");
    } finally {
      inspectDb.close();
    }

    const backups = listBackups(userDataDir);
    expect(backups).toHaveLength(1);
    const backupName = backups[0] ?? "";
    expect(backupName).toMatch(
      new RegExp(
        `^library-pre-v0-to-v${CURRENT_SCHEMA_VERSION}-\\d{8}T\\d{9}Z(?:-[0-9a-f]+)?\\.db$`,
      ),
    );
    expect(existsSync(join(userDataDir, "backups", "blobs"))).toBe(false);
    expect(existsSync(join(userDataDir, "backups", "sentinel.epub"))).toBe(false);
    expect(readdirSync(join(userDataDir, "backups"))).toEqual([backupName]);

    const backupDb = new Database(join(userDataDir, "backups", backupName), { readonly: true });
    try {
      expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(backupDb.pragma("user_version", { simple: true })).toBe(0);
      const legacyRow = backupDb
        .prepare("SELECT title, device_id FROM books WHERE id = ?")
        .get("legacy-book") as { title: string; device_id: string } | undefined;
      expect(legacyRow).toEqual({ title: "Legacy Book", device_id: "legacy-device-id" });
    } finally {
      backupDb.close();
    }

    repo.close();
    forgetRepository(repo);

    const { repo: reopened } = await openRepository({ userDataDir, blobStore });
    expect(listBackups(userDataDir)).toHaveLength(1);
    expect((await reopened.listBooks()).map((book) => book.id)).toEqual(["legacy-book"]);
  });

  it("aborts migration and leaves the live database untouched when backup creation fails", async () => {
    const userDataDir = createTempDir();
    const dbPath = createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 0,
      journalMode: "delete",
      populate: (db) => {
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
      },
    });
    const backupsDir = join(userDataDir, "backups");
    mkdirSync(backupsDir, { recursive: true });
    chmodSync(backupsDir, 0o500);
    const beforeBytes = readFileSync(dbPath);

    try {
      await expect(
        SqliteLibraryRepository.open({
          userDataDir,
          blobStore: new BookBlobStore(userDataDir),
        }),
      ).rejects.toThrow(/backup/i);
    } finally {
      chmodSync(backupsDir, 0o700);
    }

    expect(readFileSync(dbPath).equals(beforeBytes)).toBe(true);
    expect(existsSync(`${dbPath}-wal`)).toBe(false);
    expect(readdirSync(backupsDir)).toEqual([]);

    const inspectDb = new Database(dbPath, { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(0);
      const row = inspectDb.prepare("SELECT title FROM books WHERE id = ?").get("legacy-book") as
        | { title: string }
        | undefined;
      expect(row?.title).toBe("Legacy Book");
    } finally {
      inspectDb.close();
    }
  });

  it("aborts migration and cleans temporary files when backup verification fails", async () => {
    const userDataDir = createTempDir();
    const dbPath = createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 0,
      journalMode: "delete",
      populate: (db) => {
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
      },
    });
    const beforeBytes = readFileSync(dbPath);
    const backupsDir = join(userDataDir, "backups");
    const originalBackup = Database.prototype.backup;
    const backupSpy = vi
      .spyOn(Database.prototype, "backup")
      .mockImplementation(async (destinationPath: string) => {
        expect(
          destinationPath.startsWith(
            join(backupsDir, `.library-pre-v0-to-v${CURRENT_SCHEMA_VERSION}-`),
          ),
        ).toBe(true);
        expect(destinationPath.endsWith(".tmp")).toBe(true);
        const fakeBackup = new Database(destinationPath);
        fakeBackup.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
        fakeBackup.pragma("user_version = 999");
        fakeBackup.close();
        expect(readdirSync(backupsDir)).toEqual([basename(destinationPath)]);
        return { totalPages: 1, remainingPages: 0 };
      });

    try {
      await expect(
        SqliteLibraryRepository.open({
          userDataDir,
          blobStore: new BookBlobStore(userDataDir),
        }),
      ).rejects.toThrow(/verification failed/i);
    } finally {
      backupSpy.mockRestore();
      expect(Database.prototype.backup).toBe(originalBackup);
    }

    expect(readFileSync(dbPath).equals(beforeBytes)).toBe(true);
    expect(existsSync(`${dbPath}-wal`)).toBe(false);
    expect(listBackups(userDataDir)).toEqual([]);

    const inspectDb = new Database(dbPath, { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(0);
      const row = inspectDb.prepare("SELECT title FROM books WHERE id = ?").get("legacy-book") as
        | { title: string }
        | undefined;
      expect(row?.title).toBe("Legacy Book");
    } finally {
      inspectDb.close();
    }
  });

  it("rejects corrupt backups and pre-migration schema version mismatches during read-only verification", () => {
    const userDataDir = createTempDir();
    const corruptPath = join(userDataDir, "corrupt-backup.db");
    writeFileSync(corruptPath, "this is not a sqlite database");

    expect(() => verifyPreMigrationBackup(corruptPath, 0)).toThrow(/verification failed/i);

    const validPath = createLegacyLibraryDatabase({
      userDataDir: createTempDir(),
      userVersion: 0,
      journalMode: "delete",
    });
    expect(() => verifyPreMigrationBackup(validPath, 1)).toThrow(
      /verification failed.*expected schema v1.*found v0/i,
    );
  });

  it("runs each migration and its version stamp in one synchronous transaction and rolls back failures", () => {
    const userDataDir = createTempDir();
    const dbPath = createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 1,
      journalMode: "delete",
      populate: (db) => {
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
      },
    });
    const db = new Database(dbPath);
    try {
      let inTransactionDuringMigration = false;
      const latestVersion = SQLITE_MIGRATIONS[SQLITE_MIGRATIONS.length - 1]?.to ?? 0;
      const nextVersion = latestVersion + 1;
      runPendingMigrations(db, 1, [
        ...SQLITE_MIGRATIONS,
        {
          to: nextVersion,
          up(database) {
            inTransactionDuringMigration = database.inTransaction;
            database.exec("CREATE TABLE migration_next_table (id TEXT PRIMARY KEY)");
          },
        },
      ]);
      expect(inTransactionDuringMigration).toBe(true);
      expect(db.pragma("user_version", { simple: true })).toBe(nextVersion);

      db.prepare("DELETE FROM migration_next_table").run();
      const failingMigrations = [
        ...SQLITE_MIGRATIONS,
        { to: nextVersion, up: () => undefined },
        {
          to: nextVersion + 1,
          up(database: Database.Database) {
            database.exec("ALTER TABLE books ADD COLUMN future_column TEXT");
            database.exec("CREATE TABLE migration_fail_table (id TEXT PRIMARY KEY)");
            throw new Error("migration boom");
          },
        },
      ];
      expect(() => runPendingMigrations(db, nextVersion, failingMigrations)).toThrow(
        new RegExp(
          `Failed to migrate Library database from schema v${nextVersion} to v${nextVersion + 1}: migration boom`,
        ),
      );
      expect(db.pragma("user_version", { simple: true })).toBe(nextVersion);
      expect(db.inTransaction).toBe(false);
      const failedTable = db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
        .get("migration_fail_table");
      expect(failedTable).toBeUndefined();
      const columns = db.prepare("PRAGMA table_info(books)").all() as Array<{ name: string }>;
      expect(columns.map((column) => column.name)).not.toContain("future_column");
      const legacyRow = db.prepare("SELECT title FROM books WHERE id = ?").get("legacy-book") as
        | { title: string }
        | undefined;
      expect(legacyRow?.title).toBe("Legacy Book");

      db.pragma("user_version = 1");
      const asyncMigrations = [
        ...SQLITE_MIGRATIONS,
        {
          to: nextVersion,
          up: (database: Database.Database) => {
            database.exec("CREATE TABLE async_migration_table (id TEXT PRIMARY KEY)");
            const asyncResult: unknown = Promise.resolve();
            return asyncResult as undefined;
          },
        },
      ];
      expect(() => runPendingMigrations(db, 1, asyncMigrations)).toThrow(/synchronous/i);
      expect(db.pragma("user_version", { simple: true })).toBe(latestVersion);
      const asyncTable = db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
        .get("async_migration_table");
      expect(asyncTable).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it("prunes only its own backup naming pattern and keeps the three most recent pre-migration backups", async () => {
    const userDataDir = createTempDir();
    createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 0,
      journalMode: "delete",
      populate: (db) => {
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
      },
    });
    const backupsDir = join(userDataDir, "backups");
    mkdirSync(backupsDir, { recursive: true });
    const oldBackupNames = [
      "20000101T000000000Z",
      "20000102T000000000Z",
      "20000103T000000000Z",
      "20000104T000000000Z",
      "20000105T000000000Z",
    ].map((timestamp) => `library-pre-v0-to-v${CURRENT_SCHEMA_VERSION}-${timestamp}.db`);
    for (const name of oldBackupNames) {
      writeFileSync(join(backupsDir, name), "old backup");
    }
    writeFileSync(join(backupsDir, "library.db"), "unrelated database");
    writeFileSync(join(backupsDir, "notes.txt"), "notes");
    writeFileSync(
      join(backupsDir, `library-pre-v0-to-v${CURRENT_SCHEMA_VERSION}-not-a-timestamp.db`),
      "unrelated pattern-like file",
    );
    mkdirSync(join(backupsDir, "nested"));

    await openRepository({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
      seed: null,
    });

    const matchingBackups = listBackups(userDataDir).filter((name) =>
      /^library-pre-v0-to-v[0-9]+-\d{8}T\d{9}Z(?:-[0-9a-f]+)?\.db$/.test(name),
    );
    expect(matchingBackups).toHaveLength(3);
    expect(matchingBackups).toContain(oldBackupNames[4]);
    expect(matchingBackups).toContain(oldBackupNames[3]);
    expect(matchingBackups).not.toContain(oldBackupNames[2]);
    expect(matchingBackups).not.toContain(oldBackupNames[1]);
    expect(matchingBackups).not.toContain(oldBackupNames[0]);
    for (const oldName of oldBackupNames.slice(0, 3)) {
      expect(existsSync(join(backupsDir, oldName))).toBe(false);
    }
    expect(existsSync(join(backupsDir, "library.db"))).toBe(true);
    expect(existsSync(join(backupsDir, "notes.txt"))).toBe(true);
    expect(
      existsSync(
        join(backupsDir, `library-pre-v0-to-v${CURRENT_SCHEMA_VERSION}-not-a-timestamp.db`),
      ),
    ).toBe(true);
    expect(existsSync(join(backupsDir, "nested"))).toBe(true);
  });

  it("retains the pre-migration backup and skips pruning when a migration fails", async () => {
    const userDataDir = createTempDir();
    const dbPath = createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 0,
      journalMode: "wal",
      populate: (db) => {
        insertLegacyBook(db, { id: "legacy-book", title: "Legacy Book" });
      },
    });
    const backupsDir = join(userDataDir, "backups");
    mkdirSync(backupsDir, { recursive: true });
    const oldBackupNames = [
      "20000101T000000000Z",
      "20000102T000000000Z",
      "20000103T000000000Z",
      "20000104T000000000Z",
      "20000105T000000000Z",
    ].map((timestamp) => `library-pre-v0-to-v${CURRENT_SCHEMA_VERSION}-${timestamp}.db`);
    for (const name of oldBackupNames) {
      writeFileSync(join(backupsDir, name), "old backup");
    }

    const originalExec = Database.prototype.exec;
    const execSpy = vi.spyOn(Database.prototype, "exec").mockImplementation(function (
      this: Database.Database,
      sql: string,
    ) {
      if (sql.includes("CREATE TABLE IF NOT EXISTS meta")) {
        throw new Error("simulated baseline migration failure");
      }
      return originalExec.call(this, sql);
    });

    try {
      await expect(
        SqliteLibraryRepository.open({
          userDataDir,
          blobStore: new BookBlobStore(userDataDir),
        }),
      ).rejects.toThrow(/simulated baseline migration failure.*pre-migration backup retained/i);
    } finally {
      execSpy.mockRestore();
    }

    const backupsAfterFailure = listBackups(userDataDir);
    const matchingBackups = backupsAfterFailure.filter((name) =>
      /^library-pre-v0-to-v[0-9]+-\d{8}T\d{9}Z(?:-[0-9a-f]+)?\.db$/.test(name),
    );
    expect(matchingBackups).toHaveLength(oldBackupNames.length + 1);
    expect(backupsAfterFailure).toEqual(matchingBackups.sort());
    for (const oldName of oldBackupNames) {
      expect(existsSync(join(backupsDir, oldName))).toBe(true);
    }

    const inspectDb = new Database(dbPath, { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(0);
      const row = inspectDb.prepare("SELECT title FROM books WHERE id = ?").get("legacy-book") as
        | { title: string }
        | undefined;
      expect(row?.title).toBe("Legacy Book");
    } finally {
      inspectDb.close();
    }
  });
});
