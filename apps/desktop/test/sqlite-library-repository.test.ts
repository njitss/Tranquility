import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";
import { createZipBuffer } from "./helpers/zip-test-helper.js";

describe("SqliteLibraryRepository", () => {
  const tempDirs: string[] = [];
  const openRepos: SqliteLibraryRepository[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-sqlite-repo-"));
    tempDirs.push(dir);
    return dir;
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

  it("initializes library.db in WAL mode with sync-ready columns and persists CRUD across restarts", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo1 = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo1);

    // Verify WAL mode and sync-ready columns on all synced tables
    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const journalMode = inspectDb.pragma("journal_mode", { simple: true });
      expect(journalMode).toBe("wal");

      for (const table of [
        "books",
        "collections",
        "book_collections",
        "highlights",
        "notes",
        "bookmarks",
        "reader_formatting",
      ]) {
        const cols = inspectDb.prepare(`PRAGMA table_info(${table})`).all() as Array<{
          name: string;
        }>;
        const names = cols.map((c) => c.name);
        expect(names).toEqual(
          expect.arrayContaining(["id", "updated_at", "deleted_at", "device_id"]),
        );
      }
    } finally {
      inspectDb.close();
    }

    const col = await repo1.createCollection({ name: "Stoicism" });
    const books = await repo1.listBooks();
    const targetBook = books[0];
    if (!targetBook) {
      throw new Error("Expected at least one seeded book");
    }
    const firstChapterId = targetBook.chapters[0]?.id ?? "ch-1";

    await repo1.assignBookToCollection(targetBook.id, col.id);
    await repo1.updateReadingProgress(targetBook.id, {
      currentPage: 12,
      currentChapterId: firstChapterId,
      currentCfi: "epubcfi(/6/4!/4/2/1:0)",
    });
    await repo1.updateReaderFormatting({ fontSizePx: 22, surfaceTheme: "warm" });

    const hl = await repo1.createHighlight({
      bookId: targetBook.id,
      anchor: {
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        chapterId: firstChapterId,
        pageNumber: 12,
        quote: "Persisted quote",
      },
      color: "botanical-sage",
    });
    const note = await repo1.createNote({
      bookId: targetBook.id,
      highlightId: hl.id,
      body: "Persisted note body",
    });
    const bm = await repo1.createBookmark({
      bookId: targetBook.id,
      anchor: {
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        chapterId: firstChapterId,
        pageNumber: 12,
      },
      label: "Chapter stop",
    });

    repo1.close();

    // Reopen from disk and verify state survived
    const repo2 = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo2);

    const reloadedBook = await repo2.getBook(targetBook.id);
    expect(reloadedBook?.currentPage).toBe(12);
    expect(reloadedBook?.collectionIds).toContain(col.id);
    expect((await repo2.getReaderFormatting()).fontSizePx).toBe(22);
    expect((await repo2.getReaderFormatting()).surfaceTheme).toBe("warm");

    const annotations = await repo2.listAnnotations(targetBook.id);
    expect(annotations.some((a) => a.id === hl.id && a.type === "highlight")).toBe(true);
    expect(annotations.some((a) => a.id === note.id && a.type === "note")).toBe(true);
    expect(annotations.some((a) => a.id === bm.id && a.type === "bookmark")).toBe(true);

    // Update and delete annotations, then reset formatting
    const updatedHl = await repo2.updateHighlight(hl.id, { color: "cerulean" });
    expect(updatedHl.color).toBe("cerulean");
    const updatedNote = await repo2.updateNote(note.id, { body: "Updated body" });
    expect(updatedNote.body).toBe("Updated body");
    const updatedBm = await repo2.updateBookmark(bm.id, { label: "Updated label" });
    expect(updatedBm.label).toBe("Updated label");

    await repo2.deleteBookmark(bm.id);
    await repo2.deleteNote(note.id);
    await repo2.deleteHighlight(hl.id);
    const remainingIds = (await repo2.listAnnotations(targetBook.id)).map((a) => a.id);
    expect(remainingIds).not.toContain(hl.id);
    expect(remainingIds).not.toContain(note.id);
    expect(remainingIds).not.toContain(bm.id);

    // Deleting a highlight with an active note cascades to the note, and createNote rejects invalid highlights
    const otherBook = books[1];
    if (!otherBook) {
      throw new Error("Expected at least two seeded books");
    }
    const hlWithNote = await repo2.createHighlight({
      bookId: targetBook.id,
      anchor: {
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        chapterId: firstChapterId,
        pageNumber: 12,
      },
      color: "cerulean",
    });
    const attachedNote = await repo2.createNote({
      bookId: targetBook.id,
      highlightId: hlWithNote.id,
      body: "Attached note",
    });
    await expect(
      repo2.createNote({
        bookId: targetBook.id,
        highlightId: "missing-highlight",
        body: "Should fail",
      }),
    ).rejects.toThrow(/not found/i);
    await expect(
      repo2.createNote({
        bookId: otherBook.id,
        highlightId: hlWithNote.id,
        body: "Wrong book",
      }),
    ).rejects.toThrow(/does not belong/i);

    await repo2.deleteHighlight(hlWithNote.id);
    const afterCascadeIds = (await repo2.listAnnotations(targetBook.id)).map((a) => a.id);
    expect(afterCascadeIds).not.toContain(hlWithNote.id);
    expect(afterCascadeIds).not.toContain(attachedNote.id);

    const resetFmt = await repo2.resetReaderFormatting();
    expect(resetFmt.fontSizePx).toBe(18);
  });

  it("seeds starter catalog only once and never re-seeds after user deletes all books", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo1 = await SqliteLibraryRepository.open({ userDataDir, blobStore });
    openRepos.push(repo1);

    const initialBooks = await repo1.listBooks();
    expect(initialBooks.map((b) => b.id)).toEqual(["book-welcome-to-tranquility"]);
    expect(await repo1.listCollections()).toEqual([]);
    expect(await repo1.listAnnotations("book-welcome-to-tranquility")).toEqual([]);

    for (const book of initialBooks) {
      await repo1.removeBook(book.id);
    }
    expect(await repo1.listBooks()).toEqual([]);
    repo1.close();

    // Reopen: catalog must remain empty
    const repo2 = await SqliteLibraryRepository.open({ userDataDir, blobStore });
    openRepos.push(repo2);
    expect(await repo2.listBooks()).toEqual([]);
  });

  it("soft-deletes book and annotations with deleted_at tombstones and unlinks unreferenced blobs", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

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

    const repo2 = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo2);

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

  it("renames, unassigns, and soft-deletes Collections with tombstones that persist across restarts", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo1 = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo1);

    const renamed = await repo1.renameCollection("col-beta", { name: "  Studio Craft  " });
    expect(renamed).toMatchObject({ id: "col-beta", name: "Studio Craft" });
    await expect(repo1.renameCollection("col-beta", { name: "   " })).rejects.toThrow();
    await expect(repo1.renameCollection("missing-col", { name: "Nope" })).rejects.toThrow(
      /Collection not found/i,
    );

    const beforeUnassign = await repo1.listBooks({ collectionId: "col-beta" });
    expect(beforeUnassign.some((book) => book.id === "book-sample-2")).toBe(true);
    await repo1.unassignBookFromCollection("book-sample-2", "col-beta");
    const unassigned = await repo1.getBook("book-sample-2");
    expect(unassigned?.collectionIds).not.toContain("col-beta");
    expect(
      (await repo1.listBooks({ collectionId: "col-beta" })).some((b) => b.id === "book-sample-2"),
    ).toBe(false);
    await repo1.unassignBookFromCollection("book-sample-2", "col-beta");
    await expect(repo1.unassignBookFromCollection("missing-book", "col-beta")).rejects.toThrow(
      /Book not found/i,
    );
    await expect(repo1.unassignBookFromCollection("book-sample-1", "missing-col")).rejects.toThrow(
      /Collection not found/i,
    );

    const sample1Annotations = await repo1.listAnnotations("book-sample-1");
    expect(sample1Annotations.length).toBeGreaterThan(0);
    await repo1.assignBookToCollection("book-sample-1", "col-beta");

    repo1.close();

    const inspectUnassign = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const unassignLink = inspectUnassign
        .prepare(
          "SELECT deleted_at, updated_at, device_id FROM book_collections WHERE book_id = ? AND collection_id = ?",
        )
        .get("book-sample-2", "col-beta") as {
        deleted_at: string | null;
        updated_at: string;
        device_id: string;
      };
      expect(unassignLink.deleted_at).not.toBeNull();
      expect(unassignLink.updated_at).toBeTruthy();
      expect(unassignLink.device_id).toBeTruthy();
    } finally {
      inspectUnassign.close();
    }

    const repo2 = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo2);
    expect((await repo2.listCollections()).find((c) => c.id === "col-beta")?.name).toBe(
      "Studio Craft",
    );
    expect((await repo2.getBook("book-sample-2"))?.collectionIds).not.toContain("col-beta");

    const reassigned = await repo2.assignBookToCollection("book-sample-2", "col-beta");
    expect(reassigned.collectionIds).toContain("col-beta");
    expect(
      (await repo2.listBooks({ collectionId: "col-beta" })).some((b) => b.id === "book-sample-2"),
    ).toBe(true);
    const inspectRevived = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const revivedLink = inspectRevived
        .prepare(
          "SELECT deleted_at, updated_at, device_id FROM book_collections WHERE book_id = ? AND collection_id = ?",
        )
        .get("book-sample-2", "col-beta") as {
        deleted_at: string | null;
        updated_at: string;
        device_id: string;
      };
      expect(revivedLink.deleted_at).toBeNull();
      expect(revivedLink.updated_at).toBeTruthy();
      expect(revivedLink.device_id).toBeTruthy();
    } finally {
      inspectRevived.close();
    }

    await repo2.deleteCollection("col-beta");
    expect((await repo2.listCollections()).some((c) => c.id === "col-beta")).toBe(false);
    expect(await repo2.listBooks({ collectionId: "col-beta" })).toEqual([]);
    const sample1AfterDelete = await repo2.getBook("book-sample-1");
    expect(sample1AfterDelete).not.toBeNull();
    expect(sample1AfterDelete?.collectionIds).not.toContain("col-beta");
    expect(await repo2.listAnnotations("book-sample-1")).toEqual(sample1Annotations);
    expect(await repo2.getBook("book-sample-3")).not.toBeNull();
    await expect(repo2.deleteCollection("col-beta")).rejects.toThrow(/Collection not found/i);
    await expect(repo2.renameCollection("col-beta", { name: "Ghost" })).rejects.toThrow(
      /Collection not found/i,
    );
    await expect(repo2.assignBookToCollection("book-sample-2", "col-beta")).rejects.toThrow(
      /Collection not found/i,
    );
    await expect(repo2.unassignBookFromCollection("book-sample-2", "col-beta")).rejects.toThrow(
      /Collection not found/i,
    );
    repo2.close();
    openRepos.splice(openRepos.indexOf(repo2), 1);

    const inspectDelete = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const collectionRow = inspectDelete
        .prepare("SELECT deleted_at, updated_at, device_id FROM collections WHERE id = ?")
        .get("col-beta") as {
        deleted_at: string | null;
        updated_at: string;
        device_id: string;
      };
      expect(collectionRow.deleted_at).not.toBeNull();
      expect(collectionRow.updated_at).toBeTruthy();
      expect(collectionRow.device_id).toBeTruthy();

      const activeLinks = inspectDelete
        .prepare(
          "SELECT COUNT(*) AS cnt FROM book_collections WHERE collection_id = ? AND deleted_at IS NULL",
        )
        .get("col-beta") as { cnt: number };
      expect(activeLinks.cnt).toBe(0);

      const deletedLinks = inspectDelete
        .prepare(
          "SELECT COUNT(*) AS cnt FROM book_collections WHERE collection_id = ? AND deleted_at IS NOT NULL",
        )
        .get("col-beta") as { cnt: number };
      expect(deletedLinks.cnt).toBeGreaterThanOrEqual(2);

      for (const bookId of ["book-sample-1", "book-sample-2", "book-sample-3"]) {
        const bookRow = inspectDelete
          .prepare("SELECT deleted_at FROM books WHERE id = ?")
          .get(bookId) as { deleted_at: string | null };
        expect(bookRow.deleted_at).toBeNull();
      }
      const activeAnnotations = inspectDelete
        .prepare("SELECT COUNT(*) AS cnt FROM highlights WHERE book_id = ? AND deleted_at IS NULL")
        .get("book-sample-1") as { cnt: number };
      expect(activeAnnotations.cnt).toBeGreaterThan(0);
    } finally {
      inspectDelete.close();
    }
  });

  it("imports valid EPUBs, deduplicates active imports, restores soft-deleted ones, and rejects invalid files atomically", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    let pickedPath: string | null = null;
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      pickEpubFile: async () => pickedPath,
    });
    openRepos.push(repo);

    // 1. Cancelled picker
    expect(await repo.importEpub()).toMatchObject({ status: "cancelled" });

    // 2. Invalid file -> error, no DB/blob changes
    const badPath = join(userDataDir, "bad.epub");
    writeFileSync(badPath, "not-an-epub");
    const beforeCount = (await repo.listBooks()).length;
    const errRes = await repo.importEpub(badPath);
    expect(errRes.status).toBe("error");
    expect((await repo.listBooks()).length).toBe(beforeCount);

    // 3. Valid EPUB import via picker
    const validPath = join(userDataDir, "stoic.epub");
    writeFileSync(validPath, createMinimalEpubBuffer("Discourses", "Epictetus", "Philosophy"));
    pickedPath = validPath;
    const imported = await repo.importEpub();
    expect(imported.status).toBe("imported");
    if (imported.status !== "imported") {
      throw new Error("Expected imported");
    }
    expect(imported.book.title).toBe("Discourses");
    expect(imported.book.author).toBe("Epictetus");
    expect(imported.book.category).toBe("Philosophy");
    if (!imported.book.epubSha256) {
      throw new Error("Expected epubSha256");
    }
    expect(blobStore.hasEpub(imported.book.epubSha256)).toBe(true);

    // 4. Active duplicate -> returns existing book without duplicating
    const dup = await repo.importEpub(validPath);
    expect(dup.status).toBe("duplicate");
    if (dup.status !== "duplicate") {
      throw new Error("Expected duplicate");
    }
    expect(dup.book.id).toBe(imported.book.id);

    // 5. Soft-delete then re-import -> restored
    await repo.removeBook(imported.book.id);
    expect(await repo.getBook(imported.book.id)).toBeNull();
    const restored = await repo.importEpub(validPath);
    expect(restored.status).toBe("restored");
    if (restored.status !== "restored") {
      throw new Error("Expected restored");
    }
    expect(restored.book.id).toBe(imported.book.id);
    expect(await repo.getBook(imported.book.id)).not.toBeNull();
  });

  it("updates Book metadata and cover blobs, cleaning up unreferenced old covers", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    const firstCoverBase64 = Buffer.from("first-cover-bytes").toString("base64");
    const firstUpdated = await repo.updateBook("book-sample-1", {
      title: "  New Title  ",
      author: "  New Author  ",
      category: "  New Category  ",
      cover: { bytesBase64: firstCoverBase64, ext: ".PNG" },
    });
    expect(firstUpdated).toMatchObject({
      id: "book-sample-1",
      title: "New Title",
      author: "New Author",
      category: "New Category",
      coverExt: "png",
    });
    expect(firstUpdated.coverSha256).toMatch(/^[a-f0-9]{64}$/);
    const firstCoverPath = blobStore.getCoverPath(firstUpdated.coverSha256 ?? "", "png");
    expect(existsSync(firstCoverPath)).toBe(true);

    // Replacing the cover writes the new blob and deletes the now-unreferenced old cover.
    const secondCoverBase64 = Buffer.from("second-cover-bytes").toString("base64");
    const replaced = await repo.updateBook("book-sample-1", {
      cover: { bytesBase64: secondCoverBase64, ext: "jpg" },
    });
    expect(replaced.coverExt).toBe("jpg");
    expect(replaced.coverSha256).not.toBe(firstUpdated.coverSha256);
    expect(existsSync(firstCoverPath)).toBe(false);
    const secondCoverPath = blobStore.getCoverPath(replaced.coverSha256 ?? "", "jpg");
    expect(existsSync(secondCoverPath)).toBe(true);

    // Invalid cover payloads do not mutate the Book row.
    await expect(
      repo.updateBook("book-sample-1", {
        cover: { bytesBase64: "!!!", ext: "png" },
      }),
    ).rejects.toThrow();
    await expect(
      repo.updateBook("book-sample-1", {
        cover: { bytesBase64: "Y292ZXI=", ext: "exe" },
      }),
    ).rejects.toThrow();
    expect(await repo.getBook("book-sample-1")).toEqual(replaced);

    // Removing the cover clears metadata and removes the unreferenced blob.
    const removed = await repo.updateBook("book-sample-1", { cover: null });
    expect(removed.coverSha256).toBeNull();
    expect(removed.coverExt).toBeNull();
    expect(existsSync(secondCoverPath)).toBe(false);

    // Persisted changes survive reopening the database.
    repo.close();
    openRepos.splice(openRepos.indexOf(repo), 1);
    const reopened = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(reopened);
    expect(await reopened.getBook("book-sample-1")).toMatchObject({
      title: "New Title",
      author: "New Author",
      category: "New Category",
      coverSha256: null,
      coverExt: null,
    });
  });

  it("looks up definitions offline via the bundled WordNet dictionary and returns clean not-found results", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore });
    openRepos.push(repo);

    expect(await repo.lookupDefinition("  Reflection, ")).toEqual({
      status: "found",
      term: "reflection",
      definition: expect.stringMatching(/calm, lengthy, intent consideration/i),
    });
    expect(await repo.lookupDefinition("Zxyzzyblarg")).toEqual({
      status: "not-found",
      term: "zxyzzyblarg",
      definition: null,
    });
    await expect(repo.lookupDefinition("   ")).rejects.toThrow();
  });
});

function createMinimalEpubBuffer(title: string, author: string, subject: string): Buffer {
  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:subject>${subject}</dc:subject>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
  return createZipBuffer([
    { name: "META-INF/container.xml", data: container },
    { name: "content.opf", data: opf },
    { name: "nav.xhtml", data: "<html/>" },
    { name: "ch1.xhtml", data: "<html/>" },
  ]);
}
