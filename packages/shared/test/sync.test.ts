import { describe, expect, it } from "vitest";
import {
  SYNC_ENTITY_NAMES,
  SyncBookCollectionRecordSchema,
  SyncBookRecordSchema,
  SyncBookmarkRecordSchema,
  SyncCollectionRecordSchema,
  SyncHighlightRecordSchema,
  SyncNoteRecordSchema,
  SyncPronunciationEntryRecordSchema,
  SyncRecordsSchema,
} from "../src/index.js";

const REAL_SHA = "a".repeat(64);
const COVER_SHA = "b".repeat(64);

const baseBook = {
  id: "book-1",
  title: "Lanterns at Dusk",
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage" as const,
  epubSha256: REAL_SHA,
  coverSha256: null,
  coverExt: null,
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "ch-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  resumeQuote: "A quiet desk.",
  chapters: [
    {
      id: "ch-1",
      title: "I. Morning",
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
};

const baseCollection = {
  id: "col-1",
  name: "Field Notes",
  createdAt: "2026-11-15T10:00:00.000Z",
  updatedAt: "2026-11-15T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

const baseBookCollection = {
  id: "book-1::col-1",
  bookId: "book-1",
  collectionId: "col-1",
  createdAt: "2026-11-15T10:00:00.000Z",
  updatedAt: "2026-11-15T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

const baseHighlight = {
  id: "hl-1",
  bookId: "book-1",
  color: "botanical-sage" as const,
  anchor: {
    cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
    chapterId: "ch-1",
    pageNumber: 1,
    quote: "Early light",
  },
  createdAt: "2026-12-09T19:10:00.000Z",
  updatedAt: "2026-12-09T19:10:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

const baseNote = {
  id: "note-1",
  bookId: "book-1",
  highlightId: "hl-1",
  body: "Opening image.",
  createdAt: "2026-12-09T19:12:00.000Z",
  updatedAt: "2026-12-09T19:12:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

const baseBookmark = {
  id: "bm-1",
  bookId: "book-1",
  anchor: {
    cfi: "epubcfi(/6/4!/4/2/1:0)",
    chapterId: "ch-1",
    pageNumber: 12,
  },
  label: "Chapter stop",
  createdAt: "2026-12-10T09:30:00.000Z",
  updatedAt: "2026-12-10T09:30:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

describe("Sync record contracts", () => {
  it("declares the explicit syncable entity allowlist", () => {
    expect(SYNC_ENTITY_NAMES).toEqual([
      "books",
      "collections",
      "bookCollections",
      "highlights",
      "notes",
      "bookmarks",
      "pronunciationEntries",
    ]);
  });

  it("validates stored-field projections with sync metadata and tombstones", () => {
    expect(SyncBookRecordSchema.parse(baseBook)).toEqual(baseBook);
    expect(
      SyncBookRecordSchema.parse({
        ...baseBook,
        coverSha256: COVER_SHA,
        coverExt: "png",
        deletedAt: "2026-12-11T09:30:00.000Z",
        updatedAt: "2026-12-11T09:30:00.000Z",
      }),
    ).toMatchObject({
      coverSha256: COVER_SHA,
      coverExt: "png",
      deletedAt: "2026-12-11T09:30:00.000Z",
      deviceId: "device-local",
    });
    expect(SyncCollectionRecordSchema.parse(baseCollection)).toEqual(baseCollection);
    expect(SyncBookCollectionRecordSchema.parse(baseBookCollection)).toEqual(baseBookCollection);
    expect(SyncHighlightRecordSchema.parse(baseHighlight)).toEqual(baseHighlight);
    expect(SyncNoteRecordSchema.parse(baseNote)).toEqual(baseNote);
    expect(SyncBookmarkRecordSchema.parse(baseBookmark)).toEqual(baseBookmark);
    expect(
      SyncBookmarkRecordSchema.parse({
        ...baseBookmark,
        label: null,
        deletedAt: "2026-12-11T09:30:00.000Z",
      }),
    ).toMatchObject({ label: null, deletedAt: "2026-12-11T09:30:00.000Z" });

    const basePronunciationEntry = {
      id: "pronunciation::global::siobhan",
      bookId: null,
      phrase: "Siobhan",
      respelling: "Shiv-awn",
      createdAt: "2026-12-10T09:30:00.000Z",
      updatedAt: "2026-12-10T09:30:00.000Z",
      deletedAt: null,
      deviceId: "device-local",
    };
    expect(SyncPronunciationEntryRecordSchema.parse(basePronunciationEntry)).toEqual(
      basePronunciationEntry,
    );

    const records = SyncRecordsSchema.parse({
      books: [baseBook],
      collections: [baseCollection],
      bookCollections: [baseBookCollection],
      highlights: [baseHighlight],
      notes: [baseNote],
      bookmarks: [baseBookmark],
      pronunciationEntries: [basePronunciationEntry],
    });
    expect(records.books).toHaveLength(1);
    expect(records.bookmarks).toHaveLength(1);
    expect(records.pronunciationEntries).toHaveLength(1);
  });

  it("rejects seed/local-only books, malformed hashes, inconsistent covers, and raw fields", () => {
    expect(() => SyncBookRecordSchema.parse({ ...baseBook, epubSha256: null })).toThrow();
    expect(() => SyncBookRecordSchema.parse({ ...baseBook, epubSha256: "not-a-sha" })).toThrow();
    expect(() =>
      SyncBookRecordSchema.parse({
        ...baseBook,
        coverSha256: COVER_SHA,
        coverExt: null,
      }),
    ).toThrow();
    expect(() =>
      SyncBookRecordSchema.parse({ ...baseBook, coverSha256: null, coverExt: "png" }),
    ).toThrow();
    expect(() =>
      SyncBookRecordSchema.parse({ ...baseBook, coverSha256: COVER_SHA, coverExt: "exe" }),
    ).toThrow();
    expect(() => SyncBookRecordSchema.parse({ ...baseBook, updatedAt: undefined })).toThrow();
    expect(() => SyncBookRecordSchema.parse({ ...baseBook, deviceId: "" })).toThrow();
    expect(() => SyncBookRecordSchema.parse({ ...baseBook, collectionIds: ["col-1"] })).toThrow();
    expect(() =>
      SyncRecordsSchema.parse({
        books: [baseBook],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        readerFormatting: [baseCollection],
      }),
    ).toThrow();
    expect(() =>
      SyncBookCollectionRecordSchema.parse({
        ...baseBookCollection,
        id: "not-deterministic",
      }),
    ).toThrow();
  });
});
