import type { Book, LibrarySeedData } from "@tranquility/shared";

import Database from "better-sqlite3";

export const REAL_SHA = "a".repeat(64);
export const REMOTE_DEVICE = "device-remote";

export const REAL_BOOK: Book = {
  id: "book-real",
  title: "Real Imported Book",
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256: REAL_SHA,
  coverSha256: null,
  coverExt: null,
  collectionIds: ["col-real"],
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "chapter-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  pendingBlobs: [],
  resumeQuote: "A quiet desk.",
  annotationCount: 0,
  addedAt: "2026-11-16T08:00:00.000Z",
  lastOpenedAt: "2026-12-10T09:30:00.000Z",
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
};

export const LOCAL_SEED_BOOK: Book = {
  ...REAL_BOOK,
  id: "book-local-seed",
  title: "Starter Seed Book",
  epubSha256: null,
  collectionIds: [],
};

export const SYNC_FIXTURE_SEED: LibrarySeedData = {
  books: [REAL_BOOK, LOCAL_SEED_BOOK],
  collections: [
    {
      id: "col-real",
      name: "Field Notes",
      parentId: null,
      createdAt: "2026-11-15T10:00:00.000Z",
    },
  ],
  highlights: [
    {
      id: "hl-real",
      type: "highlight",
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
    },
  ],
  notes: [
    {
      id: "note-real",
      type: "note",
      bookId: "book-real",
      highlightId: "hl-real",
      body: "Opening image.",
      createdAt: "2026-12-09T19:12:00.000Z",
      updatedAt: "2026-12-09T19:12:00.000Z",
    },
  ],
  bookmarks: [
    {
      id: "bm-real",
      type: "bookmark",
      bookId: "book-real",
      anchor: {
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        chapterId: "chapter-1",
        pageNumber: 12,
      },
      label: "Chapter stop",
      createdAt: "2026-12-10T09:30:00.000Z",
    },
  ],
};
