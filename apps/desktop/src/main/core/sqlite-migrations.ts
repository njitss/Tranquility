import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import {
  DEFAULT_HIGHLIGHT_PALETTE,
  HIGHLIGHT_PALETTE_SEED_DEVICE_ID,
  HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
} from "@tranquility/shared";
import Database from "better-sqlite3";

export const CURRENT_SCHEMA_VERSION = 8;

const MAX_SCHEMA_VERSION = 2_147_483_647;

/**
 * FROZEN migration 1 (v1 baseline).
 *
 * This is a snapshot of the original unversioned Library schema. It is
 * idempotent so unversioned legacy databases adopt it without data loss.
 * Never edit this migration after release; append a new migration instead.
 */
const BASELINE_V1_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  category TEXT NOT NULL,
  cover_tone TEXT NOT NULL,
  epub_sha256 TEXT,
  cover_sha256 TEXT,
  cover_ext TEXT,
  total_pages INTEGER NOT NULL,
  current_page INTEGER NOT NULL,
  progress_percent REAL NOT NULL,
  current_chapter_id TEXT,
  current_cfi TEXT,
  resume_quote TEXT,
  chapters_json TEXT NOT NULL,
  added_at TEXT NOT NULL,
  last_opened_at TEXT,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS book_collections (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  collection_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL,
  UNIQUE(book_id, collection_id)
);

CREATE TABLE IF NOT EXISTS highlights (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  anchor_json TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  highlight_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  anchor_json TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reader_formatting (
  id TEXT PRIMARY KEY,
  formatting_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_books_epub_sha256 ON books(epub_sha256);
CREATE INDEX IF NOT EXISTS idx_book_collections_book ON book_collections(book_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_highlights_book ON highlights(book_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_notes_book ON notes(book_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks(book_id, deleted_at);
`;

const HIGHLIGHT_PALETTE_V3_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS highlight_palette (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_highlight_palette_active
  ON highlight_palette(deleted_at, sort_order, id);
`;

/**
 * FROZEN migration 4 (v4): Pronunciation Lexicon entries for Read-Aloud.
 *
 * Append-only; never edit once released. Entries carry standard sync columns and
 * a nullable book_id reserved for per-book overrides in a later app version.
 */
const V4_PRONUNCIATION_ENTRIES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS pronunciation_entries (
  id TEXT PRIMARY KEY,
  book_id TEXT,
  phrase TEXT NOT NULL,
  respelling TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pronunciation_entries_scope
  ON pronunciation_entries(book_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_pronunciation_entries_phrase
  ON pronunciation_entries(phrase);
`;

/**
 * Append-only migration 5 (v5 narration_settings).
 * Never edit after release; append a new migration instead.
 */
const NARRATION_SETTINGS_V5_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS narration_settings (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL UNIQUE,
  provider_id TEXT,
  model_id TEXT,
  voice_id TEXT,
  speed REAL,
  expressiveness REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_narration_settings_book ON narration_settings(book_id, deleted_at);
`;

/**
 * Append-only migration 6 (v6 spoken_places).
 * Never edit after release; append a new migration instead.
 */
const SPOKEN_PLACES_V6_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS spoken_places (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL UNIQUE,
  cfi TEXT NOT NULL,
  quote TEXT NOT NULL,
  section_index INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_spoken_places_book ON spoken_places(book_id, deleted_at);
`;

/**
 * Append-only migration 7 (v7 collection icons).
 * Never edit after release; append a new migration instead.
 */
const COLLECTION_ICONS_V7_SCHEMA_SQL = `
ALTER TABLE collections ADD COLUMN icon_json TEXT;
`;

/**
 * Append-only migration 8 (v8 custom_voices).
 * Never edit after release; append a new migration instead.
 */
const CUSTOM_VOICES_V8_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS custom_voices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  source TEXT NOT NULL,
  description TEXT,
  ref_text TEXT,
  orb_palette TEXT NOT NULL,
  orb_seed REAL NOT NULL,
  duration_sec REAL NOT NULL,
  created_with_provider_id TEXT,
  created_with_model_id TEXT,
  playback_engine TEXT NOT NULL,
  audio_sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_custom_voices_active
  ON custom_voices(deleted_at, created_at, id);
CREATE INDEX IF NOT EXISTS idx_custom_voices_audio
  ON custom_voices(audio_sha256, deleted_at);
`;

export interface SqliteMigration {
  readonly to: number;
  up(db: Database.Database): void;
}

export const SQLITE_MIGRATIONS: readonly SqliteMigration[] = Object.freeze([
  Object.freeze({
    to: 1,
    up(db: Database.Database): void {
      db.exec(BASELINE_V1_SCHEMA_SQL);
    },
  }),
  Object.freeze({
    to: 2,
    up(db: Database.Database): void {
      const columns = db.prepare("PRAGMA table_info(collections)").all() as Array<{
        name: string;
      }>;
      if (!columns.some((column) => column.name === "parent_id")) {
        db.exec("ALTER TABLE collections ADD COLUMN parent_id TEXT");
      }
    },
  }),
  Object.freeze({
    to: 3,
    up(db: Database.Database): void {
      db.exec(HIGHLIGHT_PALETTE_V3_SCHEMA_SQL);
      const insertDefault = db.prepare(`
        INSERT OR IGNORE INTO highlight_palette (
          id, name, color, sort_order, created_at, updated_at, deleted_at, device_id
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
      `);
      for (const entry of DEFAULT_HIGHLIGHT_PALETTE) {
        insertDefault.run(
          entry.id,
          entry.name,
          entry.color,
          entry.sortOrder,
          HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
          HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
          HIGHLIGHT_PALETTE_SEED_DEVICE_ID,
        );
      }
    },
  }),
  Object.freeze({
    to: 4,
    up(db: Database.Database): void {
      db.exec(V4_PRONUNCIATION_ENTRIES_SCHEMA_SQL);
    },
  }),
  Object.freeze({
    to: 5,
    up(db: Database.Database): void {
      db.exec(NARRATION_SETTINGS_V5_SCHEMA_SQL);
    },
  }),
  Object.freeze({
    to: 6,
    up(db: Database.Database): void {
      db.exec(SPOKEN_PLACES_V6_SCHEMA_SQL);
    },
  }),
  Object.freeze({
    to: 7,
    up(db: Database.Database): void {
      const columns = db.prepare("PRAGMA table_info(collections)").all() as Array<{
        name: string;
      }>;
      if (!columns.some((column) => column.name === "icon_json")) {
        db.exec(COLLECTION_ICONS_V7_SCHEMA_SQL);
      }
    },
  }),
  Object.freeze({
    to: 8,
    up(db: Database.Database): void {
      db.exec(CUSTOM_VOICES_V8_SCHEMA_SQL);
    },
  }),
]);

function assertSchemaVersion(version: number, label: string): void {
  if (!Number.isInteger(version) || version < 0 || version > MAX_SCHEMA_VERSION) {
    throw new Error(
      `${label} must be a non-negative signed 32-bit integer (received ${String(version)}).`,
    );
  }
}

export function readUserVersion(db: Database.Database): number {
  const value = db.pragma("user_version", { simple: true });
  if (typeof value !== "number") {
    throw new Error("Library database returned a non-numeric schema version.");
  }
  assertSchemaVersion(value, "Library database schema version");
  return value;
}

export function writeUserVersion(db: Database.Database, version: number): void {
  assertSchemaVersion(version, "Migration schema version");
  db.pragma(`user_version = ${version}`);
}

export function validateMigrations(migrations: readonly SqliteMigration[]): void {
  if (migrations.length === 0) {
    throw new Error("At least one SQLite migration is required.");
  }
  for (const [index, migration] of migrations.entries()) {
    const expected = index + 1;
    if (migration.to !== expected) {
      throw new Error(
        `SQLite migrations must be contiguous starting at version 1 (expected v${expected}, received v${String(migration.to)}).`,
      );
    }
    assertSchemaVersion(migration.to, "Migration target version");
    if (typeof migration.up !== "function") {
      throw new Error(`SQLite migration v${migration.to} must provide a synchronous up callback.`);
    }
  }
}

const latestMigration = SQLITE_MIGRATIONS[SQLITE_MIGRATIONS.length - 1];
if (latestMigration?.to !== CURRENT_SCHEMA_VERSION) {
  throw new Error(
    `CURRENT_SCHEMA_VERSION (v${CURRENT_SCHEMA_VERSION}) must match the latest SQLite migration.`,
  );
}

export function runPendingMigrations(
  db: Database.Database,
  fromVersion: number,
  migrations: readonly SqliteMigration[] = SQLITE_MIGRATIONS,
): number {
  validateMigrations(migrations);
  assertSchemaVersion(fromVersion, "Library database schema version");
  const targetVersion = migrations[migrations.length - 1]?.to ?? 0;
  if (fromVersion > targetVersion) {
    throw new Error(
      `Library database schema v${fromVersion} is newer than this app supports (v${targetVersion}).`,
    );
  }

  let appliedVersion = fromVersion;
  for (const migration of migrations) {
    if (migration.to <= appliedVersion) {
      continue;
    }
    if (migration.to !== appliedVersion + 1) {
      throw new Error(
        `SQLite migrations must be contiguous (expected v${appliedVersion + 1}, received v${migration.to}).`,
      );
    }

    const migrate = db.transaction(() => {
      const result: unknown = migration.up(db);
      if (
        result !== null &&
        typeof result === "object" &&
        "then" in result &&
        typeof (result as PromiseLike<unknown>).then === "function"
      ) {
        throw new Error("SQLite migrations must be synchronous.");
      }
      writeUserVersion(db, migration.to);
    });

    try {
      migrate();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Failed to migrate Library database from schema v${appliedVersion} to v${migration.to}: ${message}`,
        { cause: error },
      );
    }
    appliedVersion = migration.to;
  }
  return appliedVersion;
}

export function isEmptyLibraryDatabase(db: Database.Database): boolean {
  const pageCount = db.pragma("page_count", { simple: true });
  if (typeof pageCount !== "number") {
    throw new Error("Library database returned a non-numeric page count.");
  }
  if (pageCount === 0) {
    return true;
  }
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .get() as { count: number };
  return row.count === 0;
}

const PRE_MIGRATION_BACKUP_NAME_PATTERN =
  /^library-pre-v(\d+)-to-v(\d+)-(\d{8}T\d{9}Z)(?:-[0-9a-f]+)?\.db$/;
const TEMP_BACKUP_SUFFIXES = ["", "-wal", "-shm", "-journal"];

function formatBackupUtcTimestamp(date = new Date()): string {
  return date.toISOString().replace(/[-:.]/g, "");
}

function cleanupTempBackupFiles(tempPath: string): void {
  for (const suffix of TEMP_BACKUP_SUFFIXES) {
    try {
      rmSync(`${tempPath}${suffix}`, { force: true });
    } catch {
      // Best-effort cleanup of our own temporary backup files.
    }
  }
}

function resolveUniqueBackupPath(
  backupsDir: string,
  fromVersion: number,
  toVersion: number,
  timestamp: string,
): string {
  const baseName = `library-pre-v${fromVersion}-to-v${toVersion}-${timestamp}.db`;
  let candidate = join(backupsDir, baseName);
  while (existsSync(candidate)) {
    candidate = join(backupsDir, baseName.replace(/\.db$/, `-${randomUUID().slice(0, 8)}.db`));
  }
  return candidate;
}

function normalizeBackupJournalMode(backupPath: string): void {
  let backupDb: Database.Database | null = null;
  try {
    backupDb = new Database(backupPath);
    if (backupDb.pragma("journal_mode", { simple: true }) !== "delete") {
      backupDb.pragma("journal_mode = DELETE");
    }
  } finally {
    backupDb?.close();
  }
}

export function verifyPreMigrationBackup(backupPath: string, expectedVersion: number): void {
  assertSchemaVersion(expectedVersion, "Expected pre-migration schema version");
  let verifyDb: Database.Database | null = null;
  try {
    verifyDb = new Database(backupPath, { readonly: true, fileMustExist: true });
    const integrity = verifyDb.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") {
      throw new Error(
        `Pre-migration backup verification failed: integrity_check returned ${JSON.stringify(integrity)} instead of "ok".`,
      );
    }
    const actualVersion = readUserVersion(verifyDb);
    if (actualVersion !== expectedVersion) {
      throw new Error(
        `Pre-migration backup verification failed: expected schema v${expectedVersion}, found v${actualVersion}.`,
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("Pre-migration backup verification failed")) {
      throw error;
    }
    throw new Error(`Pre-migration backup verification failed: ${message}`, { cause: error });
  } finally {
    try {
      verifyDb?.close();
    } catch {
      // Ignore close errors while reporting verification outcome.
    }
  }
}

export interface PreMigrationBackupOptions {
  backupsDir: string;
  fromVersion: number;
  toVersion: number;
}

export async function createPreMigrationBackup(
  db: Database.Database,
  options: PreMigrationBackupOptions,
): Promise<string> {
  const { backupsDir, fromVersion, toVersion } = options;
  assertSchemaVersion(fromVersion, "Pre-migration schema version");
  assertSchemaVersion(toVersion, "Target schema version");
  if (fromVersion >= toVersion) {
    throw new Error(
      `Pre-migration backup requires a pending migration (from v${fromVersion} to v${toVersion}).`,
    );
  }

  const finalPath = resolveUniqueBackupPath(
    backupsDir,
    fromVersion,
    toVersion,
    formatBackupUtcTimestamp(),
  );
  const tempPath = join(backupsDir, `.${basename(finalPath)}.${randomUUID()}.tmp`);

  try {
    mkdirSync(backupsDir, { recursive: true });
    await db.backup(tempPath);
    normalizeBackupJournalMode(tempPath);
    verifyPreMigrationBackup(tempPath, fromVersion);
    renameSync(tempPath, finalPath);
    return finalPath;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Pre-migration backup failed for Library database (backup directory: ${backupsDir}, expected backup path: ${finalPath}, temporary path: ${tempPath}): ${message}`,
      { cause: error },
    );
  } finally {
    cleanupTempBackupFiles(tempPath);
  }
}

export function prunePreMigrationBackups(
  backupsDir: string,
  keep: number,
  currentBackupPath?: string,
): void {
  if (!Number.isInteger(keep) || keep < 1) {
    throw new Error("Backup retention must keep at least one backup.");
  }
  if (!existsSync(backupsDir)) {
    return;
  }

  const backups = readdirSync(backupsDir, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isFile()) {
      return [];
    }
    const match = PRE_MIGRATION_BACKUP_NAME_PATTERN.exec(entry.name);
    if (!match) {
      return [];
    }
    return [
      {
        name: entry.name,
        path: join(backupsDir, entry.name),
        timestamp: match[3] ?? "",
      },
    ];
  });

  backups.sort((a, b) => {
    if (currentBackupPath) {
      const aCurrent = a.path === currentBackupPath;
      const bCurrent = b.path === currentBackupPath;
      if (aCurrent !== bCurrent) {
        return aCurrent ? -1 : 1;
      }
    }
    return b.timestamp.localeCompare(a.timestamp) || b.name.localeCompare(a.name);
  });

  for (const backup of backups.slice(keep)) {
    try {
      rmSync(backup.path, { force: true });
    } catch {
      // Retention pruning must never undo a successful migration.
    }
  }
}
