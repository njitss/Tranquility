import { createHash } from "node:crypto";

import { deflateRawSync } from "node:zlib";
import type { SyncBookRecord, SyncRecords } from "@tranquility/shared";
import { LIBRARY_BACKUP_FORMAT, LIBRARY_BACKUP_FORMAT_VERSION } from "@tranquility/shared";

export const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

export const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}
export function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface RawZipEntry {
  readonly name: string;
  readonly data: Buffer;
  readonly compressionMethod?: number;
  readonly flags?: number;
  readonly externalFileAttributes?: number;
  readonly declaredUncompressedSize?: number;
}

export function buildRawZip(entries: readonly RawZipEntry[]): Buffer {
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

export const EPUB_BYTES = Buffer.from("validation-fixture-epub-bytes");
export const COVER_BYTES = Buffer.from("validation-fixture-cover-bytes");
export const EPUB_SHA = sha256(EPUB_BYTES);
export const COVER_SHA = sha256(COVER_BYTES);
export const PLACEHOLDER_SHA = "0".repeat(64);
export const SECRET_TEXT = "Secret annotation text that must never appear in errors";

export const makeBook = (overrides: Partial<SyncBookRecord> = {}): SyncBookRecord => ({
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

export const makeRecords = (overrides: Partial<SyncRecords> = {}): SyncRecords => ({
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
  voices: [],
  ...overrides,
});

export interface FixtureManifestBlob {
  kind: "epub" | "cover" | "voice";
  path: string;
  sha256: string;
  bytes: number;
  ext?: string;
  [key: string]: unknown;
}

export interface FixtureManifest {
  format: string;
  formatVersion: number;
  createdAt: string;
  appVersion: string;
  records: {
    path: string;
    bytes: number;
    sha256: string;
    [key: string]: unknown;
  };
  blobs: FixtureManifestBlob[];
  [key: string]: unknown;
}

export interface FixtureParts {
  manifest: FixtureManifest;
  records: SyncRecords;
  recordsBytes: Buffer;
  manifestBytes: Buffer;
  entries: RawZipEntry[];
}

export function makeParts(overrides: { records?: SyncRecords } = {}): FixtureParts {
  const records = overrides.records ?? makeRecords();
  const recordsBytes = Buffer.from(JSON.stringify(records), "utf8");
  const manifest: FixtureManifest = {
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

export function entriesWithManifest(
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

export function entriesWithRecords(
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
