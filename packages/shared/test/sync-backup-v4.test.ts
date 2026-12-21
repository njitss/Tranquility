import { describe, expect, it } from "vitest";
import {
  LIBRARY_BACKUP_FORMAT,
  LIBRARY_BACKUP_FORMAT_VERSION,
  LibraryBackupManifestSchema,
  LibraryBackupRecordsSchema,
  LibraryBackupRecordsV1Schema,
  LibraryBackupRecordsV2Schema,
  LibraryBackupRecordsV3Schema,
  MAX_HIGHLIGHT_PALETTE_SYNC_RECORDS,
  SYNC_SNAPSHOT_FORMAT_VERSION,
  SyncHighlightPaletteRecordSchema,
  SyncSnapshotRecordsSchema,
  SyncSnapshotRecordsV5Schema,
  SyncSnapshotSchema,
} from "../src/index.js";

const CREATED_AT = "2026-12-20T05:00:00.000Z";

const paletteRecord = (overrides: Record<string, unknown> = {}) => ({
  id: "hlc-123e4567-e89b-12d3-a456-426614174000",
  name: "Study Blue",
  color: "#3a7d44",
  sortOrder: 5,
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  deletedAt: null,
  deviceId: "device-local",
  ...overrides,
});

const baseRecords = (overrides: Record<string, unknown> = {}) => ({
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
  ...overrides,
});

const v6Records = (overrides: Record<string, unknown> = {}) =>
  baseRecords({ voices: [], ...overrides });

const manifest = (formatVersion: number) => ({
  format: LIBRARY_BACKUP_FORMAT,
  formatVersion,
  createdAt: CREATED_AT,
  appVersion: "0.1.0",
  records: {
    path: "records.json",
    bytes: 10,
    sha256: "a".repeat(64),
  },
  blobs: [],
});

describe("sync format v4 Highlight Palette contracts", () => {
  it("advances the sync snapshot format to 6 while Library backup remains at 5 until its format bump", () => {
    expect(SYNC_SNAPSHOT_FORMAT_VERSION).toBe(6);
    // Library backup format 6 ships with Custom Voice backup support; until then
    // backup archives stay on format 5 without voice records.
    expect(LIBRARY_BACKUP_FORMAT_VERSION).toBe(5);
    expect(LibraryBackupManifestSchema.parse(manifest(5)).formatVersion).toBe(5);
    for (const version of [1, 2, 3, 4, 5]) {
      expect(LibraryBackupManifestSchema.safeParse(manifest(version)).success).toBe(true);
    }
    expect(LibraryBackupManifestSchema.safeParse(manifest(6)).success).toBe(false);
  });

  it("requires records.highlightPalette in v4 and accepts tombstones or zero-active arrays", () => {
    const v4 = {
      formatVersion: 4,
      writerDeviceId: "device-local",
      appVersion: "0.1.0",
      exportedAt: CREATED_AT,
      records: baseRecords({
        highlightPalette: [
          paletteRecord(),
          paletteRecord({
            id: "hlc-deleted",
            name: "Last Known",
            color: "#224466",
            updatedAt: "2026-12-21T05:00:00.000Z",
            deletedAt: "2026-12-21T05:00:00.000Z",
          }),
        ],
      }),
    };
    expect(SyncSnapshotSchema.parse(v4)).toEqual(v4);
    expect(SyncSnapshotRecordsV5Schema.parse(v4.records).highlightPalette).toHaveLength(2);
    expect(SyncSnapshotRecordsSchema.safeParse(v4.records).success).toBe(false);
    expect(SyncSnapshotRecordsSchema.safeParse(v6Records()).success).toBe(true);
    expect(
      SyncSnapshotSchema.safeParse({
        ...v4,
        records: {
          books: [],
          collections: [],
          bookCollections: [],
          highlights: [],
          notes: [],
          bookmarks: [],
          narrationSettings: [],
          pronunciationEntries: [],
          spokenPlaces: [],
        },
      }).success,
    ).toBe(false);
    expect(
      SyncSnapshotSchema.safeParse({
        ...v4,
        records: baseRecords({
          highlightPalette: [
            paletteRecord({
              updatedAt: "2026-12-21T05:00:00.000Z",
              deletedAt: "2026-12-21T05:00:00.000Z",
            }),
          ],
        }),
      }).success,
    ).toBe(true);
    expect(LibraryBackupRecordsSchema.safeParse(baseRecords()).success).toBe(true);
    expect(
      LibraryBackupRecordsSchema.safeParse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        narrationSettings: [],
        pronunciationEntries: [],
        spokenPlaces: [],
      }).success,
    ).toBe(false);
  });

  it("caps palette records at 256 and validates raw palette fields", () => {
    const maxed = Array.from({ length: MAX_HIGHLIGHT_PALETTE_SYNC_RECORDS }, (_, index) =>
      paletteRecord({ id: `hlc-${String(index).padStart(4, "0")}-duplicate` }),
    );
    expect(
      SyncSnapshotRecordsSchema.safeParse(v6Records({ highlightPalette: maxed })).success,
    ).toBe(true);
    expect(
      SyncSnapshotRecordsSchema.safeParse(
        v6Records({
          highlightPalette: [...maxed, paletteRecord({ id: "hlc-over-cap" })],
        }),
      ).success,
    ).toBe(false);
    for (const invalid of [
      paletteRecord({ id: "Bad Id" }),
      paletteRecord({ name: "" }),
      paletteRecord({ name: "Line\nBreak" }),
      paletteRecord({ color: "#ABCDEF" }),
      paletteRecord({ sortOrder: 10_001 }),
      paletteRecord({ sortOrder: -1 }),
      paletteRecord({ extra: true }),
    ]) {
      expect(SyncHighlightPaletteRecordSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("keeps v1/v2/v3 record schemas free of required palette while exposing v3 backup records", () => {
    const legacy = {
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    expect(LibraryBackupRecordsV1Schema.safeParse(legacy).success).toBe(true);
    expect(LibraryBackupRecordsV2Schema.safeParse(legacy).success).toBe(true);
    expect(LibraryBackupRecordsV3Schema.safeParse(legacy).success).toBe(true);
    expect(
      LibraryBackupRecordsV3Schema.safeParse({ ...legacy, highlightPalette: [] }).success,
    ).toBe(false);
    for (const formatVersion of [1, 2, 3]) {
      expect(
        SyncSnapshotSchema.safeParse({
          formatVersion,
          writerDeviceId: "device-local",
          appVersion: "0.1.0",
          exportedAt: CREATED_AT,
          records: legacy,
        }).success,
      ).toBe(true);
    }
  });
});
