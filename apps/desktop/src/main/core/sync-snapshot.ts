import {
  SYNC_ENTITY_NAMES,
  SYNC_SNAPSHOT_FORMAT_VERSION,
  type SyncBookCollectionRecord,
  SyncBookCollectionRecordSchema,
  type SyncBookRecord,
  SyncBookRecordSchema,
  type SyncBookmarkRecord,
  SyncBookmarkRecordSchema,
  type SyncCollectionRecord,
  SyncCollectionRecordSchema,
  SyncCollectionRecordV1Schema,
  SyncCollectionRecordV4Schema,
  type SyncCustomVoiceRecord,
  SyncCustomVoiceRecordSchema,
  SyncDeviceIdSchema,
  type SyncEntityName,
  type SyncHighlightPaletteRecord,
  SyncHighlightPaletteRecordSchema,
  type SyncHighlightRecord,
  SyncHighlightRecordSchema,
  type SyncNarrationSettingsRecord,
  SyncNarrationSettingsRecordSchema,
  type SyncNoteRecord,
  SyncNoteRecordSchema,
  type SyncPronunciationEntryRecord,
  SyncPronunciationEntryRecordSchema,
  type SyncRecords,
  type SyncSnapshot,
  type SyncSnapshotRecords,
  type SyncSnapshotRecordsV1,
  SyncSnapshotRecordsV1Schema,
  type SyncSnapshotRecordsV2,
  SyncSnapshotRecordsV2Schema,
  type SyncSnapshotRecordsV3,
  SyncSnapshotRecordsV3Schema,
  SyncSnapshotRecordsV4Schema,
  SyncSnapshotRecordsV5Schema,
  SyncSnapshotRecordsV6Schema,
  type SyncSnapshotV6,
  SyncSnapshotV6Schema,
  type SyncSpokenPlaceRecord,
  SyncSpokenPlaceRecordSchema,
  SyncTimestampSchema,
} from "@tranquility/shared";
import { z } from "zod";
import { mergeSyncRecords } from "./sync-merge.js";
import type { SyncStoragePort } from "./sync-storage-port.js";

export interface SyncSnapshotLimits {
  readonly maxFileBytes: number;
  readonly maxRecordsPerEntity: number;
  readonly maxTotalRecords: number;
  readonly maxFiles: number;
  readonly maxMergedRecords: number;
}

export const DEFAULT_SYNC_SNAPSHOT_LIMITS: SyncSnapshotLimits = Object.freeze({
  maxFileBytes: 64 * 1024 * 1024,
  maxRecordsPerEntity: 100_000,
  maxTotalRecords: 250_000,
  maxFiles: 1024,
  maxMergedRecords: 500_000,
});

const SNAPSHOT_ENTITY_NAMES_V1 = [
  "books",
  "collections",
  "bookCollections",
  "highlights",
  "notes",
  "bookmarks",
] as const;

const SyncSnapshotV1EnvelopeSchema = z
  .object({
    formatVersion: z.literal(1),
    writerDeviceId: SyncDeviceIdSchema,
    appVersion: z.string().min(1),
    exportedAt: SyncTimestampSchema,
    records: z
      .object({
        books: z.array(z.unknown()),
        collections: z.array(z.unknown()),
        bookCollections: z.array(z.unknown()),
        highlights: z.array(z.unknown()),
        notes: z.array(z.unknown()),
        bookmarks: z.array(z.unknown()),
      })
      .strict(),
  })
  .strict();

function createSnapshotV2PlusEnvelopeSchema<const Version extends 2 | 3>(version: Version) {
  return z
    .object({
      formatVersion: z.literal(version),
      writerDeviceId: SyncDeviceIdSchema,
      appVersion: z.string().min(1),
      exportedAt: SyncTimestampSchema,
      records: z
        .object({
          books: z.array(z.unknown()),
          collections: z.array(z.unknown()),
          bookCollections: z.array(z.unknown()),
          highlights: z.array(z.unknown()),
          notes: z.array(z.unknown()),
          bookmarks: z.array(z.unknown()),
          narrationSettings: z.array(z.unknown()).optional(),
          pronunciationEntries: z.array(z.unknown()).optional(),
          spokenPlaces: z.array(z.unknown()).optional(),
        })
        .strict(),
    })
    .strict();
}

const SyncSnapshotV2EnvelopeSchema = createSnapshotV2PlusEnvelopeSchema(2);
const SyncSnapshotV3EnvelopeSchema = createSnapshotV2PlusEnvelopeSchema(3);
function createSnapshotV4PlusEnvelopeSchema<const Version extends 4 | 5>(version: Version) {
  return z
    .object({
      formatVersion: z.literal(version),
      writerDeviceId: SyncDeviceIdSchema,
      appVersion: z.string().min(1),
      exportedAt: SyncTimestampSchema,
      records: z
        .object({
          books: z.array(z.unknown()),
          collections: z.array(z.unknown()),
          bookCollections: z.array(z.unknown()),
          highlights: z.array(z.unknown()),
          notes: z.array(z.unknown()),
          bookmarks: z.array(z.unknown()),
          highlightPalette: z.array(z.unknown()),
          narrationSettings: z.array(z.unknown()).optional(),
          pronunciationEntries: z.array(z.unknown()).optional(),
          spokenPlaces: z.array(z.unknown()).optional(),
        })
        .strict(),
    })
    .strict();
}

const SyncSnapshotV4EnvelopeSchema = createSnapshotV4PlusEnvelopeSchema(4);
const SyncSnapshotV5EnvelopeSchema = createSnapshotV4PlusEnvelopeSchema(5);
const SyncSnapshotV6EnvelopeSchema = z
  .object({
    formatVersion: z.literal(6),
    writerDeviceId: SyncDeviceIdSchema,
    appVersion: z.string().min(1),
    exportedAt: SyncTimestampSchema,
    records: z
      .object({
        books: z.array(z.unknown()),
        collections: z.array(z.unknown()),
        bookCollections: z.array(z.unknown()),
        highlights: z.array(z.unknown()),
        notes: z.array(z.unknown()),
        bookmarks: z.array(z.unknown()),
        highlightPalette: z.array(z.unknown()),
        narrationSettings: z.array(z.unknown()).optional(),
        pronunciationEntries: z.array(z.unknown()).optional(),
        spokenPlaces: z.array(z.unknown()).optional(),
        voices: z.array(z.unknown()),
      })
      .strict(),
  })
  .strict();

export interface SyncSnapshotWriteInput {
  readonly writerDeviceId: string;
  readonly appVersion: string;
  readonly exportedAt: string;
  readonly records:
    | SyncRecords
    | SyncSnapshotRecords
    | SyncSnapshotRecordsV3
    | SyncSnapshotRecordsV2
    | SyncSnapshotRecordsV1;
}

export type SyncSnapshotInvalidReason =
  | "too-large"
  | "invalid-json"
  | "invalid-format-version"
  | "invalid-schema"
  | "writer-mismatch"
  | "record-cap";

export type SyncSnapshotParseResult =
  | {
      readonly status: "valid";
      readonly snapshot: SyncSnapshot;
      readonly skippedRecordCount: number;
      readonly skippedRecordsByEntity: Partial<Record<SyncEntityName, number>>;
    }
  | { readonly status: "newer-format"; readonly formatVersion: number }
  | { readonly status: "invalid"; readonly reason: SyncSnapshotInvalidReason };

export interface SyncSnapshotParseOptions {
  readonly expectedWriterDeviceId?: string;
  readonly limits?: Partial<SyncSnapshotLimits>;
}

export interface SyncSnapshotFile {
  readonly fileName: string;
  readonly content: string;
}

export interface SyncSnapshotDiagnostics {
  readonly ignoredFileCount: number;
  readonly invalidFileCount: number;
  readonly validFileCount: number;
  readonly skippedRecordCount: number;
  readonly skippedRecordsByEntity: Partial<Record<SyncEntityName, number>>;
}

export type SyncSnapshotScanLimitReason = "file-count" | "record-count";

export type SyncSnapshotsScanResult =
  | {
      readonly status: "ready";
      readonly records: SyncRecords;
      readonly diagnostics: SyncSnapshotDiagnostics;
    }
  | {
      readonly status: "newer-format";
      readonly formatVersion: number;
      readonly diagnostics: SyncSnapshotDiagnostics;
    }
  | {
      readonly status: "limit-exceeded";
      readonly reason: SyncSnapshotScanLimitReason;
      readonly diagnostics: SyncSnapshotDiagnostics;
    };

export interface SyncSnapshotScanOptions {
  readonly limits?: Partial<SyncSnapshotLimits>;
}

export interface ApplyRemoteSyncSnapshotsOptions extends SyncSnapshotScanOptions {
  readonly onCommitted?: () => void;
}

export type ApplyRemoteSyncSnapshotsResult =
  | { readonly status: "unchanged"; readonly diagnostics: SyncSnapshotDiagnostics }
  | {
      readonly status: "blocked-newer-format";
      readonly formatVersion: number;
      readonly diagnostics: SyncSnapshotDiagnostics;
    }
  | {
      readonly status: "blocked-limit-exceeded";
      readonly reason: SyncSnapshotScanLimitReason;
      readonly diagnostics: SyncSnapshotDiagnostics;
    }
  | { readonly status: "merged"; readonly diagnostics: SyncSnapshotDiagnostics };

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function resolveLimits(limits?: Partial<SyncSnapshotLimits>): SyncSnapshotLimits {
  return {
    maxFileBytes: limits?.maxFileBytes ?? DEFAULT_SYNC_SNAPSHOT_LIMITS.maxFileBytes,
    maxRecordsPerEntity:
      limits?.maxRecordsPerEntity ?? DEFAULT_SYNC_SNAPSHOT_LIMITS.maxRecordsPerEntity,
    maxTotalRecords: limits?.maxTotalRecords ?? DEFAULT_SYNC_SNAPSHOT_LIMITS.maxTotalRecords,
    maxFiles: limits?.maxFiles ?? DEFAULT_SYNC_SNAPSHOT_LIMITS.maxFiles,
    maxMergedRecords: limits?.maxMergedRecords ?? DEFAULT_SYNC_SNAPSHOT_LIMITS.maxMergedRecords,
  };
}

function sortRecordsById<T extends { readonly id: string }>(records: readonly T[]): T[] {
  return [...records].sort((a, b) => compareCodePoints(a.id, b.id));
}

export function createSyncSnapshot(input: SyncSnapshotWriteInput): SyncSnapshotV6 {
  const records = input.records;
  const parsed = SyncSnapshotV6Schema.parse({
    formatVersion: SYNC_SNAPSHOT_FORMAT_VERSION,
    writerDeviceId: input.writerDeviceId,
    appVersion: input.appVersion,
    exportedAt: input.exportedAt,
    records: {
      books: records.books,
      collections: records.collections,
      bookCollections: records.bookCollections,
      highlights: records.highlights,
      notes: records.notes,
      bookmarks: records.bookmarks,
      highlightPalette: "highlightPalette" in records ? records.highlightPalette : [],
      narrationSettings: "narrationSettings" in records ? records.narrationSettings : [],
      pronunciationEntries: "pronunciationEntries" in records ? records.pronunciationEntries : [],
      spokenPlaces: "spokenPlaces" in records ? records.spokenPlaces : [],
      voices: "voices" in records ? records.voices : [],
    },
  });
  return {
    formatVersion: parsed.formatVersion,
    writerDeviceId: parsed.writerDeviceId,
    appVersion: parsed.appVersion,
    exportedAt: parsed.exportedAt,
    records: {
      books: sortRecordsById(parsed.records.books),
      collections: sortRecordsById(parsed.records.collections),
      bookCollections: sortRecordsById(parsed.records.bookCollections),
      highlights: sortRecordsById(parsed.records.highlights),
      notes: sortRecordsById(parsed.records.notes),
      bookmarks: sortRecordsById(parsed.records.bookmarks),
      highlightPalette: sortRecordsById(parsed.records.highlightPalette),
      narrationSettings: sortRecordsById(parsed.records.narrationSettings),
      pronunciationEntries: sortRecordsById(parsed.records.pronunciationEntries),
      spokenPlaces: sortRecordsById(parsed.records.spokenPlaces),
      voices: sortRecordsById(parsed.records.voices),
    },
  };
}

/**
 * Serializes a validated, deterministic full device snapshot. Own-device file
 * writes are intentionally left to the sync transport; this only produces the
 * validated JSON payload.
 */
export function serializeSyncSnapshot(input: SyncSnapshotWriteInput): string {
  return JSON.stringify(createSyncSnapshot(input));
}

export function deviceSnapshotFileName(deviceId: string): string {
  return `${SyncDeviceIdSchema.parse(deviceId)}.json`;
}

export function parseDeviceSnapshotFileName(fileName: string): string | null {
  if (!fileName.endsWith(".json")) {
    return null;
  }
  const parsed = SyncDeviceIdSchema.safeParse(fileName.slice(0, -".json".length));
  return parsed.success ? parsed.data : null;
}

interface RecordSchema<T> {
  safeParse(data: unknown): { success: true; data: T } | { success: false; error: unknown };
}

function parseEntityRecords<T>(
  rawRecords: readonly unknown[],
  schema: RecordSchema<T>,
): { records: T[]; skipped: number } {
  const records: T[] = [];
  let skipped = 0;
  for (const rawRecord of rawRecords) {
    const parsed = schema.safeParse(rawRecord);
    if (parsed.success) {
      records.push(parsed.data);
    } else {
      skipped += 1;
    }
  }
  return { records, skipped };
}

function exceedsRecordCaps(
  entityRecordCounts: ReadonlyArray<{ readonly entity: string; readonly count: number }>,
  limits: SyncSnapshotLimits,
): boolean {
  let total = 0;
  for (const { count } of entityRecordCounts) {
    if (count > limits.maxRecordsPerEntity) {
      return true;
    }
    total += count;
    if (total > limits.maxTotalRecords) {
      return true;
    }
  }
  return false;
}

function collectSkippedByEntity(entries: ReadonlyArray<readonly [SyncEntityName, number]>): {
  skippedRecordsByEntity: Partial<Record<SyncEntityName, number>>;
  skippedRecordCount: number;
} {
  const skippedRecordsByEntity: Partial<Record<SyncEntityName, number>> = {};
  for (const [entity, skipped] of entries) {
    if (skipped > 0) {
      skippedRecordsByEntity[entity] = skipped;
    }
  }
  const skippedRecordCount = Object.values(skippedRecordsByEntity).reduce(
    (total, count) => total + (count ?? 0),
    0,
  );
  return { skippedRecordsByEntity, skippedRecordCount };
}

export function parseSyncSnapshotText(
  text: string,
  options: SyncSnapshotParseOptions = {},
): SyncSnapshotParseResult {
  const limits = resolveLimits(options.limits);
  if (Buffer.byteLength(text, "utf8") > limits.maxFileBytes) {
    return { status: "invalid", reason: "too-large" };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { status: "invalid", reason: "invalid-json" };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { status: "invalid", reason: "invalid-schema" };
  }

  const formatVersion = (raw as Record<string, unknown>).formatVersion;
  if (
    typeof formatVersion === "number" &&
    Number.isInteger(formatVersion) &&
    formatVersion > SYNC_SNAPSHOT_FORMAT_VERSION
  ) {
    return { status: "newer-format", formatVersion };
  }
  if (
    formatVersion !== 1 &&
    formatVersion !== 2 &&
    formatVersion !== 3 &&
    formatVersion !== 4 &&
    formatVersion !== 5 &&
    formatVersion !== 6
  ) {
    return { status: "invalid", reason: "invalid-format-version" };
  }

  if (formatVersion === 1) {
    const envelopeResult = SyncSnapshotV1EnvelopeSchema.safeParse(raw);
    if (!envelopeResult.success) {
      return { status: "invalid", reason: "invalid-schema" };
    }
    const envelope = envelopeResult.data;
    if (
      options.expectedWriterDeviceId !== undefined &&
      envelope.writerDeviceId !== options.expectedWriterDeviceId
    ) {
      return { status: "invalid", reason: "writer-mismatch" };
    }
    if (
      exceedsRecordCaps(
        SNAPSHOT_ENTITY_NAMES_V1.map((entity) => ({
          entity,
          count: envelope.records[entity].length,
        })),
        limits,
      )
    ) {
      return { status: "invalid", reason: "record-cap" };
    }
    const books = parseEntityRecords<SyncBookRecord>(envelope.records.books, SyncBookRecordSchema);
    const collections = parseEntityRecords<SyncCollectionRecord>(
      envelope.records.collections,
      SyncCollectionRecordV1Schema,
    );
    const bookCollections = parseEntityRecords<SyncBookCollectionRecord>(
      envelope.records.bookCollections,
      SyncBookCollectionRecordSchema,
    );
    const highlights = parseEntityRecords<SyncHighlightRecord>(
      envelope.records.highlights,
      SyncHighlightRecordSchema,
    );
    const notes = parseEntityRecords<SyncNoteRecord>(envelope.records.notes, SyncNoteRecordSchema);
    const bookmarks = parseEntityRecords<SyncBookmarkRecord>(
      envelope.records.bookmarks,
      SyncBookmarkRecordSchema,
    );
    const { skippedRecordCount, skippedRecordsByEntity } = collectSkippedByEntity([
      ["books", books.skipped],
      ["collections", collections.skipped],
      ["bookCollections", bookCollections.skipped],
      ["highlights", highlights.skipped],
      ["notes", notes.skipped],
      ["bookmarks", bookmarks.skipped],
    ]);
    const records = SyncSnapshotRecordsV1Schema.parse({
      books: books.records,
      collections: collections.records,
      bookCollections: bookCollections.records,
      highlights: highlights.records,
      notes: notes.records,
      bookmarks: bookmarks.records,
    });
    return {
      status: "valid",
      snapshot: {
        formatVersion: 1,
        writerDeviceId: envelope.writerDeviceId,
        appVersion: envelope.appVersion,
        exportedAt: envelope.exportedAt,
        records,
      },
      skippedRecordCount,
      skippedRecordsByEntity,
    };
  }

  if (formatVersion === 2) {
    const envelopeResult = SyncSnapshotV2EnvelopeSchema.safeParse(raw);
    if (!envelopeResult.success) {
      return { status: "invalid", reason: "invalid-schema" };
    }
    const envelope = envelopeResult.data;
    if (
      options.expectedWriterDeviceId !== undefined &&
      envelope.writerDeviceId !== options.expectedWriterDeviceId
    ) {
      return { status: "invalid", reason: "writer-mismatch" };
    }
    const parsedRecords = parseV2PlusSnapshotRecords(
      envelope.records,
      SyncCollectionRecordV1Schema,
      limits,
    );
    if (parsedRecords.status === "invalid") {
      return parsedRecords;
    }
    const recordsResult = SyncSnapshotRecordsV2Schema.safeParse(parsedRecords.records);
    if (!recordsResult.success) {
      return { status: "invalid", reason: "record-cap" };
    }
    return {
      status: "valid",
      snapshot: {
        formatVersion: 2,
        writerDeviceId: envelope.writerDeviceId,
        appVersion: envelope.appVersion,
        exportedAt: envelope.exportedAt,
        records: recordsResult.data,
      },
      skippedRecordCount: parsedRecords.skippedRecordCount,
      skippedRecordsByEntity: parsedRecords.skippedRecordsByEntity,
    };
  }

  if (formatVersion === 3) {
    const envelopeResult = SyncSnapshotV3EnvelopeSchema.safeParse(raw);
    if (!envelopeResult.success) {
      return { status: "invalid", reason: "invalid-schema" };
    }
    const envelope = envelopeResult.data;
    if (
      options.expectedWriterDeviceId !== undefined &&
      envelope.writerDeviceId !== options.expectedWriterDeviceId
    ) {
      return { status: "invalid", reason: "writer-mismatch" };
    }
    const parsedRecords = parseV2PlusSnapshotRecords(
      envelope.records,
      SyncCollectionRecordV4Schema,
      limits,
    );
    if (parsedRecords.status === "invalid") {
      return parsedRecords;
    }
    const recordsResult = SyncSnapshotRecordsV3Schema.safeParse(parsedRecords.records);
    if (!recordsResult.success) {
      return { status: "invalid", reason: "record-cap" };
    }
    return {
      status: "valid",
      snapshot: {
        formatVersion: 3,
        writerDeviceId: envelope.writerDeviceId,
        appVersion: envelope.appVersion,
        exportedAt: envelope.exportedAt,
        records: recordsResult.data,
      },
      skippedRecordCount: parsedRecords.skippedRecordCount,
      skippedRecordsByEntity: parsedRecords.skippedRecordsByEntity,
    };
  }

  const envelopeSchema =
    formatVersion === 4
      ? SyncSnapshotV4EnvelopeSchema
      : formatVersion === 5
        ? SyncSnapshotV5EnvelopeSchema
        : SyncSnapshotV6EnvelopeSchema;
  const envelopeResult = envelopeSchema.safeParse(raw);
  if (!envelopeResult.success) {
    return { status: "invalid", reason: "invalid-schema" };
  }
  const envelope = envelopeResult.data;
  if (
    options.expectedWriterDeviceId !== undefined &&
    envelope.writerDeviceId !== options.expectedWriterDeviceId
  ) {
    return { status: "invalid", reason: "writer-mismatch" };
  }
  const collectionSchema: RecordSchema<SyncCollectionRecord> =
    formatVersion === 4 ? SyncCollectionRecordV4Schema : SyncCollectionRecordSchema;
  const rawVoices =
    formatVersion === 6 && "voices" in envelope.records ? envelope.records.voices : undefined;
  const parsedRecords = parseV2PlusSnapshotRecords(
    envelope.records,
    collectionSchema,
    limits,
    envelope.records.highlightPalette,
    rawVoices,
  );
  if (parsedRecords.status === "invalid") {
    return parsedRecords;
  }
  if (formatVersion === 4) {
    const recordsResult = SyncSnapshotRecordsV4Schema.safeParse(parsedRecords.records);
    if (!recordsResult.success) {
      return { status: "invalid", reason: "record-cap" };
    }
    return {
      status: "valid",
      snapshot: {
        formatVersion: 4,
        writerDeviceId: envelope.writerDeviceId,
        appVersion: envelope.appVersion,
        exportedAt: envelope.exportedAt,
        records: recordsResult.data,
      },
      skippedRecordCount: parsedRecords.skippedRecordCount,
      skippedRecordsByEntity: parsedRecords.skippedRecordsByEntity,
    };
  }
  if (formatVersion === 5) {
    const recordsResult = SyncSnapshotRecordsV5Schema.safeParse(parsedRecords.records);
    if (!recordsResult.success) {
      return { status: "invalid", reason: "record-cap" };
    }
    return {
      status: "valid",
      snapshot: {
        formatVersion: 5,
        writerDeviceId: envelope.writerDeviceId,
        appVersion: envelope.appVersion,
        exportedAt: envelope.exportedAt,
        records: recordsResult.data,
      },
      skippedRecordCount: parsedRecords.skippedRecordCount,
      skippedRecordsByEntity: parsedRecords.skippedRecordsByEntity,
    };
  }
  const recordsResult = SyncSnapshotRecordsV6Schema.safeParse(parsedRecords.records);
  if (!recordsResult.success) {
    return { status: "invalid", reason: "record-cap" };
  }
  return {
    status: "valid",
    snapshot: {
      formatVersion: 6,
      writerDeviceId: envelope.writerDeviceId,
      appVersion: envelope.appVersion,
      exportedAt: envelope.exportedAt,
      records: recordsResult.data,
    },
    skippedRecordCount: parsedRecords.skippedRecordCount,
    skippedRecordsByEntity: parsedRecords.skippedRecordsByEntity,
  };
}

function parseV2PlusSnapshotRecords(
  envelopeRecords: {
    readonly books: readonly unknown[];
    readonly collections: readonly unknown[];
    readonly bookCollections: readonly unknown[];
    readonly highlights: readonly unknown[];
    readonly notes: readonly unknown[];
    readonly bookmarks: readonly unknown[];
    readonly narrationSettings?: readonly unknown[];
    readonly pronunciationEntries?: readonly unknown[];
    readonly spokenPlaces?: readonly unknown[];
    readonly voices?: readonly unknown[];
  },
  collectionSchema: RecordSchema<SyncCollectionRecord>,
  limits: SyncSnapshotLimits,
  rawHighlightPalette?: readonly unknown[],
  rawVoices?: readonly unknown[],
):
  | { readonly status: "invalid"; readonly reason: "record-cap" }
  | {
      readonly status: "valid";
      readonly records: SyncSnapshotRecordsV3 & {
        readonly highlightPalette?: SyncHighlightPaletteRecord[];
        readonly voices?: SyncCustomVoiceRecord[];
      };
      readonly skippedRecordCount: number;
      readonly skippedRecordsByEntity: Partial<Record<SyncEntityName, number>>;
    } {
  const rawNarrationSettings = envelopeRecords.narrationSettings ?? [];
  const rawPronunciationEntries = envelopeRecords.pronunciationEntries ?? [];
  const rawSpokenPlaces = envelopeRecords.spokenPlaces ?? [];
  if (
    exceedsRecordCaps(
      [
        ...SNAPSHOT_ENTITY_NAMES_V1.map((entity) => ({
          entity,
          count: envelopeRecords[entity].length,
        })),
        ...(rawHighlightPalette === undefined
          ? []
          : [{ entity: "highlightPalette", count: rawHighlightPalette.length }]),
        { entity: "narrationSettings", count: rawNarrationSettings.length },
        { entity: "pronunciationEntries", count: rawPronunciationEntries.length },
        { entity: "spokenPlaces", count: rawSpokenPlaces.length },
        ...(rawVoices === undefined ? [] : [{ entity: "voices", count: rawVoices.length }]),
      ],
      limits,
    )
  ) {
    return { status: "invalid", reason: "record-cap" };
  }

  const books = parseEntityRecords<SyncBookRecord>(envelopeRecords.books, SyncBookRecordSchema);
  const collections = parseEntityRecords<SyncCollectionRecord>(
    envelopeRecords.collections,
    collectionSchema,
  );
  const bookCollections = parseEntityRecords<SyncBookCollectionRecord>(
    envelopeRecords.bookCollections,
    SyncBookCollectionRecordSchema,
  );
  const highlights = parseEntityRecords<SyncHighlightRecord>(
    envelopeRecords.highlights,
    SyncHighlightRecordSchema,
  );
  const notes = parseEntityRecords<SyncNoteRecord>(envelopeRecords.notes, SyncNoteRecordSchema);
  const bookmarks = parseEntityRecords<SyncBookmarkRecord>(
    envelopeRecords.bookmarks,
    SyncBookmarkRecordSchema,
  );
  const highlightPalette =
    rawHighlightPalette === undefined
      ? null
      : parseEntityRecords<SyncHighlightPaletteRecord>(
          rawHighlightPalette,
          SyncHighlightPaletteRecordSchema,
        );
  const narrationSettings = parseEntityRecords<SyncNarrationSettingsRecord>(
    rawNarrationSettings,
    SyncNarrationSettingsRecordSchema,
  );
  const pronunciationEntries = parseEntityRecords<SyncPronunciationEntryRecord>(
    rawPronunciationEntries,
    SyncPronunciationEntryRecordSchema,
  );
  const spokenPlaces = parseEntityRecords<SyncSpokenPlaceRecord>(
    rawSpokenPlaces,
    SyncSpokenPlaceRecordSchema,
  );
  const voices =
    rawVoices === undefined
      ? null
      : parseEntityRecords<SyncCustomVoiceRecord>(rawVoices, SyncCustomVoiceRecordSchema);
  const { skippedRecordCount, skippedRecordsByEntity } = collectSkippedByEntity([
    ["books", books.skipped],
    ["collections", collections.skipped],
    ["bookCollections", bookCollections.skipped],
    ["highlights", highlights.skipped],
    ["notes", notes.skipped],
    ["bookmarks", bookmarks.skipped],
    ...(highlightPalette ? ([["highlightPalette", highlightPalette.skipped]] as const) : []),
    ["narrationSettings", narrationSettings.skipped],
    ["pronunciationEntries", pronunciationEntries.skipped],
    ["spokenPlaces", spokenPlaces.skipped],
    ...(voices ? ([["voices", voices.skipped]] as const) : []),
  ]);
  return {
    status: "valid",
    records: {
      books: books.records,
      collections: collections.records,
      bookCollections: bookCollections.records,
      highlights: highlights.records,
      notes: notes.records,
      bookmarks: bookmarks.records,
      ...(highlightPalette ? { highlightPalette: highlightPalette.records } : {}),
      narrationSettings: narrationSettings.records,
      pronunciationEntries: pronunciationEntries.records,
      spokenPlaces: spokenPlaces.records,
      ...(voices ? { voices: voices.records } : {}),
    },
    skippedRecordCount,
    skippedRecordsByEntity,
  };
}

function countRecords(records: SyncRecords): number {
  return SYNC_ENTITY_NAMES.reduce((total, entity) => total + (records[entity]?.length ?? 0), 0);
}

export function scanSyncSnapshots(
  files: readonly SyncSnapshotFile[],
  options: SyncSnapshotScanOptions = {},
): SyncSnapshotsScanResult {
  const limits = resolveLimits(options.limits);
  const diagnostics = {
    ignoredFileCount: 0,
    invalidFileCount: 0,
    validFileCount: 0,
    skippedRecordCount: 0,
    skippedRecordsByEntity: {} as Partial<Record<SyncEntityName, number>>,
  };
  const cloneDiagnostics = (): SyncSnapshotDiagnostics => ({
    ...diagnostics,
    skippedRecordsByEntity: { ...diagnostics.skippedRecordsByEntity },
  });
  const sortedFiles = [...files].sort((a, b) => compareCodePoints(a.fileName, b.fileName));
  let exactFileCount = 0;
  let mergedRecords = mergeSyncRecords([]);

  for (const file of sortedFiles) {
    const expectedWriterDeviceId = parseDeviceSnapshotFileName(file.fileName);
    if (expectedWriterDeviceId === null) {
      diagnostics.ignoredFileCount += 1;
      continue;
    }
    exactFileCount += 1;
    if (exactFileCount > limits.maxFiles) {
      return {
        status: "limit-exceeded",
        reason: "file-count",
        diagnostics: cloneDiagnostics(),
      };
    }
    const parsed = parseSyncSnapshotText(file.content, {
      expectedWriterDeviceId,
      limits,
    });
    if (parsed.status === "newer-format") {
      return {
        status: "newer-format",
        formatVersion: parsed.formatVersion,
        diagnostics: cloneDiagnostics(),
      };
    }
    if (parsed.status === "invalid") {
      diagnostics.invalidFileCount += 1;
      continue;
    }
    diagnostics.validFileCount += 1;
    diagnostics.skippedRecordCount += parsed.skippedRecordCount;
    for (const entity of SYNC_ENTITY_NAMES) {
      const skipped = parsed.skippedRecordsByEntity[entity];
      if (skipped) {
        diagnostics.skippedRecordsByEntity[entity] =
          (diagnostics.skippedRecordsByEntity[entity] ?? 0) + skipped;
      }
    }
    mergedRecords = mergeSyncRecords([mergedRecords, parsed.snapshot.records]);
    if (countRecords(mergedRecords) > limits.maxMergedRecords) {
      return {
        status: "limit-exceeded",
        reason: "record-count",
        diagnostics: cloneDiagnostics(),
      };
    }
  }

  return {
    status: "ready",
    records: mergedRecords,
    diagnostics: cloneDiagnostics(),
  };
}

export function applyRemoteSyncSnapshots(
  storage: SyncStoragePort,
  files: readonly SyncSnapshotFile[],
  options: ApplyRemoteSyncSnapshotsOptions = {},
): ApplyRemoteSyncSnapshotsResult {
  const scanned = scanSyncSnapshots(files, options);
  if (scanned.status === "newer-format") {
    return {
      status: "blocked-newer-format",
      formatVersion: scanned.formatVersion,
      diagnostics: scanned.diagnostics,
    };
  }
  if (scanned.status === "limit-exceeded") {
    return {
      status: "blocked-limit-exceeded",
      reason: scanned.reason,
      diagnostics: scanned.diagnostics,
    };
  }
  if (scanned.diagnostics.validFileCount === 0 || countRecords(scanned.records) === 0) {
    return { status: "unchanged", diagnostics: scanned.diagnostics };
  }
  const changed = storage.writeSyncMerge(
    scanned.records,
    options.onCommitted ? { onCommitted: options.onCommitted } : {},
  );
  return changed
    ? { status: "merged", diagnostics: scanned.diagnostics }
    : { status: "unchanged", diagnostics: scanned.diagnostics };
}
