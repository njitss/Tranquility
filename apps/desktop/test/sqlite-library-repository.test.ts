import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";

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
    const repo1 = new SqliteLibraryRepository({ userDataDir, blobStore });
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
    const repo2 = new SqliteLibraryRepository({ userDataDir, blobStore });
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
    const repo1 = new SqliteLibraryRepository({ userDataDir, blobStore });
    openRepos.push(repo1);

    const initialBooks = await repo1.listBooks();
    expect(initialBooks.length).toBeGreaterThan(0);

    for (const book of initialBooks) {
      await repo1.removeBook(book.id);
    }
    expect(await repo1.listBooks()).toEqual([]);
    repo1.close();

    // Reopen: catalog must remain empty
    const repo2 = new SqliteLibraryRepository({ userDataDir, blobStore });
    openRepos.push(repo2);
    expect(await repo2.listBooks()).toEqual([]);
  });

  it("soft-deletes book and annotations with deleted_at tombstones and unlinks unreferenced blobs", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = new SqliteLibraryRepository({ userDataDir, blobStore });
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

    const repo2 = new SqliteLibraryRepository({ userDataDir, blobStore });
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

  it("imports valid EPUBs, deduplicates active imports, restores soft-deleted ones, and rejects invalid files atomically", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    let pickedPath: string | null = null;
    const repo = new SqliteLibraryRepository({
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
  const entries = [
    { name: "META-INF/container.xml", data: Buffer.from(container, "utf8") },
    { name: "content.opf", data: Buffer.from(opf, "utf8") },
    { name: "nav.xhtml", data: Buffer.from("<html/>", "utf8") },
    { name: "ch1.xhtml", data: Buffer.from("<html/>", "utf8") },
  ];
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf = entry.data;
    let crc = 0xffffffff;
    for (const byte of dataBuf) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localChunks.push(local, nameBuf, dataBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, nameBuf);
    offset += local.length + nameBuf.length + dataBuf.length;
  }
  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localChunks, centralDir, eocd]);
}
