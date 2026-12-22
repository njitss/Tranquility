import { mkdirSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";

/**
 * FROZEN legacy unversioned Library schema (user_version = 0).
 *
 * Copied from the pre-migration schema on purpose. Do not derive this from
 * production migrations; tests need an independent old-schema fixture.
 */
export const LEGACY_LIBRARY_SCHEMA_V0_SQL = `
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

export interface CreateLegacyLibraryDatabaseOptions {
  userDataDir: string;
  userVersion?: number;
  journalMode?: "wal" | "delete";
  seeded?: boolean;
  deviceId?: string;
  populate?: (db: Database.Database) => void;
}

export function createLegacyLibraryDatabase(options: CreateLegacyLibraryDatabaseOptions): string {
  mkdirSync(options.userDataDir, { recursive: true });
  const dbPath = join(options.userDataDir, "library.db");
  const db = new Database(dbPath);
  try {
    db.pragma(`journal_mode = ${options.journalMode ?? "wal"}`);
    db.exec(LEGACY_LIBRARY_SCHEMA_V0_SQL);
    db.pragma(`user_version = ${options.userVersion ?? 0}`);
    const insertMeta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
    insertMeta.run("device_id", options.deviceId ?? "legacy-device-id");
    if (options.seeded ?? true) {
      insertMeta.run("seeded_v1", "1");
    }
    options.populate?.(db);
    return dbPath;
  } finally {
    db.close();
  }
}

/**
 * FROZEN v2-v4 schema additions on top of the v1 baseline.
 *
 * Copied from the released migrations so v4 migration tests stay independent
 * from production DDL. Do not derive this from production migrations.
 */
const FROZEN_LIBRARY_V2_TO_V4_SCHEMA_SQL = `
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

export interface CreateFrozenV4LibraryDatabaseOptions {
  userDataDir: string;
  journalMode?: "wal" | "delete";
  seeded?: boolean;
  deviceId?: string;
  populate?: (db: Database.Database) => void;
}

export function createFrozenV4LibraryDatabase(
  options: CreateFrozenV4LibraryDatabaseOptions,
): string {
  mkdirSync(options.userDataDir, { recursive: true });
  const dbPath = join(options.userDataDir, "library.db");
  const db = new Database(dbPath);
  try {
    db.pragma(`journal_mode = ${options.journalMode ?? "wal"}`);
    db.exec(LEGACY_LIBRARY_SCHEMA_V0_SQL);
    db.exec("ALTER TABLE collections ADD COLUMN parent_id TEXT");
    db.exec(FROZEN_LIBRARY_V2_TO_V4_SCHEMA_SQL);
    db.pragma("user_version = 4");
    const insertMeta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
    insertMeta.run("device_id", options.deviceId ?? "legacy-v4-device-id");
    if (options.seeded ?? true) {
      insertMeta.run("seeded_v1", "1");
    }
    options.populate?.(db);
    return dbPath;
  } finally {
    db.close();
  }
}

/**
 * FROZEN v5 schema additions on top of v1-v4.
 *
 * Copied from the released narration_settings migration so v5 migration tests
 * stay independent from production DDL. Do not derive this from production migrations.
 */
const FROZEN_LIBRARY_V5_NARRATION_SETTINGS_SCHEMA_SQL = `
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

export interface CreateFrozenV5LibraryDatabaseOptions
  extends CreateFrozenV4LibraryDatabaseOptions {}

export function createFrozenV5LibraryDatabase(
  options: CreateFrozenV5LibraryDatabaseOptions,
): string {
  mkdirSync(options.userDataDir, { recursive: true });
  const dbPath = join(options.userDataDir, "library.db");
  const db = new Database(dbPath);
  try {
    db.pragma(`journal_mode = ${options.journalMode ?? "wal"}`);
    db.exec(LEGACY_LIBRARY_SCHEMA_V0_SQL);
    db.exec("ALTER TABLE collections ADD COLUMN parent_id TEXT");
    db.exec(FROZEN_LIBRARY_V2_TO_V4_SCHEMA_SQL);
    db.exec(FROZEN_LIBRARY_V5_NARRATION_SETTINGS_SCHEMA_SQL);
    db.pragma("user_version = 5");
    const insertMeta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
    insertMeta.run("device_id", options.deviceId ?? "legacy-v5-device-id");
    if (options.seeded ?? true) {
      insertMeta.run("seeded_v1", "1");
    }
    options.populate?.(db);
    return dbPath;
  } finally {
    db.close();
  }
}

/**
 * FROZEN v6-v7 schema additions on top of v1-v5.
 *
 * Copied from the released spoken_places and collection icon migrations so v7
 * migration tests stay independent from production DDL.
 */
const FROZEN_LIBRARY_V6_TO_V7_SCHEMA_SQL = `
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

CREATE INDEX IF NOT EXISTS idx_spoken_places_book
  ON spoken_places(book_id, deleted_at);
`;

export interface CreateFrozenV7LibraryDatabaseOptions
  extends CreateFrozenV5LibraryDatabaseOptions {}

export function createFrozenV7LibraryDatabase(
  options: CreateFrozenV7LibraryDatabaseOptions,
): string {
  mkdirSync(options.userDataDir, { recursive: true });
  const dbPath = join(options.userDataDir, "library.db");
  const db = new Database(dbPath);
  try {
    db.pragma(`journal_mode = ${options.journalMode ?? "wal"}`);
    db.exec(LEGACY_LIBRARY_SCHEMA_V0_SQL);
    db.exec("ALTER TABLE collections ADD COLUMN parent_id TEXT");
    db.exec(FROZEN_LIBRARY_V2_TO_V4_SCHEMA_SQL);
    db.exec(FROZEN_LIBRARY_V5_NARRATION_SETTINGS_SCHEMA_SQL);
    db.exec(FROZEN_LIBRARY_V6_TO_V7_SCHEMA_SQL);
    db.exec("ALTER TABLE collections ADD COLUMN icon_json TEXT");
    db.pragma("user_version = 7");
    const insertMeta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
    insertMeta.run("device_id", options.deviceId ?? "legacy-v7-device-id");
    if (options.seeded ?? true) {
      insertMeta.run("seeded_v1", "1");
    }
    options.populate?.(db);
    return dbPath;
  } finally {
    db.close();
  }
}

export function insertLegacyBook(
  db: Database.Database,
  book: { id: string; title: string; deviceId?: string },
): void {
  db.prepare(`
    INSERT INTO books (
      id, title, author, category, cover_tone, epub_sha256, cover_sha256, cover_ext,
      total_pages, current_page, progress_percent, current_chapter_id, current_cfi,
      resume_quote, chapters_json, added_at, last_opened_at, updated_at, deleted_at, device_id
    ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, NULL, ?)
  `).run(
    book.id,
    book.title,
    "Legacy Author",
    "Legacy Category",
    "sage",
    100,
    25,
    25,
    "legacy-chapter",
    "epubcfi(/6/2!)",
    JSON.stringify([
      {
        id: "legacy-chapter",
        title: "Legacy Chapter",
        order: 0,
        startPage: 1,
        endPage: 100,
        parentChapterId: null,
        pages: [],
      },
    ]),
    "2025-01-01T00:00:00.000Z",
    "2025-01-02T00:00:00.000Z",
    book.deviceId ?? "legacy-device-id",
  );
}
