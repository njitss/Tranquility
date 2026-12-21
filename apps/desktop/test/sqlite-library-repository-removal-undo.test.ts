import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";

import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

import {
  createMinimalEpubBuffer,
  createSqliteRepositoryHarness,
} from "./helpers/sqlite-library-repository-fixtures.js";

describe("SQLite Library repository Book removal and undo", () => {
  const { createTempDir, openRepository, cleanup } = createSqliteRepositoryHarness();

  afterEach(cleanup);

  it("soft-deletes book and annotations with deleted_at tombstones and unlinks unreferenced blobs", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const { repo } = await openRepository({ userDataDir, blobStore, seed: TEST_LIBRARY_SEED });

    const epubFile = join(userDataDir, "temp-import.epub");
    writeFileSync(epubFile, Buffer.from("PK\x03\x04test-epub-payload"));
    const epubBlob = blobStore.putEpubFromFile(epubFile);
    const coverBlob = blobStore.putCover(Buffer.from("cover-bytes"), "png");

    // Insert a book referencing those blobs to exercise tombstone + blob GC
    const [targetBook] = await repo.listBooks();
    if (!targetBook) {
      throw new Error("Expected at least one seeded book");
    }
    repo.close();

    const db = new Database(join(userDataDir, "library.db"));
    db.prepare(
      "UPDATE books SET epub_sha256 = ?, cover_sha256 = ?, cover_ext = ? WHERE id = ?",
    ).run(epubBlob.sha256, coverBlob.sha256, coverBlob.ext, targetBook.id);
    db.close();

    const { repo: repo2 } = await openRepository({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });

    await repo2.removeBook(targetBook.id);

    expect(await repo2.getBook(targetBook.id)).toBeNull();
    expect(existsSync(epubBlob.path)).toBe(false);
    expect(existsSync(coverBlob.path)).toBe(false);

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const bookRow = inspectDb
        .prepare("SELECT deleted_at FROM books WHERE id = ?")
        .get(targetBook.id) as { deleted_at: string | null };
      expect(bookRow.deleted_at).not.toBeNull();

      const activeHls = inspectDb
        .prepare("SELECT COUNT(*) AS cnt FROM highlights WHERE book_id = ? AND deleted_at IS NULL")
        .get(targetBook.id) as { cnt: number };
      expect(activeHls.cnt).toBe(0);
    } finally {
      inspectDb.close();
    }
  });

  it("batch-removes only selected books and active dependents, retains blobs, and restores one undo step with fresh sync metadata", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const sourceEpubPath = join(userDataDir, "original-source.epub");
    const sourceEpubBytes = Buffer.from("batch-retained-epub");
    writeFileSync(sourceEpubPath, sourceEpubBytes);
    const epubBlob = blobStore.putEpubFromFile(sourceEpubPath);
    const coverBlob = blobStore.putCover(Buffer.from("batch-retained-cover"), "png");
    const baseSeed = TEST_LIBRARY_SEED;
    const firstId = "book-sample-1";
    const secondId = "book-sample-2";
    const untouchedId = "book-sample-4";
    const books = (baseSeed.books ?? []).map((book) =>
      book.id === firstId
        ? {
            ...book,
            epubSha256: epubBlob.sha256,
            coverSha256: coverBlob.sha256,
            coverExt: coverBlob.ext,
          }
        : book,
    );
    const { repo } = await openRepository({ userDataDir, blobStore, seed: { ...baseSeed, books } });

    await repo.createPronunciationEntry({
      bookId: firstId,
      phrase: "Lanterns",
      respelling: "Lan-ternz",
    });
    const globalPronunciation = await repo.createPronunciationEntry({
      phrase: "Tranquility",
      respelling: "Tran-quil-ih-tee",
    });
    await repo.updateNarrationSettings(firstId, { voiceId: "custom-voice", speed: 1.25 });
    await repo.saveSpokenPlace(firstId, {
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "Morning light",
      sectionIndex: 2,
    });
    await repo.deleteBookmark("bm-sample-1");
    const annotationsBefore = await repo.listAnnotations(firstId);
    const pronunciationBefore = await repo.listPronunciationEntries(firstId);
    const narrationBefore = await repo.getNarrationSettings(firstId);
    const spokenPlaceBefore = await repo.getSpokenPlace(firstId);

    const inspectBefore = new Database(join(userDataDir, "library.db"), { readonly: true });
    let firstUpdatedBefore = "";
    let untouchedUpdatedBefore = "";
    let deletedBookmarkBefore: Record<string, unknown> = {};
    try {
      firstUpdatedBefore = (
        inspectBefore.prepare("SELECT updated_at FROM books WHERE id = ?").get(firstId) as {
          updated_at: string;
        }
      ).updated_at;
      untouchedUpdatedBefore = (
        inspectBefore.prepare("SELECT updated_at FROM books WHERE id = ?").get(untouchedId) as {
          updated_at: string;
        }
      ).updated_at;
      deletedBookmarkBefore = inspectBefore
        .prepare("SELECT deleted_at, updated_at, device_id FROM bookmarks WHERE id = ?")
        .get("bm-sample-1") as Record<string, unknown>;
    } finally {
      inspectBefore.close();
    }

    await repo.removeBooks([firstId, secondId]);

    expect(await repo.getBook(firstId)).toBeNull();
    expect(await repo.getBook(secondId)).toBeNull();
    expect(await repo.getBook(untouchedId)).not.toBeNull();
    expect(blobStore.hasEpub(epubBlob.sha256)).toBe(true);
    expect(blobStore.hasCover(coverBlob.sha256, coverBlob.ext)).toBe(true);
    expect(existsSync(sourceEpubPath)).toBe(true);
    expect(readFileSync(sourceEpubPath)).toEqual(sourceEpubBytes);
    expect(await repo.listPronunciationEntries(null)).toEqual([globalPronunciation]);

    let removedAt = "";
    const inspectAfterRemove = new Database(join(userDataDir, "library.db"), {
      readonly: true,
    });
    try {
      const bookRow = inspectAfterRemove
        .prepare("SELECT deleted_at, updated_at, device_id FROM books WHERE id = ?")
        .get(firstId) as { deleted_at: string | null; updated_at: string; device_id: string };
      expect(bookRow.deleted_at).not.toBeNull();
      expect(bookRow.updated_at).toBe(bookRow.deleted_at);
      expect(Date.parse(bookRow.updated_at)).toBeGreaterThan(Date.parse(firstUpdatedBefore));
      expect(bookRow.device_id).toBe(repo.deviceId);
      removedAt = bookRow.updated_at;
      for (const table of [
        "book_collections",
        "highlights",
        "notes",
        "bookmarks",
        "pronunciation_entries",
        "spoken_places",
      ]) {
        const active = inspectAfterRemove
          .prepare(
            `SELECT COUNT(*) AS cnt FROM ${table} WHERE book_id IN (?, ?) AND deleted_at IS NULL`,
          )
          .get(firstId, secondId) as { cnt: number };
        expect(active.cnt).toBe(0);
      }
      const narrationRow = inspectAfterRemove
        .prepare(
          "SELECT deleted_at, provider_id, voice_id, speed, updated_at, device_id FROM narration_settings WHERE id = ?",
        )
        .get(firstId) as Record<string, unknown>;
      expect(narrationRow.deleted_at).toBe(removedAt);
      expect(narrationRow.provider_id).toBeNull();
      expect(narrationRow.voice_id).toBeNull();
      expect(narrationRow.speed).toBeNull();
      expect(narrationRow.device_id).toBe(repo.deviceId);
      const untouchedRow = inspectAfterRemove
        .prepare("SELECT deleted_at, updated_at FROM books WHERE id = ?")
        .get(untouchedId) as { deleted_at: string | null; updated_at: string };
      expect(untouchedRow.deleted_at).toBeNull();
      expect(untouchedRow.updated_at).toBe(untouchedUpdatedBefore);
      expect(
        inspectAfterRemove
          .prepare("SELECT deleted_at, updated_at, device_id FROM bookmarks WHERE id = ?")
          .get("bm-sample-1"),
      ).toEqual(deletedBookmarkBefore);
    } finally {
      inspectAfterRemove.close();
    }

    const exportedAfterRemove = repo.exportSyncRecords();
    expect(exportedAfterRemove.books.find((book) => book.id === firstId)).toMatchObject({
      deletedAt: removedAt,
      updatedAt: removedAt,
      deviceId: repo.deviceId,
    });
    expect(
      exportedAfterRemove.highlights
        .filter((highlight) => highlight.bookId === firstId)
        .every(
          (highlight) =>
            highlight.deletedAt === removedAt &&
            highlight.updatedAt === removedAt &&
            highlight.deviceId === repo.deviceId,
        ),
    ).toBe(true);
    expect(
      exportedAfterRemove.pronunciationEntries.find((entry) => entry.bookId === firstId),
    ).toMatchObject({ deletedAt: removedAt, updatedAt: removedAt, deviceId: repo.deviceId });
    expect(
      exportedAfterRemove.narrationSettings.find((settings) => settings.bookId === firstId),
    ).toMatchObject({ deletedAt: removedAt, updatedAt: removedAt, deviceId: repo.deviceId });

    const restored = await repo.undoLastBookRemoval();
    expect(restored.map((book) => book.id).sort()).toEqual([firstId, secondId].sort());
    expect(await repo.undoLastBookRemoval()).toEqual([]);
    expect(blobStore.hasEpub(epubBlob.sha256)).toBe(true);
    expect(blobStore.hasCover(coverBlob.sha256, coverBlob.ext)).toBe(true);
    expect((await repo.getBook(firstId))?.collectionIds).toEqual(["col-alpha"]);
    expect((await repo.getBook(secondId))?.collectionIds).toEqual(["col-beta"]);
    const annotationsAfter = await repo.listAnnotations(firstId);
    expect(annotationsAfter.map((item) => item.id).sort()).toEqual(
      annotationsBefore.map((item) => item.id).sort(),
    );
    for (const beforeItem of annotationsBefore) {
      const afterItem = annotationsAfter.find((item) => item.id === beforeItem.id);
      if (beforeItem.type === "highlight" && afterItem?.type === "highlight") {
        expect(afterItem.color).toBe(beforeItem.color);
        expect(afterItem.anchor).toEqual(beforeItem.anchor);
        expect(Date.parse(afterItem.updatedAt)).toBeGreaterThan(Date.parse(beforeItem.updatedAt));
      }
    }
    expect(await repo.listPronunciationEntries(null)).toEqual([globalPronunciation]);
    const restoredPronunciation = await repo.listPronunciationEntries(firstId);
    expect(restoredPronunciation).toHaveLength(pronunciationBefore.length);
    expect(restoredPronunciation[0]).toMatchObject({
      id: pronunciationBefore[0]?.id,
      bookId: firstId,
      phrase: "Lanterns",
      respelling: "Lan-ternz",
    });
    expect(Date.parse(restoredPronunciation[0]?.updatedAt ?? "")).toBeGreaterThan(
      Date.parse(pronunciationBefore[0]?.updatedAt ?? ""),
    );
    expect(await repo.getNarrationSettings(firstId)).toEqual(narrationBefore);
    expect(await repo.getSpokenPlace(firstId)).toEqual(spokenPlaceBefore);

    const inspectAfterUndo = new Database(join(userDataDir, "library.db"), {
      readonly: true,
    });
    let restoredUpdatedAt = "";
    try {
      const bookRow = inspectAfterUndo
        .prepare("SELECT deleted_at, updated_at, device_id FROM books WHERE id = ?")
        .get(firstId) as { deleted_at: string | null; updated_at: string; device_id: string };
      expect(bookRow.deleted_at).toBeNull();
      expect(Date.parse(bookRow.updated_at)).toBeGreaterThan(Date.parse(removedAt));
      expect(bookRow.device_id).toBe(repo.deviceId);
      restoredUpdatedAt = bookRow.updated_at;
      expect(
        inspectAfterUndo
          .prepare("SELECT deleted_at, updated_at, device_id FROM bookmarks WHERE id = ?")
          .get("bm-sample-1"),
      ).toEqual(deletedBookmarkBefore);
    } finally {
      inspectAfterUndo.close();
    }
    const exportedAfterUndo = repo.exportSyncRecords();
    expect(exportedAfterUndo.books.find((book) => book.id === firstId)).toMatchObject({
      deletedAt: null,
      updatedAt: restoredUpdatedAt,
      deviceId: repo.deviceId,
    });
    expect(
      exportedAfterUndo.pronunciationEntries.find((entry) => entry.bookId === firstId),
    ).toMatchObject({
      deletedAt: null,
      updatedAt: restoredUpdatedAt,
      deviceId: repo.deviceId,
    });
    expect(
      exportedAfterUndo.narrationSettings.find((settings) => settings.bookId === firstId),
    ).toMatchObject({
      deletedAt: null,
      updatedAt: restoredUpdatedAt,
      deviceId: repo.deviceId,
      voiceId: "custom-voice",
      speed: 1.25,
    });
  });

  it("supersedes batch undo with deferred blob cleanup, preserves shared blobs, and forgets undo on restart", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const firstEpub = blobStore.putEpubBytes(Buffer.from("first-book-epub"));
    const firstCover = blobStore.putCover(Buffer.from("first-book-cover"), "png");
    const sharedEpub = blobStore.putEpubBytes(Buffer.from("shared-book-epub"));
    const secondCover = blobStore.putCover(Buffer.from("second-book-cover"), "png");
    const baseSeed = TEST_LIBRARY_SEED;
    const books = (baseSeed.books ?? []).map((book) => {
      if (book.id === "book-sample-1") {
        return {
          ...book,
          epubSha256: firstEpub.sha256,
          coverSha256: firstCover.sha256,
          coverExt: firstCover.ext,
        };
      }
      if (book.id === "book-sample-2") {
        return {
          ...book,
          epubSha256: sharedEpub.sha256,
          coverSha256: secondCover.sha256,
          coverExt: secondCover.ext,
        };
      }
      if (book.id === "book-sample-4") {
        return { ...book, epubSha256: sharedEpub.sha256, coverSha256: null, coverExt: null };
      }
      return book;
    });
    const { repo } = await openRepository({ userDataDir, blobStore, seed: { ...baseSeed, books } });

    await repo.removeBooks(["book-sample-1"]);
    expect(blobStore.hasEpub(firstEpub.sha256)).toBe(true);
    expect(blobStore.hasCover(firstCover.sha256, firstCover.ext)).toBe(true);

    await repo.removeBooks(["book-sample-2"]);
    expect(blobStore.hasEpub(firstEpub.sha256)).toBe(false);
    expect(blobStore.hasCover(firstCover.sha256, firstCover.ext)).toBe(false);
    expect(blobStore.hasEpub(sharedEpub.sha256)).toBe(true);
    expect(blobStore.hasCover(secondCover.sha256, secondCover.ext)).toBe(true);

    await repo.removeBooks(["book-sample-4"]);
    expect(blobStore.hasEpub(sharedEpub.sha256)).toBe(true);
    expect(blobStore.hasCover(secondCover.sha256, secondCover.ext)).toBe(false);

    const restored = await repo.undoLastBookRemoval();
    expect(restored.map((book) => book.id)).toEqual(["book-sample-4"]);
    expect(blobStore.hasEpub(sharedEpub.sha256)).toBe(true);
    expect(await repo.getBook("book-sample-1")).toBeNull();
    expect(await repo.getBook("book-sample-2")).toBeNull();
    expect(await repo.undoLastBookRemoval()).toEqual([]);

    await repo.removeBooks(["book-sample-4"]);
    repo.close();
    const { repo: reopened } = await openRepository({
      userDataDir,
      blobStore,
      seed: { ...baseSeed, books },
    });
    expect(await reopened.undoLastBookRemoval()).toEqual([]);
    expect(await reopened.getBook("book-sample-4")).toBeNull();
    expect(await reopened.getBook("book-sample-1")).toBeNull();
    expect(await reopened.getBook("book-sample-2")).toBeNull();
    expect(blobStore.hasEpub(sharedEpub.sha256)).toBe(false);
  });

  it("keeps failed batch removal atomic and allows retrying a failed undo", async () => {
    const userDataDir = createTempDir();
    const baseSeed = TEST_LIBRARY_SEED;
    const { repo } = await openRepository({ userDataDir, seed: baseSeed });
    const firstId = "book-sample-1";
    const secondId = "book-sample-2";
    const thirdId = "book-sample-4";

    await repo.removeBooks([firstId, secondId]);
    await expect(repo.removeBooks([thirdId, "missing-book"])).rejects.toThrow(/Book not found/i);
    expect(await repo.getBook(thirdId)).not.toBeNull();
    expect((await repo.undoLastBookRemoval()).map((book) => book.id).sort()).toEqual(
      [firstId, secondId].sort(),
    );

    const raw = new Database(join(userDataDir, "library.db"));
    try {
      raw.exec(`
        CREATE TRIGGER fail_undo_restore
        BEFORE UPDATE ON highlights
        WHEN NEW.deleted_at IS NULL
        BEGIN
          SELECT RAISE(ABORT, 'forced undo failure');
        END;
      `);
    } finally {
      raw.close();
    }

    await repo.removeBooks([firstId]);
    await expect(repo.undoLastBookRemoval()).rejects.toThrow(/forced undo failure/i);
    expect(await repo.getBook(firstId)).toBeNull();
    expect(
      repo.exportSyncRecords().highlights.filter((highlight) => highlight.bookId === firstId)[0]
        ?.deletedAt,
    ).not.toBeNull();

    const dropRaw = new Database(join(userDataDir, "library.db"));
    try {
      dropRaw.exec("DROP TRIGGER fail_undo_restore");
    } finally {
      dropRaw.close();
    }

    const restored = await repo.undoLastBookRemoval();
    expect(restored.map((book) => book.id)).toEqual([firstId]);
    expect(await repo.getBook(firstId)).not.toBeNull();
    expect((await repo.listAnnotations(firstId)).length).toBeGreaterThan(0);
    expect(await repo.undoLastBookRemoval()).toEqual([]);

    await repo.removeBooks([firstId]);
    await repo.removeBook(secondId);
    expect(await repo.undoLastBookRemoval()).toEqual([]);
    expect(await repo.getBook(firstId)).toBeNull();
    expect(await repo.getBook(secondId)).toBeNull();
  });

  it("supersedes pending undo when re-import restores a removed book", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const { repo } = await openRepository({ userDataDir, blobStore, seed: TEST_LIBRARY_SEED });
    const epubPath = join(userDataDir, "reimport.epub");
    writeFileSync(epubPath, createMinimalEpubBuffer("Reimported", "Author", "Essays"));

    const imported = await repo.importEpub(epubPath);
    if (imported.status !== "imported") {
      throw new Error("Expected imported EPUB");
    }
    const epubSha256 = imported.book.epubSha256;
    if (!epubSha256) {
      throw new Error("Expected epubSha256");
    }
    await repo.removeBooks([imported.book.id]);
    expect(await repo.getBook(imported.book.id)).toBeNull();
    expect(blobStore.hasEpub(epubSha256)).toBe(true);

    const restored = await repo.importEpub(epubPath);
    expect(restored.status).toBe("restored");
    expect(blobStore.hasEpub(epubSha256)).toBe(true);
    expect(await repo.undoLastBookRemoval()).toEqual([]);
    expect(await repo.getBook(imported.book.id)).not.toBeNull();

    await repo.removeBooks([imported.book.id]);
    const remoteRecords = structuredClone(repo.exportSyncRecords());
    const remoteBook = remoteRecords.books.find((book) => book.id === imported.book.id);
    if (!remoteBook) {
      throw new Error("Expected exported book record");
    }
    remoteBook.deletedAt = null;
    remoteBook.updatedAt = "2099-01-01T00:00:00.000Z";
    remoteBook.deviceId = "remote-device";
    expect(repo.writeSyncMerge(remoteRecords)).toBe(true);
    expect(await repo.getBook(imported.book.id)).not.toBeNull();
    expect(await repo.undoLastBookRemoval()).toEqual([]);
  });
});
