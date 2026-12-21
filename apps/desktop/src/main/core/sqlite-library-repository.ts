import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  type Annotation,
  AnnotationAnchorSchema,
  type Book,
  BookCoverToneSchema,
  type BookPendingBlob,
  type Bookmark,
  CUSTOM_VOICE_PLAYBACK_ENGINE,
  type Chapter,
  type Collection,
  type CollectionIcon,
  type CreateBookmarkInput,
  CreateBookmarkInputSchema,
  type CreateCollectionInput,
  CreateCollectionInputSchema,
  type CreateHighlightInput,
  CreateHighlightInputSchema,
  type CreateHighlightPaletteEntryInput,
  CreateHighlightPaletteEntryInputSchema,
  type CreateNoteInput,
  CreateNoteInputSchema,
  type CreatePronunciationEntryInput,
  CreatePronunciationEntryInputSchema,
  type CustomVoice,
  CustomVoiceIdSchema,
  type CustomVoiceProvenance,
  CustomVoiceSchema,
  type CustomVoiceSource,
  DEFAULT_READER_FORMATTING,
  type DefinitionDictionary,
  type DefinitionLookupResult,
  DefinitionLookupResultSchema,
  type DeleteHighlightPaletteEntryOptions,
  DeleteHighlightPaletteEntryOptionsSchema,
  type Highlight,
  HighlightColorSchema,
  type HighlightPaletteDeleteResult,
  HighlightPaletteDeleteResultSchema,
  type HighlightPaletteEntry,
  HighlightPaletteEntrySchema,
  HighlightPaletteIdSchema,
  type ImportEpubBatchResult,
  ImportEpubBatchResultSchema,
  type ImportEpubResult,
  ImportEpubResultSchema,
  type LibraryBackupRecords,
  LibraryBackupRecordsSchema,
  type LibraryRepository,
  type LibrarySeedData,
  type ListBooksQuery,
  ListBooksQuerySchema,
  MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES,
  MAX_COLLECTION_DEPTH,
  MAX_PRONUNCIATION_ENTRIES_PER_SCOPE,
  type MoveCollectionInput,
  MoveCollectionInputSchema,
  type NarrationSettings,
  type NarrationSettingsField,
  NarrationSettingsFieldSchema,
  NarrationSettingsSchema,
  type Note,
  PRONUNCIATION_ERROR_COPY,
  type PartialReaderFormatting,
  PartialReaderFormattingSchema,
  type PronunciationEntry,
  PronunciationEntrySchema,
  type ReaderFormatting,
  ReaderFormattingSchema,
  SEED_BOOKMARKS,
  SEED_BOOKS,
  SEED_COLLECTIONS,
  SEED_HIGHLIGHTS,
  SEED_NOTES,
  type SaveSpokenPlaceInput,
  SaveSpokenPlaceInputSchema,
  type SpokenPlace,
  SpokenPlaceSchema,
  type SyncRecords,
  SyncRecordsSchema,
  type UpdateBookInput,
  UpdateBookInputSchema,
  type UpdateBookmarkInput,
  UpdateBookmarkInputSchema,
  type UpdateCollectionInput,
  UpdateCollectionInputSchema,
  type UpdateHighlightInput,
  UpdateHighlightInputSchema,
  type UpdateHighlightPaletteEntryInput,
  UpdateHighlightPaletteEntryInputSchema,
  type UpdateNarrationSettingsInput,
  UpdateNarrationSettingsInputSchema,
  type UpdateNoteInput,
  UpdateNoteInputSchema,
  type UpdatePronunciationEntryInput,
  UpdatePronunciationEntryInputSchema,
  type UpdateReadingProgressInput,
  UpdateReadingProgressInputSchema,
  compareByRecent,
  createLegacyHighlightPaletteArchiveRecords,
  decodeBookCoverBase64,
  duplicatePronunciationMessage,
  getCollectionDepth,
  getCollectionSubtreeHeight,
  hasNarrationOverrides,
  nextCoverTone,
  normalizeDefinitionTerm,
  normalizePronunciationKey,
  normalizePronunciationPhrase,
  normalizePronunciationRespelling,
  parseStoredCollectionIcon,
  pickOrbPaletteAndSeed,
  pronunciationEntryId,
  resolveEffectiveCollectionParentIds,
} from "@tranquility/shared";
import Database from "better-sqlite3";
import type { BookBlobStore } from "./book-blob-store.js";
import { type ParsedEpubDirectory, parseEpubDirectory, parseEpubFile } from "./epub-parser.js";
import type {
  LibraryBackupRestoreOptions,
  LibraryBackupRestoreStoragePort,
  LibraryBackupSource,
  LibraryBackupSourceBlob,
  LibraryBackupStagedBlob,
} from "./library-backup-storage-port.js";
import {
  CURRENT_SCHEMA_VERSION,
  createPreMigrationBackup,
  isEmptyLibraryDatabase,
  prunePreMigrationBackups,
  readUserVersion,
  runPendingMigrations,
} from "./sqlite-migrations.js";
import {
  type SyncRecordMergeMetadata,
  compareSyncRecordWinners,
  mergeSyncRecords,
} from "./sync-merge.js";
import { SYNC_ENTITY_REGISTRY, assertSyncEntityRegistrySchema } from "./sync-registry.js";
import type { SyncMergeWriteOptions, SyncStoragePort } from "./sync-storage-port.js";
import { createWordNetDictionary } from "./wordnet-dictionary.js";

export { CURRENT_SCHEMA_VERSION } from "./sqlite-migrations.js";

export interface SqliteLibraryRepositoryOptions {
  userDataDir: string;
  blobStore: BookBlobStore;
  dbFileName?: string;
  pickEpubFiles?: () => Promise<string[] | null>;
  seed?: LibrarySeedData;
  dictionary?: DefinitionDictionary;
}

interface RetainedBookBlob {
  kind: "epub" | "cover";
  sha256: string;
  ext?: string;
}

interface PendingBookRemovalUndo {
  bookIds: string[];
  bookCollectionIds: string[];
  highlightIds: string[];
  noteIds: string[];
  bookmarkIds: string[];
  pronunciationEntryIds: string[];
  spokenPlaceIds: string[];
  narrationSettings: Array<{
    id: string;
    providerId: string | null;
    modelId: string | null;
    voiceId: string | null;
    speed: number | null;
    expressiveness: number | null;
  }>;
  retainedBlobs: RetainedBookBlob[];
}

function parseJsonColumn(raw: string): unknown {
  return JSON.parse(raw);
}

interface BookRow {
  id: string;
  title: string;
  author: string;
  category: string;
  cover_tone: string;
  epub_sha256: string | null;
  cover_sha256: string | null;
  cover_ext: string | null;
  total_pages: number;
  current_page: number;
  progress_percent: number;
  current_chapter_id: string | null;
  current_cfi: string | null;
  resume_quote: string | null;
  chapters_json: string;
  added_at: string;
  last_opened_at: string | null;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

interface CollectionRow {
  id: string;
  name: string;
  parent_id: string | null;
  icon_json: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

function parseCollectionIcon(iconJson: string | null): CollectionIcon | null {
  return iconJson === null ? null : parseStoredCollectionIcon(parseJsonColumn(iconJson));
}

function serializeCollectionIcon(icon: CollectionIcon | null | undefined): string | null {
  return icon ? JSON.stringify(icon) : null;
}

interface BookCollectionRow {
  id: string;
  book_id: string;
  collection_id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

interface HighlightRow {
  id: string;
  book_id: string;
  anchor_json: string;
  color: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

interface HighlightPaletteRow {
  id: string;
  name: string;
  color: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

interface NoteRow {
  id: string;
  book_id: string;
  highlight_id: string;
  body: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

interface BookmarkRow {
  id: string;
  book_id: string;
  anchor_json: string;
  label: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

interface NarrationSettingsRow {
  id: string;
  book_id: string;
  provider_id: string | null;
  model_id: string | null;
  voice_id: string | null;
  speed: number | null;
  expressiveness: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

interface PronunciationEntryRow {
  id: string;
  book_id: string | null;
  phrase: string;
  respelling: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

interface SpokenPlaceRow {
  id: string;
  book_id: string;
  cfi: string;
  quote: string;
  section_index: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

interface CustomVoiceRow {
  id: string;
  name: string;
  language: string;
  source: string;
  description: string | null;
  ref_text: string | null;
  orb_palette: string;
  orb_seed: number;
  duration_sec: number;
  created_with_provider_id: string | null;
  created_with_model_id: string | null;
  playback_engine: string;
  audio_sha256: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

export interface StoredCustomVoice {
  readonly voice: CustomVoice;
  readonly audioSha256: string;
  readonly deletedAt: string | null;
  readonly deviceId: string;
}

export interface CreateCustomVoiceRecordInput {
  readonly name: string;
  readonly language: string;
  readonly source: CustomVoiceSource;
  readonly description?: string;
  readonly refText?: string;
  readonly orbPalette?: CustomVoice["orbPalette"];
  readonly createdWith: CustomVoiceProvenance | null;
  readonly durationSec: number;
  readonly wavBytes: Uint8Array;
}

export interface UpdateCustomVoiceRecordInput {
  readonly name?: string;
  readonly language?: string;
  readonly description?: string | null;
  readonly refText?: string | null;
  readonly orbPalette?: CustomVoice["orbPalette"];
  readonly orbSeed?: number;
}

export type ImportCustomVoiceRecordResult =
  | {
      readonly status: "imported" | "imported-copy";
      readonly stored: StoredCustomVoice;
    }
  | { readonly status: "skipped-identical"; readonly stored: StoredCustomVoice };

function customVoiceContentMatches(left: CustomVoice, right: CustomVoice): boolean {
  const leftCreatedWith = left.createdWith;
  const rightCreatedWith = right.createdWith;
  return (
    left.id === right.id &&
    left.name === right.name &&
    left.language === right.language &&
    left.source === right.source &&
    (left.description ?? null) === (right.description ?? null) &&
    (left.refText ?? null) === (right.refText ?? null) &&
    left.orbPalette === right.orbPalette &&
    left.orbSeed === right.orbSeed &&
    left.durationSec === right.durationSec &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt &&
    left.playbackEngine === right.playbackEngine &&
    ((leftCreatedWith === null && rightCreatedWith === null) ||
      (leftCreatedWith !== null &&
        rightCreatedWith !== null &&
        leftCreatedWith.providerId === rightCreatedWith.providerId &&
        leftCreatedWith.modelId === rightCreatedWith.modelId))
  );
}

function toSyncCustomVoiceRecord(row: CustomVoiceRow): SyncRecords["voices"][number] {
  const stored = parseCustomVoiceRow(row);
  return {
    id: stored.voice.id,
    name: stored.voice.name,
    language: stored.voice.language,
    source: stored.voice.source,
    ...(stored.voice.description !== undefined ? { description: stored.voice.description } : {}),
    ...(stored.voice.refText !== undefined ? { refText: stored.voice.refText } : {}),
    orbPalette: stored.voice.orbPalette,
    orbSeed: stored.voice.orbSeed,
    durationSec: stored.voice.durationSec,
    createdAt: stored.voice.createdAt,
    createdWith: stored.voice.createdWith,
    playbackEngine: stored.voice.playbackEngine,
    audioSha256: stored.audioSha256,
    updatedAt: stored.voice.updatedAt,
    deletedAt: stored.deletedAt,
    deviceId: stored.deviceId,
  };
}

function parseCustomVoiceRow(row: CustomVoiceRow): StoredCustomVoice {
  const voice = CustomVoiceSchema.parse({
    id: row.id,
    name: row.name,
    language: row.language,
    source: row.source,
    ...(row.description !== null ? { description: row.description } : {}),
    ...(row.ref_text !== null ? { refText: row.ref_text } : {}),
    orbPalette: row.orb_palette,
    orbSeed: row.orb_seed,
    durationSec: row.duration_sec,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdWith:
      row.created_with_provider_id !== null && row.created_with_model_id !== null
        ? {
            providerId: row.created_with_provider_id,
            modelId: row.created_with_model_id,
          }
        : null,
    playbackEngine: row.playback_engine,
  });
  return {
    voice,
    audioSha256: row.audio_sha256,
    deletedAt: row.deleted_at,
    deviceId: row.device_id,
  };
}

function selectWinningRecords<T extends SyncRecordMergeMetadata>(
  incoming: readonly T[],
  local: readonly T[],
): T[] {
  const localById = new Map(local.map((record) => [record.id, record]));
  return incoming.filter((record) => {
    const existing = localById.get(record.id);
    return !existing || compareSyncRecordWinners(record, existing) > 0;
  });
}

function assertPronunciationEntryScopeCaps(
  entries: readonly Pick<SyncRecords["pronunciationEntries"][number], "bookId" | "deletedAt">[],
): void {
  const activeByScope = new Map<string | null, number>();
  for (const entry of entries) {
    if (entry.deletedAt !== null) {
      continue;
    }
    const count = (activeByScope.get(entry.bookId) ?? 0) + 1;
    if (count > MAX_PRONUNCIATION_ENTRIES_PER_SCOPE) {
      throw new Error(PRONUNCIATION_ERROR_COPY.limit);
    }
    activeByScope.set(entry.bookId, count);
  }
}

interface ActiveBlobKey {
  readonly key: string;
  readonly kind: "epub" | "cover" | "voice";
  readonly sha256: string;
  readonly ext?: string;
}

function collectActiveBlobKeys(
  books: readonly SyncRecords["books"][number][],
  voices: readonly SyncRecords["voices"][number][] = [],
): ActiveBlobKey[] {
  const byKey = new Map<string, ActiveBlobKey>();
  for (const book of books) {
    if (book.deletedAt !== null) {
      continue;
    }
    const epubKey = `epub:${book.epubSha256}`;
    if (!byKey.has(epubKey)) {
      byKey.set(epubKey, { key: epubKey, kind: "epub", sha256: book.epubSha256 });
    }
    if (book.coverSha256 !== null && book.coverExt !== null) {
      const coverKey = `cover:${book.coverSha256}:${book.coverExt}`;
      if (!byKey.has(coverKey)) {
        byKey.set(coverKey, {
          key: coverKey,
          kind: "cover",
          sha256: book.coverSha256,
          ext: book.coverExt,
        });
      }
    }
  }
  for (const voice of voices) {
    if (voice.deletedAt !== null) {
      continue;
    }
    const voiceKey = `voice:${voice.audioSha256}`;
    if (!byKey.has(voiceKey)) {
      byKey.set(voiceKey, { key: voiceKey, kind: "voice", sha256: voice.audioSha256 });
    }
  }
  return [...byKey.values()];
}

function findMaxRestoreTimestampMs(records: LibraryBackupRecords, floorMs: number): number {
  let maxMs = floorMs;
  const recordGroups = [
    records.books,
    records.collections,
    records.bookCollections,
    records.highlights,
    records.notes,
    records.bookmarks,
    records.highlightPalette,
    records.narrationSettings,
    records.pronunciationEntries,
    records.spokenPlaces,
    records.voices,
  ];
  for (const group of recordGroups) {
    for (const record of group) {
      const updatedAtMs = Date.parse(record.updatedAt);
      if (Number.isFinite(updatedAtMs)) {
        maxMs = Math.max(maxMs, updatedAtMs);
      }
      if (record.deletedAt !== null) {
        const deletedAtMs = Date.parse(record.deletedAt);
        if (Number.isFinite(deletedAtMs)) {
          maxMs = Math.max(maxMs, deletedAtMs);
        }
      }
    }
  }
  return maxMs;
}

interface RestorableSyncRecord {
  readonly id: string;
  readonly updatedAt: string;
  readonly deletedAt: string | null;
  readonly deviceId: string;
}

function buildRestoredEntityRecords<T extends RestorableSyncRecord>(
  archiveRecords: readonly T[],
  localRecords: readonly T[],
  nextTimestamp: () => string,
  deviceId: string,
): T[] {
  const archiveIds = new Set<string>();
  const restored: T[] = [];
  for (const record of archiveRecords) {
    archiveIds.add(record.id);
    const stamp = nextTimestamp();
    restored.push({
      ...record,
      updatedAt: stamp,
      deletedAt: record.deletedAt === null ? null : stamp,
      deviceId,
    });
  }
  for (const record of localRecords) {
    if (archiveIds.has(record.id)) {
      continue;
    }
    const stamp = nextTimestamp();
    restored.push({
      ...record,
      updatedAt: stamp,
      deletedAt: stamp,
      deviceId,
    });
  }
  return restored;
}

function buildRestoredSyncRecords(
  archive: LibraryBackupRecords,
  local: SyncRecords,
  nextTimestamp: () => string,
  deviceId: string,
  restoreVoices: boolean,
): SyncRecords {
  return {
    books: buildRestoredEntityRecords(archive.books, local.books, nextTimestamp, deviceId),
    collections: buildRestoredEntityRecords(
      archive.collections,
      local.collections,
      nextTimestamp,
      deviceId,
    ),
    bookCollections: buildRestoredEntityRecords(
      archive.bookCollections,
      local.bookCollections,
      nextTimestamp,
      deviceId,
    ),
    highlights: buildRestoredEntityRecords(
      archive.highlights,
      local.highlights,
      nextTimestamp,
      deviceId,
    ),
    notes: buildRestoredEntityRecords(archive.notes, local.notes, nextTimestamp, deviceId),
    bookmarks: buildRestoredEntityRecords(
      archive.bookmarks,
      local.bookmarks,
      nextTimestamp,
      deviceId,
    ),
    highlightPalette: buildRestoredEntityRecords(
      archive.highlightPalette,
      local.highlightPalette,
      nextTimestamp,
      deviceId,
    ),
    narrationSettings: buildRestoredEntityRecords(
      archive.narrationSettings,
      local.narrationSettings,
      nextTimestamp,
      deviceId,
    ),
    pronunciationEntries: buildRestoredEntityRecords(
      archive.pronunciationEntries,
      local.pronunciationEntries,
      nextTimestamp,
      deviceId,
    ),
    spokenPlaces: buildRestoredEntityRecords(
      archive.spokenPlaces,
      local.spokenPlaces,
      nextTimestamp,
      deviceId,
    ),
    // Backups before format 6 predate voice records; keep local Custom
    // Voices untouched when restoring one of those older archives.
    voices: restoreVoices
      ? buildRestoredEntityRecords(archive.voices, local.voices, nextTimestamp, deviceId)
      : local.voices,
  };
}

function hashFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

function isDirectoryPath(targetPath: string): boolean {
  try {
    return statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

/**
 * SQLite-backed LibraryRepository (WAL mode) with soft-delete tombstones and sync-ready metadata.
 */
export class SqliteLibraryRepository
  implements LibraryRepository, SyncStoragePort, LibraryBackupRestoreStoragePort
{
  private readonly db: Database.Database;
  private readonly blobStore: BookBlobStore;
  readonly deviceId: string;
  private readonly pickEpubFiles?: () => Promise<string[] | null>;
  private readonly seed?: LibrarySeedData;
  private readonly dictionary: DefinitionDictionary;
  private lastTimestampMs = Date.parse("2026-12-10T10:00:00.000Z");
  private pendingBookRemovalUndo: PendingBookRemovalUndo | null = null;

  static async open(options: SqliteLibraryRepositoryOptions): Promise<SqliteLibraryRepository> {
    mkdirSync(options.userDataDir, { recursive: true });
    const dbPath = join(options.userDataDir, options.dbFileName ?? "library.db");
    const db = new Database(dbPath);
    try {
      const fromVersion = readUserVersion(db);
      if (fromVersion > CURRENT_SCHEMA_VERSION) {
        throw new Error(
          `Library database schema v${fromVersion} is newer than this app supports (v${CURRENT_SCHEMA_VERSION}). Update Tranquility to open this Library; the database was not modified.`,
        );
      }

      const backupsDir = join(options.userDataDir, "backups");
      const hasPendingMigrations = fromVersion < CURRENT_SCHEMA_VERSION;
      let backupPath: string | undefined;
      if (hasPendingMigrations && !isEmptyLibraryDatabase(db)) {
        backupPath = await createPreMigrationBackup(db, {
          backupsDir,
          fromVersion,
          toVersion: CURRENT_SCHEMA_VERSION,
        });
      }

      db.pragma("journal_mode = WAL");
      db.pragma("foreign_keys = ON");
      if (hasPendingMigrations) {
        try {
          runPendingMigrations(db, fromVersion);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(
            backupPath ? `${message} (pre-migration backup retained at ${backupPath})` : message,
            { cause: error },
          );
        }
        prunePreMigrationBackups(backupsDir, 3, backupPath);
      }
      assertSyncEntityRegistrySchema(db);
      return new SqliteLibraryRepository(options, db);
    } catch (error) {
      try {
        db.close();
      } catch {
        // Ignore close errors while aborting an unsuccessful open.
      }
      throw error;
    }
  }

  private constructor(options: SqliteLibraryRepositoryOptions, db: Database.Database) {
    this.blobStore = options.blobStore;
    this.pickEpubFiles = options.pickEpubFiles;
    this.seed = options.seed;
    this.dictionary = options.dictionary ?? createWordNetDictionary();
    this.db = db;
    this.deviceId = this.ensureDeviceId();
    this.initializeTimestampClock();
    this.seedIfNeeded();
  }

  private initializeTimestampClock(): void {
    let maxMs = this.lastTimestampMs;
    const tables = SYNC_ENTITY_REGISTRY.map((registration) => registration.tableName);
    for (const tableName of tables) {
      const rows = this.db.prepare(`SELECT updated_at FROM ${tableName}`).all() as Array<{
        updated_at: string;
      }>;
      for (const row of rows) {
        const parsed = Date.parse(row.updated_at);
        if (Number.isFinite(parsed)) {
          maxMs = Math.max(maxMs, parsed);
        }
      }
    }
    this.lastTimestampMs = maxMs;
  }

  close(): void {
    this.supersedePendingBookRemoval();
    this.db.close();
  }

  exportSyncRecords(): SyncRecords {
    const bookRows = this.db
      .prepare("SELECT * FROM books WHERE epub_sha256 IS NOT NULL ORDER BY id ASC")
      .all() as BookRow[];
    const collectionRows = this.db
      .prepare("SELECT * FROM collections ORDER BY id ASC")
      .all() as CollectionRow[];
    const bookCollectionRows = this.db
      .prepare(`
        SELECT * FROM book_collections
        WHERE book_id NOT IN (SELECT id FROM books WHERE epub_sha256 IS NULL)
        ORDER BY id ASC
      `)
      .all() as BookCollectionRow[];
    const highlightRows = this.db
      .prepare(`
        SELECT * FROM highlights
        WHERE book_id NOT IN (SELECT id FROM books WHERE epub_sha256 IS NULL)
        ORDER BY id ASC
      `)
      .all() as HighlightRow[];
    const noteRows = this.db
      .prepare(`
        SELECT * FROM notes
        WHERE book_id NOT IN (SELECT id FROM books WHERE epub_sha256 IS NULL)
        ORDER BY id ASC
      `)
      .all() as NoteRow[];
    const bookmarkRows = this.db
      .prepare(`
        SELECT * FROM bookmarks
        WHERE book_id NOT IN (SELECT id FROM books WHERE epub_sha256 IS NULL)
        ORDER BY id ASC
      `)
      .all() as BookmarkRow[];
    const highlightPaletteRows = this.db
      .prepare("SELECT * FROM highlight_palette ORDER BY id ASC")
      .all() as HighlightPaletteRow[];
    const pronunciationEntryRows = this.db
      .prepare(`
        SELECT * FROM pronunciation_entries
        WHERE book_id IS NULL
           OR book_id IN (SELECT id FROM books WHERE epub_sha256 IS NOT NULL)
        ORDER BY id ASC
      `)
      .all() as PronunciationEntryRow[];
    const narrationSettingsRows = this.db
      .prepare(`
        SELECT * FROM narration_settings
        WHERE book_id NOT IN (SELECT id FROM books WHERE epub_sha256 IS NULL)
        ORDER BY id ASC
      `)
      .all() as NarrationSettingsRow[];
    const spokenPlaceRows = this.db
      .prepare(`
        SELECT * FROM spoken_places
        WHERE book_id NOT IN (SELECT id FROM books WHERE epub_sha256 IS NULL)
        ORDER BY id ASC
      `)
      .all() as SpokenPlaceRow[];
    const customVoiceRows = this.db
      .prepare("SELECT * FROM custom_voices ORDER BY id ASC")
      .all() as CustomVoiceRow[];

    return SyncRecordsSchema.parse({
      books: bookRows.map((row) => ({
        id: row.id,
        title: row.title,
        author: row.author,
        category: row.category,
        coverTone: row.cover_tone,
        epubSha256: row.epub_sha256,
        coverSha256: row.cover_sha256,
        coverExt: row.cover_ext,
        totalPages: row.total_pages,
        currentPage: row.current_page,
        progressPercent: row.progress_percent,
        currentChapterId: row.current_chapter_id,
        currentCfi: row.current_cfi,
        ...(row.resume_quote !== null ? { resumeQuote: row.resume_quote } : {}),
        chapters: parseJsonColumn(row.chapters_json),
        addedAt: row.added_at,
        lastOpenedAt: row.last_opened_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
        deviceId: row.device_id,
      })),
      collections: collectionRows.map((row) => ({
        id: row.id,
        name: row.name,
        parentId: row.parent_id,
        icon: parseCollectionIcon(row.icon_json),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
        deviceId: row.device_id,
      })),
      bookCollections: bookCollectionRows.map((row) => ({
        id: row.id,
        bookId: row.book_id,
        collectionId: row.collection_id,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
        deviceId: row.device_id,
      })),
      highlights: highlightRows.map((row) => ({
        id: row.id,
        bookId: row.book_id,
        color: row.color,
        anchor: parseJsonColumn(row.anchor_json),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
        deviceId: row.device_id,
      })),
      notes: noteRows.map((row) => ({
        id: row.id,
        bookId: row.book_id,
        highlightId: row.highlight_id,
        body: row.body,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
        deviceId: row.device_id,
      })),
      bookmarks: bookmarkRows.map((row) => ({
        id: row.id,
        bookId: row.book_id,
        anchor: parseJsonColumn(row.anchor_json),
        label: row.label,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
        deviceId: row.device_id,
      })),
      highlightPalette: highlightPaletteRows.map((row) => ({
        id: row.id,
        name: row.name,
        color: row.color,
        sortOrder: row.sort_order,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
        deviceId: row.device_id,
      })),
      pronunciationEntries: pronunciationEntryRows.map((row) => ({
        id: row.id,
        bookId: row.book_id,
        phrase: row.phrase,
        respelling: row.respelling,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
        deviceId: row.device_id,
      })),
      narrationSettings: narrationSettingsRows.map((row) => ({
        id: row.id,
        bookId: row.book_id,
        providerId: row.provider_id,
        modelId: row.model_id,
        voiceId: row.voice_id,
        speed: row.speed,
        expressiveness: row.expressiveness,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
        deviceId: row.device_id,
      })),
      spokenPlaces: spokenPlaceRows.map((row) => ({
        id: row.id,
        bookId: row.book_id,
        cfi: row.cfi,
        quote: row.quote,
        sectionIndex: row.section_index,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
        deviceId: row.device_id,
      })),
      voices: customVoiceRows.map((row) => toSyncCustomVoiceRecord(row)),
    });
  }

  readLibraryBackupSource(): LibraryBackupSource {
    const read = this.db.transaction((): LibraryBackupSource => {
      const records = this.exportSyncRecords();
      const blobsByPath = new Map<string, LibraryBackupSourceBlob>();
      for (const book of records.books) {
        if (book.deletedAt !== null) {
          continue;
        }
        const epubPath = this.blobStore.getEpubPath(book.epubSha256);
        blobsByPath.set(epubPath, {
          kind: "epub",
          sha256: book.epubSha256,
          path: epubPath,
        });
        if (book.coverSha256 !== null && book.coverExt !== null) {
          const coverPath = this.blobStore.getCoverPath(book.coverSha256, book.coverExt);
          blobsByPath.set(coverPath, {
            kind: "cover",
            sha256: book.coverSha256,
            ext: book.coverExt,
            path: coverPath,
          });
        }
      }
      for (const voice of records.voices) {
        if (voice.deletedAt !== null) {
          continue;
        }
        const voicePath = this.blobStore.getVoicePath(voice.audioSha256);
        if (!blobsByPath.has(voicePath)) {
          blobsByPath.set(voicePath, {
            kind: "voice",
            sha256: voice.audioSha256,
            path: voicePath,
          });
        }
      }
      const kindOrder = { epub: 0, cover: 1, voice: 2 } as const;
      const blobs = [...blobsByPath.values()].sort((a, b) => {
        if (a.kind !== b.kind) {
          return kindOrder[a.kind] - kindOrder[b.kind];
        }
        return a.sha256.localeCompare(b.sha256) || (a.ext ?? "").localeCompare(b.ext ?? "");
      });
      return { records, blobs };
    });
    return read();
  }

  stageLibraryRestoreBlob(blob: LibraryBackupStagedBlob): void {
    if (blob.kind === "epub") {
      this.blobStore.putEpubFromFile(blob.path, blob.sha256);
      return;
    }
    if (blob.kind === "voice") {
      this.blobStore.putVoiceFromFile(blob.path, blob.sha256);
      return;
    }
    if (!blob.ext) {
      throw new Error("Cover restore blob is missing its extension.");
    }
    this.blobStore.putCoverFromFile(blob.path, blob.ext, blob.sha256);
  }

  restoreLibraryBackup(input: LibraryBackupRecords, options: LibraryBackupRestoreOptions): void {
    const isLegacyPalette = !("highlightPalette" in input) || input.highlightPalette === undefined;
    const restoreVoices = options.formatVersion >= 6;
    const parsed = LibraryBackupRecordsSchema.parse({
      ...input,
      voices: input.voices ?? [],
      highlightPalette: isLegacyPalette
        ? createLegacyHighlightPaletteArchiveRecords()
        : input.highlightPalette,
      collections: input.collections.map((collection) => ({
        ...collection,
        parentId: collection.parentId ?? null,
      })),
    });
    const localRecords = this.exportSyncRecords();
    const previousTimestampMs = this.lastTimestampMs;
    const oldActiveBlobs = collectActiveBlobKeys(localRecords.books, localRecords.voices);
    this.lastTimestampMs = Math.max(
      this.lastTimestampMs,
      findMaxRestoreTimestampMs(parsed, this.lastTimestampMs),
    );

    try {
      const restoredRecords = buildRestoredSyncRecords(
        parsed,
        localRecords,
        () => this.nowIso(),
        this.deviceId,
        restoreVoices,
      );
      this.writeSyncMerge(restoredRecords);
    } catch (error) {
      this.lastTimestampMs = previousTimestampMs;
      throw error;
    }

    try {
      const restoredRecords = this.exportSyncRecords();
      const restoredActiveBlobKeys = new Set(
        collectActiveBlobKeys(restoredRecords.books, restoredRecords.voices).map(
          (blob) => blob.key,
        ),
      );
      for (const blob of oldActiveBlobs) {
        if (restoredActiveBlobKeys.has(blob.key)) {
          continue;
        }
        try {
          this.deleteBookBlobIfUnreferenced(blob.kind, blob.sha256, false, blob.ext);
        } catch {
          // Best-effort cleanup of each old local blob after a committed restore.
        }
      }
    } catch {
      // Old local blob cleanup is best-effort and must never undo a committed restore.
    }
  }

  writeSyncMerge(input: SyncRecords, options: SyncMergeWriteOptions = {}): boolean {
    const parsedRecords = SyncRecordsSchema.parse(input);
    const localSeedBookIds = new Set(
      (
        this.db.prepare("SELECT id FROM books WHERE epub_sha256 IS NULL").all() as Array<{
          id: string;
        }>
      ).map((row) => row.id),
    );
    const filteredRecords: SyncRecords = {
      books: parsedRecords.books.filter((book) => !localSeedBookIds.has(book.id)),
      collections: parsedRecords.collections,
      bookCollections: parsedRecords.bookCollections.filter(
        (bookCollection) => !localSeedBookIds.has(bookCollection.bookId),
      ),
      highlights: parsedRecords.highlights.filter(
        (highlight) => !localSeedBookIds.has(highlight.bookId),
      ),
      notes: parsedRecords.notes.filter((note) => !localSeedBookIds.has(note.bookId)),
      bookmarks: parsedRecords.bookmarks.filter(
        (bookmark) => !localSeedBookIds.has(bookmark.bookId),
      ),
      highlightPalette: parsedRecords.highlightPalette,
      pronunciationEntries: parsedRecords.pronunciationEntries.filter(
        (entry) => entry.bookId === null || !localSeedBookIds.has(entry.bookId),
      ),
      narrationSettings: parsedRecords.narrationSettings.filter(
        (settings) => !localSeedBookIds.has(settings.bookId),
      ),
      spokenPlaces: parsedRecords.spokenPlaces.filter(
        (place) => !localSeedBookIds.has(place.bookId),
      ),
      voices: parsedRecords.voices,
    };
    const records = mergeSyncRecords([filteredRecords]);
    const maxUpdatedAtMs = this.findMaxUpdatedAtMs(filteredRecords);

    const upsertBook = this.db.prepare(`
      INSERT INTO books (
        id, title, author, category, cover_tone, epub_sha256, cover_sha256, cover_ext,
        total_pages, current_page, progress_percent, current_chapter_id, current_cfi,
        resume_quote, chapters_json, added_at, last_opened_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        author = excluded.author,
        category = excluded.category,
        cover_tone = excluded.cover_tone,
        epub_sha256 = excluded.epub_sha256,
        cover_sha256 = excluded.cover_sha256,
        cover_ext = excluded.cover_ext,
        total_pages = excluded.total_pages,
        current_page = excluded.current_page,
        progress_percent = excluded.progress_percent,
        current_chapter_id = excluded.current_chapter_id,
        current_cfi = excluded.current_cfi,
        resume_quote = excluded.resume_quote,
        chapters_json = excluded.chapters_json,
        added_at = excluded.added_at,
        last_opened_at = excluded.last_opened_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);
    const upsertCollection = this.db.prepare(`
      INSERT INTO collections (id, name, parent_id, icon_json, created_at, updated_at, deleted_at, device_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        parent_id = excluded.parent_id,
        icon_json = excluded.icon_json,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);
    const upsertBookCollection = this.db.prepare(`
      INSERT INTO book_collections (
        id, book_id, collection_id, created_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        book_id = excluded.book_id,
        collection_id = excluded.collection_id,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);
    const upsertHighlight = this.db.prepare(`
      INSERT INTO highlights (
        id, book_id, anchor_json, color, created_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        book_id = excluded.book_id,
        anchor_json = excluded.anchor_json,
        color = excluded.color,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);
    const upsertNote = this.db.prepare(`
      INSERT INTO notes (
        id, book_id, highlight_id, body, created_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        book_id = excluded.book_id,
        highlight_id = excluded.highlight_id,
        body = excluded.body,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);
    const upsertBookmark = this.db.prepare(`
      INSERT INTO bookmarks (
        id, book_id, anchor_json, label, created_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        book_id = excluded.book_id,
        anchor_json = excluded.anchor_json,
        label = excluded.label,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);
    const upsertHighlightPalette = this.db.prepare(`
      INSERT INTO highlight_palette (
        id, name, color, sort_order, created_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        color = excluded.color,
        sort_order = excluded.sort_order,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);
    const upsertPronunciationEntry = this.db.prepare(`
      INSERT INTO pronunciation_entries (
        id, book_id, phrase, respelling, created_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        book_id = excluded.book_id,
        phrase = excluded.phrase,
        respelling = excluded.respelling,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);
    const upsertNarrationSettings = this.db.prepare(`
      INSERT INTO narration_settings (
        id, book_id, provider_id, model_id, voice_id, speed, expressiveness,
        created_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        book_id = excluded.book_id,
        provider_id = excluded.provider_id,
        model_id = excluded.model_id,
        voice_id = excluded.voice_id,
        speed = excluded.speed,
        expressiveness = excluded.expressiveness,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);
    const upsertSpokenPlace = this.db.prepare(`
      INSERT INTO spoken_places (
        id, book_id, cfi, quote, section_index, created_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        book_id = excluded.book_id,
        cfi = excluded.cfi,
        quote = excluded.quote,
        section_index = excluded.section_index,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);
    const upsertCustomVoice = this.db.prepare(`
      INSERT INTO custom_voices (
        id, name, language, source, description, ref_text, orb_palette, orb_seed,
        duration_sec, created_with_provider_id, created_with_model_id, playback_engine,
        audio_sha256, created_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        language = excluded.language,
        source = excluded.source,
        description = excluded.description,
        ref_text = excluded.ref_text,
        orb_palette = excluded.orb_palette,
        orb_seed = excluded.orb_seed,
        duration_sec = excluded.duration_sec,
        created_with_provider_id = excluded.created_with_provider_id,
        created_with_model_id = excluded.created_with_model_id,
        playback_engine = excluded.playback_engine,
        audio_sha256 = excluded.audio_sha256,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id
    `);

    const tx = this.db.transaction((): boolean => {
      const localRecords = this.exportSyncRecords();
      const winningBooks = selectWinningRecords(records.books, localRecords.books);
      const winningCollections = selectWinningRecords(
        records.collections,
        localRecords.collections,
      );
      const winningBookCollections = selectWinningRecords(
        records.bookCollections,
        localRecords.bookCollections,
      );
      const winningHighlights = selectWinningRecords(records.highlights, localRecords.highlights);
      const winningNotes = selectWinningRecords(records.notes, localRecords.notes);
      const winningBookmarks = selectWinningRecords(records.bookmarks, localRecords.bookmarks);
      const winningHighlightPalette = selectWinningRecords(
        records.highlightPalette,
        localRecords.highlightPalette,
      );
      const winningPronunciationEntries = selectWinningRecords(
        records.pronunciationEntries,
        localRecords.pronunciationEntries,
      );
      const winningNarrationSettings = selectWinningRecords(
        records.narrationSettings,
        localRecords.narrationSettings,
      );
      const winningSpokenPlaces = selectWinningRecords(
        records.spokenPlaces,
        localRecords.spokenPlaces,
      );
      const winningVoices = selectWinningRecords(records.voices, localRecords.voices);
      const effectivePronunciationEntries = new Map(
        localRecords.pronunciationEntries.map((entry) => [entry.id, entry]),
      );
      for (const entry of winningPronunciationEntries) {
        effectivePronunciationEntries.set(entry.id, entry);
      }
      assertPronunciationEntryScopeCaps([...effectivePronunciationEntries.values()]);

      for (const book of winningBooks) {
        upsertBook.run(
          book.id,
          book.title,
          book.author,
          book.category,
          book.coverTone,
          book.epubSha256,
          book.coverSha256,
          book.coverExt,
          book.totalPages,
          book.currentPage,
          book.progressPercent,
          book.currentChapterId,
          book.currentCfi,
          book.resumeQuote ?? null,
          JSON.stringify(book.chapters),
          book.addedAt,
          book.lastOpenedAt,
          book.updatedAt,
          book.deletedAt,
          book.deviceId,
        );
      }
      for (const collection of winningCollections) {
        upsertCollection.run(
          collection.id,
          collection.name,
          collection.parentId,
          serializeCollectionIcon(collection.icon),
          collection.createdAt,
          collection.updatedAt,
          collection.deletedAt,
          collection.deviceId,
        );
      }
      for (const bookCollection of winningBookCollections) {
        upsertBookCollection.run(
          bookCollection.id,
          bookCollection.bookId,
          bookCollection.collectionId,
          bookCollection.createdAt,
          bookCollection.updatedAt,
          bookCollection.deletedAt,
          bookCollection.deviceId,
        );
      }
      for (const highlight of winningHighlights) {
        upsertHighlight.run(
          highlight.id,
          highlight.bookId,
          JSON.stringify(highlight.anchor),
          highlight.color,
          highlight.createdAt,
          highlight.updatedAt,
          highlight.deletedAt,
          highlight.deviceId,
        );
      }
      for (const note of winningNotes) {
        upsertNote.run(
          note.id,
          note.bookId,
          note.highlightId,
          note.body,
          note.createdAt,
          note.updatedAt,
          note.deletedAt,
          note.deviceId,
        );
      }
      for (const bookmark of winningBookmarks) {
        upsertBookmark.run(
          bookmark.id,
          bookmark.bookId,
          JSON.stringify(bookmark.anchor),
          bookmark.label ?? null,
          bookmark.createdAt,
          bookmark.updatedAt,
          bookmark.deletedAt,
          bookmark.deviceId,
        );
      }
      for (const paletteEntry of winningHighlightPalette) {
        upsertHighlightPalette.run(
          paletteEntry.id,
          paletteEntry.name,
          paletteEntry.color,
          paletteEntry.sortOrder,
          paletteEntry.createdAt,
          paletteEntry.updatedAt,
          paletteEntry.deletedAt,
          paletteEntry.deviceId,
        );
      }
      for (const entry of winningPronunciationEntries) {
        upsertPronunciationEntry.run(
          entry.id,
          entry.bookId,
          entry.phrase,
          entry.respelling,
          entry.createdAt,
          entry.updatedAt,
          entry.deletedAt,
          entry.deviceId,
        );
      }
      for (const settings of winningNarrationSettings) {
        upsertNarrationSettings.run(
          settings.id,
          settings.bookId,
          settings.providerId,
          settings.modelId,
          settings.voiceId,
          settings.speed,
          settings.expressiveness,
          settings.createdAt,
          settings.updatedAt,
          settings.deletedAt,
          settings.deviceId,
        );
      }
      for (const place of winningSpokenPlaces) {
        upsertSpokenPlace.run(
          place.id,
          place.bookId,
          place.cfi,
          place.quote,
          place.sectionIndex,
          place.createdAt,
          place.updatedAt,
          place.deletedAt,
          place.deviceId,
        );
      }
      for (const voice of winningVoices) {
        upsertCustomVoice.run(
          voice.id,
          voice.name,
          voice.language,
          voice.source,
          voice.description ?? null,
          voice.refText ?? null,
          voice.orbPalette,
          voice.orbSeed,
          voice.durationSec,
          voice.createdWith?.providerId ?? null,
          voice.createdWith?.modelId ?? null,
          voice.playbackEngine,
          voice.audioSha256,
          voice.createdAt,
          voice.updatedAt,
          voice.deletedAt,
          voice.deviceId,
        );
      }
      return (
        winningBooks.length +
          winningCollections.length +
          winningBookCollections.length +
          winningHighlights.length +
          winningNotes.length +
          winningBookmarks.length +
          winningHighlightPalette.length +
          winningPronunciationEntries.length +
          winningNarrationSettings.length +
          winningSpokenPlaces.length +
          winningVoices.length >
        0
      );
    });
    const wroteChanges = tx();

    if (maxUpdatedAtMs !== null) {
      this.lastTimestampMs = Math.max(this.lastTimestampMs, maxUpdatedAtMs);
    }
    if (wroteChanges) {
      this.supersedePendingBookRemovalIfBooksActive();
      options.onCommitted?.();
    }
    return wroteChanges;
  }

  private findMaxUpdatedAtMs(records: SyncRecords): number | null {
    let maxUpdatedAtMs: number | null = null;
    const recordGroups = [
      records.books,
      records.collections,
      records.bookCollections,
      records.highlights,
      records.notes,
      records.bookmarks,
      records.highlightPalette,
      records.pronunciationEntries,
      records.narrationSettings,
      records.spokenPlaces,
      records.voices,
    ];
    for (const group of recordGroups) {
      for (const record of group) {
        const parsed = Date.parse(record.updatedAt);
        if (Number.isFinite(parsed) && (maxUpdatedAtMs === null || parsed > maxUpdatedAtMs)) {
          maxUpdatedAtMs = parsed;
        }
      }
    }
    return maxUpdatedAtMs;
  }

  listActiveStoredCustomVoices(): StoredCustomVoice[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM custom_voices WHERE deleted_at IS NULL ORDER BY created_at ASC, id ASC",
      )
      .all() as CustomVoiceRow[];
    return rows.map((row) => parseCustomVoiceRow(row));
  }

  listCustomVoices(): CustomVoice[] {
    return this.listActiveStoredCustomVoices().map((stored) => stored.voice);
  }

  getStoredCustomVoice(voiceId: string): StoredCustomVoice | null {
    const id = CustomVoiceIdSchema.parse(voiceId);
    const row = this.db.prepare("SELECT * FROM custom_voices WHERE id = ?").get(id) as
      | CustomVoiceRow
      | undefined;
    return row ? parseCustomVoiceRow(row) : null;
  }

  createCustomVoiceRecord(
    input: CreateCustomVoiceRecordInput,
    onInserted?: (stored: StoredCustomVoice) => void,
  ): StoredCustomVoice {
    const id = randomUUID();
    const now = this.nowIso();
    const defaults = pickOrbPaletteAndSeed(id);
    const voice = CustomVoiceSchema.parse({
      id,
      name: input.name,
      language: input.language,
      source: input.source,
      description: input.description,
      refText: input.refText,
      orbPalette: input.orbPalette ?? defaults.orbPalette,
      orbSeed: defaults.orbSeed,
      durationSec: input.durationSec,
      createdAt: now,
      updatedAt: now,
      createdWith: input.createdWith,
      playbackEngine: CUSTOM_VOICE_PLAYBACK_ENGINE,
    });
    return this.insertCustomVoiceRecord(voice, input.wavBytes, onInserted);
  }

  insertCustomVoiceRecord(
    voiceInput: CustomVoice,
    audioBytes: Uint8Array,
    onInserted?: (stored: StoredCustomVoice) => void,
  ): StoredCustomVoice {
    const voice = CustomVoiceSchema.parse(voiceInput);
    const blob = this.blobStore.putVoiceBytes(audioBytes);
    const stored: StoredCustomVoice = {
      voice,
      audioSha256: blob.sha256,
      deletedAt: null,
      deviceId: this.deviceId,
    };
    try {
      const insert = this.db.transaction(() => {
        this.db
          .prepare(`
            INSERT INTO custom_voices (
              id, name, language, source, description, ref_text, orb_palette, orb_seed,
              duration_sec, created_with_provider_id, created_with_model_id, playback_engine,
              audio_sha256, created_at, updated_at, deleted_at, device_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
          `)
          .run(
            voice.id,
            voice.name,
            voice.language,
            voice.source,
            voice.description ?? null,
            voice.refText ?? null,
            voice.orbPalette,
            voice.orbSeed,
            voice.durationSec,
            voice.createdWith?.providerId ?? null,
            voice.createdWith?.modelId ?? null,
            voice.playbackEngine,
            blob.sha256,
            voice.createdAt,
            voice.updatedAt,
            this.deviceId,
          );
        onInserted?.(stored);
      });
      insert();
    } catch (error) {
      this.deleteUnreferencedCustomVoiceAudio(blob.sha256);
      throw error;
    }
    this.noteSyncTimestamp(voice.updatedAt);
    return stored;
  }

  importCustomVoiceRecord(
    voiceInput: CustomVoice,
    audioBytes: Uint8Array,
    onInserted?: (stored: StoredCustomVoice) => void,
  ): ImportCustomVoiceRecordResult {
    const candidate = CustomVoiceSchema.parse(voiceInput);
    const existing = this.getStoredCustomVoice(candidate.id);
    const audioSha256 = createHash("sha256").update(audioBytes).digest("hex");
    if (existing) {
      if (
        existing.deletedAt === null &&
        existing.audioSha256 === audioSha256 &&
        customVoiceContentMatches(existing.voice, candidate)
      ) {
        return { status: "skipped-identical", stored: existing };
      }
      const now = this.nowIso();
      const copy = CustomVoiceSchema.parse({
        ...candidate,
        id: randomUUID(),
        createdAt: now,
        updatedAt: now,
      });
      return {
        status: "imported-copy",
        stored: this.insertCustomVoiceRecord(copy, audioBytes, onInserted),
      };
    }
    return {
      status: "imported",
      stored: this.insertCustomVoiceRecord(candidate, audioBytes, onInserted),
    };
  }

  updateCustomVoiceRecord(
    voiceId: string,
    patch: UpdateCustomVoiceRecordInput,
    onUpdated?: (stored: StoredCustomVoice) => void,
  ): StoredCustomVoice | null {
    const id = CustomVoiceIdSchema.parse(voiceId);
    const existing = this.getStoredCustomVoice(id);
    if (!existing || existing.deletedAt !== null) {
      return null;
    }
    const updatedAt = this.nowIso();
    const updated = CustomVoiceSchema.parse({
      ...existing.voice,
      name: patch.name ?? existing.voice.name,
      language: patch.language ?? existing.voice.language,
      description:
        patch.description === undefined
          ? existing.voice.description
          : (patch.description ?? undefined),
      refText: patch.refText === undefined ? existing.voice.refText : (patch.refText ?? undefined),
      orbPalette: patch.orbPalette ?? existing.voice.orbPalette,
      orbSeed: patch.orbSeed ?? existing.voice.orbSeed,
      updatedAt,
    });
    const stored: StoredCustomVoice = {
      voice: updated,
      audioSha256: existing.audioSha256,
      deletedAt: null,
      deviceId: this.deviceId,
    };
    const update = this.db.transaction(() => {
      this.db
        .prepare(`
          UPDATE custom_voices
          SET name = ?, language = ?, description = ?, ref_text = ?, orb_palette = ?,
              orb_seed = ?, updated_at = ?, device_id = ?
          WHERE id = ? AND deleted_at IS NULL
        `)
        .run(
          updated.name,
          updated.language,
          updated.description ?? null,
          updated.refText ?? null,
          updated.orbPalette,
          updated.orbSeed,
          updated.updatedAt,
          this.deviceId,
          id,
        );
      onUpdated?.(stored);
    });
    update();
    return stored;
  }

  deleteCustomVoiceRecord(
    voiceId: string,
    onBeforeCommit?: (stored: StoredCustomVoice) => void,
  ): boolean {
    const id = CustomVoiceIdSchema.parse(voiceId);
    const row = this.db
      .prepare("SELECT * FROM custom_voices WHERE id = ? AND deleted_at IS NULL")
      .get(id) as CustomVoiceRow | undefined;
    if (!row) {
      return false;
    }
    const existing = parseCustomVoiceRow(row);
    const now = this.nowIso();
    const stored: StoredCustomVoice = {
      voice: CustomVoiceSchema.parse({ ...existing.voice, updatedAt: now }),
      audioSha256: existing.audioSha256,
      deletedAt: now,
      deviceId: this.deviceId,
    };
    const remove = this.db.transaction(() => {
      this.db
        .prepare(
          "UPDATE custom_voices SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL",
        )
        .run(now, now, this.deviceId, id);
      onBeforeCommit?.(stored);
    });
    remove();
    try {
      this.deleteUnreferencedCustomVoiceAudio(row.audio_sha256);
    } catch {
      // Best-effort local blob cleanup; an unreferenced blob can be left for later GC.
    }
    return true;
  }

  listStoredCustomVoices(): StoredCustomVoice[] {
    const rows = this.db
      .prepare("SELECT * FROM custom_voices ORDER BY created_at ASC, id ASC")
      .all() as CustomVoiceRow[];
    return rows.map((row) => parseCustomVoiceRow(row));
  }

  deleteUnreferencedCustomVoiceAudio(audioSha256: string): boolean {
    return this.blobStore.deleteIfUnreferenced(
      "voice",
      audioSha256,
      this.isCustomVoiceAudioReferenced(audioSha256),
    );
  }

  readCustomVoiceAudio(voiceId: string): Uint8Array {
    const id = CustomVoiceIdSchema.parse(voiceId);
    const row = this.db
      .prepare("SELECT audio_sha256 FROM custom_voices WHERE id = ? AND deleted_at IS NULL")
      .get(id) as { audio_sha256: string } | undefined;
    if (!row) {
      throw new Error(`Custom Voice '${id}' was not found.`);
    }
    const audioPath = this.blobStore.getVoicePath(row.audio_sha256);
    if (!existsSync(audioPath)) {
      throw new Error(`Custom Voice '${id}' was not found.`);
    }
    const buffer = readFileSync(audioPath);
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }

  private isCustomVoiceAudioReferenced(audioSha256: string): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 AS found FROM custom_voices WHERE audio_sha256 = ? AND deleted_at IS NULL LIMIT 1",
      )
      .get(audioSha256) as { found: number } | undefined;
    return row !== undefined;
  }

  private noteSyncTimestamp(isoTimestamp: string): void {
    const parsed = Date.parse(isoTimestamp);
    if (Number.isFinite(parsed)) {
      this.lastTimestampMs = Math.max(this.lastTimestampMs, parsed);
    }
  }

  private nowIso(): string {
    this.lastTimestampMs = Math.max(Date.now(), this.lastTimestampMs + 1);
    return new Date(this.lastTimestampMs).toISOString();
  }

  private ensureDeviceId(): string {
    const existing = this.db.prepare("SELECT value FROM meta WHERE key = 'device_id'").get() as
      | { value: string }
      | undefined;
    if (existing) {
      return existing.value;
    }
    const deviceId = randomUUID();
    this.db.prepare("INSERT INTO meta (key, value) VALUES ('device_id', ?)").run(deviceId);
    return deviceId;
  }

  private seedIfNeeded(): void {
    const seeded = this.db.prepare("SELECT value FROM meta WHERE key = 'seeded_v1'").get() as
      | { value: string }
      | undefined;
    if (seeded) {
      return;
    }

    const seedCollections = this.seed?.collections ?? SEED_COLLECTIONS;
    const seedBooks = this.seed?.books ?? SEED_BOOKS;
    const seedHighlights = this.seed?.highlights ?? SEED_HIGHLIGHTS;
    const seedNotes = this.seed?.notes ?? SEED_NOTES;
    const seedBookmarks = this.seed?.bookmarks ?? SEED_BOOKMARKS;

    const now = this.nowIso();
    const tx = this.db.transaction(() => {
      const insertCollection = this.db.prepare(`
        INSERT INTO collections (id, name, parent_id, icon_json, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
      `);
      for (const col of seedCollections) {
        insertCollection.run(
          col.id,
          col.name,
          col.parentId,
          serializeCollectionIcon(col.icon),
          col.createdAt,
          now,
          this.deviceId,
        );
      }

      const insertBook = this.db.prepare(`
        INSERT INTO books (
          id, title, author, category, cover_tone, epub_sha256, cover_sha256, cover_ext,
          total_pages, current_page, progress_percent, current_chapter_id, current_cfi,
          resume_quote, chapters_json, added_at, last_opened_at, updated_at, deleted_at, device_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
      `);
      const insertBookCollection = this.db.prepare(`
        INSERT INTO book_collections (
          id, book_id, collection_id, created_at, updated_at, deleted_at, device_id
        ) VALUES (?, ?, ?, ?, ?, NULL, ?)
      `);

      for (const book of seedBooks) {
        insertBook.run(
          book.id,
          book.title,
          book.author,
          book.category,
          book.coverTone,
          book.epubSha256,
          book.coverSha256,
          book.coverExt,
          book.totalPages,
          book.currentPage,
          book.progressPercent,
          book.currentChapterId,
          book.currentCfi,
          book.resumeQuote ?? null,
          JSON.stringify(book.chapters),
          book.addedAt,
          book.lastOpenedAt,
          now,
          this.deviceId,
        );
        for (const collectionId of book.collectionIds) {
          insertBookCollection.run(
            `${book.id}::${collectionId}`,
            book.id,
            collectionId,
            book.addedAt,
            now,
            this.deviceId,
          );
        }
      }

      const insertHighlight = this.db.prepare(`
        INSERT INTO highlights (id, book_id, anchor_json, color, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
      `);
      for (const hl of seedHighlights) {
        insertHighlight.run(
          hl.id,
          hl.bookId,
          JSON.stringify(hl.anchor),
          hl.color,
          hl.createdAt,
          hl.updatedAt,
          this.deviceId,
        );
      }

      const insertNote = this.db.prepare(`
        INSERT INTO notes (id, book_id, highlight_id, body, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
      `);
      for (const note of seedNotes) {
        insertNote.run(
          note.id,
          note.bookId,
          note.highlightId,
          note.body,
          note.createdAt,
          note.updatedAt,
          this.deviceId,
        );
      }

      const insertBookmark = this.db.prepare(`
        INSERT INTO bookmarks (id, book_id, anchor_json, label, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
      `);
      for (const bm of seedBookmarks) {
        insertBookmark.run(
          bm.id,
          bm.bookId,
          JSON.stringify(bm.anchor),
          bm.label ?? null,
          bm.createdAt,
          now,
          this.deviceId,
        );
      }

      this.db
        .prepare(`
          INSERT INTO reader_formatting (id, formatting_json, updated_at, deleted_at, device_id)
          VALUES ('default', ?, ?, NULL, ?)
        `)
        .run(JSON.stringify(DEFAULT_READER_FORMATTING), now, this.deviceId);

      this.db.prepare("INSERT INTO meta (key, value) VALUES ('seeded_v1', '1')").run();
    });

    tx();
  }

  private requireActiveBookRow(bookId: string): BookRow {
    const row = this.db
      .prepare("SELECT * FROM books WHERE id = ? AND deleted_at IS NULL")
      .get(bookId) as BookRow | undefined;
    if (!row) {
      throw new Error(`Book not found: ${bookId}`);
    }
    return row;
  }

  private requireActiveCollectionRow(collectionId: string, label = "Collection"): CollectionRow {
    const row = this.db
      .prepare("SELECT * FROM collections WHERE id = ? AND deleted_at IS NULL")
      .get(collectionId) as CollectionRow | undefined;
    if (!row) {
      throw new Error(`${label} not found: ${collectionId}`);
    }
    return row;
  }

  private listActiveCollectionRows(): CollectionRow[] {
    return this.db
      .prepare("SELECT * FROM collections WHERE deleted_at IS NULL ORDER BY created_at ASC, id ASC")
      .all() as CollectionRow[];
  }

  private effectiveCollectionParentIds(rows: CollectionRow[]): Map<string, string | null> {
    return resolveEffectiveCollectionParentIds(
      rows.map((row) => ({ id: row.id, parentId: row.parent_id })),
    );
  }

  private toCleanCollection(
    row: CollectionRow,
    effectiveParentIds: Map<string, string | null>,
  ): Collection {
    return {
      id: row.id,
      name: row.name,
      parentId: effectiveParentIds.get(row.id) ?? null,
      icon: parseCollectionIcon(row.icon_json),
      createdAt: row.created_at,
    };
  }

  private getCleanCollection(collectionId: string): Collection {
    const rows = this.listActiveCollectionRows();
    const effectiveParentIds = this.effectiveCollectionParentIds(rows);
    const row = rows.find((item) => item.id === collectionId);
    if (!row) {
      throw new Error(`Collection not found: ${collectionId}`);
    }
    return this.toCleanCollection(row, effectiveParentIds);
  }

  private countAnnotations(bookId: string): number {
    const row = this.db
      .prepare(`
        SELECT
          (SELECT COUNT(*) FROM highlights WHERE book_id = ? AND deleted_at IS NULL) +
          (
            SELECT COUNT(*) FROM notes n
            INNER JOIN highlights h
              ON h.id = n.highlight_id AND h.book_id = n.book_id AND h.deleted_at IS NULL
            WHERE n.book_id = ? AND n.deleted_at IS NULL
          ) +
          (SELECT COUNT(*) FROM bookmarks WHERE book_id = ? AND deleted_at IS NULL) AS total
      `)
      .get(bookId, bookId, bookId) as { total: number };
    return row.total;
  }

  private pendingBlobsForBookRow(row: BookRow): BookPendingBlob[] {
    if (row.deleted_at !== null || row.epub_sha256 === null) {
      return [];
    }
    const pending: BookPendingBlob[] = [];
    let hasEpub = false;
    try {
      hasEpub = this.blobStore.hasEpub(row.epub_sha256);
    } catch {
      hasEpub = false;
    }
    if (!hasEpub) {
      pending.push("epub");
    }
    if (row.cover_sha256 !== null) {
      let hasCover = false;
      if (row.cover_ext !== null) {
        try {
          hasCover = this.blobStore.hasCover(row.cover_sha256, row.cover_ext);
        } catch {
          hasCover = false;
        }
      }
      if (!hasCover) {
        pending.push("cover");
      }
    }
    return pending;
  }

  private toBook(
    row: BookRow,
    preloadedCollectionIds?: string[],
    preloadedAnnotationCount?: number,
  ): Book {
    const collectionIds =
      preloadedCollectionIds ??
      (
        this.db
          .prepare(`
            SELECT bc.collection_id FROM book_collections bc
            INNER JOIN collections c ON c.id = bc.collection_id AND c.deleted_at IS NULL
            WHERE bc.book_id = ? AND bc.deleted_at IS NULL
            ORDER BY bc.created_at ASC
          `)
          .all(row.id) as Array<{ collection_id: string }>
      ).map((c) => c.collection_id);

    return {
      id: row.id,
      title: row.title,
      author: row.author,
      category: row.category,
      coverTone: BookCoverToneSchema.parse(row.cover_tone),
      epubSha256: row.epub_sha256,
      coverSha256: row.cover_sha256,
      coverExt: row.cover_ext,
      collectionIds,
      totalPages: row.total_pages,
      currentPage: row.current_page,
      progressPercent: row.progress_percent,
      currentChapterId: row.current_chapter_id,
      currentCfi: row.current_cfi,
      ...(row.resume_quote ? { resumeQuote: row.resume_quote } : {}),
      pendingBlobs: this.pendingBlobsForBookRow(row),
      annotationCount: preloadedAnnotationCount ?? this.countAnnotations(row.id),
      chapters: JSON.parse(row.chapters_json) as Chapter[],
      addedAt: row.added_at,
      lastOpenedAt: row.last_opened_at,
    };
  }

  async listBooks(query?: ListBooksQuery): Promise<Book[]> {
    const parsed = query ? ListBooksQuerySchema.parse(query) : {};
    const rows = parsed.collectionId
      ? (this.db
          .prepare(`
            SELECT b.* FROM books b
            INNER JOIN book_collections bc ON bc.book_id = b.id
            INNER JOIN collections c ON c.id = bc.collection_id
            WHERE b.deleted_at IS NULL AND bc.deleted_at IS NULL AND c.deleted_at IS NULL
              AND bc.collection_id = ?
          `)
          .all(parsed.collectionId) as BookRow[])
      : (this.db.prepare("SELECT * FROM books WHERE deleted_at IS NULL").all() as BookRow[]);

    const collectionsByBook = new Map<string, string[]>();
    const allColRows = this.db
      .prepare(`
        SELECT bc.book_id, bc.collection_id FROM book_collections bc
        INNER JOIN collections c ON c.id = bc.collection_id AND c.deleted_at IS NULL
        WHERE bc.deleted_at IS NULL
        ORDER BY bc.created_at ASC
      `)
      .all() as Array<{ book_id: string; collection_id: string }>;
    for (const colRow of allColRows) {
      const list = collectionsByBook.get(colRow.book_id) ?? [];
      list.push(colRow.collection_id);
      collectionsByBook.set(colRow.book_id, list);
    }

    const annotationCountsByBook = new Map<string, number>();
    const allCountRows = this.db
      .prepare(`
        SELECT book_id, SUM(cnt) AS cnt FROM (
          SELECT book_id, COUNT(*) AS cnt FROM highlights WHERE deleted_at IS NULL GROUP BY book_id
          UNION ALL
          SELECT n.book_id, COUNT(*) AS cnt FROM notes n
          INNER JOIN highlights h
            ON h.id = n.highlight_id AND h.book_id = n.book_id AND h.deleted_at IS NULL
          WHERE n.deleted_at IS NULL
          GROUP BY n.book_id
          UNION ALL
          SELECT book_id, COUNT(*) AS cnt FROM bookmarks WHERE deleted_at IS NULL GROUP BY book_id
        ) GROUP BY book_id
      `)
      .all() as Array<{ book_id: string; cnt: number }>;
    for (const countRow of allCountRows) {
      annotationCountsByBook.set(countRow.book_id, countRow.cnt);
    }

    const books = rows.map((row) =>
      this.toBook(
        row,
        collectionsByBook.get(row.id) ?? [],
        annotationCountsByBook.get(row.id) ?? 0,
      ),
    );
    const sortBy = parsed.sortBy ?? "recent";
    books.sort((a, b) => {
      switch (sortBy) {
        case "recent":
          return compareByRecent(a, b);
        case "title":
          return a.title.localeCompare(b.title);
        case "author":
          return a.author.localeCompare(b.author);
        case "progress":
          return b.progressPercent - a.progressPercent || compareByRecent(a, b);
      }
    });
    return books;
  }

  async getBook(bookId: string): Promise<Book | null> {
    const row = this.db
      .prepare("SELECT * FROM books WHERE id = ? AND deleted_at IS NULL")
      .get(bookId) as BookRow | undefined;
    return row ? this.toBook(row) : null;
  }

  async listCollections(): Promise<Collection[]> {
    const rows = this.listActiveCollectionRows();
    const effectiveParentIds = this.effectiveCollectionParentIds(rows);
    return rows.map((row) => this.toCleanCollection(row, effectiveParentIds));
  }

  async createCollection(input: CreateCollectionInput): Promise<Collection> {
    const parsed = CreateCollectionInputSchema.parse(input);
    const parentId = parsed.parentId ?? null;
    if (parentId !== null) {
      this.requireActiveCollectionRow(parentId, "Parent Collection");
      const effectiveParentIds = this.effectiveCollectionParentIds(this.listActiveCollectionRows());
      if (getCollectionDepth(parentId, effectiveParentIds) >= MAX_COLLECTION_DEPTH) {
        throw new Error(`Cannot create Collection deeper than ${MAX_COLLECTION_DEPTH} levels.`);
      }
    }
    const id = `col-${randomUUID()}`;
    const now = this.nowIso();
    const icon = parsed.icon ?? null;
    this.db
      .prepare(`
        INSERT INTO collections (id, name, parent_id, icon_json, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
      `)
      .run(id, parsed.name, parentId, serializeCollectionIcon(icon), now, now, this.deviceId);
    return {
      id,
      name: parsed.name,
      parentId,
      icon,
      createdAt: now,
    };
  }

  async updateCollection(collectionId: string, input: UpdateCollectionInput): Promise<Collection> {
    const parsed = UpdateCollectionInputSchema.parse(input);
    const existing = this.requireActiveCollectionRow(collectionId);
    const now = this.nowIso();
    const name = parsed.name ?? existing.name;
    const iconJson =
      parsed.icon !== undefined ? serializeCollectionIcon(parsed.icon) : existing.icon_json;

    this.db
      .prepare(
        "UPDATE collections SET name = ?, icon_json = ?, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL",
      )
      .run(name, iconJson, now, this.deviceId, collectionId);

    return this.getCleanCollection(collectionId);
  }

  async moveCollection(collectionId: string, input: MoveCollectionInput): Promise<Collection> {
    const parsed = MoveCollectionInputSchema.parse(input);
    this.requireActiveCollectionRow(collectionId);
    if (parsed.parentId !== null) {
      this.requireActiveCollectionRow(parsed.parentId, "Parent Collection");
    }
    if (parsed.parentId === collectionId) {
      throw new Error(`Cannot move Collection ${collectionId} under itself.`);
    }
    const rows = this.listActiveCollectionRows();
    const effectiveParentIds = this.effectiveCollectionParentIds(rows);
    if (parsed.parentId !== null) {
      let ancestorId: string | null = parsed.parentId;
      const visited = new Set<string>();
      while (ancestorId !== null && !visited.has(ancestorId)) {
        if (ancestorId === collectionId) {
          throw new Error(
            `Cannot move Collection ${collectionId} under its descendant ${parsed.parentId}.`,
          );
        }
        visited.add(ancestorId);
        ancestorId = effectiveParentIds.get(ancestorId) ?? null;
      }
    }
    if ((effectiveParentIds.get(collectionId) ?? null) === parsed.parentId) {
      return this.getCleanCollection(collectionId);
    }
    const destinationDepth =
      parsed.parentId === null ? 0 : getCollectionDepth(parsed.parentId, effectiveParentIds);
    const subtreeHeight = getCollectionSubtreeHeight(collectionId, effectiveParentIds);
    if (destinationDepth + subtreeHeight > MAX_COLLECTION_DEPTH) {
      throw new Error(`Cannot move Collection deeper than ${MAX_COLLECTION_DEPTH} levels.`);
    }
    const now = this.nowIso();
    this.db
      .prepare(
        "UPDATE collections SET parent_id = ?, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL",
      )
      .run(parsed.parentId, now, this.deviceId, collectionId);
    return this.getCleanCollection(collectionId);
  }

  async deleteCollection(collectionId: string): Promise<void> {
    this.requireActiveCollectionRow(collectionId);
    const now = this.nowIso();

    const tx = this.db.transaction(() => {
      const rows = this.listActiveCollectionRows();
      const effectiveParentIds = this.effectiveCollectionParentIds(rows);
      const promotedParentId = effectiveParentIds.get(collectionId) ?? null;
      const updatePromotedParent = this.db.prepare(`
        UPDATE collections SET parent_id = ?, updated_at = ?, device_id = ?
        WHERE id = ? AND deleted_at IS NULL
      `);
      for (const row of rows) {
        if (
          row.id !== collectionId &&
          (effectiveParentIds.get(row.id) ?? null) === collectionId &&
          row.parent_id !== promotedParentId
        ) {
          updatePromotedParent.run(promotedParentId, now, this.deviceId, row.id);
        }
      }
      const result = this.db
        .prepare(
          "UPDATE collections SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL",
        )
        .run(now, now, this.deviceId, collectionId);
      if (result.changes === 0) {
        throw new Error(`Collection not found: ${collectionId}`);
      }
      this.db
        .prepare(
          "UPDATE book_collections SET deleted_at = ?, updated_at = ?, device_id = ? WHERE collection_id = ? AND deleted_at IS NULL",
        )
        .run(now, now, this.deviceId, collectionId);
    });
    tx();
  }

  async assignBookToCollection(bookId: string, collectionId: string): Promise<Book> {
    const [updated] = await this.assignBooksToCollection([bookId], collectionId);
    if (!updated) {
      throw new Error(`Book not found: ${bookId}`);
    }
    return updated;
  }

  async assignBooksToCollection(bookIds: readonly string[], collectionId: string): Promise<Book[]> {
    const uniqueBookIds = [...new Set(bookIds)];
    const tx = this.db.transaction(() => {
      for (const bookId of uniqueBookIds) {
        this.requireActiveBookRow(bookId);
      }
      this.requireActiveCollectionRow(collectionId);
      const statement = this.db.prepare(`
        INSERT INTO book_collections (id, book_id, collection_id, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, NULL, ?)
        ON CONFLICT(book_id, collection_id) DO UPDATE SET
          deleted_at = NULL,
          updated_at = excluded.updated_at,
          device_id = excluded.device_id
      `);
      for (const bookId of uniqueBookIds) {
        const now = this.nowIso();
        statement.run(`${bookId}::${collectionId}`, bookId, collectionId, now, now, this.deviceId);
      }
    });
    tx();
    return uniqueBookIds.map((bookId) => this.toBook(this.requireActiveBookRow(bookId)));
  }

  async unassignBookFromCollection(bookId: string, collectionId: string): Promise<Book> {
    const [updated] = await this.unassignBooksFromCollection([bookId], collectionId);
    if (!updated) {
      throw new Error(`Book not found: ${bookId}`);
    }
    return updated;
  }

  async unassignBooksFromCollection(
    bookIds: readonly string[],
    collectionId: string,
  ): Promise<Book[]> {
    const uniqueBookIds = [...new Set(bookIds)];
    const tx = this.db.transaction(() => {
      for (const bookId of uniqueBookIds) {
        this.requireActiveBookRow(bookId);
      }
      this.requireActiveCollectionRow(collectionId);
      const statement = this.db.prepare(`
        UPDATE book_collections
        SET deleted_at = ?, updated_at = ?, device_id = ?
        WHERE book_id = ? AND collection_id = ? AND deleted_at IS NULL
      `);
      for (const bookId of uniqueBookIds) {
        const now = this.nowIso();
        statement.run(now, now, this.deviceId, bookId, collectionId);
      }
    });
    tx();
    return uniqueBookIds.map((bookId) => this.toBook(this.requireActiveBookRow(bookId)));
  }

  async updateBook(bookId: string, patch: UpdateBookInput): Promise<Book> {
    const parsed = UpdateBookInputSchema.parse(patch);
    const row = this.requireActiveBookRow(bookId);
    let nextCoverSha256 = row.cover_sha256;
    let nextCoverExt = row.cover_ext;
    let newCoverBlob: ReturnType<BookBlobStore["putCover"]> | null = null;

    if (parsed.cover !== undefined) {
      if (parsed.cover === null) {
        nextCoverSha256 = null;
        nextCoverExt = null;
      } else {
        const bytes = decodeBookCoverBase64(parsed.cover.bytesBase64);
        newCoverBlob = this.blobStore.putCover(bytes, parsed.cover.ext);
        nextCoverSha256 = newCoverBlob.sha256;
        nextCoverExt = newCoverBlob.ext;
      }
    }

    const now = this.nowIso();
    try {
      this.db
        .prepare(`
          UPDATE books
          SET title = ?, author = ?, category = ?, cover_sha256 = ?, cover_ext = ?,
              updated_at = ?, device_id = ?
          WHERE id = ? AND deleted_at IS NULL
        `)
        .run(
          parsed.title ?? row.title,
          parsed.author ?? row.author,
          parsed.category ?? row.category,
          nextCoverSha256,
          nextCoverExt,
          now,
          this.deviceId,
          bookId,
        );
    } catch (error) {
      if (newCoverBlob) {
        try {
          const refRow = this.db
            .prepare(
              "SELECT COUNT(*) AS cnt FROM books WHERE cover_sha256 = ? AND cover_ext = ? AND deleted_at IS NULL",
            )
            .get(newCoverBlob.sha256, newCoverBlob.ext) as { cnt: number };
          this.deleteBookBlobIfUnreferenced(
            "cover",
            newCoverBlob.sha256,
            refRow.cnt > 0,
            newCoverBlob.ext,
          );
        } catch {
          // Best-effort cleanup of the newly written cover blob after a failed update.
        }
      }
      throw error;
    }

    const coverChanged = row.cover_sha256 !== nextCoverSha256 || row.cover_ext !== nextCoverExt;
    if (row.cover_sha256 && row.cover_ext && coverChanged) {
      try {
        const refRow = this.db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM books WHERE cover_sha256 = ? AND cover_ext = ? AND deleted_at IS NULL",
          )
          .get(row.cover_sha256, row.cover_ext) as { cnt: number };
        this.deleteBookBlobIfUnreferenced("cover", row.cover_sha256, refRow.cnt > 0, row.cover_ext);
      } catch {
        // The metadata update is already committed; leave orphan cleanup best-effort.
      }
    }

    return this.toBook(this.requireActiveBookRow(bookId));
  }

  async removeBook(bookId: string): Promise<void> {
    const bookRow = this.requireActiveBookRow(bookId);
    const now = this.nowIso();

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          "UPDATE books SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL",
        )
        .run(now, now, this.deviceId, bookId);

      for (const table of [
        "book_collections",
        "highlights",
        "notes",
        "bookmarks",
        "pronunciation_entries",
        "spoken_places",
      ]) {
        this.db
          .prepare(
            `UPDATE ${table} SET deleted_at = ?, updated_at = ?, device_id = ? WHERE book_id = ? AND deleted_at IS NULL`,
          )
          .run(now, now, this.deviceId, bookId);
      }
      this.db
        .prepare(`
          UPDATE narration_settings
          SET provider_id = NULL, model_id = NULL, voice_id = NULL, speed = NULL,
              expressiveness = NULL, deleted_at = ?, updated_at = ?, device_id = ?
          WHERE book_id = ? AND deleted_at IS NULL
        `)
        .run(now, now, this.deviceId, bookId);
    });
    tx();
    this.supersedePendingBookRemoval();

    if (bookRow.epub_sha256) {
      const refRow = this.db
        .prepare("SELECT COUNT(*) AS cnt FROM books WHERE epub_sha256 = ? AND deleted_at IS NULL")
        .get(bookRow.epub_sha256) as { cnt: number };
      this.deleteBookBlobIfUnreferenced("epub", bookRow.epub_sha256, refRow.cnt > 0);
    }

    if (bookRow.cover_sha256 && bookRow.cover_ext) {
      const refRow = this.db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM books WHERE cover_sha256 = ? AND cover_ext = ? AND deleted_at IS NULL",
        )
        .get(bookRow.cover_sha256, bookRow.cover_ext) as { cnt: number };
      this.deleteBookBlobIfUnreferenced(
        "cover",
        bookRow.cover_sha256,
        refRow.cnt > 0,
        bookRow.cover_ext,
      );
    }
  }

  async removeBooks(bookIds: readonly string[]): Promise<void> {
    const uniqueBookIds = [...new Set(bookIds)];
    if (uniqueBookIds.length === 0) {
      return;
    }
    const now = this.nowIso();

    const tx = this.db.transaction((): PendingBookRemovalUndo => {
      const bookRows = uniqueBookIds.map((bookId) => this.requireActiveBookRow(bookId));
      const collectActiveIds = (table: string, bookId: string): string[] =>
        (
          this.db
            .prepare(`SELECT id FROM ${table} WHERE book_id = ? AND deleted_at IS NULL`)
            .all(bookId) as Array<{ id: string }>
        ).map((row) => row.id);
      const tableIds: Record<string, string[]> = {
        book_collections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        pronunciation_entries: [],
        spoken_places: [],
      };
      const listNarration = this.db.prepare(`
        SELECT id, provider_id, model_id, voice_id, speed, expressiveness
        FROM narration_settings WHERE book_id = ? AND deleted_at IS NULL
      `);
      const narrationSettings: PendingBookRemovalUndo["narrationSettings"] = [];
      for (const bookId of uniqueBookIds) {
        for (const table of Object.keys(tableIds)) {
          tableIds[table]?.push(...collectActiveIds(table, bookId));
        }
        const narrationRow = listNarration.get(bookId) as
          | {
              id: string;
              provider_id: string | null;
              model_id: string | null;
              voice_id: string | null;
              speed: number | null;
              expressiveness: number | null;
            }
          | undefined;
        if (narrationRow) {
          narrationSettings.push({
            id: narrationRow.id,
            providerId: narrationRow.provider_id,
            modelId: narrationRow.model_id,
            voiceId: narrationRow.voice_id,
            speed: narrationRow.speed,
            expressiveness: narrationRow.expressiveness,
          });
        }
      }

      const markBook = this.db.prepare(
        "UPDATE books SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL",
      );
      for (const bookId of uniqueBookIds) {
        markBook.run(now, now, this.deviceId, bookId);
      }
      for (const table of Object.keys(tableIds)) {
        const markDependent = this.db.prepare(
          `UPDATE ${table} SET deleted_at = ?, updated_at = ?, device_id = ? WHERE book_id = ? AND deleted_at IS NULL`,
        );
        for (const bookId of uniqueBookIds) {
          markDependent.run(now, now, this.deviceId, bookId);
        }
      }
      const markNarration = this.db.prepare(`
        UPDATE narration_settings
        SET provider_id = NULL, model_id = NULL, voice_id = NULL, speed = NULL,
            expressiveness = NULL, deleted_at = ?, updated_at = ?, device_id = ?
        WHERE book_id = ? AND deleted_at IS NULL
      `);
      for (const bookId of uniqueBookIds) {
        markNarration.run(now, now, this.deviceId, bookId);
      }

      return {
        bookIds: uniqueBookIds,
        bookCollectionIds: tableIds.book_collections ?? [],
        highlightIds: tableIds.highlights ?? [],
        noteIds: tableIds.notes ?? [],
        bookmarkIds: tableIds.bookmarks ?? [],
        pronunciationEntryIds: tableIds.pronunciation_entries ?? [],
        spokenPlaceIds: tableIds.spoken_places ?? [],
        narrationSettings,
        retainedBlobs: this.collectRetainedBlobs(bookRows),
      };
    });
    const nextUndo = tx();
    const previousUndo = this.pendingBookRemovalUndo;
    this.pendingBookRemovalUndo = nextUndo;
    if (previousUndo) {
      this.cleanupRetainedBlobs(
        previousUndo.retainedBlobs,
        new Set(nextUndo.retainedBlobs.map((blob) => this.retainedBlobKey(blob))),
      );
    }
  }

  async undoLastBookRemoval(): Promise<Book[]> {
    const pending = this.pendingBookRemovalUndo;
    if (!pending) {
      return [];
    }
    const now = this.nowIso();
    const tx = this.db.transaction(() => {
      const restoreBook = this.db.prepare(
        "UPDATE books SET deleted_at = NULL, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NOT NULL",
      );
      for (const bookId of pending.bookIds) {
        if (restoreBook.run(now, this.deviceId, bookId).changes !== 1) {
          throw new Error(`Book not found: ${bookId}`);
        }
      }
      const restoreDependent = (table: string, ids: readonly string[]) => {
        const statement = this.db.prepare(
          `UPDATE ${table} SET deleted_at = NULL, updated_at = ?, device_id = ? WHERE id = ?`,
        );
        for (const id of ids) {
          if (statement.run(now, this.deviceId, id).changes !== 1) {
            throw new Error(`Unable to restore ${table} record: ${id}`);
          }
        }
      };
      restoreDependent("book_collections", pending.bookCollectionIds);
      restoreDependent("highlights", pending.highlightIds);
      restoreDependent("notes", pending.noteIds);
      restoreDependent("bookmarks", pending.bookmarkIds);
      restoreDependent("pronunciation_entries", pending.pronunciationEntryIds);
      restoreDependent("spoken_places", pending.spokenPlaceIds);
      const restoreNarration = this.db.prepare(`
        UPDATE narration_settings
        SET provider_id = ?, model_id = ?, voice_id = ?, speed = ?, expressiveness = ?,
            deleted_at = NULL, updated_at = ?, device_id = ?
        WHERE id = ?
      `);
      for (const settings of pending.narrationSettings) {
        if (
          restoreNarration.run(
            settings.providerId,
            settings.modelId,
            settings.voiceId,
            settings.speed,
            settings.expressiveness,
            now,
            this.deviceId,
            settings.id,
          ).changes !== 1
        ) {
          throw new Error(`Unable to restore narration settings: ${settings.id}`);
        }
      }
    });
    tx();
    const restoredBooks = pending.bookIds.map((bookId) =>
      this.toBook(this.requireActiveBookRow(bookId)),
    );
    this.pendingBookRemovalUndo = null;
    return restoredBooks;
  }

  private collectRetainedBlobs(bookRows: readonly BookRow[]): RetainedBookBlob[] {
    const blobs = new Map<string, RetainedBookBlob>();
    for (const row of bookRows) {
      if (row.epub_sha256) {
        const blob: RetainedBookBlob = { kind: "epub", sha256: row.epub_sha256 };
        blobs.set(this.retainedBlobKey(blob), blob);
      }
      if (row.cover_sha256 && row.cover_ext) {
        const blob: RetainedBookBlob = {
          kind: "cover",
          sha256: row.cover_sha256,
          ext: row.cover_ext,
        };
        blobs.set(this.retainedBlobKey(blob), blob);
      }
    }
    return [...blobs.values()];
  }

  private retainedBlobKey(blob: RetainedBookBlob): string {
    return blob.kind === "epub" ? `epub:${blob.sha256}` : `cover:${blob.sha256}:${blob.ext ?? ""}`;
  }

  private isRetainedByPendingBookRemoval(
    kind: "epub" | "cover",
    sha256: string,
    ext?: string,
  ): boolean {
    const pending = this.pendingBookRemovalUndo;
    if (!pending) {
      return false;
    }
    const key = kind === "epub" ? `epub:${sha256}` : `cover:${sha256}:${ext ?? ""}`;
    return pending.retainedBlobs.some((blob) => this.retainedBlobKey(blob) === key);
  }

  private deleteBookBlobIfUnreferenced(
    kind: "epub" | "cover" | "voice",
    sha256: string,
    isReferencedByActiveBooks: boolean,
    ext?: string,
  ): void {
    const isRetained =
      kind === "voice" ? false : this.isRetainedByPendingBookRemoval(kind, sha256, ext);
    this.blobStore.deleteIfUnreferenced(kind, sha256, isReferencedByActiveBooks || isRetained, ext);
  }

  private supersedePendingBookRemovalIfBooksActive(): void {
    const pending = this.pendingBookRemovalUndo;
    if (!pending) {
      return;
    }
    const bookActive = this.db.prepare("SELECT deleted_at FROM books WHERE id = ?");
    const restored = pending.bookIds.some((bookId) => {
      const row = bookActive.get(bookId) as { deleted_at: string | null } | undefined;
      return row?.deleted_at === null;
    });
    if (restored) {
      this.supersedePendingBookRemoval();
    }
  }

  private supersedePendingBookRemovalIfBooksRestored(bookIds: readonly string[]): void {
    const pending = this.pendingBookRemovalUndo;
    if (!pending) {
      return;
    }
    const restoredIds = new Set(bookIds);
    if (pending.bookIds.some((bookId) => restoredIds.has(bookId))) {
      this.supersedePendingBookRemoval();
    }
  }

  private supersedePendingBookRemoval(): void {
    const previous = this.pendingBookRemovalUndo;
    this.pendingBookRemovalUndo = null;
    if (previous) {
      this.cleanupRetainedBlobs(previous.retainedBlobs, new Set());
    }
  }

  private cleanupRetainedBlobs(
    blobs: readonly RetainedBookBlob[],
    keepKeys: ReadonlySet<string>,
  ): void {
    for (const blob of blobs) {
      if (keepKeys.has(this.retainedBlobKey(blob))) {
        continue;
      }
      try {
        if (blob.kind === "epub") {
          const refRow = this.db
            .prepare(
              "SELECT COUNT(*) AS cnt FROM books WHERE epub_sha256 = ? AND deleted_at IS NULL",
            )
            .get(blob.sha256) as { cnt: number };
          this.blobStore.deleteIfUnreferenced("epub", blob.sha256, refRow.cnt > 0);
        } else {
          if (!blob.ext) {
            continue;
          }
          const refRow = this.db
            .prepare(
              "SELECT COUNT(*) AS cnt FROM books WHERE cover_sha256 = ? AND cover_ext = ? AND deleted_at IS NULL",
            )
            .get(blob.sha256, blob.ext) as { cnt: number };
          this.blobStore.deleteIfUnreferenced("cover", blob.sha256, refRow.cnt > 0, blob.ext);
        }
      } catch {
        // Superseded blob cleanup is best-effort and must never break a newer undo.
      }
    }
  }

  async updateReadingProgress(bookId: string, progress: UpdateReadingProgressInput): Promise<Book> {
    const parsed = UpdateReadingProgressInputSchema.parse(progress);
    const row = this.requireActiveBookRow(bookId);

    const nextTotalPages = parsed.totalPages ?? row.total_pages;
    const clampedPage = Math.min(parsed.currentPage, nextTotalPages);
    const progressPercent =
      parsed.progressPercent !== undefined
        ? Math.min(100, Math.max(0, Math.round(parsed.progressPercent)))
        : Math.min(100, Math.max(0, Math.round((clampedPage / nextTotalPages) * 100)));
    const currentChapterId =
      parsed.currentChapterId !== undefined ? parsed.currentChapterId : row.current_chapter_id;
    const currentCfi = parsed.currentCfi !== undefined ? parsed.currentCfi : row.current_cfi;
    const now = this.nowIso();

    this.db
      .prepare(`
        UPDATE books
        SET total_pages = ?, current_page = ?, progress_percent = ?, current_chapter_id = ?, current_cfi = ?,
            last_opened_at = ?, updated_at = ?, device_id = ?
        WHERE id = ? AND deleted_at IS NULL
      `)
      .run(
        nextTotalPages,
        clampedPage,
        progressPercent,
        currentChapterId,
        currentCfi,
        now,
        now,
        this.deviceId,
        bookId,
      );

    return this.toBook(this.requireActiveBookRow(bookId));
  }

  async getReaderFormatting(): Promise<ReaderFormatting> {
    const row = this.db
      .prepare(
        "SELECT formatting_json FROM reader_formatting WHERE id = 'default' AND deleted_at IS NULL",
      )
      .get() as { formatting_json: string } | undefined;
    if (!row) {
      return { ...DEFAULT_READER_FORMATTING };
    }
    return ReaderFormattingSchema.parse(JSON.parse(row.formatting_json));
  }

  async updateReaderFormatting(patch: PartialReaderFormatting): Promise<ReaderFormatting> {
    const parsed = PartialReaderFormattingSchema.parse(patch);
    const current = await this.getReaderFormatting();
    const next = ReaderFormattingSchema.parse({ ...current, ...parsed });
    const now = this.nowIso();

    this.db
      .prepare(`
        INSERT INTO reader_formatting (id, formatting_json, updated_at, deleted_at, device_id)
        VALUES ('default', ?, ?, NULL, ?)
        ON CONFLICT(id) DO UPDATE SET
          formatting_json = excluded.formatting_json,
          updated_at = excluded.updated_at,
          deleted_at = NULL,
          device_id = excluded.device_id
      `)
      .run(JSON.stringify(next), now, this.deviceId);

    return next;
  }

  async resetReaderFormatting(): Promise<ReaderFormatting> {
    return this.updateReaderFormatting(DEFAULT_READER_FORMATTING);
  }

  private listActiveHighlightPaletteRows(): HighlightPaletteRow[] {
    return this.db
      .prepare(
        "SELECT * FROM highlight_palette WHERE deleted_at IS NULL ORDER BY sort_order ASC, id ASC",
      )
      .all() as HighlightPaletteRow[];
  }

  private toCleanHighlightPaletteEntry(row: HighlightPaletteRow): HighlightPaletteEntry {
    return HighlightPaletteEntrySchema.parse({
      id: row.id,
      name: row.name,
      color: row.color,
      sortOrder: row.sort_order,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  private requireActiveHighlightPaletteRow(id: string): HighlightPaletteRow {
    const row = this.db
      .prepare("SELECT * FROM highlight_palette WHERE id = ? AND deleted_at IS NULL")
      .get(id) as HighlightPaletteRow | undefined;
    if (!row) {
      throw new Error(`Highlight palette entry not found: ${id}`);
    }
    return row;
  }

  private requireActiveHighlightColor(colorId: string): void {
    const row = this.db
      .prepare("SELECT id FROM highlight_palette WHERE id = ? AND deleted_at IS NULL")
      .get(colorId) as { id: string } | undefined;
    if (!row) {
      throw new Error(`Highlight color not found: ${colorId}`);
    }
  }

  async listHighlightPalette(): Promise<HighlightPaletteEntry[]> {
    return this.listActiveHighlightPaletteRows().map((row) =>
      this.toCleanHighlightPaletteEntry(row),
    );
  }

  async createHighlightPaletteEntry(
    input: CreateHighlightPaletteEntryInput,
  ): Promise<HighlightPaletteEntry> {
    const parsed = CreateHighlightPaletteEntryInputSchema.parse(input);
    const tx = this.db.transaction((): HighlightPaletteEntry => {
      const activeRows = this.listActiveHighlightPaletteRows();
      if (activeRows.length >= MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES) {
        throw new Error(
          `Maximum of ${MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES} highlight colors reached.`,
        );
      }
      const normalizedName = parsed.name.toLowerCase();
      if (activeRows.some((row) => row.name.trim().toLowerCase() === normalizedName)) {
        throw new Error("A highlight color with this name already exists.");
      }
      const maxRow = this.db
        .prepare("SELECT COALESCE(MAX(sort_order), -1) AS max_sort_order FROM highlight_palette")
        .get() as { max_sort_order: number };
      let id = `hlc-${randomUUID()}`;
      while (
        this.db.prepare("SELECT 1 FROM highlight_palette WHERE id = ?").get(id) !== undefined
      ) {
        id = `hlc-${randomUUID()}`;
      }
      const now = this.nowIso();
      const entry = HighlightPaletteEntrySchema.parse({
        id,
        name: parsed.name,
        color: parsed.color,
        sortOrder: maxRow.max_sort_order + 1,
        createdAt: now,
        updatedAt: now,
      });
      this.db
        .prepare(`
          INSERT INTO highlight_palette (
            id, name, color, sort_order, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
        `)
        .run(
          entry.id,
          entry.name,
          entry.color,
          entry.sortOrder,
          entry.createdAt,
          entry.updatedAt,
          this.deviceId,
        );
      return entry;
    });
    return tx();
  }

  async updateHighlightPaletteEntry(
    id: string,
    patch: UpdateHighlightPaletteEntryInput,
  ): Promise<HighlightPaletteEntry> {
    HighlightPaletteIdSchema.parse(id);
    const parsed = UpdateHighlightPaletteEntryInputSchema.parse(patch);
    const tx = this.db.transaction((): HighlightPaletteEntry => {
      const row = this.requireActiveHighlightPaletteRow(id);
      if (parsed.name !== undefined) {
        const normalizedName = parsed.name.toLowerCase();
        const activeRows = this.listActiveHighlightPaletteRows();
        if (
          activeRows.some(
            (candidate) =>
              candidate.id !== id && candidate.name.trim().toLowerCase() === normalizedName,
          )
        ) {
          throw new Error("A highlight color with this name already exists.");
        }
      }
      const nextName = parsed.name ?? row.name;
      const nextColor = parsed.color ?? row.color;
      const now = this.nowIso();
      this.db
        .prepare(`
          UPDATE highlight_palette
          SET name = ?, color = ?, updated_at = ?, device_id = ?
          WHERE id = ? AND deleted_at IS NULL
        `)
        .run(nextName, nextColor, now, this.deviceId, id);
      return this.toCleanHighlightPaletteEntry({
        ...row,
        name: nextName,
        color: nextColor,
        updated_at: now,
        device_id: this.deviceId,
      });
    });
    return tx();
  }

  async deleteHighlightPaletteEntry(
    id: string,
    options?: DeleteHighlightPaletteEntryOptions,
  ): Promise<HighlightPaletteDeleteResult> {
    HighlightPaletteIdSchema.parse(id);
    const parsedOptions = DeleteHighlightPaletteEntryOptionsSchema.parse(options ?? {});
    const tx = this.db.transaction((): HighlightPaletteDeleteResult => {
      this.requireActiveHighlightPaletteRow(id);
      const activeCount = (
        this.db
          .prepare("SELECT COUNT(*) AS count FROM highlight_palette WHERE deleted_at IS NULL")
          .get() as { count: number }
      ).count;
      if (activeCount === 1) {
        return { status: "last-entry" };
      }
      if (parsedOptions.reassignTo !== undefined) {
        if (parsedOptions.reassignTo === id) {
          throw new Error("Cannot reassign Highlights to the color being deleted.");
        }
        this.requireActiveHighlightPaletteRow(parsedOptions.reassignTo);
      }
      const highlightCount = (
        this.db
          .prepare(
            "SELECT COUNT(*) AS count FROM highlights WHERE color = ? AND deleted_at IS NULL",
          )
          .get(id) as { count: number }
      ).count;
      if (highlightCount === 0) {
        const now = this.nowIso();
        this.db
          .prepare(`
            UPDATE highlight_palette
            SET deleted_at = ?, updated_at = ?, device_id = ?
            WHERE id = ? AND deleted_at IS NULL
          `)
          .run(now, now, this.deviceId, id);
        return { status: "deleted" };
      }
      if (parsedOptions.reassignTo === undefined) {
        return { status: "in-use", highlightCount };
      }
      const now = this.nowIso();
      const updateResult = this.db
        .prepare(`
          UPDATE highlights
          SET color = ?, updated_at = ?, device_id = ?
          WHERE color = ? AND deleted_at IS NULL
        `)
        .run(parsedOptions.reassignTo, now, this.deviceId, id);
      if (updateResult.changes !== highlightCount) {
        throw new Error("Highlight reassignment count mismatch.");
      }
      this.db
        .prepare(`
          UPDATE highlight_palette
          SET deleted_at = ?, updated_at = ?, device_id = ?
          WHERE id = ? AND deleted_at IS NULL
        `)
        .run(now, now, this.deviceId, id);
      return { status: "reassigned", reassignedHighlightCount: highlightCount };
    });
    return HighlightPaletteDeleteResultSchema.parse(tx());
  }

  async listAnnotations(bookId: string): Promise<Annotation[]> {
    this.requireActiveBookRow(bookId);

    const highlights = (
      this.db
        .prepare("SELECT * FROM highlights WHERE book_id = ? AND deleted_at IS NULL")
        .all(bookId) as HighlightRow[]
    ).map(
      (row): Highlight => ({
        id: row.id,
        type: "highlight",
        bookId: row.book_id,
        anchor: AnnotationAnchorSchema.parse(JSON.parse(row.anchor_json)),
        color: HighlightColorSchema.parse(row.color),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }),
    );

    const notes = (
      this.db
        .prepare(`
          SELECT n.* FROM notes n
          INNER JOIN highlights h
            ON h.id = n.highlight_id AND h.book_id = n.book_id AND h.deleted_at IS NULL
          WHERE n.book_id = ? AND n.deleted_at IS NULL
        `)
        .all(bookId) as NoteRow[]
    ).map(
      (row): Note => ({
        id: row.id,
        type: "note",
        bookId: row.book_id,
        highlightId: row.highlight_id,
        body: row.body,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }),
    );

    const bookmarks = (
      this.db
        .prepare("SELECT * FROM bookmarks WHERE book_id = ? AND deleted_at IS NULL")
        .all(bookId) as BookmarkRow[]
    ).map(
      (row): Bookmark => ({
        id: row.id,
        type: "bookmark",
        bookId: row.book_id,
        anchor: AnnotationAnchorSchema.parse(JSON.parse(row.anchor_json)),
        ...(row.label ? { label: row.label } : {}),
        createdAt: row.created_at,
      }),
    );

    return [...highlights, ...notes, ...bookmarks].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
  }

  async createHighlight(input: CreateHighlightInput): Promise<Highlight> {
    const parsed = CreateHighlightInputSchema.parse(input);
    this.requireActiveBookRow(parsed.bookId);
    this.requireActiveHighlightColor(parsed.color);
    const id = `hl-${randomUUID()}`;
    const now = this.nowIso();

    this.db
      .prepare(`
        INSERT INTO highlights (id, book_id, anchor_json, color, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
      `)
      .run(id, parsed.bookId, JSON.stringify(parsed.anchor), parsed.color, now, now, this.deviceId);

    return {
      id,
      type: "highlight",
      bookId: parsed.bookId,
      anchor: parsed.anchor,
      color: parsed.color,
      createdAt: now,
      updatedAt: now,
    };
  }

  async updateHighlight(highlightId: string, patch: UpdateHighlightInput): Promise<Highlight> {
    const parsed = UpdateHighlightInputSchema.parse(patch);
    const row = this.db
      .prepare("SELECT * FROM highlights WHERE id = ? AND deleted_at IS NULL")
      .get(highlightId) as HighlightRow | undefined;
    if (!row) {
      throw new Error(`Highlight not found: ${highlightId}`);
    }

    if (parsed.color !== undefined) {
      this.requireActiveHighlightColor(parsed.color);
    }
    const nextColor = parsed.color ?? row.color;
    const nextAnchor = parsed.anchor ?? AnnotationAnchorSchema.parse(JSON.parse(row.anchor_json));
    const now = this.nowIso();
    this.db
      .prepare(
        "UPDATE highlights SET color = ?, anchor_json = ?, updated_at = ?, device_id = ? WHERE id = ?",
      )
      .run(nextColor, JSON.stringify(nextAnchor), now, this.deviceId, highlightId);

    return {
      id: row.id,
      type: "highlight",
      bookId: row.book_id,
      anchor: nextAnchor,
      color: HighlightColorSchema.parse(nextColor),
      createdAt: row.created_at,
      updatedAt: now,
    };
  }

  private softDeleteRow(
    table: "highlights" | "notes" | "bookmarks",
    id: string,
    label: string,
    now: string,
  ): void {
    const result = this.db
      .prepare(
        `UPDATE ${table} SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL`,
      )
      .run(now, now, this.deviceId, id);
    if (result.changes === 0) {
      throw new Error(`${label} not found: ${id}`);
    }
  }

  async deleteHighlight(highlightId: string): Promise<void> {
    const now = this.nowIso();
    const tx = this.db.transaction(() => {
      this.softDeleteRow("highlights", highlightId, "Highlight", now);
      this.db
        .prepare(
          "UPDATE notes SET deleted_at = ?, updated_at = ?, device_id = ? WHERE highlight_id = ? AND deleted_at IS NULL",
        )
        .run(now, now, this.deviceId, highlightId);
    });
    tx();
  }

  async createNote(input: CreateNoteInput): Promise<Note> {
    const parsed = CreateNoteInputSchema.parse(input);
    this.requireActiveBookRow(parsed.bookId);
    const highlight = this.db
      .prepare("SELECT book_id FROM highlights WHERE id = ? AND deleted_at IS NULL")
      .get(parsed.highlightId) as { book_id: string } | undefined;
    if (!highlight) {
      throw new Error(`Highlight not found: ${parsed.highlightId}`);
    }
    if (highlight.book_id !== parsed.bookId) {
      throw new Error(`Highlight ${parsed.highlightId} does not belong to book ${parsed.bookId}`);
    }
    const id = `note-${randomUUID()}`;
    const now = this.nowIso();

    this.db
      .prepare(`
        INSERT INTO notes (id, book_id, highlight_id, body, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
      `)
      .run(id, parsed.bookId, parsed.highlightId, parsed.body, now, now, this.deviceId);

    return {
      id,
      type: "note",
      bookId: parsed.bookId,
      highlightId: parsed.highlightId,
      body: parsed.body,
      createdAt: now,
      updatedAt: now,
    };
  }

  async updateNote(noteId: string, patch: UpdateNoteInput): Promise<Note> {
    const parsed = UpdateNoteInputSchema.parse(patch);
    const row = this.db
      .prepare("SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL")
      .get(noteId) as NoteRow | undefined;
    if (!row) {
      throw new Error(`Note not found: ${noteId}`);
    }

    const nextBody = parsed.body ?? row.body;
    const now = this.nowIso();
    this.db
      .prepare("UPDATE notes SET body = ?, updated_at = ?, device_id = ? WHERE id = ?")
      .run(nextBody, now, this.deviceId, noteId);

    return {
      id: row.id,
      type: "note",
      bookId: row.book_id,
      highlightId: row.highlight_id,
      body: nextBody,
      createdAt: row.created_at,
      updatedAt: now,
    };
  }

  async deleteNote(noteId: string): Promise<void> {
    this.softDeleteRow("notes", noteId, "Note", this.nowIso());
  }

  async createBookmark(input: CreateBookmarkInput): Promise<Bookmark> {
    const parsed = CreateBookmarkInputSchema.parse(input);
    this.requireActiveBookRow(parsed.bookId);
    const id = `bm-${randomUUID()}`;
    const now = this.nowIso();

    this.db
      .prepare(`
        INSERT INTO bookmarks (id, book_id, anchor_json, label, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
      `)
      .run(
        id,
        parsed.bookId,
        JSON.stringify(parsed.anchor),
        parsed.label ?? null,
        now,
        now,
        this.deviceId,
      );

    return {
      id,
      type: "bookmark",
      bookId: parsed.bookId,
      anchor: parsed.anchor,
      ...(parsed.label !== undefined ? { label: parsed.label } : {}),
      createdAt: now,
    };
  }

  async updateBookmark(bookmarkId: string, patch: UpdateBookmarkInput): Promise<Bookmark> {
    const parsed = UpdateBookmarkInputSchema.parse(patch);
    const row = this.db
      .prepare("SELECT * FROM bookmarks WHERE id = ? AND deleted_at IS NULL")
      .get(bookmarkId) as BookmarkRow | undefined;
    if (!row) {
      throw new Error(`Bookmark not found: ${bookmarkId}`);
    }

    const nextLabel = parsed.label ?? row.label;
    const now = this.nowIso();
    this.db
      .prepare("UPDATE bookmarks SET label = ?, updated_at = ?, device_id = ? WHERE id = ?")
      .run(nextLabel, now, this.deviceId, bookmarkId);

    return {
      id: row.id,
      type: "bookmark",
      bookId: row.book_id,
      anchor: AnnotationAnchorSchema.parse(JSON.parse(row.anchor_json)),
      ...(nextLabel ? { label: nextLabel } : {}),
      createdAt: row.created_at,
    };
  }

  async deleteBookmark(bookmarkId: string): Promise<void> {
    this.softDeleteRow("bookmarks", bookmarkId, "Bookmark", this.nowIso());
  }

  private toPronunciationEntry(row: PronunciationEntryRow): PronunciationEntry {
    return PronunciationEntrySchema.parse({
      id: row.id,
      bookId: row.book_id,
      phrase: row.phrase,
      respelling: row.respelling,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  private activePronunciationRows(bookId: string | null): PronunciationEntryRow[] {
    if (bookId === null) {
      return this.db
        .prepare(`
          SELECT * FROM pronunciation_entries
          WHERE book_id IS NULL AND deleted_at IS NULL
          ORDER BY created_at ASC, id ASC
        `)
        .all() as PronunciationEntryRow[];
    }
    return this.db
      .prepare(`
        SELECT pe.* FROM pronunciation_entries pe
        INNER JOIN books b ON b.id = pe.book_id AND b.deleted_at IS NULL
        WHERE pe.book_id = ? AND pe.deleted_at IS NULL
        ORDER BY pe.created_at ASC, pe.id ASC
      `)
      .all(bookId) as PronunciationEntryRow[];
  }

  private requireActiveBookForPronunciation(bookId: string | null): void {
    if (bookId === null) {
      return;
    }
    const row = this.db
      .prepare("SELECT id FROM books WHERE id = ? AND deleted_at IS NULL")
      .get(bookId) as { id: string } | undefined;
    if (!row) {
      throw new Error(`Book not found: ${bookId}`);
    }
  }

  async listPronunciationEntries(bookId?: string | null): Promise<PronunciationEntry[]> {
    return this.activePronunciationRows(bookId ?? null).map((row) =>
      this.toPronunciationEntry(row),
    );
  }

  async createPronunciationEntry(
    input: CreatePronunciationEntryInput,
  ): Promise<PronunciationEntry> {
    const parsed = CreatePronunciationEntryInputSchema.parse(input);
    const bookId = parsed.bookId ?? null;
    this.requireActiveBookForPronunciation(bookId);
    const phrase = normalizePronunciationPhrase(parsed.phrase);
    const respelling = normalizePronunciationRespelling(parsed.respelling);
    const key = normalizePronunciationKey(phrase);
    const id = pronunciationEntryId(bookId, phrase);
    const now = this.nowIso();

    return this.db.transaction(() => {
      const activeRows = this.activePronunciationRows(bookId);
      if (activeRows.some((row) => normalizePronunciationKey(row.phrase) === key)) {
        throw new Error(duplicatePronunciationMessage(phrase));
      }
      const existing = this.db
        .prepare("SELECT * FROM pronunciation_entries WHERE id = ? AND book_id IS ?")
        .get(id, bookId) as PronunciationEntryRow | undefined;
      if (existing && existing.deleted_at === null) {
        throw new Error(duplicatePronunciationMessage(phrase));
      }
      if (activeRows.length >= MAX_PRONUNCIATION_ENTRIES_PER_SCOPE) {
        throw new Error(PRONUNCIATION_ERROR_COPY.limit);
      }
      if (existing) {
        this.db
          .prepare(`
            UPDATE pronunciation_entries
            SET phrase = ?, respelling = ?, created_at = ?, updated_at = ?, deleted_at = NULL,
                device_id = ?
            WHERE id = ?
          `)
          .run(phrase, respelling, now, now, this.deviceId, id);
      } else {
        this.db
          .prepare(`
            INSERT INTO pronunciation_entries (
              id, book_id, phrase, respelling, created_at, updated_at, deleted_at, device_id
            ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
          `)
          .run(id, bookId, phrase, respelling, now, now, this.deviceId);
      }
      const saved = this.db
        .prepare("SELECT * FROM pronunciation_entries WHERE id = ?")
        .get(id) as PronunciationEntryRow;
      return this.toPronunciationEntry(saved);
    })();
  }

  async updatePronunciationEntry(
    entryId: string,
    patch: UpdatePronunciationEntryInput,
  ): Promise<PronunciationEntry> {
    const parsed = UpdatePronunciationEntryInputSchema.parse(patch);
    const row = this.db
      .prepare("SELECT * FROM pronunciation_entries WHERE id = ? AND deleted_at IS NULL")
      .get(entryId) as PronunciationEntryRow | undefined;
    if (!row) {
      throw new Error(`Pronunciation entry not found: ${entryId}`);
    }
    this.requireActiveBookForPronunciation(row.book_id);
    const scopeBookId = row.book_id;
    const nextPhrase = normalizePronunciationPhrase(parsed.phrase ?? row.phrase);
    const nextRespelling = normalizePronunciationRespelling(parsed.respelling ?? row.respelling);
    const nextId = pronunciationEntryId(scopeBookId, nextPhrase);
    const now = this.nowIso();

    return this.db.transaction(() => {
      if (nextId === row.id) {
        this.db
          .prepare(`
            UPDATE pronunciation_entries
            SET phrase = ?, respelling = ?, updated_at = ?, device_id = ?
            WHERE id = ? AND deleted_at IS NULL
          `)
          .run(nextPhrase, nextRespelling, now, this.deviceId, row.id);
        return this.toPronunciationEntry(
          this.db
            .prepare("SELECT * FROM pronunciation_entries WHERE id = ?")
            .get(row.id) as PronunciationEntryRow,
        );
      }

      const nextKey = normalizePronunciationKey(nextPhrase);
      const activeRows = this.activePronunciationRows(scopeBookId);
      if (
        activeRows.some(
          (entry) => entry.id !== row.id && normalizePronunciationKey(entry.phrase) === nextKey,
        )
      ) {
        throw new Error(duplicatePronunciationMessage(nextPhrase));
      }

      this.db
        .prepare(
          "UPDATE pronunciation_entries SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL",
        )
        .run(now, now, this.deviceId, row.id);

      const target = this.db
        .prepare("SELECT * FROM pronunciation_entries WHERE id = ? AND book_id IS ?")
        .get(nextId, scopeBookId) as PronunciationEntryRow | undefined;
      if (target && target.deleted_at === null) {
        throw new Error(duplicatePronunciationMessage(nextPhrase));
      }
      if (target) {
        this.db
          .prepare(`
            UPDATE pronunciation_entries
            SET phrase = ?, respelling = ?, created_at = ?, updated_at = ?, deleted_at = NULL,
                device_id = ?
            WHERE id = ?
          `)
          .run(nextPhrase, nextRespelling, now, now, this.deviceId, nextId);
      } else {
        this.db
          .prepare(`
            INSERT INTO pronunciation_entries (
              id, book_id, phrase, respelling, created_at, updated_at, deleted_at, device_id
            ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
          `)
          .run(nextId, scopeBookId, nextPhrase, nextRespelling, now, now, this.deviceId);
      }
      return this.toPronunciationEntry(
        this.db
          .prepare("SELECT * FROM pronunciation_entries WHERE id = ?")
          .get(nextId) as PronunciationEntryRow,
      );
    })();
  }

  async deletePronunciationEntry(entryId: string): Promise<void> {
    const row = this.db
      .prepare("SELECT * FROM pronunciation_entries WHERE id = ? AND deleted_at IS NULL")
      .get(entryId) as PronunciationEntryRow | undefined;
    if (!row) {
      throw new Error(`Pronunciation entry not found: ${entryId}`);
    }
    this.requireActiveBookForPronunciation(row.book_id);
    const now = this.nowIso();
    const result = this.db
      .prepare(`
        UPDATE pronunciation_entries
        SET deleted_at = ?, updated_at = ?, device_id = ?
        WHERE id = ? AND deleted_at IS NULL
      `)
      .run(now, now, this.deviceId, entryId);
    if (result.changes === 0) {
      throw new Error(`Pronunciation entry not found: ${entryId}`);
    }
  }

  private toNarrationSettings(row: NarrationSettingsRow): NarrationSettings {
    return NarrationSettingsSchema.parse({
      id: row.id,
      bookId: row.book_id,
      providerId: row.provider_id,
      modelId: row.model_id,
      voiceId: row.voice_id,
      speed: row.speed,
      expressiveness: row.expressiveness,
    });
  }

  private getActiveNarrationSettingsRow(bookId: string): NarrationSettingsRow | undefined {
    return this.db
      .prepare(`
        SELECT ns.* FROM narration_settings ns
        INNER JOIN books b ON b.id = ns.book_id AND b.deleted_at IS NULL
        WHERE ns.book_id = ? AND ns.deleted_at IS NULL
      `)
      .get(bookId) as NarrationSettingsRow | undefined;
  }

  async getNarrationSettings(bookId: string): Promise<NarrationSettings | null> {
    const row = this.getActiveNarrationSettingsRow(bookId);
    return row ? this.toNarrationSettings(row) : null;
  }

  async updateNarrationSettings(
    bookId: string,
    patch: UpdateNarrationSettingsInput,
  ): Promise<NarrationSettings | null> {
    const parsedPatch = UpdateNarrationSettingsInputSchema.parse(patch);
    this.requireActiveBookRow(bookId);
    const existingRow = this.db
      .prepare("SELECT * FROM narration_settings WHERE id = ?")
      .get(bookId) as NarrationSettingsRow | undefined;
    const currentActive = existingRow && existingRow.deleted_at === null ? existingRow : undefined;

    const next = NarrationSettingsSchema.parse({
      id: bookId,
      bookId,
      providerId:
        parsedPatch.providerId !== undefined
          ? parsedPatch.providerId
          : (currentActive?.provider_id ?? null),
      modelId:
        parsedPatch.modelId !== undefined ? parsedPatch.modelId : (currentActive?.model_id ?? null),
      voiceId:
        parsedPatch.voiceId !== undefined ? parsedPatch.voiceId : (currentActive?.voice_id ?? null),
      speed: parsedPatch.speed !== undefined ? parsedPatch.speed : (currentActive?.speed ?? null),
      expressiveness:
        parsedPatch.expressiveness !== undefined
          ? parsedPatch.expressiveness
          : (currentActive?.expressiveness ?? null),
    });
    const now = this.nowIso();

    if (!hasNarrationOverrides(next)) {
      if (currentActive) {
        this.db
          .prepare(`
            UPDATE narration_settings
            SET provider_id = NULL, model_id = NULL, voice_id = NULL, speed = NULL,
                expressiveness = NULL, deleted_at = ?, updated_at = ?, device_id = ?
            WHERE id = ? AND deleted_at IS NULL
          `)
          .run(now, now, this.deviceId, bookId);
      }
      return null;
    }

    if (existingRow) {
      this.db
        .prepare(`
          UPDATE narration_settings
          SET book_id = ?, provider_id = ?, model_id = ?, voice_id = ?, speed = ?,
              expressiveness = ?, updated_at = ?, deleted_at = NULL, device_id = ?
          WHERE id = ?
        `)
        .run(
          bookId,
          next.providerId,
          next.modelId,
          next.voiceId,
          next.speed,
          next.expressiveness,
          now,
          this.deviceId,
          bookId,
        );
    } else {
      this.db
        .prepare(`
          INSERT INTO narration_settings (
            id, book_id, provider_id, model_id, voice_id, speed, expressiveness,
            created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
        `)
        .run(
          bookId,
          bookId,
          next.providerId,
          next.modelId,
          next.voiceId,
          next.speed,
          next.expressiveness,
          now,
          now,
          this.deviceId,
        );
    }
    return next;
  }

  async clearNarrationSetting(
    bookId: string,
    field: NarrationSettingsField,
  ): Promise<NarrationSettings | null> {
    const parsedField = NarrationSettingsFieldSchema.parse(field);
    switch (parsedField) {
      case "engine":
        return this.updateNarrationSettings(bookId, { providerId: null, modelId: null });
      case "voice":
        return this.updateNarrationSettings(bookId, { voiceId: null });
      case "speed":
        return this.updateNarrationSettings(bookId, { speed: null });
      case "expressiveness":
        return this.updateNarrationSettings(bookId, { expressiveness: null });
    }
  }

  async resetNarrationSettings(bookId: string): Promise<void> {
    this.requireActiveBookRow(bookId);
    const now = this.nowIso();
    this.db
      .prepare(`
        UPDATE narration_settings
        SET provider_id = NULL, model_id = NULL, voice_id = NULL, speed = NULL,
            expressiveness = NULL, deleted_at = ?, updated_at = ?, device_id = ?
        WHERE book_id = ? AND deleted_at IS NULL
      `)
      .run(now, now, this.deviceId, bookId);
  }

  private toSpokenPlace(row: SpokenPlaceRow): SpokenPlace {
    return SpokenPlaceSchema.parse({
      id: row.id,
      bookId: row.book_id,
      cfi: row.cfi,
      quote: row.quote,
      sectionIndex: row.section_index,
    });
  }

  private getActiveSpokenPlaceRow(bookId: string): SpokenPlaceRow | undefined {
    return this.db
      .prepare(`
        SELECT sp.* FROM spoken_places sp
        INNER JOIN books b ON b.id = sp.book_id AND b.deleted_at IS NULL
        WHERE sp.book_id = ? AND sp.deleted_at IS NULL
      `)
      .get(bookId) as SpokenPlaceRow | undefined;
  }

  async getSpokenPlace(bookId: string): Promise<SpokenPlace | null> {
    const row = this.getActiveSpokenPlaceRow(bookId);
    return row ? this.toSpokenPlace(row) : null;
  }

  async saveSpokenPlace(bookId: string, input: SaveSpokenPlaceInput): Promise<SpokenPlace> {
    const parsed = SaveSpokenPlaceInputSchema.parse(input);
    this.requireActiveBookRow(bookId);
    const existingRow = this.db.prepare("SELECT * FROM spoken_places WHERE id = ?").get(bookId) as
      | SpokenPlaceRow
      | undefined;
    const now = this.nowIso();
    if (existingRow) {
      this.db
        .prepare(`
          UPDATE spoken_places
          SET book_id = ?, cfi = ?, quote = ?, section_index = ?, updated_at = ?,
              deleted_at = NULL, device_id = ?
          WHERE id = ?
        `)
        .run(bookId, parsed.cfi, parsed.quote, parsed.sectionIndex, now, this.deviceId, bookId);
    } else {
      this.db
        .prepare(`
          INSERT INTO spoken_places (
            id, book_id, cfi, quote, section_index, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
        `)
        .run(
          bookId,
          bookId,
          parsed.cfi,
          parsed.quote,
          parsed.sectionIndex,
          now,
          now,
          this.deviceId,
        );
    }
    return SpokenPlaceSchema.parse({
      id: bookId,
      bookId,
      cfi: parsed.cfi,
      quote: parsed.quote,
      sectionIndex: parsed.sectionIndex,
    });
  }

  async clearSpokenPlace(bookId: string): Promise<void> {
    this.requireActiveBookRow(bookId);
    const now = this.nowIso();
    this.db
      .prepare(`
        UPDATE spoken_places
        SET deleted_at = ?, updated_at = ?, device_id = ?
        WHERE book_id = ? AND deleted_at IS NULL
      `)
      .run(now, now, this.deviceId, bookId);
  }

  async importEpub(filePath?: string): Promise<ImportEpubResult> {
    let targetPath = filePath;
    if (targetPath === undefined) {
      const picked = this.pickEpubFiles ? await this.pickEpubFiles() : null;
      targetPath = picked?.[0];
    }
    if (!targetPath) {
      return ImportEpubResultSchema.parse({
        status: "cancelled",
        message: "EPUB import cancelled.",
      });
    }
    return this.importEpubFile(targetPath);
  }

  async importEpubs(filePaths?: string[]): Promise<ImportEpubBatchResult> {
    const selected = filePaths ?? (this.pickEpubFiles ? await this.pickEpubFiles() : null);
    if (!selected || selected.length === 0) {
      return ImportEpubBatchResultSchema.parse({
        status: "cancelled",
        message: "EPUB import cancelled.",
      });
    }

    const results: ImportEpubResult[] = [];
    for (const filePath of selected) {
      try {
        results.push(await this.importEpubFile(filePath));
      } catch (err) {
        results.push(
          ImportEpubResultSchema.parse({
            status: "error",
            filePath,
            message: err instanceof Error ? err.message : "Unable to import EPUB file.",
          }),
        );
      }
    }
    return ImportEpubBatchResultSchema.parse({
      status: "completed",
      results,
      message: `Processed ${results.length} ${results.length === 1 ? "file" : "files"}.`,
    });
  }

  private async importEpubFile(targetPath: string): Promise<ImportEpubResult> {
    let parsed: Awaited<ReturnType<typeof parseEpubFile>>;
    let epubSha256: string;
    let directoryArchive: ParsedEpubDirectory | null = null;
    try {
      if (isDirectoryPath(targetPath)) {
        directoryArchive = await parseEpubDirectory(targetPath);
        parsed = directoryArchive.parsed;
        epubSha256 = await hashFileSha256(directoryArchive.archivePath);
      } else {
        parsed = await parseEpubFile(targetPath);
        epubSha256 = await hashFileSha256(targetPath);
      }
    } catch (err) {
      directoryArchive?.cleanup();
      return ImportEpubResultSchema.parse({
        status: "error",
        filePath: targetPath,
        message: err instanceof Error ? err.message : "Unable to parse EPUB file.",
      });
    }

    try {
      return await this.importPreparedEpub(
        targetPath,
        parsed,
        epubSha256,
        directoryArchive?.archivePath ?? targetPath,
      );
    } finally {
      directoryArchive?.cleanup();
    }
  }

  private async importPreparedEpub(
    targetPath: string,
    parsed: Awaited<ReturnType<typeof parseEpubFile>>,
    epubSha256: string,
    sourceArchivePath: string,
  ): Promise<ImportEpubResult> {
    const existing = this.db
      .prepare("SELECT * FROM books WHERE epub_sha256 = ? ORDER BY added_at DESC LIMIT 1")
      .get(epubSha256) as BookRow | undefined;

    if (existing && existing.deleted_at === null) {
      const book = this.toBook(existing);
      return ImportEpubResultSchema.parse({
        status: "duplicate",
        book,
        filePath: targetPath,
        message: `"${book.title}" is already in your Library.`,
      });
    }

    let epubBlob: ReturnType<BookBlobStore["putEpubFromFile"]>;
    let coverBlob: ReturnType<BookBlobStore["putCover"]> | null;
    try {
      epubBlob = this.blobStore.putEpubFromFile(sourceArchivePath, epubSha256);
      coverBlob = parsed.cover
        ? this.blobStore.putCover(parsed.cover.bytes, parsed.cover.ext)
        : null;
    } catch (err) {
      return ImportEpubResultSchema.parse({
        status: "error",
        filePath: targetPath,
        message: err instanceof Error ? err.message : "Unable to store EPUB file.",
      });
    }
    const now = this.nowIso();

    if (existing && existing.deleted_at !== null) {
      const existingTone = BookCoverToneSchema.safeParse(existing.cover_tone);
      const coverTone = existingTone.success ? existingTone.data : this.pickNextCoverTone();
      this.db
        .prepare(`
          UPDATE books
          SET deleted_at = NULL, title = ?, author = ?, category = ?, cover_tone = ?,
              epub_sha256 = ?, cover_sha256 = ?, cover_ext = ?, updated_at = ?, device_id = ?
          WHERE id = ?
        `)
        .run(
          parsed.title,
          parsed.author,
          parsed.category,
          coverTone,
          epubBlob.sha256,
          coverBlob?.sha256 ?? null,
          coverBlob?.ext ?? null,
          now,
          this.deviceId,
          existing.id,
        );
      const restored = this.requireActiveBookRow(existing.id);
      this.supersedePendingBookRemovalIfBooksRestored([existing.id]);
      return ImportEpubResultSchema.parse({
        status: "restored",
        book: this.toBook(restored),
        filePath: targetPath,
        message: `Restored "${parsed.title}" to your Library.`,
      });
    }

    const id = `book-${randomUUID()}`;
    const coverTone = this.pickNextCoverTone();
    const chapters: Chapter[] = [
      {
        id: "ch-1",
        title: parsed.title,
        order: 0,
        startPage: 1,
        endPage: 1,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: ["Open in Reading Room to read this EPUB."],
          },
        ],
      },
    ];
    this.db
      .prepare(`
        INSERT INTO books (
          id, title, author, category, cover_tone, epub_sha256, cover_sha256, cover_ext,
          total_pages, current_page, progress_percent, current_chapter_id, current_cfi,
          resume_quote, chapters_json, added_at, last_opened_at, updated_at, deleted_at, device_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
      `)
      .run(
        id,
        parsed.title,
        parsed.author,
        parsed.category,
        coverTone,
        epubBlob.sha256,
        coverBlob?.sha256 ?? null,
        coverBlob?.ext ?? null,
        1,
        1,
        0,
        "ch-1",
        null,
        null,
        JSON.stringify(chapters),
        now,
        null,
        now,
        this.deviceId,
      );

    const inserted = this.requireActiveBookRow(id);
    return ImportEpubResultSchema.parse({
      status: "imported",
      book: this.toBook(inserted),
      filePath: targetPath,
      message: `Imported "${parsed.title}".`,
    });
  }

  private pickNextCoverTone() {
    const rows = this.db
      .prepare("SELECT cover_tone FROM books WHERE deleted_at IS NULL ORDER BY added_at ASC")
      .all() as Array<{ cover_tone: string }>;
    const existingBooks = rows.map((row) => ({
      coverTone: BookCoverToneSchema.catch("sage").parse(row.cover_tone),
    }));
    return nextCoverTone(existingBooks);
  }

  async lookupDefinition(term: string): Promise<DefinitionLookupResult> {
    const normalized = normalizeDefinitionTerm(term);
    return DefinitionLookupResultSchema.parse(await this.dictionary.lookup(normalized));
  }
}
