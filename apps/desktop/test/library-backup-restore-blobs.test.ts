import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LibrarySeedData } from "@tranquility/shared";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { CustomVoiceStore } from "../src/main/core/custom-voice-store.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";
import {
  ARCHIVE_COVER_BYTES,
  ARCHIVE_COVER_SHA,
  ARCHIVE_EPUB_BYTES,
  ARCHIVE_EPUB_SHA,
  COVER_BYTES,
  EPUB_BYTES,
  LOCAL_COVER_SHA,
  LOCAL_EPUB_SHA,
  REMOTE_DEVICE,
  emptyRecords,
  makeArchiveBook,
  makeArchiveCollection,
  makeBook,
  sha256,
} from "./helpers/library-backup-restore-fixtures.js";

describe("library backup restore blobs", () => {
  const tempDirs: string[] = [];
  const repos: SqliteLibraryRepository[] = [];

  const createTempDir = (prefix = "tranquility-restore-repo-"): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (repos.length > 0) {
      repos.pop()?.close();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const seedLibraryData = (): LibrarySeedData => ({
    books: [
      makeBook("book-seed", {
        title: "Starter Seed",
        epubSha256: null,
        coverSha256: null,
        coverExt: null,
      }),
      makeBook("book-local-absent", { title: "Local Absent" }),
      makeBook("book-local-replaced", { title: "Old Local Title" }),
      makeBook("book-local-tombstone", { title: "Local Tombstone" }),
    ],
    collections: [
      {
        id: "col-local-absent",
        name: "Local Absent Collection",
        parentId: null,
        createdAt: "2026-11-10T10:00:00.000Z",
      },
      {
        id: "col-local-tombstone",
        name: "Local Tombstone Collection",
        parentId: null,
        createdAt: "2026-11-11T10:00:00.000Z",
      },
    ],
    highlights: [
      {
        id: "hl-local-absent",
        type: "highlight",
        bookId: "book-local-absent",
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
      {
        id: "hl-local-only-seed",
        type: "highlight",
        bookId: "book-seed",
        color: "botanical-sage",
        anchor: {
          cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
          chapterId: "chapter-1",
          pageNumber: 1,
          quote: "Seed passage",
        },
        createdAt: "2026-12-09T19:10:00.000Z",
        updatedAt: "2026-12-09T19:10:00.000Z",
      },
    ],
    notes: [],
    bookmarks: [],
  });

  const openSeededRepo = async (
    seed = seedLibraryData(),
  ): Promise<{
    userDataDir: string;
    blobStore: BookBlobStore;
    repo: SqliteLibraryRepository;
  }> => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore, seed });
    repos.push(repo);
    if (seed.books.some((book) => book.id === "book-local-tombstone")) {
      await repo.removeBook("book-local-tombstone");
    }
    if (seed.collections.some((collection) => collection.id === "col-local-tombstone")) {
      await repo.deleteCollection("col-local-tombstone");
    }
    return { userDataDir, blobStore, repo };
  };

  it("stages archive blobs locally and removes only old local blobs unreferenced after commit", async () => {
    const sharedEpubBytes = Buffer.from("shared-epub-local-and-restored");
    const sharedEpubSha = sha256(sharedEpubBytes);
    const oldCoverBytes = Buffer.from("old-local-only-cover");
    const oldCoverSha = sha256(oldCoverBytes);
    const oldEpubBytes = Buffer.from("old-local-only-epub");
    const oldEpubSha = sha256(oldEpubBytes);

    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    blobStore.putEpubBytes(sharedEpubBytes);
    blobStore.putEpubBytes(oldEpubBytes);
    blobStore.putCover(oldCoverBytes, "jpg");
    const sharedFolderDir = createTempDir();
    const sharedEpubDir = join(sharedFolderDir, "Tranquility", "blobs", "epubs");
    const sharedCoverDir = join(sharedFolderDir, "Tranquility", "blobs", "covers");
    mkdirSync(sharedEpubDir, { recursive: true });
    mkdirSync(sharedCoverDir, { recursive: true });
    const sharedFolderEpubPath = join(sharedEpubDir, `${oldEpubSha}.epub`);
    const sharedFolderCoverPath = join(sharedCoverDir, `${oldCoverSha}.jpg`);
    writeFileSync(sharedFolderEpubPath, oldEpubBytes);
    writeFileSync(sharedFolderCoverPath, oldCoverBytes);
    const seed: LibrarySeedData = {
      books: [
        makeBook("book-old-shared", {
          epubSha256: sharedEpubSha,
          coverSha256: null,
          coverExt: null,
        }),
        makeBook("book-old-unique", {
          epubSha256: oldEpubSha,
          coverSha256: oldCoverSha,
          coverExt: "jpg",
        }),
      ],
      collections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore, seed });
    repos.push(repo);

    const stagedDir = createTempDir();
    const stagedEpubPath = join(stagedDir, `${ARCHIVE_EPUB_SHA}.epub`);
    const stagedCoverPath = join(stagedDir, `${ARCHIVE_COVER_SHA}.png`);
    writeFileSync(stagedEpubPath, ARCHIVE_EPUB_BYTES);
    writeFileSync(stagedCoverPath, ARCHIVE_COVER_BYTES);
    const sharedArchivePath = join(stagedDir, `${sharedEpubSha}.epub`);
    writeFileSync(sharedArchivePath, sharedEpubBytes);

    repo.stageLibraryRestoreBlob({
      kind: "epub",
      sha256: ARCHIVE_EPUB_SHA,
      path: stagedEpubPath,
    });
    repo.stageLibraryRestoreBlob({
      kind: "cover",
      sha256: ARCHIVE_COVER_SHA,
      ext: "png",
      path: stagedCoverPath,
    });
    repo.stageLibraryRestoreBlob({
      kind: "epub",
      sha256: sharedEpubSha,
      path: sharedArchivePath,
    });
    expect(blobStore.hasEpub(ARCHIVE_EPUB_SHA)).toBe(true);
    expect(blobStore.hasCover(ARCHIVE_COVER_SHA, "png")).toBe(true);

    repo.restoreLibraryBackup(
      emptyRecords({
        books: [
          makeArchiveBook("book-archive", {
            epubSha256: sharedEpubSha,
            coverSha256: null,
            coverExt: null,
          }),
        ],
      }),
      { formatVersion: 6 },
    );

    expect(blobStore.hasEpub(sharedEpubSha)).toBe(true);
    expect(blobStore.hasCover(ARCHIVE_COVER_SHA, "png")).toBe(true);
    expect(blobStore.hasEpub(oldEpubSha)).toBe(false);
    expect(blobStore.hasCover(oldCoverSha, "jpg")).toBe(false);
    expect(readFileSync(sharedFolderEpubPath)).toEqual(oldEpubBytes);
    expect(readFileSync(sharedFolderCoverPath)).toEqual(oldCoverBytes);
    expect(existsSync(join(userDataDir, "backups"))).toBe(false);
    const records = repo.exportSyncRecords();
    expect(records.books.every((book) => book.deviceId === repo.deviceId)).toBe(true);
  });

  it("preserves local Custom Voices, audio blobs, and projections when restoring a format-5 backup without voices", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    blobStore.putEpubBytes(EPUB_BYTES);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: {
        books: [
          makeBook("book-local", {
            title: "Old Local",
            epubSha256: LOCAL_EPUB_SHA,
            coverSha256: null,
            coverExt: null,
          }),
        ],
        collections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
      },
    });
    repos.push(repo);
    const voicesDir = join(userDataDir, "voices");
    const voiceStore = new CustomVoiceStore({ voicesDir, repository: repo });
    const wavBytes = createTestVoiceWav({ durationSec: 3.5 });
    const created = voiceStore.create({
      name: "Surviving Voice",
      language: "en",
      source: "designed",
      description: "Warm voice",
      refText: "Good evening.",
      wavBytes,
    });
    const audioSha = sha256(wavBytes);
    const beforeVoice = repo.exportSyncRecords().voices.find((voice) => voice.id === created.id);
    if (!beforeVoice) {
      throw new Error("Expected active Custom Voice before restore");
    }
    const projectionDir = join(voicesDir, created.id);
    expect(blobStore.hasVoice(audioSha)).toBe(true);
    expect(readFileSync(join(projectionDir, "reference.wav"))).toEqual(Buffer.from(wavBytes));

    repo.restoreLibraryBackup(
      emptyRecords({
        books: [
          makeArchiveBook("book-archive", {
            epubSha256: ARCHIVE_EPUB_SHA,
            coverSha256: null,
            coverExt: null,
          }),
        ],
      }),
      { formatVersion: 5 },
    );

    const restored = repo.exportSyncRecords();
    expect(restored.books.find((book) => book.id === "book-archive")).toMatchObject({
      title: "Archive book-archive",
      deletedAt: null,
      deviceId: repo.deviceId,
    });
    expect(restored.books.find((book) => book.id === "book-local")?.deletedAt).not.toBeNull();
    expect(restored.voices).toEqual([beforeVoice]);
    expect(voiceStore.list().map((voice) => voice.id)).toEqual([created.id]);
    expect(blobStore.hasVoice(audioSha)).toBe(true);
    expect(blobStore.hasEpub(LOCAL_EPUB_SHA)).toBe(false);
    expect(JSON.parse(readFileSync(join(projectionDir, "voice.json"), "utf-8"))).toEqual(created);
    expect(readFileSync(join(projectionDir, "reference.wav"))).toEqual(Buffer.from(wavBytes));
  });

  it("keeps the restored Library committed when post-commit old-local-blob cleanup fails", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const oldBytes = Buffer.from("old-local-blob-cleanup-failure");
    const oldSha = blobStore.putEpubBytes(oldBytes).sha256;
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: {
        books: [
          makeBook("book-old", {
            epubSha256: oldSha,
            coverSha256: null,
            coverExt: null,
          }),
        ],
        collections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
      },
    });
    repos.push(repo);
    const deleteSpy = vi
      .spyOn(blobStore, "deleteIfUnreferenced")
      .mockImplementation((kind, sha256, _isReferenced, _ext) => {
        if (sha256 === oldSha) {
          throw new Error("old blob delete failed");
        }
        return false;
      });

    expect(() =>
      repo.restoreLibraryBackup(
        emptyRecords({
          books: [
            makeArchiveBook("book-archive", {
              coverSha256: null,
              coverExt: null,
            }),
          ],
        }),
        { formatVersion: 6 },
      ),
    ).not.toThrow();

    expect(deleteSpy).toHaveBeenCalledWith("epub", oldSha, false, undefined);
    await expect(repo.getBook("book-archive")).resolves.toMatchObject({
      title: "Archive book-archive",
    });
    await expect(repo.getBook("book-old")).resolves.toBeNull();
    expect(blobStore.hasEpub(oldSha)).toBe(true);
    deleteSpy.mockRestore();
  });

  it("rolls back the database transaction on failure and keeps existing Library and blobs intact", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    blobStore.putEpubBytes(EPUB_BYTES);
    blobStore.putCover(COVER_BYTES, "png");
    const seed: LibrarySeedData = {
      books: [makeBook("book-local-active", { title: "Untouched Local" })],
      collections: [
        {
          id: "col-local",
          name: "Local Collection",
          parentId: null,
          createdAt: "2026-11-10T10:00:00.000Z",
        },
      ],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore, seed });
    repos.push(repo);
    const beforeRecords = repo.exportSyncRecords();
    const beforeBook = await repo.getBook("book-local-active");
    expect(beforeBook?.title).toBe("Untouched Local");

    const failDb = new Database(join(userDataDir, "library.db"));
    try {
      failDb.exec(`
        CREATE TRIGGER fail_restore_notes
        BEFORE INSERT ON notes
        BEGIN
          SELECT RAISE(ABORT, 'restore failed');
        END;
      `);
    } finally {
      failDb.close();
    }

    expect(() =>
      repo.restoreLibraryBackup(
        emptyRecords({
          books: [makeArchiveBook("book-archive")],
          collections: [makeArchiveCollection("col-archive")],
          notes: [
            {
              id: "note-archive",
              bookId: "book-archive",
              highlightId: "hl-archive",
              body: "Will fail mid-transaction",
              createdAt: "2026-11-07T19:12:00.000Z",
              updatedAt: "2026-11-07T19:12:00.000Z",
              deletedAt: null,
              deviceId: REMOTE_DEVICE,
            },
          ],
        }),
        { formatVersion: 6 },
      ),
    ).toThrow();

    expect(repo.exportSyncRecords()).toEqual(beforeRecords);
    expect((await repo.getBook("book-local-active"))?.title).toBe("Untouched Local");
    expect(await repo.getBook("book-archive")).toBeNull();
    expect(blobStore.hasEpub(LOCAL_EPUB_SHA)).toBe(true);
    expect(blobStore.hasCover(LOCAL_COVER_SHA, "png")).toBe(true);
    expect(readFileSync(blobStore.getEpubPath(LOCAL_EPUB_SHA))).toEqual(EPUB_BYTES);

    const cleanupDb = new Database(join(userDataDir, "library.db"));
    try {
      cleanupDb.exec("DROP TRIGGER fail_restore_notes");
    } finally {
      cleanupDb.close();
    }
  });

  it("converges across simulated devices so restored content outranks prior cloud tombstones and absent tombstones propagate", async () => {
    const deviceA = await openSeededRepo({
      books: [makeBook("book-local-absent", { title: "Device A Local" })],
      collections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    });
    const deviceBUserData = createTempDir();
    const deviceB = await SqliteLibraryRepository.open({
      userDataDir: deviceBUserData,
      blobStore: new BookBlobStore(deviceBUserData),
      seed: { books: [], collections: [], highlights: [], notes: [], bookmarks: [] },
    });
    repos.push(deviceB);

    deviceB.writeSyncMerge({
      books: [
        makeArchiveBook("book-archive", {
          title: "Cloud Tombstone",
          updatedAt: "2026-12-15T00:00:00.000Z",
          deletedAt: "2026-12-15T00:00:00.000Z",
        }),
        makeArchiveBook("book-local-absent", {
          title: "Device B Active",
          updatedAt: "2026-12-15T00:00:00.000Z",
        }),
      ],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      highlightPalette: [],
      pronunciationEntries: [],
    });

    deviceA.repo.restoreLibraryBackup(
      emptyRecords({
        books: [makeArchiveBook("book-archive", { title: "Restored Content" })],
      }),
      { formatVersion: 6 },
    );

    deviceB.writeSyncMerge(deviceA.repo.exportSyncRecords());

    const restoredOnB = deviceB.exportSyncRecords();
    const archiveBook = restoredOnB.books.find((book) => book.id === "book-archive");
    expect(archiveBook).toMatchObject({
      title: "Restored Content",
      deletedAt: null,
      deviceId: deviceA.repo.deviceId,
    });
    const absentBook = restoredOnB.books.find((book) => book.id === "book-local-absent");
    expect(absentBook?.deletedAt).not.toBeNull();
    expect(absentBook?.deletedAt).toBe(absentBook?.updatedAt);
    expect(JSON.stringify(restoredOnB)).toBe(JSON.stringify(deviceA.repo.exportSyncRecords()));
  });
});
