import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Book, LibrarySeedData, SyncBookRecord, SyncRecords } from "@tranquility/shared";
import { SyncRecordsSchema } from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import {
  applyRemoteSyncSnapshots,
  deviceSnapshotFileName,
  parseSyncSnapshotText,
  serializeSyncSnapshot,
} from "../src/main/core/sync-snapshot.js";
import type { SyncStoragePort } from "../src/main/core/sync-storage-port.js";

const REAL_SHA = "a".repeat(64);
const REMOTE_DEVICE = "device-remote";
const TIE_DEVICE = "zzzzzzzz";

const REAL_BOOK: Book = {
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

const SEED_BOOK: Book = {
  ...REAL_BOOK,
  id: "book-local-seed",
  title: "Starter Seed Book",
  epubSha256: null,
  collectionIds: [],
};

const FIXTURE_SEED: LibrarySeedData = {
  books: [REAL_BOOK, SEED_BOOK],
  collections: [
    { id: "col-real", name: "Field Notes", parentId: null, createdAt: "2026-11-15T10:00:00.000Z" },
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

const emptyRecords = (): SyncRecords => ({
  books: [],
  collections: [],
  bookCollections: [],
  highlights: [],
  notes: [],
  bookmarks: [],
  highlightPalette: [],
  pronunciationEntries: [],
  narrationSettings: [],
  spokenPlaces: [],
});

const emptySnapshotRecords = () => {
  const records = emptyRecords();
  return {
    books: records.books,
    collections: records.collections,
    bookCollections: records.bookCollections,
    highlights: records.highlights,
    notes: records.notes,
    bookmarks: records.bookmarks,
    narrationSettings: records.narrationSettings,
    pronunciationEntries: records.pronunciationEntries,
    spokenPlaces: records.spokenPlaces,
  };
};

const makeBook = (
  overrides: Partial<SyncBookRecord> & Pick<SyncBookRecord, "id">,
): SyncBookRecord => ({
  id: "book-real",
  title: REAL_BOOK.title,
  author: REAL_BOOK.author,
  category: REAL_BOOK.category,
  coverTone: REAL_BOOK.coverTone,
  epubSha256: REAL_SHA,
  coverSha256: null,
  coverExt: null,
  totalPages: REAL_BOOK.totalPages,
  currentPage: REAL_BOOK.currentPage,
  progressPercent: REAL_BOOK.progressPercent,
  currentChapterId: REAL_BOOK.currentChapterId,
  currentCfi: REAL_BOOK.currentCfi,
  resumeQuote: REAL_BOOK.resumeQuote,
  chapters: REAL_BOOK.chapters,
  addedAt: REAL_BOOK.addedAt,
  lastOpenedAt: REAL_BOOK.lastOpenedAt,
  updatedAt: "2099-01-02T00:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
  ...overrides,
});

const makeHighlight = (overrides: Record<string, unknown> = {}) => ({
  id: "hl-real",
  bookId: "book-real",
  color: "botanical-sage" as const,
  anchor: {
    cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
    chapterId: "chapter-1",
    pageNumber: 1,
    quote: "Early light",
  },
  createdAt: "2026-12-09T19:10:00.000Z",
  updatedAt: "2099-01-03T00:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
  ...overrides,
});

const makeCollection = (overrides: Record<string, unknown> = {}) => ({
  id: "col-real",
  name: "Field Notes",
  parentId: null,
  createdAt: "2026-11-15T10:00:00.000Z",
  updatedAt: "2099-01-04T00:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
  ...overrides,
});

describe("SQLite sync merge integration", () => {
  const tempDirs: string[] = [];
  const openRepos: SqliteLibraryRepository[] = [];

  const openRepo = async (): Promise<{
    repo: SqliteLibraryRepository;
    storage: SyncStoragePort;
  }> => {
    const userDataDir = mkdtempSync(join(tmpdir(), "tranquility-sync-merge-"));
    tempDirs.push(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
      seed: FIXTURE_SEED,
    });
    openRepos.push(repo);
    return { repo, storage: repo };
  };

  afterEach(() => {
    while (openRepos.length > 0) {
      openRepos.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("never downgrades local rows and applies equal-time tie and tombstone rules", async () => {
    const { repo, storage } = await openRepo();
    await repo.deleteBookmark("bm-real");
    await repo.deleteNote("note-real");
    const before = storage.exportSyncRecords();
    const localBook = before.books.find((book) => book.id === "book-real");
    const localBookmark = before.bookmarks.find((bookmark) => bookmark.id === "bm-real");
    const localNote = before.notes.find((note) => note.id === "note-real");
    const localCollection = before.collections.find((collection) => collection.id === "col-real");
    const localHighlight = before.highlights.find((highlight) => highlight.id === "hl-real");
    if (!localBook || !localBookmark || !localNote || !localCollection || !localHighlight) {
      throw new Error("Expected fixture records");
    }

    const remote = emptyRecords();
    remote.books = [
      makeBook({
        id: "book-real",
        title: "Stale Remote Title",
        updatedAt: "2020-01-01T00:00:00.000Z",
      }),
    ];
    remote.collections = [
      makeCollection({
        id: "col-real",
        name: "Remote Tie Winner",
        updatedAt: localCollection.updatedAt,
        deviceId: TIE_DEVICE,
      }),
    ];
    remote.highlights = [
      makeHighlight({
        id: "hl-real",
        updatedAt: "2099-02-01T00:00:00.000Z",
        deletedAt: "2099-02-01T00:00:00.000Z",
      }),
    ];
    remote.notes = [
      {
        ...localNote,
        body: "Remote tombstone tie winner",
        updatedAt: localNote.updatedAt,
        deletedAt: localNote.deletedAt,
        deviceId: TIE_DEVICE,
      },
    ];
    remote.bookmarks = [
      {
        ...localBookmark,
        label: "Equal-time live wins",
        updatedAt: localBookmark.updatedAt,
        deletedAt: null,
        deviceId: TIE_DEVICE,
      },
    ];

    storage.writeSyncMerge(SyncRecordsSchema.parse(remote));

    const after = storage.exportSyncRecords();
    expect(after.books.find((book) => book.id === "book-real")).toEqual(localBook);
    expect(after.collections.find((collection) => collection.id === "col-real")).toMatchObject({
      name: "Remote Tie Winner",
      updatedAt: localCollection.updatedAt,
      deviceId: TIE_DEVICE,
    });
    expect(after.highlights.find((highlight) => highlight.id === "hl-real")).toMatchObject({
      updatedAt: "2099-02-01T00:00:00.000Z",
      deletedAt: "2099-02-01T00:00:00.000Z",
      deviceId: REMOTE_DEVICE,
    });
    expect(after.notes.find((note) => note.id === "note-real")).toMatchObject({
      body: "Remote tombstone tie winner",
      updatedAt: localNote.updatedAt,
      deletedAt: localNote.deletedAt,
      deviceId: TIE_DEVICE,
    });
    expect(after.bookmarks.find((bookmark) => bookmark.id === "bm-real")).toMatchObject({
      label: "Equal-time live wins",
      updatedAt: localBookmark.updatedAt,
      deletedAt: null,
      deviceId: TIE_DEVICE,
    });

    const localEdit = await repo.createCollection({ name: "After Merge Seal" });
    expect(Date.parse(localEdit.createdAt)).toBeGreaterThan(Date.parse("2099-02-01T00:00:00.000Z"));
  });

  it("hides orphaned records in clean reads without synthesizing cascades, then reveals them when parents reactivate", async () => {
    const { repo, storage } = await openRepo();
    const visibleBefore = await repo.listAnnotations("book-real");
    const bookBefore = await repo.getBook("book-real");
    expect(visibleBefore.map((annotation) => annotation.id).sort()).toEqual([
      "bm-real",
      "hl-real",
      "note-real",
    ]);
    expect(bookBefore?.annotationCount).toBe(3);

    const orphanRecords = emptyRecords();
    orphanRecords.notes = [
      {
        id: "note-orphan-highlight",
        bookId: "book-real",
        highlightId: "hl-missing",
        body: "Waiting for its Highlight.",
        createdAt: "2026-12-09T19:12:00.000Z",
        updatedAt: "2099-03-01T00:00:00.000Z",
        deletedAt: null,
        deviceId: REMOTE_DEVICE,
      },
    ];
    orphanRecords.bookCollections = [
      {
        id: "book-real::col-missing",
        bookId: "book-real",
        collectionId: "col-missing",
        createdAt: "2026-12-09T19:12:00.000Z",
        updatedAt: "2099-03-01T00:00:00.000Z",
        deletedAt: null,
        deviceId: REMOTE_DEVICE,
      },
      {
        id: "book-missing::col-real",
        bookId: "book-missing",
        collectionId: "col-real",
        createdAt: "2026-12-09T19:12:00.000Z",
        updatedAt: "2099-03-01T00:00:00.000Z",
        deletedAt: null,
        deviceId: REMOTE_DEVICE,
      },
    ];
    orphanRecords.highlights = [
      makeHighlight({
        id: "hl-missing-book",
        bookId: "book-missing",
        updatedAt: "2099-03-01T00:00:00.000Z",
      }),
    ];
    orphanRecords.bookmarks = [
      {
        id: "bm-missing-book",
        bookId: "book-missing",
        anchor: {
          cfi: "epubcfi(/6/4!/4/2/1:0)",
          chapterId: "chapter-1",
          pageNumber: 12,
        },
        label: "Orphan bookmark",
        createdAt: "2026-12-10T09:30:00.000Z",
        updatedAt: "2099-03-01T00:00:00.000Z",
        deletedAt: null,
        deviceId: REMOTE_DEVICE,
      },
    ];
    storage.writeSyncMerge(SyncRecordsSchema.parse(orphanRecords));

    const afterOrphans = await repo.listAnnotations("book-real");
    expect(afterOrphans.map((annotation) => annotation.id).sort()).toEqual([
      "bm-real",
      "hl-real",
      "note-real",
    ]);
    expect((await repo.getBook("book-real"))?.annotationCount).toBe(3);
    expect((await repo.getBook("book-real"))?.collectionIds).toEqual(["col-real"]);
    expect(await repo.getBook("book-missing")).toBeNull();
    await expect(repo.listAnnotations("book-missing")).rejects.toThrow(/not found/i);
    expect(
      (await storage.exportSyncRecords()).notes.some((note) => note.id === "note-orphan-highlight"),
    ).toBe(true);

    const bookTombstone = emptyRecords();
    bookTombstone.books = [
      makeBook({
        id: "book-real",
        title: "Deleted Real Book",
        updatedAt: "2099-04-01T00:00:00.000Z",
        deletedAt: "2099-04-01T00:00:00.000Z",
      }),
    ];
    storage.writeSyncMerge(SyncRecordsSchema.parse(bookTombstone));
    expect(await repo.getBook("book-real")).toBeNull();
    expect((await repo.listBooks()).some((book) => book.id === "book-real")).toBe(false);
    await expect(repo.listAnnotations("book-real")).rejects.toThrow(/not found/i);
    const storedAfterBookTombstone = storage.exportSyncRecords();
    expect(
      storedAfterBookTombstone.highlights.find((highlight) => highlight.id === "hl-real")
        ?.deletedAt,
    ).toBeNull();
    expect(
      storedAfterBookTombstone.notes.find((note) => note.id === "note-real")?.deletedAt,
    ).toBeNull();
    expect(
      storedAfterBookTombstone.bookmarks.find((bookmark) => bookmark.id === "bm-real")?.deletedAt,
    ).toBeNull();

    const reactivation = emptyRecords();
    reactivation.books = [
      makeBook({
        id: "book-real",
        title: "Reactivated Real Book",
        updatedAt: "2099-05-01T00:00:00.000Z",
        deletedAt: null,
      }),
      makeBook({
        id: "book-missing",
        title: "Missing Book Returns",
        updatedAt: "2099-05-01T00:00:00.000Z",
        deletedAt: null,
      }),
    ];
    reactivation.highlights = [
      makeHighlight({
        id: "hl-missing",
        bookId: "book-real",
        updatedAt: "2099-05-01T00:00:00.000Z",
      }),
      makeHighlight({
        id: "hl-missing-book",
        bookId: "book-missing",
        updatedAt: "2099-05-01T00:00:00.000Z",
      }),
    ];
    reactivation.collections = [
      makeCollection({
        id: "col-missing",
        name: "Missing Collection Returns",
        updatedAt: "2099-05-01T00:00:00.000Z",
      }),
    ];
    storage.writeSyncMerge(SyncRecordsSchema.parse(reactivation));

    expect(await repo.getBook("book-real")).toMatchObject({
      title: "Reactivated Real Book",
      collectionIds: ["col-real", "col-missing"],
    });
    expect((await repo.getBook("book-real"))?.annotationCount).toBe(5);
    expect(
      (await repo.listAnnotations("book-real")).map((annotation) => annotation.id).sort(),
    ).toEqual(["bm-real", "hl-missing", "hl-real", "note-orphan-highlight", "note-real"]);
    expect((await repo.getBook("book-missing"))?.collectionIds).toEqual(["col-real"]);
    expect(
      (await repo.listAnnotations("book-missing")).map((annotation) => annotation.id).sort(),
    ).toEqual(["bm-missing-book", "hl-missing-book"]);
    expect(
      (await repo.listCollections()).some((collection) => collection.id === "col-missing"),
    ).toBe(true);
  });

  it("hides notes whose Highlight is tombstoned and hides associations whose Collection is tombstoned", async () => {
    const { repo, storage } = await openRepo();
    const tombstone = emptyRecords();
    tombstone.collections = [
      makeCollection({
        id: "col-real",
        name: "Deleted Collection",
        updatedAt: "2099-06-01T00:00:00.000Z",
        deletedAt: "2099-06-01T00:00:00.000Z",
      }),
    ];
    tombstone.highlights = [
      makeHighlight({
        id: "hl-real",
        updatedAt: "2099-06-01T00:00:00.000Z",
        deletedAt: "2099-06-01T00:00:00.000Z",
      }),
    ];
    storage.writeSyncMerge(SyncRecordsSchema.parse(tombstone));

    expect(await repo.listCollections()).toEqual([]);
    expect((await repo.getBook("book-real"))?.collectionIds).toEqual([]);
    expect((await repo.listAnnotations("book-real")).map((annotation) => annotation.id)).toEqual([
      "bm-real",
    ]);
    expect((await repo.getBook("book-real"))?.annotationCount).toBe(1);
    expect(
      (await storage.exportSyncRecords()).notes.find((note) => note.id === "note-real")?.deletedAt,
    ).toBeNull();

    const reactivate = emptyRecords();
    reactivate.collections = [
      makeCollection({
        id: "col-real",
        name: "Revealed Collection",
        updatedAt: "2099-07-01T00:00:00.000Z",
        deletedAt: null,
      }),
    ];
    reactivate.highlights = [
      makeHighlight({
        id: "hl-real",
        updatedAt: "2099-07-01T00:00:00.000Z",
        deletedAt: null,
      }),
    ];
    storage.writeSyncMerge(SyncRecordsSchema.parse(reactivate));

    expect((await repo.listCollections()).map((collection) => collection.id)).toEqual(["col-real"]);
    expect((await repo.getBook("book-real"))?.collectionIds).toEqual(["col-real"]);
    expect(
      (await repo.listAnnotations("book-real")).map((annotation) => annotation.id).sort(),
    ).toEqual(["bm-real", "hl-real", "note-real"]);
  });

  it("does not broadcast or report merged for stale or identical remote records", async () => {
    const { storage } = await openRepo();
    const before = storage.exportSyncRecords();
    let committed = 0;
    const staleRecords = SyncRecordsSchema.parse({
      ...emptyRecords(),
      books: [
        makeBook({
          id: "book-real",
          title: "Stale Remote Title",
          updatedAt: "2020-01-01T00:00:00.000Z",
        }),
      ],
    });
    const wroteStale = storage.writeSyncMerge(staleRecords, {
      onCommitted: () => {
        committed += 1;
      },
    });
    expect(wroteStale).toBe(false);
    expect(committed).toBe(0);
    expect(storage.exportSyncRecords()).toEqual(before);

    const makeSnapshotFile = (records: SyncRecords) => ({
      fileName: `${REMOTE_DEVICE}.json`,
      content: serializeSyncSnapshot({
        writerDeviceId: REMOTE_DEVICE,
        appVersion: "0.1.0",
        exportedAt: "2026-12-20T05:00:00.000Z",
        records,
      }),
    });
    const staleApply = applyRemoteSyncSnapshots(storage, [makeSnapshotFile(staleRecords)], {
      onCommitted: () => {
        committed += 1;
      },
    });
    expect(staleApply.status).toBe("unchanged");
    expect(committed).toBe(0);
    expect(storage.exportSyncRecords()).toEqual(before);

    const identicalApply = applyRemoteSyncSnapshots(storage, [makeSnapshotFile(before)], {
      onCommitted: () => {
        committed += 1;
      },
    });
    expect(identicalApply.status).toBe("unchanged");
    expect(committed).toBe(0);
    expect(storage.exportSyncRecords()).toEqual(before);

    const wroteFresh = storage.writeSyncMerge(
      SyncRecordsSchema.parse({
        ...emptyRecords(),
        books: [
          makeBook({
            id: "book-real",
            title: "Fresh Remote Title",
            updatedAt: "2099-10-01T00:00:00.000Z",
          }),
        ],
      }),
      {
        onCommitted: () => {
          committed += 1;
        },
      },
    );
    expect(wroteFresh).toBe(true);
    expect(committed).toBe(1);
  });

  it("resolves nested Collection children of tombstoned remote parents to root while local deletes keep cascading promotion", async () => {
    const { repo, storage } = await openRepo();
    const parent = await repo.createCollection({ name: "Parent" });
    const child = await repo.createCollection({ name: "Child", parentId: parent.id });
    await repo.assignBookToCollection("book-real", child.id);
    expect(
      (await repo.listCollections()).find((collection) => collection.id === child.id),
    ).toMatchObject({
      parentId: parent.id,
    });

    const parentTombstone = emptyRecords();
    parentTombstone.collections = [
      {
        id: parent.id,
        name: "Parent",
        parentId: null,
        createdAt: parent.createdAt,
        updatedAt: "2099-11-01T00:00:00.000Z",
        deletedAt: "2099-11-01T00:00:00.000Z",
        deviceId: REMOTE_DEVICE,
      },
    ];
    storage.writeSyncMerge(SyncRecordsSchema.parse(parentTombstone));

    const afterTombstone = await repo.listCollections();
    expect(afterTombstone.some((collection) => collection.id === parent.id)).toBe(false);
    expect(afterTombstone.find((collection) => collection.id === child.id)?.parentId).toBeNull();
    const exportedTombstone = storage.exportSyncRecords();
    expect(
      exportedTombstone.collections.find((collection) => collection.id === child.id)?.parentId,
    ).toBe(parent.id);
    expect(
      exportedTombstone.collections.find((collection) => collection.id === parent.id),
    ).toMatchObject({
      parentId: null,
      deletedAt: "2099-11-01T00:00:00.000Z",
    });
    expect((await repo.getBook("book-real"))?.collectionIds).toContain(child.id);

    const parentLive = emptyRecords();
    parentLive.collections = [
      {
        id: parent.id,
        name: "Parent",
        parentId: null,
        createdAt: parent.createdAt,
        updatedAt: "2099-12-01T00:00:00.000Z",
        deletedAt: null,
        deviceId: REMOTE_DEVICE,
      },
    ];
    storage.writeSyncMerge(SyncRecordsSchema.parse(parentLive));
    const afterReactivate = await repo.listCollections();
    expect(afterReactivate.some((collection) => collection.id === parent.id)).toBe(true);
    expect(afterReactivate.find((collection) => collection.id === child.id)?.parentId).toBe(
      parent.id,
    );

    const localParent = await repo.createCollection({ name: "Local Parent" });
    const localChild = await repo.createCollection({
      name: "Local Child",
      parentId: localParent.id,
    });
    await repo.assignBookToCollection("book-real", localParent.id);
    await repo.assignBookToCollection("book-real", localChild.id);
    await repo.deleteCollection(localParent.id);
    const afterLocalDelete = await repo.listCollections();
    expect(afterLocalDelete.some((collection) => collection.id === localParent.id)).toBe(false);
    expect(
      afterLocalDelete.find((collection) => collection.id === localChild.id)?.parentId,
    ).toBeNull();
    expect((await repo.getBook("book-real"))?.collectionIds).not.toContain(localParent.id);
    expect((await repo.getBook("book-real"))?.collectionIds).toContain(localChild.id);
    const exportedAfterLocalDelete = storage.exportSyncRecords();
    expect(
      exportedAfterLocalDelete.collections.find((collection) => collection.id === localChild.id)
        ?.parentId,
    ).toBeNull();
    expect(
      exportedAfterLocalDelete.collections.find((collection) => collection.id === localParent.id)
        ?.deletedAt,
    ).not.toBeNull();

    const localRoot = await repo.createCollection({ name: "Local Root" });
    const localMiddle = await repo.createCollection({
      name: "Local Middle",
      parentId: localRoot.id,
    });
    const localLeaf = await repo.createCollection({
      name: "Local Leaf",
      parentId: localMiddle.id,
    });
    await repo.deleteCollection(localMiddle.id);
    const exportedAfterMiddleDelete = storage.exportSyncRecords();
    expect(
      exportedAfterMiddleDelete.collections.find((collection) => collection.id === localMiddle.id),
    ).toMatchObject({
      parentId: localRoot.id,
      deletedAt: exportedAfterMiddleDelete.collections.find(
        (collection) => collection.id === localMiddle.id,
      )?.deletedAt,
    });
    expect(
      exportedAfterMiddleDelete.collections.find((collection) => collection.id === localMiddle.id)
        ?.deletedAt,
    ).not.toBeNull();
    expect(
      exportedAfterMiddleDelete.collections.find((collection) => collection.id === localLeaf.id)
        ?.parentId,
    ).toBe(localRoot.id);
    expect(
      (await repo.listCollections()).find((collection) => collection.id === localLeaf.id)?.parentId,
    ).toBe(localRoot.id);
  });

  it("preserves stored orphan/cycle Collection parentId across simulated-device sync and converges on identical effective hierarchy", async () => {
    const deviceA = await openRepo();
    const deviceB = await openRepo();
    const records = emptyRecords();
    records.collections = [
      makeCollection({
        id: "col-cycle-a",
        name: "Cycle A",
        parentId: "col-cycle-b",
        updatedAt: "2099-06-01T00:00:00.000Z",
      }),
      makeCollection({
        id: "col-cycle-b",
        name: "Cycle B",
        parentId: "col-cycle-a",
        updatedAt: "2099-06-01T00:00:00.000Z",
      }),
      makeCollection({
        id: "col-orphan",
        name: "Orphan",
        parentId: "col-missing-parent",
        updatedAt: "2099-06-01T00:00:00.000Z",
      }),
    ];
    expect(deviceA.storage.writeSyncMerge(SyncRecordsSchema.parse(records))).toBe(true);

    const snapshotFromA = serializeSyncSnapshot({
      writerDeviceId: deviceA.storage.deviceId,
      appVersion: "0.1.0",
      exportedAt: "2026-06-02T00:00:00.000Z",
      records: deviceA.storage.exportSyncRecords(),
    });
    const appliedToB = applyRemoteSyncSnapshots(deviceB.storage, [
      {
        fileName: deviceSnapshotFileName(deviceA.storage.deviceId),
        content: snapshotFromA,
      },
    ]);
    expect(appliedToB.status).toBe("merged");

    const snapshotFromB = serializeSyncSnapshot({
      writerDeviceId: deviceB.storage.deviceId,
      appVersion: "0.1.0",
      exportedAt: "2026-06-03T00:00:00.000Z",
      records: deviceB.storage.exportSyncRecords(),
    });
    const appliedToA = applyRemoteSyncSnapshots(deviceA.storage, [
      {
        fileName: deviceSnapshotFileName(deviceB.storage.deviceId),
        content: snapshotFromB,
      },
    ]);
    expect(["merged", "unchanged"]).toContain(appliedToA.status);

    for (const device of [deviceA, deviceB]) {
      const exported = device.storage.exportSyncRecords().collections;
      expect(exported.find((collection) => collection.id === "col-cycle-a")?.parentId).toBe(
        "col-cycle-b",
      );
      expect(exported.find((collection) => collection.id === "col-cycle-b")?.parentId).toBe(
        "col-cycle-a",
      );
      expect(exported.find((collection) => collection.id === "col-orphan")?.parentId).toBe(
        "col-missing-parent",
      );
      const clean = await device.repo.listCollections();
      expect(
        clean
          .map(({ id, parentId }) => ({ id, parentId }))
          .filter(({ id }) => id.startsWith("col-")),
      ).toEqual(
        expect.arrayContaining([
          { id: "col-cycle-a", parentId: null },
          { id: "col-cycle-b", parentId: "col-cycle-a" },
          { id: "col-orphan", parentId: null },
        ]),
      );
    }
    const effectiveA = (await deviceA.repo.listCollections()).map(({ id, parentId }) => ({
      id,
      parentId,
    }));
    const effectiveB = (await deviceB.repo.listCollections()).map(({ id, parentId }) => ({
      id,
      parentId,
    }));
    expect(effectiveB).toEqual(effectiveA);
  });

  it("serializes the full local projection deterministically with tombstones and excludes seed/local-only data", async () => {
    const { repo, storage } = await openRepo();
    await repo.deleteBookmark("bm-real");
    const records = storage.exportSyncRecords();
    const first = serializeSyncSnapshot({
      writerDeviceId: storage.deviceId,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records,
    });
    const second = serializeSyncSnapshot({
      writerDeviceId: storage.deviceId,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: storage.exportSyncRecords(),
    });
    expect(second).toBe(first);
    expect(deviceSnapshotFileName(storage.deviceId)).toBe(`${storage.deviceId}.json`);
    expect(first).not.toContain("book-local-seed");
    expect(first).not.toContain("reader_formatting");
    expect(first).not.toContain("collectionIds");
    expect(first).not.toContain("annotationCount");
    expect(first).toContain('"highlightPalette"');
    expect(first).toContain("botanical-sage");
    expect(first).toContain('"pronunciationEntries"');
    expect(first).toContain('"narrationSettings"');
    expect(first).toContain('"spokenPlaces"');

    const parsed = parseSyncSnapshotText(first, { expectedWriterDeviceId: storage.deviceId });
    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") {
      throw new Error("Expected valid snapshot");
    }
    expect(parsed.snapshot.records.books.some((book) => book.id === "book-real")).toBe(true);
    expect(
      parsed.snapshot.records.collections.find((collection) => collection.id === "col-real")
        ?.parentId,
    ).toBeNull();
    expect(
      parsed.snapshot.records.bookmarks.find((bookmark) => bookmark.id === "bm-real")?.deletedAt,
    ).not.toBeNull();
  });

  it("integrates remote snapshot apply with transactional commit, preserved remote metadata, watermark, and post-commit callback", async () => {
    const { repo, storage } = await openRepo();
    let committed = 0;
    let observedTitleAfterCommit = "";
    const result = applyRemoteSyncSnapshots(
      storage,
      [
        {
          fileName: `${REMOTE_DEVICE}.json`,
          content: JSON.stringify({
            formatVersion: 2,
            writerDeviceId: REMOTE_DEVICE,
            appVersion: "0.1.0",
            exportedAt: "2026-12-20T05:00:00.000Z",
            records: {
              ...emptySnapshotRecords(),
              books: [
                makeBook({
                  id: "book-real",
                  title: "Applied Remote Title",
                  updatedAt: "2099-08-01T00:00:00.000Z",
                  deviceId: REMOTE_DEVICE,
                }),
              ],
            },
          }),
        },
      ],
      {
        onCommitted: () => {
          committed += 1;
          observedTitleAfterCommit =
            storage.exportSyncRecords().books.find((book) => book.id === "book-real")?.title ?? "";
        },
      },
    );
    expect(result.status).toBe("merged");
    expect(committed).toBe(1);
    expect(observedTitleAfterCommit).toBe("Applied Remote Title");
    const applied = storage.exportSyncRecords().books.find((book) => book.id === "book-real");
    expect(applied).toMatchObject({
      title: "Applied Remote Title",
      updatedAt: "2099-08-01T00:00:00.000Z",
      deviceId: REMOTE_DEVICE,
    });
    const localEdit = await repo.createCollection({ name: "Watermark Advanced" });
    expect(Date.parse(localEdit.createdAt)).toBeGreaterThan(Date.parse("2099-08-01T00:00:00.000Z"));
  });
});
