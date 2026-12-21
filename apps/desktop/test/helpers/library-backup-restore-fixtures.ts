import { createHash } from "node:crypto";

import type {
  Book,
  LibraryBackupRecords,
  SyncBookRecord,
  SyncCollectionRecord,
  SyncCustomVoiceRecord,
} from "@tranquility/shared";

export const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");
export const EPUB_BYTES = Buffer.from("local-restore-epub-bytes");
export const COVER_BYTES = Buffer.from("local-restore-cover-bytes");
export const ARCHIVE_EPUB_BYTES = Buffer.from("archive-restore-epub-bytes");
export const ARCHIVE_COVER_BYTES = Buffer.from("archive-restore-cover-bytes");
export const LOCAL_EPUB_SHA = sha256(EPUB_BYTES);
export const LOCAL_COVER_SHA = sha256(COVER_BYTES);
export const ARCHIVE_EPUB_SHA = sha256(ARCHIVE_EPUB_BYTES);
export const ARCHIVE_COVER_SHA = sha256(ARCHIVE_COVER_BYTES);
export const REMOTE_DEVICE = "archive-device";

export const makeBook = (id: string, overrides: Partial<Book> = {}): Book => ({
  id,
  title: `Book ${id}`,
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256: LOCAL_EPUB_SHA,
  coverSha256: LOCAL_COVER_SHA,
  coverExt: "png",
  collectionIds: [],
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "chapter-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  pendingBlobs: [],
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
  ...overrides,
});

export const makeArchiveBook = (
  id: string,
  overrides: Partial<SyncBookRecord> = {},
): SyncBookRecord => {
  const book = makeBook(id, {
    title: `Archive ${id}`,
    epubSha256: ARCHIVE_EPUB_SHA,
    coverSha256: ARCHIVE_COVER_SHA,
    coverExt: "png",
  });
  return {
    id: book.id,
    title: book.title,
    author: book.author,
    category: book.category,
    coverTone: book.coverTone,
    epubSha256: book.epubSha256 as string,
    coverSha256: book.coverSha256,
    coverExt: book.coverExt,
    totalPages: book.totalPages,
    currentPage: book.currentPage,
    progressPercent: book.progressPercent,
    currentChapterId: book.currentChapterId,
    currentCfi: book.currentCfi,
    ...(book.resumeQuote ? { resumeQuote: book.resumeQuote } : {}),
    chapters: book.chapters,
    addedAt: "2026-11-01T08:00:00.000Z",
    lastOpenedAt: "2026-11-02T09:30:00.000Z",
    updatedAt: "2026-11-03T09:30:00.000Z",
    deletedAt: null,
    deviceId: REMOTE_DEVICE,
    ...overrides,
  };
};

export const makeArchiveCollection = (
  id: string,
  overrides: Partial<SyncCollectionRecord> = {},
): SyncCollectionRecord => ({
  id,
  name: `Archive Collection ${id}`,
  parentId: null,
  icon: null,
  createdAt: "2026-11-04T10:00:00.000Z",
  updatedAt: "2026-11-05T10:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
  ...overrides,
});

export const makeArchiveVoice = (
  id: string,
  audioSha256: string,
  overrides: Partial<SyncCustomVoiceRecord> = {},
): SyncCustomVoiceRecord => ({
  id,
  name: `Archive ${id}`,
  language: "en",
  source: "designed",
  description: "Warm narration",
  refText: "Good evening.",
  orbPalette: "sage",
  orbSeed: 4.2,
  durationSec: 4,
  createdAt: "2026-12-17T10:00:00.000Z",
  createdWith: {
    providerId: "qwen3-tts-voice-design",
    modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
  },
  playbackEngine: "qwen3-tts-base",
  audioSha256,
  updatedAt: "2026-12-18T10:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
  ...overrides,
});

export const emptyRecords = (
  overrides: Partial<LibraryBackupRecords> = {},
): LibraryBackupRecords => ({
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
  ...overrides,
});
