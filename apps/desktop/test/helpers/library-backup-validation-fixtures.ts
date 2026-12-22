import { createHash } from "node:crypto";

import type { SyncBookRecord, SyncRecords } from "@tranquility/shared";
import { LIBRARY_BACKUP_FORMAT, LIBRARY_BACKUP_FORMAT_VERSION } from "@tranquility/shared";
import type { RawZipEntry } from "./zip-test-helper.js";

export {
  buildRawZip,
  CRC_TABLE,
  crc32,
  type RawZipEntry,
} from "./zip-test-helper.js";

export const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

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
