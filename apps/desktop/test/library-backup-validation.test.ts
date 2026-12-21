import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import type { SyncBookRecord, SyncRecords } from "@tranquility/shared";
import {
  LIBRARY_BACKUP_FORMAT,
  LIBRARY_BACKUP_FORMAT_VERSION,
  createLegacyHighlightPaletteArchiveRecords,
} from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS,
  stageLibraryBackupArchive,
  validateLibraryBackupArchive,
} from "../src/main/core/library-backup-archive.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface RawZipEntry {
  readonly name: string;
  readonly data: Buffer;
  readonly compressionMethod?: number;
  readonly flags?: number;
  readonly externalFileAttributes?: number;
  readonly declaredUncompressedSize?: number;
}

function buildRawZip(entries: readonly RawZipEntry[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralRecords: Array<{
    entry: RawZipEntry;
    name: Buffer;
    method: number;
    compressedSize: number;
    uncompressedSize: number;
    crc: number;
    offset: number;
  }> = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const method = entry.compressionMethod ?? 0;
    const compressedData = method === 8 ? deflateRawSync(entry.data) : entry.data;
    const compressedSize = compressedData.length;
    const uncompressedSize = entry.declaredUncompressedSize ?? entry.data.length;
    const crc = crc32(entry.data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(entry.flags ?? 0x0800, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(0x21, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(compressedSize, 18);
    header.writeUInt32LE(uncompressedSize, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);
    localChunks.push(header, name, compressedData);
    centralRecords.push({
      entry,
      name,
      method,
      compressedSize,
      uncompressedSize,
      crc,
      offset,
    });
    offset += header.length + name.length + compressedData.length;
  }
  const centralOffset = offset;
  const centralChunks: Buffer[] = [];
  for (const record of centralRecords) {
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE((3 << 8) | 20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(record.entry.flags ?? 0x0800, 8);
    header.writeUInt16LE(record.method, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0x21, 14);
    header.writeUInt32LE(record.crc, 16);
    header.writeUInt32LE(record.compressedSize, 20);
    header.writeUInt32LE(record.uncompressedSize, 24);
    header.writeUInt16LE(record.name.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(record.entry.externalFileAttributes ?? 0, 38);
    header.writeUInt32LE(record.offset, 42);
    centralChunks.push(header, record.name);
    offset += header.length + record.name.length;
  }
  const centralSize = offset - centralOffset;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(centralRecords.length, 8);
  end.writeUInt16LE(centralRecords.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localChunks, ...centralChunks, end]);
}

const EPUB_BYTES = Buffer.from("validation-fixture-epub-bytes");
const COVER_BYTES = Buffer.from("validation-fixture-cover-bytes");
const EPUB_SHA = sha256(EPUB_BYTES);
const COVER_SHA = sha256(COVER_BYTES);
const PLACEHOLDER_SHA = "0".repeat(64);
const SECRET_TEXT = "Secret annotation text that must never appear in errors";

const makeBook = (overrides: Partial<SyncBookRecord> = {}): SyncBookRecord => ({
  id: "book-real",
  title: "Real Book",
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256: EPUB_SHA,
  coverSha256: COVER_SHA,
  coverExt: "png",
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "chapter-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  chapters: [
    {
      id: "chapter-1",
      title: "I. Morning Light",
      order: 0,
      startPage: 1,
      endPage: 60,
      parentChapterId: null,
      pages: [
        {
          pageNumber: 1,
          cfi: "epubcfi(/6/2!/4/2/1:0)",
          paragraphs: ["Early light enters the room."],
        },
      ],
    },
  ],
  addedAt: "2026-11-16T08:00:00.000Z",
  lastOpenedAt: "2026-12-10T09:30:00.000Z",
  updatedAt: "2026-12-10T09:30:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
  ...overrides,
});

const makeRecords = (overrides: Partial<SyncRecords> = {}): SyncRecords => ({
  books: [makeBook()],
  collections: [
    {
      id: "col-real",
      name: "Field Notes",
      parentId: null,
      icon: null,
      createdAt: "2026-11-15T10:00:00.000Z",
      updatedAt: "2026-11-15T10:00:00.000Z",
      deletedAt: null,
      deviceId: "device-local",
    },
  ],
  bookCollections: [],
  highlights: [
    {
      id: "hl-real",
      bookId: "book-real",
      color: "botanical-sage",
      anchor: {
        cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
        chapterId: "chapter-1",
        pageNumber: 1,
        quote: "Early light",
      },
      createdAt: "2026-12-09T19:10:00.000Z",
      updatedAt: "2026-12-09T19:10:00.000Z",
      deletedAt: null,
      deviceId: "device-local",
    },
  ],
  notes: [
    {
      id: "note-real",
      bookId: "book-real",
      highlightId: "hl-real",
      body: SECRET_TEXT,
      createdAt: "2026-12-09T19:12:00.000Z",
      updatedAt: "2026-12-09T19:12:00.000Z",
      deletedAt: null,
      deviceId: "device-local",
    },
  ],
  bookmarks: [],
  highlightPalette: [],
  pronunciationEntries: [],
  narrationSettings: [],
  spokenPlaces: [],
  ...overrides,
});

interface FixtureParts {
  manifest: Record<string, unknown>;
  records: SyncRecords;
  recordsBytes: Buffer;
  manifestBytes: Buffer;
  entries: RawZipEntry[];
}

function makeParts(overrides: { records?: SyncRecords } = {}): FixtureParts {
  const records = overrides.records ?? makeRecords();
  const recordsBytes = Buffer.from(JSON.stringify(records), "utf8");
  const manifest: Record<string, unknown> = {
    format: LIBRARY_BACKUP_FORMAT,
    formatVersion: LIBRARY_BACKUP_FORMAT_VERSION,
    createdAt: "2026-12-20T10:00:00.000Z",
    appVersion: "0.1.0",
    records: {
      path: "records.json",
      bytes: recordsBytes.length,
      sha256: sha256(recordsBytes),
    },
    blobs: [
      {
        kind: "epub",
        path: `blobs/epubs/${EPUB_SHA}.epub`,
        sha256: EPUB_SHA,
        bytes: EPUB_BYTES.length,
      },
      {
        kind: "cover",
        path: `blobs/covers/${COVER_SHA}.png`,
        sha256: COVER_SHA,
        bytes: COVER_BYTES.length,
        ext: "png",
      },
    ],
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest), "utf8");
  const entries: RawZipEntry[] = [
    { name: "manifest.json", data: manifestBytes },
    { name: "records.json", data: recordsBytes },
    { name: `blobs/epubs/${EPUB_SHA}.epub`, data: EPUB_BYTES },
    { name: `blobs/covers/${COVER_SHA}.png`, data: COVER_BYTES },
  ];
  return { manifest, records, recordsBytes, manifestBytes, entries };
}

function entriesWithManifest(
  parts: FixtureParts,
  manifest: Record<string, unknown>,
  extraEntries: readonly RawZipEntry[] = [],
): RawZipEntry[] {
  const manifestBytes = Buffer.from(JSON.stringify(manifest), "utf8");
  return [
    { name: "manifest.json", data: manifestBytes },
    ...parts.entries.slice(1),
    ...extraEntries,
  ];
}

function entriesWithRecords(
  parts: FixtureParts,
  recordsBytes: Buffer,
  extraEntries: readonly RawZipEntry[] = [],
): RawZipEntry[] {
  const manifest = {
    ...parts.manifest,
    records: {
      path: "records.json",
      bytes: recordsBytes.length,
      sha256: sha256(recordsBytes),
    },
  };
  return entriesWithManifest(parts, manifest, [])
    .map((entry, index) => (index === 1 ? { name: "records.json", data: recordsBytes } : entry))
    .concat(extraEntries);
}

describe("Library backup archive validation and staging security", () => {
  const tempDirs: string[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-backup-validation-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const writeArchive = (dir: string, name: string, entries: readonly RawZipEntry[]): string => {
    const filePath = join(dir, name);
    writeFileSync(filePath, buildRawZip(entries));
    return filePath;
  };

  it("validates stored archives, reports newer/wrong formats, and marks unreadable paths unavailable", async () => {
    const dir = createTempDir();
    const parts = makeParts();
    const validPath = writeArchive(dir, "valid.zip", parts.entries);
    const result = await validateLibraryBackupArchive(validPath);
    expect(result.status).toBe("valid");
    if (result.status !== "valid") {
      throw new Error("Expected valid archive");
    }
    expect(result.manifest).toMatchObject({
      format: LIBRARY_BACKUP_FORMAT,
      formatVersion: 5,
      createdAt: "2026-12-20T10:00:00.000Z",
    });
    expect(result.records.books.map((book) => book.id)).toEqual(["book-real"]);
    expect(result.summary).toEqual({
      createdAt: "2026-12-20T10:00:00.000Z",
      books: 1,
      collections: 1,
      annotations: 2,
    });

    const newerPath = writeArchive(
      dir,
      "newer.zip",
      entriesWithManifest(parts, {
        ...parts.manifest,
        formatVersion: 6,
        futureField: true,
      }),
    );
    const newer = await validateLibraryBackupArchive(newerPath);
    expect(newer).toMatchObject({ status: "newer-format", formatVersion: 6 });
    if (newer.status === "newer-format") {
      expect(newer.message).toMatch(/newer version of Tranquility/i);
    }

    const wrongFormatPath = writeArchive(
      dir,
      "wrong-format.zip",
      entriesWithManifest(parts, { ...parts.manifest, format: "other-format" }),
    );
    await expect(validateLibraryBackupArchive(wrongFormatPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-format",
    });

    await expect(validateLibraryBackupArchive(join(dir, "missing.zip"))).resolves.toMatchObject({
      status: "unavailable",
    });
    await expect(validateLibraryBackupArchive(dir)).resolves.toMatchObject({
      status: "unavailable",
    });
  });

  it("reads v1/v2/v3 archives with legacy palette defaults, missing Collection parentId as null and missing Read-Aloud arrays as empty, requires v3 parentId, and rejects duplicate new records", async () => {
    const dir = createTempDir();
    const parts = makeParts();
    const legacyPalette = createLegacyHighlightPaletteArchiveRecords();
    const {
      highlightPalette: _highlightPalette,
      narrationSettings: _narrationSettings,
      pronunciationEntries: _pronunciationEntries,
      spokenPlaces: _spokenPlaces,
      ...v1ExpectedRecords
    } = parts.records;
    const v1Records = {
      ...v1ExpectedRecords,
      collections: v1ExpectedRecords.collections.map(({ parentId: _parentId, ...collection }) => ({
        ...collection,
      })),
    };
    const v1RecordsBytes = Buffer.from(JSON.stringify(v1Records), "utf8");
    const v1Manifest = {
      ...parts.manifest,
      formatVersion: 1,
      records: {
        path: "records.json",
        bytes: v1RecordsBytes.length,
        sha256: sha256(v1RecordsBytes),
      },
    };
    const v1Path = writeArchive(dir, "valid-v1.zip", [
      { name: "manifest.json", data: Buffer.from(JSON.stringify(v1Manifest), "utf8") },
      { name: "records.json", data: v1RecordsBytes },
      ...parts.entries.slice(2),
    ]);
    const v1 = await validateLibraryBackupArchive(v1Path);
    expect(v1.status).toBe("valid");
    if (v1.status !== "valid") {
      throw new Error("Expected valid v1 archive");
    }
    expect(v1.manifest.formatVersion).toBe(1);
    expect(v1.records).toEqual({
      ...v1ExpectedRecords,
      collections: [{ ...v1ExpectedRecords.collections[0], parentId: null, icon: null }],
      highlightPalette: legacyPalette,
      narrationSettings: [],
      pronunciationEntries: [],
      spokenPlaces: [],
    });
    expect(v1.records.collections[0]?.parentId).toBeNull();
    expect(v1.records.highlightPalette.map((record) => record.id)).toEqual([
      "botanical-sage",
      "seafoam-teal",
      "cerulean",
      "iris-plum",
      "coral-rose",
    ]);
    expect(v1.summary).toEqual({
      createdAt: "2026-12-20T10:00:00.000Z",
      books: 1,
      collections: 1,
      annotations: 2,
    });

    const v2MissingArraysManifest = {
      ...parts.manifest,
      formatVersion: 2,
      records: {
        path: "records.json",
        bytes: v1RecordsBytes.length,
        sha256: sha256(v1RecordsBytes),
      },
    };
    const v2MissingArraysPath = writeArchive(dir, "v2-missing-read-aloud.zip", [
      { name: "manifest.json", data: Buffer.from(JSON.stringify(v2MissingArraysManifest), "utf8") },
      { name: "records.json", data: v1RecordsBytes },
      ...parts.entries.slice(2),
    ]);
    const v2MissingArrays = await validateLibraryBackupArchive(v2MissingArraysPath);
    expect(v2MissingArrays.status).toBe("valid");
    if (v2MissingArrays.status === "valid") {
      expect(v2MissingArrays.manifest.formatVersion).toBe(2);
      expect(v2MissingArrays.records).toEqual({
        ...v1ExpectedRecords,
        collections: [{ ...v1ExpectedRecords.collections[0], parentId: null, icon: null }],
        highlightPalette: legacyPalette,
        narrationSettings: [],
        pronunciationEntries: [],
        spokenPlaces: [],
      });
      expect(v2MissingArrays.records.collections[0]?.parentId).toBeNull();
    }

    const { highlightPalette: _v3HighlightPalette, ...v3BaseRecords } = parts.records;
    const v3MissingParentIdBytes = Buffer.from(
      JSON.stringify({
        ...v3BaseRecords,
        collections: v1Records.collections,
      }),
      "utf8",
    );
    const v3MissingParentIdPath = writeArchive(
      dir,
      "v3-missing-parent-id.zip",
      entriesWithRecords(parts, v3MissingParentIdBytes),
    );
    await expect(validateLibraryBackupArchive(v3MissingParentIdPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-records",
    });

    const v4MissingPaletteBytes = Buffer.from(JSON.stringify(v1Records), "utf8");
    const v4MissingPalettePath = writeArchive(
      dir,
      "v4-missing-palette.zip",
      entriesWithRecords(parts, v4MissingPaletteBytes),
    );
    await expect(validateLibraryBackupArchive(v4MissingPalettePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-records",
    });

    const duplicateNarration = makeParts({
      records: makeRecords({
        narrationSettings: [
          {
            id: "book-real",
            bookId: "book-real",
            providerId: null,
            modelId: null,
            voiceId: null,
            speed: 1.25,
            expressiveness: null,
            createdAt: "2026-12-20T10:00:22.000Z",
            updatedAt: "2026-12-20T10:00:22.000Z",
            deletedAt: null,
            deviceId: "device-local",
          },
          {
            id: "book-real",
            bookId: "book-real",
            providerId: null,
            modelId: null,
            voiceId: null,
            speed: 1.5,
            expressiveness: null,
            createdAt: "2026-12-20T10:00:22.000Z",
            updatedAt: "2026-12-20T10:00:22.000Z",
            deletedAt: null,
            deviceId: "device-local",
          },
        ],
      }),
    });
    const duplicatePath = writeArchive(dir, "duplicate-narration.zip", duplicateNarration.entries);
    await expect(validateLibraryBackupArchive(duplicatePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "duplicate-record",
    });
  });

  it("validates frozen v1/v2/v3/v4 backup records fixtures with legacy null parentId, palette defaults, and v4 palette records", async () => {
    const dir = createTempDir();
    for (const version of [1, 2, 3, 4] as const) {
      const recordsBytes = readFileSync(
        new URL(`./fixtures/library-backup-v${version}-records.json`, import.meta.url),
      );
      const manifest = {
        format: LIBRARY_BACKUP_FORMAT,
        formatVersion: version,
        createdAt: "2026-12-20T10:00:00.000Z",
        appVersion: "0.1.0",
        records: {
          path: "records.json",
          bytes: recordsBytes.length,
          sha256: sha256(recordsBytes),
        },
        blobs: [],
      };
      const archivePath = writeArchive(dir, `frozen-v${version}.zip`, [
        { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest), "utf8") },
        { name: "records.json", data: recordsBytes },
      ]);
      const result = await validateLibraryBackupArchive(archivePath);
      expect(result.status).toBe("valid");
      if (result.status !== "valid") {
        throw new Error(`Expected valid frozen v${version} archive`);
      }
      expect(result.manifest.formatVersion).toBe(version);
      expect(result.records.collections[0]?.icon).toBeNull();
      if (version < 3) {
        expect(result.records.collections[0]?.parentId).toBeNull();
        expect(result.records.highlightPalette).toEqual(
          createLegacyHighlightPaletteArchiveRecords(),
        );
      } else if (version === 3) {
        expect(
          result.records.collections.map(({ id, parentId, deletedAt }) => ({
            id,
            parentId,
            deletedAt,
          })),
        ).toEqual([
          { id: "col-root", parentId: null, deletedAt: null },
          { id: "col-child", parentId: "col-root", deletedAt: null },
          {
            id: "col-deleted-child",
            parentId: "col-root",
            deletedAt: "2026-12-02T10:00:00.000Z",
          },
        ]);
        expect(result.records.highlightPalette).toEqual(
          createLegacyHighlightPaletteArchiveRecords(),
        );
      } else {
        expect(result.records.collections).toEqual([
          expect.objectContaining({ id: "col-root", parentId: null, deletedAt: null }),
        ]);
        expect(result.records.highlightPalette).toEqual([
          expect.objectContaining({
            id: "botanical-sage",
            name: "Botanical Sage",
            deletedAt: null,
          }),
          expect.objectContaining({
            id: "hlc-retired-rose",
            name: "Retired Rose",
            deletedAt: "2026-12-02T10:00:00.000Z",
          }),
        ]);
      }
    }
  });

  it("rejects corrupt/truncated zips, invalid JSON or schemas, duplicate records, and manifest mismatches", async () => {
    const dir = createTempDir();
    const parts = makeParts();
    const validPath = writeArchive(dir, "valid.zip", parts.entries);
    const validBytes = buildRawZip(parts.entries);

    const truncatedPath = join(dir, "truncated.zip");
    writeFileSync(truncatedPath, validBytes.subarray(0, Math.floor(validBytes.length / 2)));
    await expect(validateLibraryBackupArchive(truncatedPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "corrupt-archive",
    });

    const garbagePath = join(dir, "garbage.zip");
    writeFileSync(garbagePath, Buffer.from("not a zip archive"));
    await expect(validateLibraryBackupArchive(garbagePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "corrupt-archive",
    });

    const invalidManifestJson = writeArchive(dir, "bad-manifest-json.zip", [
      { name: "manifest.json", data: Buffer.from("{broken json") },
      ...parts.entries.slice(1),
    ]);
    await expect(validateLibraryBackupArchive(invalidManifestJson)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-json",
    });

    const invalidManifestSchema = writeArchive(
      dir,
      "bad-manifest-schema.zip",
      entriesWithManifest(parts, { ...parts.manifest, extra: true }),
    );
    await expect(validateLibraryBackupArchive(invalidManifestSchema)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-manifest",
    });

    const invalidRecordsJson = writeArchive(
      dir,
      "bad-records-json.zip",
      entriesWithRecords(parts, Buffer.from("{broken")),
    );
    await expect(validateLibraryBackupArchive(invalidRecordsJson)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-json",
    });

    const invalidRecordsSchema = writeArchive(
      dir,
      "bad-records-schema.zip",
      entriesWithRecords(parts, Buffer.from(JSON.stringify({ books: "wrong" }))),
    );
    await expect(validateLibraryBackupArchive(invalidRecordsSchema)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-records",
    });

    const duplicateRecords = makeParts({
      records: makeRecords({
        books: [makeBook(), makeBook({ title: "Duplicate ID" })],
      }),
    });
    const duplicatePath = writeArchive(dir, "duplicate-records.zip", duplicateRecords.entries);
    await expect(validateLibraryBackupArchive(duplicatePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "duplicate-record",
    });

    const sizeMismatchManifest = {
      ...parts.manifest,
      records: { ...(parts.manifest.records as Record<string, unknown>), bytes: 1 },
    };
    const sizeMismatchPath = writeArchive(
      dir,
      "manifest-size-mismatch.zip",
      entriesWithManifest(parts, sizeMismatchManifest),
    );
    await expect(validateLibraryBackupArchive(sizeMismatchPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "declared-size-mismatch",
    });

    const hashMismatchManifest = {
      ...parts.manifest,
      records: {
        ...(parts.manifest.records as Record<string, unknown>),
        sha256: PLACEHOLDER_SHA,
      },
    };
    const hashMismatchPath = writeArchive(
      dir,
      "manifest-hash-mismatch.zip",
      entriesWithManifest(parts, hashMismatchManifest),
    );
    await expect(validateLibraryBackupArchive(hashMismatchPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "checksum-mismatch",
    });

    const invalid = await validateLibraryBackupArchive(invalidManifestSchema);
    if (invalid.status === "invalid") {
      expect(invalid.message).not.toContain(SECRET_TEXT);
    }
    expect(validPath).toBeTruthy();
  });

  it("rejects traversal, absolute, backslash, directory, symlink, encrypted, unsupported, duplicate, extra, and missing entries", async () => {
    const dir = createTempDir();
    const parts = makeParts();
    const [manifestEntry, recordsEntry] = parts.entries;
    if (!manifestEntry || !recordsEntry) {
      throw new Error("Expected fixture manifest and records entries");
    }

    const unsafeEntryCases: Array<{ name: string; entries: RawZipEntry[] }> = [
      {
        name: "traversal",
        entries: [...parts.entries, { name: "../evil.txt", data: Buffer.from("evil") }],
      },
      {
        name: "absolute",
        entries: [...parts.entries, { name: "/abs.txt", data: Buffer.from("evil") }],
      },
      {
        name: "backslash",
        entries: [...parts.entries, { name: "blobs\\evil.epub", data: Buffer.from("evil") }],
      },
      {
        name: "directory-entry",
        entries: [...parts.entries, { name: "blobs/", data: Buffer.alloc(0) }],
      },
      {
        name: "symlink-entry",
        entries: [
          ...parts.entries,
          {
            name: `blobs/epubs/${PLACEHOLDER_SHA}.epub`,
            data: Buffer.from("link-target"),
            externalFileAttributes: (0o120777 << 16) >>> 0,
          },
        ],
      },
      {
        name: "encrypted-entry",
        entries: [manifestEntry, { ...recordsEntry, flags: 0x0801 }, ...parts.entries.slice(2)],
      },
      {
        name: "unsupported-compression",
        entries: [
          ...parts.entries,
          { name: "extra.bin", data: Buffer.from("x"), compressionMethod: 99 },
        ],
      },
      {
        name: "duplicate-entry",
        entries: [...parts.entries, { ...manifestEntry }],
      },
      {
        name: "unexpected-entry",
        entries: [...parts.entries, { name: "extra.txt", data: Buffer.from("extra") }],
      },
      {
        name: "missing-manifest",
        entries: parts.entries.slice(1),
      },
      {
        name: "missing-records",
        entries: parts.entries.filter((entry) => entry.name !== "records.json"),
      },
    ];

    for (const testCase of unsafeEntryCases) {
      const archivePath = writeArchive(dir, `${testCase.name}.zip`, testCase.entries);
      const result = await validateLibraryBackupArchive(archivePath);
      expect(result.status, testCase.name).toBe("invalid");
      if (result.status === "invalid") {
        expect(result.message, testCase.name).not.toContain("evil");
        expect(result.message, testCase.name).not.toContain("../");
        expect(result.message, testCase.name).not.toContain(SECRET_TEXT);
      }
    }
  });

  it("enforces entry, archive, manifest, records, blob, total, and compression-ratio caps", async () => {
    const dir = createTempDir();
    const parts = makeParts();
    const validPath = writeArchive(dir, "valid.zip", parts.entries);
    const validSize = buildRawZip(parts.entries).length;
    const totalUncompressed =
      parts.manifestBytes.length +
      parts.recordsBytes.length +
      EPUB_BYTES.length +
      COVER_BYTES.length;

    await expect(
      validateLibraryBackupArchive(validPath, {
        limits: { maxArchiveBytes: validSize - 1 },
      }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });
    await expect(
      validateLibraryBackupArchive(validPath, { limits: { maxEntries: 3 } }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });
    await expect(
      validateLibraryBackupArchive(validPath, { limits: { maxManifestBytes: 10 } }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });
    await expect(
      validateLibraryBackupArchive(validPath, { limits: { maxRecordsBytes: 10 } }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });
    await expect(
      validateLibraryBackupArchive(validPath, {
        limits: { maxBlobBytes: EPUB_BYTES.length - 1 },
      }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });
    await expect(
      validateLibraryBackupArchive(validPath, {
        limits: { maxTotalBytes: totalUncompressed - 1 },
      }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });

    const ratioRecords = makeRecords();
    const ratioParts = makeParts({ records: ratioRecords });
    const largeRepeated = Buffer.alloc(1_000, 0x41);
    const largeSha = sha256(largeRepeated);
    const ratioManifest = {
      ...ratioParts.manifest,
      blobs: [
        {
          kind: "epub",
          path: `blobs/epubs/${largeSha}.epub`,
          sha256: largeSha,
          bytes: largeRepeated.length,
        },
      ],
    };
    const ratioBook = makeBook({
      epubSha256: largeSha,
      coverSha256: null,
      coverExt: null,
    });
    const ratioRecordsBytes = Buffer.from(
      JSON.stringify(makeRecords({ books: [ratioBook] })),
      "utf8",
    );
    const ratioEntries: RawZipEntry[] = [
      {
        name: "manifest.json",
        data: Buffer.from(
          JSON.stringify({
            ...ratioManifest,
            records: {
              path: "records.json",
              bytes: ratioRecordsBytes.length,
              sha256: sha256(ratioRecordsBytes),
            },
          }),
        ),
      },
      { name: "records.json", data: ratioRecordsBytes },
      {
        name: `blobs/epubs/${largeSha}.epub`,
        data: largeRepeated,
        compressionMethod: 8,
      },
    ];
    const ratioPath = writeArchive(dir, "ratio.zip", ratioEntries);
    await expect(
      validateLibraryBackupArchive(ratioPath, { limits: { maxCompressionRatio: 10 } }),
    ).resolves.toMatchObject({ status: "invalid", reason: "compression-ratio" });
    await expect(validateLibraryBackupArchive(ratioPath)).resolves.toMatchObject({
      status: "valid",
    });

    // Declared compressed entry size that disagrees with actual decompressed bytes is rejected.
    const declaredMismatchParts = makeParts();
    const declaredMismatchEntries = declaredMismatchParts.entries.map((entry, index) =>
      index === 2
        ? { ...entry, compressionMethod: 8, declaredUncompressedSize: EPUB_BYTES.length + 5 }
        : entry,
    );
    const declaredMismatchPath = writeArchive(
      dir,
      "declared-mismatch.zip",
      declaredMismatchEntries,
    );
    await expect(validateLibraryBackupArchive(declaredMismatchPath)).resolves.toMatchObject({
      status: "invalid",
    });

    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxManifestBytes).toBeGreaterThanOrEqual(
      1024 * 1024,
    );
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxRecordsBytes).toBeGreaterThanOrEqual(
      16 * 1024 * 1024,
    );
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxTotalBytes).toBeGreaterThanOrEqual(
      DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxBlobBytes,
    );
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxCompressionRatio).toBeGreaterThanOrEqual(50);
  });

  it("requires exact active blob references, rejects extra/undeclared blobs, and verifies hashes and sizes", async () => {
    const dir = createTempDir();
    const parts = makeParts();

    const missingBlobPath = writeArchive(
      dir,
      "missing-blob-entry.zip",
      parts.entries.filter((entry) => !entry.name.startsWith("blobs/")),
    );
    await expect(validateLibraryBackupArchive(missingBlobPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "missing-blob",
    });

    const extraEntryPath = writeArchive(dir, "extra-blob-entry.zip", [
      ...parts.entries,
      {
        name: `blobs/epubs/${PLACEHOLDER_SHA}.epub`,
        data: Buffer.from("undeclared-blob"),
      },
    ]);
    await expect(validateLibraryBackupArchive(extraEntryPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "extra-blob",
    });

    const unreferencedBytes = Buffer.from("unreferenced-blob-bytes");
    const unreferencedSha = sha256(unreferencedBytes);
    const unreferencedManifest = {
      ...parts.manifest,
      blobs: [
        ...(parts.manifest.blobs as unknown[]),
        {
          kind: "epub",
          path: `blobs/epubs/${unreferencedSha}.epub`,
          sha256: unreferencedSha,
          bytes: unreferencedBytes.length,
        },
      ],
    };
    const unreferencedPath = writeArchive(
      dir,
      "unreferenced-manifest-blob.zip",
      entriesWithManifest(parts, unreferencedManifest, [
        { name: `blobs/epubs/${unreferencedSha}.epub`, data: unreferencedBytes },
      ]),
    );
    await expect(validateLibraryBackupArchive(unreferencedPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "extra-blob",
    });

    const tamperedSameLength = Buffer.from(EPUB_BYTES.map((byte) => byte ^ 0x55));
    const tamperedBlobEntries = parts.entries.map((entry) =>
      entry.name === `blobs/epubs/${EPUB_SHA}.epub`
        ? { ...entry, data: tamperedSameLength }
        : entry,
    );
    const tamperedBlobPath = writeArchive(dir, "tampered-blob.zip", tamperedBlobEntries);
    await expect(validateLibraryBackupArchive(tamperedBlobPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "checksum-mismatch",
    });

    const wrongBlobBytesManifest = {
      ...parts.manifest,
      blobs: (parts.manifest.blobs as Array<Record<string, unknown>>).map((blob, index) =>
        index === 0 ? { ...blob, bytes: (blob.bytes as number) + 1 } : blob,
      ),
    };
    const wrongBlobBytesPath = writeArchive(
      dir,
      "wrong-blob-bytes.zip",
      entriesWithManifest(parts, wrongBlobBytesManifest),
    );
    await expect(validateLibraryBackupArchive(wrongBlobBytesPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "declared-size-mismatch",
    });

    const tombstoneBook = makeBook({
      id: "book-tombstone",
      epubSha256: PLACEHOLDER_SHA,
      coverSha256: null,
      coverExt: null,
      deletedAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
    });
    const tombstoneParts = makeParts({
      records: makeRecords({ books: [makeBook(), tombstoneBook] }),
    });
    const tombstonePath = writeArchive(dir, "tombstone-without-blob.zip", tombstoneParts.entries);
    const tombstoneResult = await validateLibraryBackupArchive(tombstonePath);
    expect(tombstoneResult.status).toBe("valid");
    if (tombstoneResult.status === "valid") {
      expect(tombstoneResult.summary.books).toBe(1);
      expect(tombstoneResult.records.books).toHaveLength(2);
    }
  });

  it("staging rejects malicious or corrupt archives without writing outside staging and cleans temp files", async () => {
    const root = createTempDir();
    const stagingDir = join(root, "staging");
    mkdirSync(stagingDir);
    const parts = makeParts();
    const tamperedBytes = Buffer.from(EPUB_BYTES.map((byte) => byte ^ 0xff));
    const tamperedBlobEntries = parts.entries.map((entry) =>
      entry.name === `blobs/epubs/${EPUB_SHA}.epub` ? { ...entry, data: tamperedBytes } : entry,
    );
    const archivePath = writeArchive(root, "tampered.zip", tamperedBlobEntries);

    const beforeRootEntries = readdirSync(root).sort();
    const result = await stageLibraryBackupArchive(archivePath, { stagingDir });
    expect(result).toMatchObject({ status: "invalid", reason: "checksum-mismatch" });
    expect(readdirSync(stagingDir)).toEqual([]);
    expect(readdirSync(root).sort()).toEqual(beforeRootEntries);
    expect(existsSync(join(root, "evil.txt"))).toBe(false);
    expect(existsSync(join(root, "blobs"))).toBe(false);
    void beforeRootEntries;
  });

  it("has default limits that reject impossible sizes without truncation", () => {
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxEntries).toBeGreaterThanOrEqual(1000);
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxArchiveBytes).toBeGreaterThanOrEqual(
      1024 * 1024 * 1024,
    );
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxBlobBytes).toBeGreaterThanOrEqual(
      100 * 1024 * 1024,
    );
  });
});
