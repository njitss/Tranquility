import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

import { join } from "node:path";
import type { Book } from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";

import { serializeSyncSnapshot } from "../src/main/core/sync-snapshot.js";

import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";

describe("SQLite Library repository pending blobs and backup exclusions", () => {
  const { createTempDir, openRepository, cleanup } = createSqliteRepositoryHarness();

  afterEach(cleanup);

  it("keeps a shared cover blob retained for pending undo when an active Book replaces its cover", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const sharedCover = blobStore.putCover(Buffer.from("shared-cover"), "png");
    const baseSeed = TEST_LIBRARY_SEED;
    const books = (baseSeed.books ?? []).map((book) =>
      book.id === "book-sample-1" || book.id === "book-sample-2"
        ? { ...book, coverSha256: sharedCover.sha256, coverExt: sharedCover.ext }
        : book,
    );
    const { repo } = await openRepository({ userDataDir, blobStore, seed: { ...baseSeed, books } });

    await repo.removeBooks(["book-sample-1"]);
    const updated = await repo.updateBook("book-sample-2", {
      cover: { bytesBase64: Buffer.from("replacement-cover").toString("base64"), ext: "png" },
    });
    expect(updated.coverSha256).not.toBe(sharedCover.sha256);
    expect(blobStore.hasCover(sharedCover.sha256, sharedCover.ext)).toBe(true);
    expect(blobStore.hasCover(updated.coverSha256 ?? "", updated.coverExt ?? "png")).toBe(true);

    const restored = await repo.undoLastBookRemoval();
    expect(restored.map((book) => book.id)).toEqual(["book-sample-1"]);
    expect(blobStore.hasCover(sharedCover.sha256, sharedCover.ext)).toBe(true);
    expect((await repo.getBook("book-sample-1"))?.coverSha256).toBe(sharedCover.sha256);
    expect((await repo.getBook("book-sample-1"))?.pendingBlobs).toEqual([]);
  });

  it("keeps a shared cover blob retained for pending undo across backup restore cleanup", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const sharedCover = blobStore.putCover(Buffer.from("backup-shared-cover"), "png");
    const baseSeed = TEST_LIBRARY_SEED;
    const books = (baseSeed.books ?? []).map((book) => {
      if (book.id === "book-sample-1") {
        return { ...book, coverSha256: sharedCover.sha256, coverExt: sharedCover.ext };
      }
      if (book.id === "book-sample-2") {
        return {
          ...book,
          epubSha256: "b".repeat(64),
          coverSha256: sharedCover.sha256,
          coverExt: sharedCover.ext,
        };
      }
      return book;
    });
    const { repo } = await openRepository({ userDataDir, blobStore, seed: { ...baseSeed, books } });

    await repo.removeBooks(["book-sample-1"]);
    repo.restoreLibraryBackup(
      {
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
      },
      { formatVersion: 6 },
    );
    expect(await repo.getBook("book-sample-2")).toBeNull();
    expect(blobStore.hasCover(sharedCover.sha256, sharedCover.ext)).toBe(true);

    const restored = await repo.undoLastBookRemoval();
    expect(restored.map((book) => book.id)).toEqual(["book-sample-1"]);
    expect(blobStore.hasCover(sharedCover.sha256, sharedCover.ext)).toBe(true);
    expect((await repo.getBook("book-sample-1"))?.coverSha256).toBe(sharedCover.sha256);
  });

  it("derives read-only pendingBlobs from local blob existence for active real books and excludes them from sync and backup records", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
    const epubBoth = Buffer.from("pending-both-epub");
    const epubOnly = Buffer.from("pending-only-epub");
    const coverBoth = Buffer.from("pending-both-cover");
    const epubBothSha = sha256(epubBoth);
    const epubOnlySha = sha256(epubOnly);
    const coverBothSha = sha256(coverBoth);
    const baseBook = TEST_LIBRARY_SEED.books?.[0];
    if (!baseBook) {
      throw new Error("Expected fixture book");
    }
    const seedBooks: Book[] = [
      {
        ...structuredClone(baseBook),
        id: "book-both",
        epubSha256: epubBothSha,
        coverSha256: coverBothSha,
        coverExt: "png",
        collectionIds: [],
        pendingBlobs: [],
      },
      {
        ...structuredClone(baseBook),
        id: "book-epub-only",
        epubSha256: epubOnlySha,
        coverSha256: null,
        coverExt: null,
        collectionIds: [],
        pendingBlobs: [],
      },
      {
        ...structuredClone(baseBook),
        id: "book-seed",
        epubSha256: null,
        coverSha256: null,
        coverExt: null,
        collectionIds: [],
        pendingBlobs: [],
      },
    ];
    const { repo } = await openRepository({
      userDataDir,
      blobStore,
      seed: { ...TEST_LIBRARY_SEED, books: seedBooks },
    });

    const initial = await repo.listBooks();
    expect(initial.find((book) => book.id === "book-both")?.pendingBlobs).toEqual([
      "epub",
      "cover",
    ]);
    expect(initial.find((book) => book.id === "book-epub-only")?.pendingBlobs).toEqual(["epub"]);
    expect(initial.find((book) => book.id === "book-seed")?.pendingBlobs).toEqual([]);
    expect((await repo.getBook("book-both"))?.pendingBlobs).toEqual(["epub", "cover"]);

    const epubFile = join(userDataDir, "pending-both.epub");
    writeFileSync(epubFile, epubBoth);
    blobStore.putEpubFromFile(epubFile);
    blobStore.putCover(coverBoth, "png");
    expect((await repo.getBook("book-both"))?.pendingBlobs).toEqual([]);
    expect((await repo.getBook("book-epub-only"))?.pendingBlobs).toEqual(["epub"]);

    const epubOnlyFile = join(userDataDir, "pending-only.epub");
    writeFileSync(epubOnlyFile, epubOnly);
    blobStore.putEpubFromFile(epubOnlyFile);
    expect((await repo.listBooks()).every((book) => book.pendingBlobs.length === 0)).toBe(true);

    const exported = repo.exportSyncRecords();
    const exportedBook = exported.books.find((book) => book.id === "book-both");
    expect(exportedBook).toBeDefined();
    expect(exportedBook && "pendingBlobs" in exportedBook).toBe(false);
    const snapshotText = serializeSyncSnapshot({
      writerDeviceId: repo.deviceId,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T10:00:00.000Z",
      records: exported,
    });
    expect(snapshotText).not.toContain("pendingBlobs");
    const backupSource = repo.readLibraryBackupSource();
    const backupBook = backupSource.records.books.find((book) => book.id === "book-both");
    expect(backupBook).toBeDefined();
    expect(backupBook && "pendingBlobs" in backupBook).toBe(false);

    await repo.removeBook("book-both");
    expect((await repo.listBooks()).map((book) => book.id)).toEqual([
      "book-epub-only",
      "book-seed",
    ]);
    const tombstonedBook = repo
      .readLibraryBackupSource()
      .records.books.find((book) => book.id === "book-both");
    expect(tombstonedBook?.deletedAt).not.toBeNull();
  });
});
