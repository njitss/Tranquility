import { z } from "zod";
import {
  HighlightColorSchema,
  HighlightPaletteIdSchema,
  HighlightPaletteNameSchema,
  HighlightPaletteSortOrderSchema,
  HighlightPaletteStoredColorSchema,
  MAX_HIGHLIGHT_PALETTE_SYNC_RECORDS,
} from "./highlight-palette.js";
import {
  AnnotationAnchorSchema,
  BOOK_COVER_EXTENSIONS,
  BookCoverToneSchema,
  ChapterSchema,
  EpubCfiSchema,
  StoredCollectionIconSchema,
} from "./library.js";
import {
  MAX_PRONUNCIATION_ENTRIES_PER_SCOPE,
  PRONUNCIATION_ERROR_COPY,
  PronunciationPhraseSchema,
  PronunciationRespellingSchema,
  pronunciationEntryId,
} from "./pronunciation.js";
import {
  CUSTOM_VOICE_PLAYBACK_ENGINE,
  CustomVoiceDurationSchema,
  CustomVoiceIdSchema,
  CustomVoiceLanguageSchema,
  CustomVoiceNameSchema,
  CustomVoiceProvenanceSchema,
  CustomVoiceSourceSchema,
  OptionalNormalizedTextSchema,
  OrbPaletteSchema,
} from "./voices.js";

export const SYNC_ENTITY_NAMES = [
  "books",
  "collections",
  "bookCollections",
  "highlights",
  "notes",
  "bookmarks",
  "highlightPalette",
  "pronunciationEntries",
  "narrationSettings",
  "spokenPlaces",
  "voices",
] as const;
export const SyncEntityNameSchema = z.enum(SYNC_ENTITY_NAMES);
export type SyncEntityName = z.infer<typeof SyncEntityNameSchema>;

/**
 * Every future sync-ready table must be explicitly registered and carry these
 * columns. `books` uses `added_at` as its `created_at` creation timestamp.
 */
export const SYNC_READY_REQUIRED_COLUMNS = [
  "id",
  "created_at",
  "updated_at",
  "deleted_at",
  "device_id",
] as const;

export const SyncTimestampSchema = z.string().datetime({ offset: true });
export const SyncSha256Schema = z
  .string()
  .regex(/^[a-f0-9]{64}$/, "Must be a lowercase 64-character SHA-256 digest");
export const SyncDeviceIdSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/,
    "Must be a safe device ID using letters, digits, '-' or '_' and matching snapshot filename grammar",
  );
export const SyncCoverExtensionSchema = z.enum(BOOK_COVER_EXTENSIONS);

export const SyncRecordMetadataSchema = z
  .object({
    updatedAt: SyncTimestampSchema,
    deletedAt: SyncTimestampSchema.nullable(),
    deviceId: SyncDeviceIdSchema,
  })
  .strict();
export type SyncRecordMetadata = z.infer<typeof SyncRecordMetadataSchema>;

export const SyncBookRecordSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    author: z.string().min(1),
    category: z.string().min(1),
    coverTone: BookCoverToneSchema,
    epubSha256: SyncSha256Schema,
    coverSha256: SyncSha256Schema.nullable(),
    coverExt: SyncCoverExtensionSchema.nullable(),
    totalPages: z.number().int().positive(),
    currentPage: z.number().int().positive(),
    progressPercent: z.number().min(0).max(100),
    currentChapterId: z.string().min(1).nullable(),
    currentCfi: EpubCfiSchema.nullable(),
    resumeQuote: z.string().min(1).optional(),
    chapters: z.array(ChapterSchema).min(1),
    addedAt: SyncTimestampSchema,
    lastOpenedAt: SyncTimestampSchema.nullable(),
    ...SyncRecordMetadataSchema.shape,
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.coverSha256 === null) !== (value.coverExt === null)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "coverSha256 and coverExt must both be set or both be null",
        path: ["coverExt"],
      });
    }
  });
export type SyncBookRecord = z.infer<typeof SyncBookRecordSchema>;

const syncCollectionRecordBaseShape = {
  id: z.string().min(1),
  name: z.string().min(1),
  createdAt: SyncTimestampSchema,
  ...SyncRecordMetadataSchema.shape,
};

export const SyncCollectionRecordSchema = z
  .object({
    ...syncCollectionRecordBaseShape,
    parentId: z.string().min(1).nullable(),
    icon: StoredCollectionIconSchema,
  })
  .strict();
export type SyncCollectionRecord = z.infer<typeof SyncCollectionRecordSchema>;

/**
 * Legacy v1/v2 Collection record projection: those formats predate nested
 * Collections and Collection icons, so a missing parentId reads as a top-level
 * Collection and records read with an unset icon.
 */
export const SyncCollectionRecordV1Schema = z
  .object({
    ...syncCollectionRecordBaseShape,
    parentId: z.string().min(1).nullable().default(null),
    icon: z.null().optional(),
  })
  .strict()
  .transform((record): SyncCollectionRecord => ({ ...record, icon: null }));

/**
 * Legacy v3/v4 Collection record projection (also used by v3 snapshots):
 * those formats predate Collection icons, so stored records reject non-null
 * icons and read with an unset icon.
 */
export const SyncCollectionRecordV4Schema = z
  .object({
    ...syncCollectionRecordBaseShape,
    parentId: z.string().min(1).nullable(),
    icon: z.null().optional(),
  })
  .strict()
  .transform((record): SyncCollectionRecord => ({ ...record, icon: null }));

export const SyncBookCollectionRecordSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    collectionId: z.string().min(1),
    createdAt: SyncTimestampSchema,
    ...SyncRecordMetadataSchema.shape,
  })
  .strict()
  .refine((value) => value.id === `${value.bookId}::${value.collectionId}`, {
    message: "Book-Collection association id must equal bookId::collectionId",
    path: ["id"],
  });
export type SyncBookCollectionRecord = z.infer<typeof SyncBookCollectionRecordSchema>;

export const SyncHighlightRecordSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    color: HighlightColorSchema,
    anchor: AnnotationAnchorSchema,
    createdAt: SyncTimestampSchema,
    ...SyncRecordMetadataSchema.shape,
  })
  .strict();
export type SyncHighlightRecord = z.infer<typeof SyncHighlightRecordSchema>;

export const SyncNoteRecordSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    highlightId: z.string().min(1),
    body: z.string().min(1),
    createdAt: SyncTimestampSchema,
    ...SyncRecordMetadataSchema.shape,
  })
  .strict();
export type SyncNoteRecord = z.infer<typeof SyncNoteRecordSchema>;

export const SyncBookmarkRecordSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    anchor: AnnotationAnchorSchema,
    label: z.string().min(1).nullable().optional(),
    createdAt: SyncTimestampSchema,
    ...SyncRecordMetadataSchema.shape,
  })
  .strict();
export type SyncBookmarkRecord = z.infer<typeof SyncBookmarkRecordSchema>;

export const SyncNarrationSettingsRecordSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    providerId: z.string().min(1).nullable(),
    modelId: z.string().min(1).nullable(),
    voiceId: z.string().min(1).nullable(),
    speed: z.number().min(0.25).max(4.0).nullable(),
    expressiveness: z.number().min(0).max(1).nullable(),
    createdAt: SyncTimestampSchema,
    ...SyncRecordMetadataSchema.shape,
  })
  .strict()
  .refine((value) => value.id === value.bookId, {
    message: "Narration Settings id must equal bookId",
    path: ["id"],
  })
  .superRefine((value, ctx) => {
    if ((value.providerId === null) !== (value.modelId === null)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "providerId and modelId must both be set or both be null",
        path: ["providerId"],
      });
    }
  });
export type SyncNarrationSettingsRecord = z.infer<typeof SyncNarrationSettingsRecordSchema>;

export const SyncSpokenPlaceRecordSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    cfi: z.string().regex(/^epubcfi\(.+\)$/, "Must be a valid epubcfi(...) expression"),
    quote: z.string().min(1),
    sectionIndex: z.number().int().nonnegative(),
    createdAt: SyncTimestampSchema,
    ...SyncRecordMetadataSchema.shape,
  })
  .strict()
  .refine((value) => value.id === value.bookId, {
    message: "Spoken Place id must equal bookId",
    path: ["id"],
  });
export type SyncSpokenPlaceRecord = z.infer<typeof SyncSpokenPlaceRecordSchema>;

export const SyncHighlightPaletteRecordSchema = z
  .object({
    id: HighlightPaletteIdSchema,
    name: HighlightPaletteNameSchema,
    color: HighlightPaletteStoredColorSchema,
    sortOrder: HighlightPaletteSortOrderSchema,
    createdAt: SyncTimestampSchema,
    ...SyncRecordMetadataSchema.shape,
  })
  .strict();
export type SyncHighlightPaletteRecord = z.infer<typeof SyncHighlightPaletteRecordSchema>;

const HighlightPaletteRecordsArraySchema = z
  .array(SyncHighlightPaletteRecordSchema)
  .max(MAX_HIGHLIGHT_PALETTE_SYNC_RECORDS);

export const SyncPronunciationEntryRecordSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1).nullable(),
    phrase: PronunciationPhraseSchema,
    respelling: PronunciationRespellingSchema,
    createdAt: SyncTimestampSchema,
    ...SyncRecordMetadataSchema.shape,
  })
  .strict()
  .refine((value) => value.id === pronunciationEntryId(value.bookId, value.phrase), {
    message: "Pronunciation entry id must be derived from scope and normalized phrase",
    path: ["id"],
  });
export type SyncPronunciationEntryRecord = z.infer<typeof SyncPronunciationEntryRecordSchema>;

export const SyncCustomVoiceRecordSchema = z
  .object({
    id: CustomVoiceIdSchema,
    name: CustomVoiceNameSchema,
    language: CustomVoiceLanguageSchema,
    source: CustomVoiceSourceSchema,
    description: OptionalNormalizedTextSchema,
    refText: OptionalNormalizedTextSchema,
    orbPalette: OrbPaletteSchema,
    orbSeed: z.number().finite().min(1.0).max(12.0),
    durationSec: CustomVoiceDurationSchema,
    createdAt: SyncTimestampSchema,
    createdWith: CustomVoiceProvenanceSchema.nullable(),
    playbackEngine: z.literal(CUSTOM_VOICE_PLAYBACK_ENGINE),
    audioSha256: SyncSha256Schema,
    ...SyncRecordMetadataSchema.shape,
  })
  .strict();
export type SyncCustomVoiceRecord = z.infer<typeof SyncCustomVoiceRecordSchema>;

function exceedsPronunciationScopeCap(
  entries: readonly Pick<SyncPronunciationEntryRecord, "bookId" | "deletedAt">[],
): boolean {
  const activeByScope = new Map<string | null, number>();
  for (const entry of entries) {
    if (entry.deletedAt !== null) {
      continue;
    }
    const count = (activeByScope.get(entry.bookId) ?? 0) + 1;
    if (count > MAX_PRONUNCIATION_ENTRIES_PER_SCOPE) {
      return true;
    }
    activeByScope.set(entry.bookId, count);
  }
  return false;
}

export const SyncRecordsSchema = z
  .object({
    books: z.array(SyncBookRecordSchema),
    collections: z.array(SyncCollectionRecordSchema),
    bookCollections: z.array(SyncBookCollectionRecordSchema),
    highlights: z.array(SyncHighlightRecordSchema),
    notes: z.array(SyncNoteRecordSchema),
    bookmarks: z.array(SyncBookmarkRecordSchema),
    highlightPalette: HighlightPaletteRecordsArraySchema.default([]),
    pronunciationEntries: z.array(SyncPronunciationEntryRecordSchema).default([]),
    narrationSettings: z.array(SyncNarrationSettingsRecordSchema).default([]),
    spokenPlaces: z.array(SyncSpokenPlaceRecordSchema).default([]),
    voices: z.array(SyncCustomVoiceRecordSchema).default([]),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (exceedsPronunciationScopeCap(value.pronunciationEntries)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: PRONUNCIATION_ERROR_COPY.limit,
        path: ["pronunciationEntries"],
      });
    }
  });
export type SyncRecords = z.infer<typeof SyncRecordsSchema>;

export const SYNC_SNAPSHOT_FORMAT_VERSION = 6;

const snapshotEntitySchemas = {
  books: z.array(SyncBookRecordSchema),
  bookCollections: z.array(SyncBookCollectionRecordSchema),
  highlights: z.array(SyncHighlightRecordSchema),
  notes: z.array(SyncNoteRecordSchema),
  bookmarks: z.array(SyncBookmarkRecordSchema),
} as const;

/**
 * Snapshot format v1 stays on the original six Library entities. New apps
 * still read and merge v1 records, treating Legacy Collections without a
 * parentId as top-level and the Read-Aloud Maturity arrays as empty.
 */
export const SyncSnapshotRecordsV1Schema = z
  .object({
    books: snapshotEntitySchemas.books,
    collections: z.array(SyncCollectionRecordV1Schema),
    bookCollections: snapshotEntitySchemas.bookCollections,
    highlights: snapshotEntitySchemas.highlights,
    notes: snapshotEntitySchemas.notes,
    bookmarks: snapshotEntitySchemas.bookmarks,
  })
  .strict();
export type SyncSnapshotRecordsV1 = z.infer<typeof SyncSnapshotRecordsV1Schema>;

/**
 * Snapshot format v2 adds the explicit Read-Aloud Maturity arrays. Missing
 * new arrays are treated as empty so older v1-shaped records remain readable,
 * and missing Legacy Collection parentId values default to null.
 */
export const SyncSnapshotRecordsV2Schema = z
  .object({
    books: snapshotEntitySchemas.books,
    collections: z.array(SyncCollectionRecordV1Schema),
    bookCollections: snapshotEntitySchemas.bookCollections,
    highlights: snapshotEntitySchemas.highlights,
    notes: snapshotEntitySchemas.notes,
    bookmarks: snapshotEntitySchemas.bookmarks,
    narrationSettings: z.array(SyncNarrationSettingsRecordSchema).default([]),
    pronunciationEntries: z.array(SyncPronunciationEntryRecordSchema).default([]),
    spokenPlaces: z.array(SyncSpokenPlaceRecordSchema).default([]),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (exceedsPronunciationScopeCap(value.pronunciationEntries)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: PRONUNCIATION_ERROR_COPY.limit,
        path: ["pronunciationEntries"],
      });
    }
  });
export type SyncSnapshotRecordsV2 = z.infer<typeof SyncSnapshotRecordsV2Schema>;

/**
 * Snapshot format v3 keeps the v2 entity arrays unchanged and requires the
 * nullable raw stored Collection parentId on every Collection record.
 */
export const SyncSnapshotRecordsV3Schema = z
  .object({
    books: snapshotEntitySchemas.books,
    collections: z.array(SyncCollectionRecordV4Schema),
    bookCollections: snapshotEntitySchemas.bookCollections,
    highlights: snapshotEntitySchemas.highlights,
    notes: snapshotEntitySchemas.notes,
    bookmarks: snapshotEntitySchemas.bookmarks,
    narrationSettings: z.array(SyncNarrationSettingsRecordSchema).default([]),
    pronunciationEntries: z.array(SyncPronunciationEntryRecordSchema).default([]),
    spokenPlaces: z.array(SyncSpokenPlaceRecordSchema).default([]),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (exceedsPronunciationScopeCap(value.pronunciationEntries)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: PRONUNCIATION_ERROR_COPY.limit,
        path: ["pronunciationEntries"],
      });
    }
  });
export type SyncSnapshotRecordsV3 = z.infer<typeof SyncSnapshotRecordsV3Schema>;

/**
 * Snapshot format v4 keeps the v3 Collections shape and adds the required raw
 * Highlight Palette records array (active and tombstoned entries).
 */
export const SyncSnapshotRecordsV4Schema = z
  .object({
    books: snapshotEntitySchemas.books,
    collections: z.array(SyncCollectionRecordV4Schema),
    bookCollections: snapshotEntitySchemas.bookCollections,
    highlights: snapshotEntitySchemas.highlights,
    notes: snapshotEntitySchemas.notes,
    bookmarks: snapshotEntitySchemas.bookmarks,
    highlightPalette: HighlightPaletteRecordsArraySchema,
    narrationSettings: z.array(SyncNarrationSettingsRecordSchema).default([]),
    pronunciationEntries: z.array(SyncPronunciationEntryRecordSchema).default([]),
    spokenPlaces: z.array(SyncSpokenPlaceRecordSchema).default([]),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (exceedsPronunciationScopeCap(value.pronunciationEntries)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: PRONUNCIATION_ERROR_COPY.limit,
        path: ["pronunciationEntries"],
      });
    }
  });
export type SyncSnapshotRecordsV4 = z.infer<typeof SyncSnapshotRecordsV4Schema>;

/**
 * Snapshot format v5 adds optional Collection icons to the v4 record shape.
 * Collections without an icon parse with a null icon so legacy v1–v4 records
 * remain readable.
 */
export const SyncSnapshotRecordsV5Schema = z
  .object({
    books: snapshotEntitySchemas.books,
    collections: z.array(SyncCollectionRecordSchema),
    bookCollections: snapshotEntitySchemas.bookCollections,
    highlights: snapshotEntitySchemas.highlights,
    notes: snapshotEntitySchemas.notes,
    bookmarks: snapshotEntitySchemas.bookmarks,
    highlightPalette: HighlightPaletteRecordsArraySchema,
    narrationSettings: z.array(SyncNarrationSettingsRecordSchema).default([]),
    pronunciationEntries: z.array(SyncPronunciationEntryRecordSchema).default([]),
    spokenPlaces: z.array(SyncSpokenPlaceRecordSchema).default([]),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (exceedsPronunciationScopeCap(value.pronunciationEntries)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: PRONUNCIATION_ERROR_COPY.limit,
        path: ["pronunciationEntries"],
      });
    }
  });
export type SyncSnapshotRecordsV5 = z.infer<typeof SyncSnapshotRecordsV5Schema>;

/**
 * Snapshot format v6 adds required Custom Voice records (active and tombstoned)
 * to the v5 shape. Older snapshot versions remain readable without voices.
 */
export const SyncSnapshotRecordsV6Schema = z
  .object({
    books: snapshotEntitySchemas.books,
    collections: z.array(SyncCollectionRecordSchema),
    bookCollections: snapshotEntitySchemas.bookCollections,
    highlights: snapshotEntitySchemas.highlights,
    notes: snapshotEntitySchemas.notes,
    bookmarks: snapshotEntitySchemas.bookmarks,
    highlightPalette: HighlightPaletteRecordsArraySchema,
    narrationSettings: z.array(SyncNarrationSettingsRecordSchema).default([]),
    pronunciationEntries: z.array(SyncPronunciationEntryRecordSchema).default([]),
    spokenPlaces: z.array(SyncSpokenPlaceRecordSchema).default([]),
    voices: z.array(SyncCustomVoiceRecordSchema),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (exceedsPronunciationScopeCap(value.pronunciationEntries)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: PRONUNCIATION_ERROR_COPY.limit,
        path: ["pronunciationEntries"],
      });
    }
  });
export type SyncSnapshotRecordsV6 = z.infer<typeof SyncSnapshotRecordsV6Schema>;
export const SyncSnapshotRecordsSchema = SyncSnapshotRecordsV6Schema;
export type SyncSnapshotRecords = SyncSnapshotRecordsV6;

export const SyncSnapshotV1Schema = z
  .object({
    formatVersion: z.literal(1),
    writerDeviceId: SyncDeviceIdSchema,
    appVersion: z.string().min(1),
    exportedAt: SyncTimestampSchema,
    records: SyncSnapshotRecordsV1Schema,
  })
  .strict();
export type SyncSnapshotV1 = z.infer<typeof SyncSnapshotV1Schema>;

export const SyncSnapshotV2Schema = z
  .object({
    formatVersion: z.literal(2),
    writerDeviceId: SyncDeviceIdSchema,
    appVersion: z.string().min(1),
    exportedAt: SyncTimestampSchema,
    records: SyncSnapshotRecordsV2Schema,
  })
  .strict();
export type SyncSnapshotV2 = z.infer<typeof SyncSnapshotV2Schema>;

export const SyncSnapshotV3Schema = z
  .object({
    formatVersion: z.literal(3),
    writerDeviceId: SyncDeviceIdSchema,
    appVersion: z.string().min(1),
    exportedAt: SyncTimestampSchema,
    records: SyncSnapshotRecordsV3Schema,
  })
  .strict();
export type SyncSnapshotV3 = z.infer<typeof SyncSnapshotV3Schema>;

export const SyncSnapshotV4Schema = z
  .object({
    formatVersion: z.literal(4),
    writerDeviceId: SyncDeviceIdSchema,
    appVersion: z.string().min(1),
    exportedAt: SyncTimestampSchema,
    records: SyncSnapshotRecordsV4Schema,
  })
  .strict();
export type SyncSnapshotV4 = z.infer<typeof SyncSnapshotV4Schema>;

export const SyncSnapshotV5Schema = z
  .object({
    formatVersion: z.literal(5),
    writerDeviceId: SyncDeviceIdSchema,
    appVersion: z.string().min(1),
    exportedAt: SyncTimestampSchema,
    records: SyncSnapshotRecordsV5Schema,
  })
  .strict();
export type SyncSnapshotV5 = z.infer<typeof SyncSnapshotV5Schema>;

export const SyncSnapshotV6Schema = z
  .object({
    formatVersion: z.literal(6),
    writerDeviceId: SyncDeviceIdSchema,
    appVersion: z.string().min(1),
    exportedAt: SyncTimestampSchema,
    records: SyncSnapshotRecordsV6Schema,
  })
  .strict();
export type SyncSnapshotV6 = z.infer<typeof SyncSnapshotV6Schema>;

export const SyncSnapshotSchema = z.discriminatedUnion("formatVersion", [
  SyncSnapshotV1Schema,
  SyncSnapshotV2Schema,
  SyncSnapshotV3Schema,
  SyncSnapshotV4Schema,
  SyncSnapshotV5Schema,
  SyncSnapshotV6Schema,
]);
export type SyncSnapshot = z.infer<typeof SyncSnapshotSchema>;

export const SyncPhaseSchema = z.enum(["not-connected", "syncing", "synced", "paused", "error"]);
export type SyncPhase = z.infer<typeof SyncPhaseSchema>;

export const SyncStorageProviderSchema = z.enum(["local-folder", "google-drive"]);
export type SyncStorageProvider = z.infer<typeof SyncStorageProviderSchema>;

export const GoogleDriveConnectionMetadataSchema = z
  .object({
    connectedAt: SyncTimestampSchema,
  })
  .strict();
export type GoogleDriveConnectionMetadata = z.infer<typeof GoogleDriveConnectionMetadataSchema>;

export const SyncErrorReasonSchema = z.enum([
  "folder-unavailable",
  "permission-denied",
  "provider-timeout",
  "newer-format",
  "corrupt-remote",
  "write-failed",
]);
export type SyncErrorReason = z.infer<typeof SyncErrorReasonSchema>;

export const SyncStateSnapshotSchema = z
  .object({
    phase: SyncPhaseSchema,
    connectedFolderPath: z.string().min(1).nullable(),
    connectedProvider: SyncStorageProviderSchema.optional(),
    lastSyncedAt: SyncTimestampSchema.nullable(),
    pendingCount: z.number().int().nonnegative(),
    errorReason: SyncErrorReasonSchema.nullable(),
  })
  .strict();
export type SyncStateSnapshot = z.infer<typeof SyncStateSnapshotSchema>;

export const SyncFolderCandidateSchema = z
  .object({
    label: z.string().min(1),
    path: z.string().min(1),
  })
  .strict();
export type SyncFolderCandidate = z.infer<typeof SyncFolderCandidateSchema>;

const ICLOUD_DRIVE_CONTAINER_NAME = "com~apple~CloudDocs";

export function isICloudDriveFolderPath(path: string | null | undefined): boolean {
  if (!path) {
    return false;
  }
  return path.replaceAll("\\", "/").split("/").includes(ICLOUD_DRIVE_CONTAINER_NAME);
}

export const SyncFolderPickResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("picked"), path: z.string().min(1) }).strict(),
  z.object({ status: z.literal("cancelled") }).strict(),
]);
export type SyncFolderPickResult = z.infer<typeof SyncFolderPickResultSchema>;

export const SyncConnectErrorReasonSchema = z.enum([
  "invalid-folder",
  "folder-unavailable",
  "permission-denied",
  "provider-timeout",
  "newer-format",
  "corrupt-remote",
  "write-failed",
]);
export type SyncConnectErrorReason = z.infer<typeof SyncConnectErrorReasonSchema>;

export const SyncConnectResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("connected") }).strict(),
  z.object({ status: z.literal("error"), reason: SyncConnectErrorReasonSchema }).strict(),
]);
export type SyncConnectResult = z.infer<typeof SyncConnectResultSchema>;

export const GoogleDriveConnectPhaseSchema = z.enum(["connecting", "waiting"]);
export type GoogleDriveConnectPhase = z.infer<typeof GoogleDriveConnectPhaseSchema>;

export const GoogleDriveConnectErrorReasonSchema = z.enum([
  "browser-open-failed",
  "state-mismatch",
  "authorization-failed",
  "offline",
  "token-storage-failed",
  "folder-unavailable",
  "permission-denied",
  "newer-format",
  "corrupt-remote",
  "write-failed",
  "sync-failed",
]);
export type GoogleDriveConnectErrorReason = z.infer<typeof GoogleDriveConnectErrorReasonSchema>;

export const GoogleDriveConnectResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("connected") }).strict(),
  z.object({ status: z.literal("cancelled") }).strict(),
  z.object({ status: z.literal("denied") }).strict(),
  z.object({ status: z.literal("timeout") }).strict(),
  z
    .object({
      status: z.literal("error"),
      reason: GoogleDriveConnectErrorReasonSchema,
    })
    .strict(),
]);
export type GoogleDriveConnectResult = z.infer<typeof GoogleDriveConnectResultSchema>;

export const CloudSummarySchema = z
  .object({
    books: z.number().int().nonnegative(),
    voices: z.number().int().nonnegative(),
  })
  .strict();
export type CloudSummary = z.infer<typeof CloudSummarySchema>;

export const CloudSummaryErrorReasonSchema = z.enum([
  "disconnected",
  "cancelled",
  "auth",
  "permission",
  "offline",
  "timeout",
  "corrupt",
  "error",
]);
export type CloudSummaryErrorReason = z.infer<typeof CloudSummaryErrorReasonSchema>;

export const CloudSummaryResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("ready"),
      summary: CloudSummarySchema,
    })
    .strict(),
  z
    .object({
      status: z.literal("error"),
      reason: CloudSummaryErrorReasonSchema,
    })
    .strict(),
]);
export type CloudSummaryResult = z.infer<typeof CloudSummaryResultSchema>;
