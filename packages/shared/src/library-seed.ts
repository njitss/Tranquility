import type { Book, Bookmark, Collection, Highlight, Note } from "./library.js";

export const SEED_COLLECTIONS: readonly Collection[] = [];

export const SEED_BOOKS: readonly Book[] = [
  {
    id: "book-welcome-to-tranquility",
    title: "Welcome to Tranquility",
    author: "Tranquility",
    category: "Guide",
    coverTone: "sage",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: [],
    totalPages: 3,
    currentPage: 1,
    progressPercent: 0,
    currentChapterId: "welcome-ch-01",
    currentCfi: "epubcfi(/6/2!/4/2/1:0)",
    resumeQuote:
      "Tranquility brings together a calm EPUB Reading Room and local Read-Aloud playback on your desktop.",
    pendingBlobs: [],
    annotationCount: 0,
    addedAt: "2026-12-17T00:00:00.000Z",
    lastOpenedAt: null,
    chapters: [
      {
        id: "welcome-ch-01",
        title: "Getting Started",
        order: 1,
        startPage: 1,
        endPage: 1,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: [
              "Tranquility brings together a calm EPUB Reading Room and local Read-Aloud playback on your desktop.",
              "Import EPUB books into your Library with the + button, and group volumes into Collections from the sidebar or each book's options menu.",
              "Open any volume in its own Reading Room window, then hover near the top-right corner and choose Aa to customize themes, typography, spacing, and margins.",
            ],
          },
        ],
      },
      {
        id: "welcome-ch-02",
        title: "Reading & Annotations",
        order: 2,
        startPage: 2,
        endPage: 2,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 2,
            cfi: "epubcfi(/6/4!/4/2/1:0)",
            paragraphs: [
              "Turn pages with the left and right arrow keys, the Space bar, or the edge chevrons along either side of the Reading Room.",
              "Highlight any Passage in five calm colors, attach personal Notes, or look up definitions right inside the reading flow.",
              "Save Bookmarks from the header controls and review all Annotations grouped by chapter whenever you want to revisit a Passage.",
            ],
          },
        ],
      },
      {
        id: "welcome-ch-03",
        title: "Read-Aloud & Settings",
        order: 3,
        startPage: 3,
        endPage: 3,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 3,
            cfi: "epubcfi(/6/6!/4/2/1:0)",
            paragraphs: [
              "Open Settings from the Library sidebar to choose a Speech Engine (Kokoro, Qwen3-TTS, or Apple Voices) along with playback speed and volume.",
              "In imported EPUB books, start Read-Aloud from the bottom-right control or directly from any Passage menu.",
              "While listening, pause, step between sentences, or stop playback at any time from the floating Overlay Pill.",
            ],
          },
        ],
      },
    ],
  },
];

export const SEED_HIGHLIGHTS: readonly Highlight[] = [];

export const SEED_NOTES: readonly Note[] = [];

export const SEED_BOOKMARKS: readonly Bookmark[] = [];
