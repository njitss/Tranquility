import {
  type Book,
  type Bookmark,
  type Collection,
  type Highlight,
  InMemoryLibraryRepository,
  type LibrarySeedData,
  type Note,
} from "@tranquility/shared";

export const TEST_COLLECTIONS: readonly Collection[] = [
  {
    id: "col-alpha",
    name: "Field Notes",
    createdAt: "2026-11-15T10:00:00.000Z",
  },
  {
    id: "col-beta",
    name: "Craft & Design",
    createdAt: "2026-11-18T11:30:00.000Z",
  },
];

export const TEST_BOOKS: readonly Book[] = [
  {
    id: "book-sample-1",
    title: "Lanterns at Dusk",
    author: "Clara Vance",
    category: "Essays",
    coverTone: "sage",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: ["col-alpha"],
    totalPages: 60,
    currentPage: 12,
    progressPercent: 20,
    currentChapterId: "sample-1-ch-02",
    currentCfi: "epubcfi(/6/4!/4/2/1:0)",
    resumeQuote:
      "A quiet desk by a north window keeps morning thoughts steady and unhurried throughout the day.",
    annotationCount: 0,
    addedAt: "2026-11-16T08:00:00.000Z",
    lastOpenedAt: "2026-12-10T09:30:00.000Z",
    chapters: [
      {
        id: "sample-1-ch-01",
        title: "I. Morning Light",
        order: 1,
        startPage: 1,
        endPage: 5,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: [
              "Early light enters the room before the street wakes, tracing quiet lines across wooden tables.",
              "Every notebook starts with a clear margin and a patient breath.",
            ],
          },
          {
            pageNumber: 2,
            cfi: "epubcfi(/6/2!/4/4/1:0)",
            paragraphs: ["Steady attention gathers small details into a coherent sense of place."],
          },
        ],
      },
      {
        id: "sample-1-ch-01-sub",
        title: "The North Window",
        order: 2,
        startPage: 3,
        endPage: 5,
        parentChapterId: "sample-1-ch-01",
        pages: [
          {
            pageNumber: 3,
            cfi: "epubcfi(/6/3!/4/2/1:0)",
            paragraphs: [
              "Indirect daylight avoids harsh glare and lets paper textures remain legible until evening.",
            ],
          },
        ],
      },
      {
        id: "sample-1-ch-02",
        title: "II. Quiet Corners",
        order: 3,
        startPage: 12,
        endPage: 15,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 12,
            cfi: "epubcfi(/6/4!/4/2/1:0)",
            paragraphs: [
              "A quiet desk by a north window keeps morning thoughts steady and unhurried throughout the day.",
              "Warm lamplight across cedar shelves invites slow reading and careful reflection before dusk.",
            ],
          },
          {
            pageNumber: 13,
            cfi: "epubcfi(/6/4!/4/4/1:0)",
            paragraphs: [
              "Two steady pages side by side leave ample breathing room around every sentence.",
            ],
          },
        ],
      },
      {
        id: "sample-1-ch-03",
        title: "III. Evening Calm",
        order: 4,
        startPage: 24,
        endPage: 60,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 24,
            cfi: "epubcfi(/6/6!/4/2/1:0)",
            paragraphs: [
              "Closing a book at dusk leaves the mind unhurried and ready for tomorrow.",
            ],
          },
        ],
      },
    ],
  },
  {
    id: "book-sample-2",
    title: "Harbor Sketches",
    author: "Julian Mercer",
    category: "Fiction",
    coverTone: "terracotta",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: ["col-beta"],
    totalPages: 40,
    currentPage: 40,
    progressPercent: 100,
    currentChapterId: "sample-2-ch-01",
    currentCfi: "epubcfi(/6/2!/4/2/1:0)",
    resumeQuote: "Fog lifts from the timber pier while bell buoys mark the turning tide.",
    annotationCount: 0,
    addedAt: "2026-11-10T16:45:00.000Z",
    lastOpenedAt: "2026-12-08T14:20:00.000Z",
    chapters: [
      {
        id: "sample-2-ch-01",
        title: "I. Low Tide",
        order: 1,
        startPage: 40,
        endPage: 40,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 40,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: ["Fog lifts from the timber pier while bell buoys mark the turning tide."],
          },
        ],
      },
    ],
  },
  {
    id: "book-sample-3",
    title: "Quiet Workshops",
    author: "Nora Lind",
    category: "Design",
    coverTone: "plum",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: ["col-beta"],
    totalPages: 100,
    currentPage: 1,
    progressPercent: 0,
    currentChapterId: "sample-3-ch-01",
    currentCfi: null,
    annotationCount: 0,
    addedAt: "2026-12-09T12:00:00.000Z",
    lastOpenedAt: null,
    chapters: [
      {
        id: "sample-3-ch-01",
        title: "Tools and Timber",
        order: 1,
        startPage: 1,
        endPage: 10,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: ["Hand planes rest along a pine bench waiting for morning grain work."],
          },
        ],
      },
    ],
  },
  {
    id: "book-sample-4",
    title: "Paper and Ink",
    author: "Soren Holt",
    category: "Criticism",
    coverTone: "ochre",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: ["col-alpha"],
    totalPages: 50,
    currentPage: 17,
    progressPercent: 34,
    currentChapterId: "sample-4-ch-01",
    currentCfi: "epubcfi(/6/2!/4/2/1:0)",
    annotationCount: 0,
    addedAt: "2026-11-22T09:00:00.000Z",
    lastOpenedAt: "2026-12-07T21:00:00.000Z",
    chapters: [
      {
        id: "sample-4-ch-01",
        title: "I. Grain and Margin",
        order: 1,
        startPage: 1,
        endPage: 50,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 17,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: ["Generous outer margins frame dark type like quiet snow around a path."],
          },
        ],
      },
    ],
  },
];

export const TEST_HIGHLIGHTS: readonly Highlight[] = [
  {
    id: "hl-sample-1",
    type: "highlight",
    bookId: "book-sample-1",
    color: "botanical-sage",
    anchor: {
      cfi: "epubcfi(/6/4!/4/2,/1:0,/1:95)",
      chapterId: "sample-1-ch-02",
      pageNumber: 12,
      textOffset: 0,
      quote:
        "A quiet desk by a north window keeps morning thoughts steady and unhurried throughout the day.",
    },
    createdAt: "2026-12-09T19:10:00.000Z",
    updatedAt: "2026-12-09T19:10:00.000Z",
  },
  {
    id: "hl-sample-2",
    type: "highlight",
    bookId: "book-sample-1",
    color: "cerulean",
    anchor: {
      cfi: "epubcfi(/6/4!/4/4,/1:0,/1:80)",
      chapterId: "sample-1-ch-02",
      pageNumber: 13,
      textOffset: 0,
      quote: "Two steady pages side by side leave ample breathing room around every sentence.",
    },
    createdAt: "2026-12-09T19:18:00.000Z",
    updatedAt: "2026-12-09T19:18:00.000Z",
  },
  {
    id: "hl-sample-3",
    type: "highlight",
    bookId: "book-sample-1",
    color: "iris-plum",
    anchor: {
      cfi: "epubcfi(/6/2!/4/2,/1:0,/1:58)",
      chapterId: "sample-1-ch-01",
      pageNumber: 1,
      textOffset: 0,
      quote: "Early light enters the room before the street wakes, tracing",
    },
    createdAt: "2026-12-07T16:05:00.000Z",
    updatedAt: "2026-12-07T16:05:00.000Z",
  },
];

export const TEST_NOTES: readonly Note[] = [
  {
    id: "note-sample-1",
    type: "note",
    bookId: "book-sample-1",
    highlightId: "hl-sample-1",
    body: "Natural daylight reduces visual strain during morning study.",
    createdAt: "2026-12-09T19:12:00.000Z",
    updatedAt: "2026-12-09T19:12:00.000Z",
  },
];

export const TEST_BOOKMARKS: readonly Bookmark[] = [
  {
    id: "bm-sample-1",
    type: "bookmark",
    bookId: "book-sample-1",
    anchor: {
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      chapterId: "sample-1-ch-02",
      pageNumber: 12,
    },
    label: "II. Quiet Corners · p. 12",
    createdAt: "2026-12-10T09:30:00.000Z",
  },
];

export const TEST_LIBRARY_SEED: LibrarySeedData = {
  books: TEST_BOOKS,
  collections: TEST_COLLECTIONS,
  highlights: TEST_HIGHLIGHTS,
  notes: TEST_NOTES,
  bookmarks: TEST_BOOKMARKS,
};

export function createTestLibraryRepository(
  overrides?: Partial<LibrarySeedData>,
): InMemoryLibraryRepository {
  return new InMemoryLibraryRepository({
    ...TEST_LIBRARY_SEED,
    ...overrides,
  });
}
