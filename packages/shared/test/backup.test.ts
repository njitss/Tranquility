import { describe, expect, it } from "vitest";
import {
  LIBRARY_BACKUP_FORMAT,
  LIBRARY_BACKUP_FORMAT_VERSION,
  LibraryBackupExportResultSchema,
  LibraryBackupManifestSchema,
  LibraryBackupPreviewSchema,
  LibraryBackupRecordsSchema,
  LibraryBackupRecordsV1Schema,
  LibraryBackupRecordsV2Schema,
  LibraryBackupRecordsV3Schema,
  LibraryBackupRestoreConfirmResultSchema,
  LibraryBackupRestorePrepareResultSchema,
} from "../src/index.js";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_C = "c".repeat(64);

const makeManifest = () => ({
  format: LIBRARY_BACKUP_FORMAT,
  formatVersion: LIBRARY_BACKUP_FORMAT_VERSION,
  createdAt: "2026-12-20T10:00:00.000Z",
  appVersion: "0.1.0",
  records: {
    path: "records.json",
    bytes: 1234,
    sha256: SHA_A,
  },
  blobs: [
    {
      kind: "epub" as const,
      path: `blobs/epubs/${SHA_A}.epub`,
      sha256: SHA_A,
      bytes: 987654,
    },
    {
      kind: "cover" as const,
      path: `blobs/covers/${SHA_B}.jpg`,
      sha256: SHA_B,
      bytes: 4321,
      ext: "jpg" as const,
    },
    {
      kind: "voice" as const,
      path: `blobs/voices/${SHA_C}.wav`,
      sha256: SHA_C,
      bytes: 12345,
    },
  ],
});

describe("Library backup shared contracts", () => {
  it("accepts a strict versioned manifest and rejects unknown or mismatched fields", () => {
    expect(LibraryBackupManifestSchema.parse(makeManifest())).toEqual(makeManifest());

    expect(
      LibraryBackupManifestSchema.safeParse({ ...makeManifest(), format: "other" }).success,
    ).toBe(false);
    expect(LIBRARY_BACKUP_FORMAT_VERSION).toBe(6);
    for (const formatVersion of [1, 2, 3, 4, 5, 6]) {
      expect(
        LibraryBackupManifestSchema.safeParse({ ...makeManifest(), formatVersion }).success,
      ).toBe(true);
    }
    expect(
      LibraryBackupManifestSchema.safeParse({ ...makeManifest(), formatVersion: 7 }).success,
    ).toBe(false);
    expect(LibraryBackupManifestSchema.safeParse({ ...makeManifest(), extra: true }).success).toBe(
      false,
    );
    expect(
      LibraryBackupManifestSchema.safeParse({
        ...makeManifest(),
        records: { ...makeManifest().records, path: "other.json" },
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupManifestSchema.safeParse({
        ...makeManifest(),
        records: { ...makeManifest().records, bytes: -1 },
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupManifestSchema.safeParse({
        ...makeManifest(),
        blobs: [
          {
            kind: "epub",
            path: `blobs/epubs/${SHA_B}.epub`,
            sha256: SHA_A,
            bytes: 1,
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupManifestSchema.safeParse({
        ...makeManifest(),
        blobs: [
          {
            kind: "cover",
            path: `blobs/covers/${SHA_B}.jpg`,
            sha256: SHA_B,
            bytes: 1,
            ext: "png",
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupManifestSchema.safeParse({
        ...makeManifest(),
        blobs: [
          {
            kind: "epub",
            path: `blobs/epubs/${SHA_A}.epub`,
            sha256: SHA_A,
            bytes: 1,
            ext: "epub",
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupManifestSchema.safeParse({
        ...makeManifest(),
        blobs: [
          {
            kind: "voice",
            path: `blobs/voices/${SHA_C}.wav`,
            sha256: SHA_A,
            bytes: 1,
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupManifestSchema.safeParse({
        ...makeManifest(),
        blobs: [
          {
            kind: "voice",
            path: `blobs/voices/${SHA_C}.wav`,
            sha256: SHA_C,
            bytes: 1,
            ext: "wav",
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupManifestSchema.safeParse({
        ...makeManifest(),
        blobs: [
          {
            kind: "voice",
            path: `blobs/voices/${SHA_C}.mp3`,
            sha256: SHA_C,
            bytes: 1,
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupManifestSchema.safeParse({
        ...makeManifest(),
        blobs: [
          {
            kind: "epub",
            path: `blobs/epubs/${SHA_A}.epub`,
            sha256: SHA_A,
            bytes: 1,
          },
          {
            kind: "epub",
            path: `blobs/epubs/${SHA_A}.epub`,
            sha256: SHA_A,
            bytes: 1,
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("reuses snapshot projection shapes for backup records", () => {
    const parsed = LibraryBackupRecordsSchema.parse({
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      highlightPalette: [],
      voices: [],
    });
    expect(parsed).toEqual({
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      highlightPalette: [],
      narrationSettings: [],
      pronunciationEntries: [],
      spokenPlaces: [],
      voices: [],
    });
    expect(
      LibraryBackupRecordsSchema.safeParse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupRecordsSchema.safeParse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        highlightPalette: [],
        readerFormatting: {},
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupRecordsSchema.safeParse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        highlightPalette: [],
        pronunciationEntries: [],
        voices: [],
      }).success,
    ).toBe(true);
    expect(
      LibraryBackupRecordsSchema.safeParse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        highlightPalette: [],
        pronunciationEntries: [],
        spokenPlaces: [],
      }).success,
    ).toBe(false);
  });

  it("requires Collection parentId in v3/v4 backup records while v1/v2 records default it to null", () => {
    const collection = {
      id: "col-1",
      name: "Field Notes",
      createdAt: "2026-11-15T10:00:00.000Z",
      updatedAt: "2026-11-15T10:00:00.000Z",
      deletedAt: null,
      deviceId: "device-local",
    };
    const base = {
      books: [],
      collections: [collection],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    for (const schema of [LibraryBackupRecordsV1Schema, LibraryBackupRecordsV2Schema]) {
      expect(schema.parse(base).collections[0]?.parentId).toBeNull();
    }
    expect(LibraryBackupRecordsV3Schema.safeParse(base).success).toBe(false);
    expect(
      LibraryBackupRecordsV3Schema.parse({
        ...base,
        collections: [{ ...collection, parentId: "col-parent" }],
      }).collections[0]?.parentId,
    ).toBe("col-parent");
    expect(LibraryBackupRecordsSchema.safeParse(base).success).toBe(false);
    expect(
      LibraryBackupRecordsSchema.parse({
        ...base,
        collections: [{ ...collection, parentId: "col-parent" }],
        highlightPalette: [],
        narrationSettings: [],
        pronunciationEntries: [],
        spokenPlaces: [],
        voices: [],
      }).collections[0]?.parentId,
    ).toBe("col-parent");
  });

  it("validates preview summaries and discriminated export results", () => {
    expect(
      LibraryBackupPreviewSchema.parse({
        createdAt: "2026-12-20T10:00:00.000Z",
        books: 1,
        collections: 2,
        annotations: 3,
      }),
    ).toEqual({
      createdAt: "2026-12-20T10:00:00.000Z",
      books: 1,
      collections: 2,
      annotations: 3,
    });
    expect(LibraryBackupPreviewSchema.safeParse({ books: -1 }).success).toBe(false);

    for (const result of [
      { status: "exported" },
      { status: "cancelled" },
      { status: "error", reason: "pending-blobs", message: "Still downloading." },
      { status: "error", reason: "failed", message: "Could not save." },
    ]) {
      expect(LibraryBackupExportResultSchema.parse(result)).toEqual(result);
    }
    expect(
      LibraryBackupExportResultSchema.safeParse({ status: "error", reason: "other" }).success,
    ).toBe(false);
    expect(
      LibraryBackupExportResultSchema.safeParse({ status: "exported", extra: 1 }).success,
    ).toBe(false);
  });

  it("validates discriminated restore prepare and confirm results", () => {
    const summary = {
      createdAt: "2026-12-20T10:00:00.000Z",
      books: 1,
      collections: 2,
      annotations: 3,
    };
    for (const result of [
      { status: "cancelled" },
      { status: "error", reason: "newer-format", message: "Update Tranquility." },
      { status: "error", reason: "invalid", message: "The backup is damaged." },
      { status: "error", reason: "unavailable", message: "The backup could not be opened." },
      { status: "ready", restoreToken: "restore-token", summary },
    ]) {
      expect(LibraryBackupRestorePrepareResultSchema.parse(result)).toEqual(result);
    }
    expect(
      LibraryBackupRestorePrepareResultSchema.safeParse({
        status: "error",
        reason: "failed",
        message: "nope",
      }).success,
    ).toBe(false);
    expect(
      LibraryBackupRestorePrepareResultSchema.safeParse({ status: "ready", restoreToken: "" })
        .success,
    ).toBe(false);

    for (const result of [
      { status: "restored" },
      { status: "error", reason: "invalid-token", message: "The restore is unavailable." },
      { status: "error", reason: "failed", message: "Could not restore the backup." },
    ]) {
      expect(LibraryBackupRestoreConfirmResultSchema.parse(result)).toEqual(result);
    }
    expect(
      LibraryBackupRestoreConfirmResultSchema.safeParse({
        status: "error",
        reason: "invalid",
        message: "nope",
      }).success,
    ).toBe(false);
  });
});
