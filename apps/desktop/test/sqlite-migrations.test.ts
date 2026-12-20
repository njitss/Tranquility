import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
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
import { createLegacyLibraryDatabase, insertLegacyBook } from "./helpers/legacy-library-fixture.js";
import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

describe("Library database migrations and pre-migration backups", () => {
  const tempDirs: string[] = [];
  const openRepos: SqliteLibraryRepository[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-migrations-"));
    tempDirs.push(dir);
    return dir;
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
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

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

    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    expect(await repo.listCollections()).toEqual([
      {
        id: "legacy-collection",
        name: "Legacy Collection",
        parentId: null,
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
      const legacyRow = inspectDb
        .prepare("SELECT parent_id FROM collections WHERE id = ?")
        .get("legacy-collection") as { parent_id: string | null } | undefined;
      expect(legacyRow?.parent_id).toBeNull();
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
      const legacyBackupRow = backupDb
        .prepare("SELECT name FROM collections WHERE id = ?")
        .get("legacy-collection") as { name: string } | undefined;
      expect(legacyBackupRow?.name).toBe("Legacy Collection");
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

    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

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
    openRepos.splice(openRepos.indexOf(repo), 1);

    const reopened = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(reopened);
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

    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
    });
    openRepos.push(repo);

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
