import { z } from "zod";
import { BOOK_COVER_EXTENSIONS } from "./library.js";
import {
  SyncCoverExtensionSchema,
  SyncSha256Schema,
  SyncSnapshotRecordsSchema,
  SyncSnapshotRecordsV1Schema,
  SyncSnapshotRecordsV2Schema,
  SyncSnapshotRecordsV3Schema,
  SyncSnapshotRecordsV4Schema,
  SyncSnapshotRecordsV5Schema,
  SyncTimestampSchema,
} from "./sync.js";

export const LIBRARY_BACKUP_FORMAT = "tranquility-library-backup";
export const LIBRARY_BACKUP_FORMAT_VERSION = 6;
export const LIBRARY_BACKUP_MANIFEST_FILE_NAME = "manifest.json";
export const LIBRARY_BACKUP_RECORDS_FILE_NAME = "records.json";

const NonNegativeByteLengthSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const LibraryBackupEpubPathSchema = z.string().regex(/^blobs\/epubs\/[a-f0-9]{64}\.epub$/);
export const LibraryBackupCoverPathSchema = z
  .string()
  .regex(new RegExp(`^blobs/covers/[a-f0-9]{64}\\.(?:${BOOK_COVER_EXTENSIONS.join("|")})$`));
export const LibraryBackupVoicePathSchema = z.string().regex(/^blobs\/voices\/[a-f0-9]{64}\.wav$/);

export const LibraryBackupBlobEntrySchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("epub"),
      path: LibraryBackupEpubPathSchema,
      sha256: SyncSha256Schema,
      bytes: NonNegativeByteLengthSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("cover"),
      path: LibraryBackupCoverPathSchema,
      sha256: SyncSha256Schema,
      bytes: NonNegativeByteLengthSchema,
      ext: SyncCoverExtensionSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("voice"),
      path: LibraryBackupVoicePathSchema,
      sha256: SyncSha256Schema,
      bytes: NonNegativeByteLengthSchema,
    })
    .strict(),
]);
export type LibraryBackupBlobEntry = z.infer<typeof LibraryBackupBlobEntrySchema>;

export const LibraryBackupManifestSchema = z
  .object({
    format: z.literal(LIBRARY_BACKUP_FORMAT),
    formatVersion: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(6),
    ]),
    createdAt: SyncTimestampSchema,
    appVersion: z.string().min(1),
    records: z
      .object({
        path: z.literal(LIBRARY_BACKUP_RECORDS_FILE_NAME),
        bytes: NonNegativeByteLengthSchema,
        sha256: SyncSha256Schema,
      })
      .strict(),
    blobs: z.array(LibraryBackupBlobEntrySchema),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const seenPaths = new Set<string>();
    manifest.blobs.forEach((blob, index) => {
      const expectedPath =
        blob.kind === "epub"
          ? `blobs/epubs/${blob.sha256}.epub`
          : blob.kind === "cover"
            ? `blobs/covers/${blob.sha256}.${blob.ext}`
            : `blobs/voices/${blob.sha256}.wav`;
      if (blob.path !== expectedPath) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Blob path must match its kind, sha256, and ext",
          path: ["blobs", index, "path"],
        });
      }
      if (seenPaths.has(blob.path)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Blob paths must be unique",
          path: ["blobs", index, "path"],
        });
      }
      seenPaths.add(blob.path);
    });
  });
export type LibraryBackupManifest = z.infer<typeof LibraryBackupManifestSchema>;

export const LibraryBackupRecordsSchema = SyncSnapshotRecordsSchema;
export type LibraryBackupRecords = z.infer<typeof LibraryBackupRecordsSchema>;
export const LibraryBackupRecordsV1Schema = SyncSnapshotRecordsV1Schema;
export type LibraryBackupRecordsV1 = z.infer<typeof LibraryBackupRecordsV1Schema>;
export const LibraryBackupRecordsV2Schema = SyncSnapshotRecordsV2Schema;
export type LibraryBackupRecordsV2 = z.infer<typeof LibraryBackupRecordsV2Schema>;
export const LibraryBackupRecordsV3Schema = SyncSnapshotRecordsV3Schema;
export type LibraryBackupRecordsV3 = z.infer<typeof LibraryBackupRecordsV3Schema>;
export const LibraryBackupRecordsV4Schema = SyncSnapshotRecordsV4Schema;
export type LibraryBackupRecordsV4 = z.infer<typeof LibraryBackupRecordsV4Schema>;
export const LibraryBackupRecordsV5Schema = SyncSnapshotRecordsV5Schema;
export type LibraryBackupRecordsV5 = z.infer<typeof LibraryBackupRecordsV5Schema>;

export const LibraryBackupPreviewSchema = z
  .object({
    createdAt: SyncTimestampSchema,
    books: z.number().int().nonnegative(),
    collections: z.number().int().nonnegative(),
    annotations: z.number().int().nonnegative(),
  })
  .strict();
export type LibraryBackupPreview = z.infer<typeof LibraryBackupPreviewSchema>;

export const LibraryBackupExportErrorReasonSchema = z.enum(["pending-blobs", "failed"]);
export type LibraryBackupExportErrorReason = z.infer<typeof LibraryBackupExportErrorReasonSchema>;

export const LibraryBackupExportResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("exported") }).strict(),
  z.object({ status: z.literal("cancelled") }).strict(),
  z
    .object({
      status: z.literal("error"),
      reason: LibraryBackupExportErrorReasonSchema,
      message: z.string().min(1),
    })
    .strict(),
]);
export type LibraryBackupExportResult = z.infer<typeof LibraryBackupExportResultSchema>;

export const LibraryBackupRestoreErrorReasonSchema = z.enum([
  "newer-format",
  "invalid",
  "unavailable",
]);
export type LibraryBackupRestoreErrorReason = z.infer<typeof LibraryBackupRestoreErrorReasonSchema>;

export const LibraryBackupRestorePrepareResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("cancelled") }).strict(),
  z
    .object({
      status: z.literal("error"),
      reason: LibraryBackupRestoreErrorReasonSchema,
      message: z.string().min(1),
    })
    .strict(),
  z
    .object({
      status: z.literal("ready"),
      restoreToken: z.string().min(1),
      summary: LibraryBackupPreviewSchema,
    })
    .strict(),
]);
export type LibraryBackupRestorePrepareResult = z.infer<
  typeof LibraryBackupRestorePrepareResultSchema
>;

export const LibraryBackupRestoreConfirmErrorReasonSchema = z.enum(["invalid-token", "failed"]);
export type LibraryBackupRestoreConfirmErrorReason = z.infer<
  typeof LibraryBackupRestoreConfirmErrorReasonSchema
>;

export const LibraryBackupRestoreConfirmResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("restored") }).strict(),
  z
    .object({
      status: z.literal("error"),
      reason: LibraryBackupRestoreConfirmErrorReasonSchema,
      message: z.string().min(1),
    })
    .strict(),
]);
export type LibraryBackupRestoreConfirmResult = z.infer<
  typeof LibraryBackupRestoreConfirmResultSchema
>;
