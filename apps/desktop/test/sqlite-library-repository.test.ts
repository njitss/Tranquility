import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Book } from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { parseEpubFile } from "../src/main/core/epub-parser.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import { serializeSyncSnapshot } from "../src/main/core/sync-snapshot.js";
import { writeExplodedEpubDirectory } from "./helpers/exploded-epub-helper.js";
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
        "highlight_palette",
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

  it("persists Collection icons across restarts and updates or clears them through one patch", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo1 = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo1);

    const lucide = await repo1.createCollection({
      name: "Lucide Icon",
      icon: { kind: "lucide", name: "book-open", color: "#3A7D44" },
    });
    expect(lucide.icon).toEqual({ kind: "lucide", name: "book-open", color: "#3a7d44" });

    const emoji = await repo1.createCollection({
      name: "Emoji Icon",
      icon: { kind: "emoji", emoji: "📚" },
    });
    expect(emoji.icon).toEqual({ kind: "emoji", emoji: "📚" });

    const renamed = await repo1.updateCollection(lucide.id, { name: "Renamed Icon" });
    expect(renamed.name).toBe("Renamed Icon");
    expect(renamed.icon).toEqual(lucide.icon);

    const cleared = await repo1.updateCollection(emoji.id, { icon: null });
    expect(cleared.icon).toBeNull();
    await expect(repo1.updateCollection(lucide.id, {})).rejects.toThrow();
    await expect(
      repo1.updateCollection(lucide.id, {
        icon: { kind: "lucide", name: "star", color: "not-a-color" },
      }),
    ).rejects.toThrow();

    const updated = await repo1.updateCollection(lucide.id, {
      icon: { kind: "lucide", name: "star", color: "#AA3344" },
    });
    expect(updated.icon).toEqual({ kind: "lucide", name: "star", color: "#aa3344" });

    const exported = repo1.exportSyncRecords();
    expect(exported.collections.find((collection) => collection.id === lucide.id)?.icon).toEqual({
      kind: "lucide",
      name: "star",
      color: "#aa3344",
    });
    expect(exported.collections.find((collection) => collection.id === emoji.id)?.icon).toBeNull();

    repo1.close();

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspectDb
        .prepare("SELECT icon_json FROM collections WHERE id = ?")
        .get(lucide.id) as { icon_json: string | null } | undefined;
      expect(JSON.parse(row?.icon_json ?? "null")).toEqual({
        kind: "lucide",
        name: "star",
        color: "#aa3344",
      });
    } finally {
      inspectDb.close();
    }

    const repo2 = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo2);
    const reloaded = await repo2.listCollections();
    expect(reloaded.find((collection) => collection.id === lucide.id)?.icon).toEqual({
      kind: "lucide",
      name: "star",
      color: "#aa3344",
    });
    expect(reloaded.find((collection) => collection.id === emoji.id)?.icon).toBeNull();
  });

  it("loads legacy plain-text emoji Collection icons as unset", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    const created = await repo.createCollection({ name: "Legacy Text Icon" });
    repo.close();

    const db = new Database(join(userDataDir, "library.db"));
    try {
      db.prepare("UPDATE collections SET icon_json = ? WHERE id = ?").run(
        JSON.stringify({ kind: "emoji", emoji: "a" }),
        created.id,
      );
    } finally {
      db.close();
    }

    const reopened = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(reopened);
    expect(
      (await reopened.listCollections()).find((item) => item.id === created.id)?.icon,
    ).toBeNull();
    expect(
      reopened.exportSyncRecords().collections.find((item) => item.id === created.id)?.icon,
    ).toBeNull();
  });

  it("persists Highlight palette CRUD, delete/reassign rollback, last-entry guard, and orphan reads", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    const defaults = await repo.listHighlightPalette();
    expect(defaults.map((entry) => entry.id)).toEqual([
      "botanical-sage",
      "seafoam-teal",
      "cerulean",
      "iris-plum",
      "coral-rose",
    ]);
    for (const entry of defaults) {
      expect("deletedAt" in entry).toBe(false);
      expect("deviceId" in entry).toBe(false);
    }

    await expect(
      repo.createHighlightPaletteEntry({ name: "Study Blue", color: "#3A7D44" }),
    ).rejects.toThrow();
    await expect(
      repo.createHighlightPaletteEntry({ name: "Canonical Upper", color: "#597D58" }),
    ).rejects.toThrow();
    await expect(
      repo.createHighlightPaletteEntry({ name: "Botanical Sage", color: "#3a7d44" }),
    ).rejects.toThrow(/already exists/i);
    const custom = await repo.createHighlightPaletteEntry({
      name: "Study Blue",
      color: "#3a7d44",
    });
    expect(custom).toMatchObject({ name: "Study Blue", color: "#3a7d44", sortOrder: 5 });
    expect(custom.id).toMatch(/^hlc-[0-9a-f-]{36}$/);

    const renamed = await repo.updateHighlightPaletteEntry(custom.id, {
      name: "Ocean",
      color: "#224466",
    });
    expect(renamed).toMatchObject({
      id: custom.id,
      name: "Ocean",
      color: "#224466",
      sortOrder: 5,
      createdAt: custom.createdAt,
    });
    expect(Date.parse(renamed.updatedAt)).toBeGreaterThan(Date.parse(custom.updatedAt));
    await expect(
      repo.updateHighlightPaletteEntry(custom.id, { color: "#597D58" }),
    ).rejects.toThrow();
    await expect(repo.updateHighlightPaletteEntry(custom.id, { name: "cerulean" })).rejects.toThrow(
      /already exists/i,
    );

    const anchor = {
      cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
      chapterId: "sample-1-ch-02",
      pageNumber: 12,
      quote: "quiet",
    };
    const first = await repo.createHighlight({
      bookId: "book-sample-1",
      color: custom.id,
      anchor,
    });
    const second = await repo.createHighlight({
      bookId: "book-sample-2",
      color: custom.id,
      anchor,
    });
    await expect(
      repo.createHighlight({ bookId: "book-sample-1", color: "hlc-missing", anchor }),
    ).rejects.toThrow(/color/i);
    await expect(repo.updateHighlight(first.id, { color: "hlc-missing" })).rejects.toThrow(
      /color/i,
    );

    const inspectBefore = new Database(join(userDataDir, "library.db"), { readonly: true });
    let paletteBefore: Record<string, unknown> | undefined;
    try {
      paletteBefore = inspectBefore
        .prepare(
          "SELECT name, color, sort_order, created_at, updated_at, deleted_at, device_id FROM highlight_palette WHERE id = ?",
        )
        .get(custom.id) as Record<string, unknown>;
    } finally {
      inspectBefore.close();
    }
    expect(await repo.deleteHighlightPaletteEntry(custom.id)).toEqual({
      status: "in-use",
      highlightCount: 2,
    });
    const inspectAfterInUse = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(
        inspectAfterInUse
          .prepare(
            "SELECT name, color, sort_order, created_at, updated_at, deleted_at, device_id FROM highlight_palette WHERE id = ?",
          )
          .get(custom.id),
      ).toEqual(paletteBefore);
      const inUseHighlights = inspectAfterInUse
        .prepare("SELECT id, color, updated_at FROM highlights WHERE id IN (?, ?) ORDER BY id ASC")
        .all(first.id, second.id) as Array<{ id: string; color: string; updated_at: string }>;
      for (const highlight of inUseHighlights) {
        expect(highlight.color).toBe(custom.id);
        expect(highlight.updated_at).toBe(
          highlight.id === first.id ? first.updatedAt : second.updatedAt,
        );
      }
    } finally {
      inspectAfterInUse.close();
    }

    await expect(
      repo.deleteHighlightPaletteEntry(custom.id, { reassignTo: "hlc-missing" }),
    ).rejects.toThrow(/not found/i);
    await expect(
      repo.deleteHighlightPaletteEntry(custom.id, { reassignTo: custom.id }),
    ).rejects.toThrow();

    const triggerDb = new Database(join(userDataDir, "library.db"));
    try {
      triggerDb.exec(`
        CREATE TRIGGER fail_palette_tombstone
        BEFORE UPDATE ON highlight_palette
        WHEN NEW.deleted_at IS NOT NULL
        BEGIN
          SELECT RAISE(ABORT, 'simulated palette failure');
        END;
      `);
      await expect(
        repo.deleteHighlightPaletteEntry(custom.id, { reassignTo: "cerulean" }),
      ).rejects.toThrow(/simulated palette failure/);
    } finally {
      triggerDb.exec("DROP TRIGGER IF EXISTS fail_palette_tombstone");
      triggerDb.close();
    }

    const inspectAfterRollback = new Database(join(userDataDir, "library.db"), {
      readonly: true,
    });
    try {
      expect(
        inspectAfterRollback
          .prepare(
            "SELECT name, color, sort_order, created_at, updated_at, deleted_at, device_id FROM highlight_palette WHERE id = ?",
          )
          .get(custom.id),
      ).toEqual(paletteBefore);
      const rollbackHighlights = inspectAfterRollback
        .prepare("SELECT id, color, updated_at FROM highlights WHERE id IN (?, ?) ORDER BY id ASC")
        .all(first.id, second.id) as Array<{ id: string; color: string; updated_at: string }>;
      for (const highlight of rollbackHighlights) {
        expect(highlight.color).toBe(custom.id);
        expect(highlight.updated_at).toBe(
          highlight.id === first.id ? first.updatedAt : second.updatedAt,
        );
      }
    } finally {
      inspectAfterRollback.close();
    }

    expect(await repo.deleteHighlightPaletteEntry(custom.id, { reassignTo: "cerulean" })).toEqual({
      status: "reassigned",
      reassignedHighlightCount: 2,
    });
    expect((await repo.listHighlightPalette()).some((entry) => entry.id === custom.id)).toBe(false);

    const inspectAfterReassign = new Database(join(userDataDir, "library.db"), {
      readonly: true,
    });
    try {
      const reassignedHighlights = inspectAfterReassign
        .prepare(
          "SELECT id, color, updated_at, device_id FROM highlights WHERE id IN (?, ?) ORDER BY id ASC",
        )
        .all(first.id, second.id) as Array<{
        id: string;
        color: string;
        updated_at: string;
        device_id: string;
      }>;
      expect(reassignedHighlights).toHaveLength(2);
      expect(new Set(reassignedHighlights.map((row) => row.updated_at)).size).toBe(1);
      for (const row of reassignedHighlights) {
        expect(row.color).toBe("cerulean");
        expect(row.device_id).toBe(repo.deviceId);
        expect(Date.parse(row.updated_at)).toBeGreaterThan(
          Date.parse(row.id === first.id ? first.updatedAt : second.updatedAt),
        );
      }
      const tombstone = inspectAfterReassign
        .prepare(
          "SELECT name, color, sort_order, deleted_at, updated_at, device_id FROM highlight_palette WHERE id = ?",
        )
        .get(custom.id) as {
        name: string;
        color: string;
        sort_order: number;
        deleted_at: string;
        updated_at: string;
        device_id: string;
      };
      expect(tombstone).toMatchObject({
        name: "Ocean",
        color: "#224466",
        sort_order: 5,
        device_id: repo.deviceId,
      });
      expect(tombstone.deleted_at).toBe(tombstone.updated_at);
    } finally {
      inspectAfterReassign.close();
    }
    const orphanDb = new Database(join(userDataDir, "library.db"));
    try {
      orphanDb.prepare("UPDATE highlights SET color = ? WHERE id = ?").run("hlc-missing", first.id);
    } finally {
      orphanDb.close();
    }
    const orphanAnnotations = await repo.listAnnotations("book-sample-1");
    expect(
      orphanAnnotations.some(
        (annotation) =>
          annotation.type === "highlight" &&
          annotation.id === first.id &&
          annotation.color === "hlc-missing",
      ),
    ).toBe(true);

    for (const id of ["botanical-sage", "seafoam-teal", "iris-plum", "coral-rose"]) {
      const result = await repo.deleteHighlightPaletteEntry(id, { reassignTo: "cerulean" });
      expect(["deleted", "reassigned"]).toContain(result.status);
    }
    const lastEntryBefore = (await repo.listHighlightPalette())[0];
    expect(lastEntryBefore?.id).toBe("cerulean");
    expect(await repo.deleteHighlightPaletteEntry("cerulean")).toEqual({
      status: "last-entry",
    });
    expect((await repo.listHighlightPalette())[0]).toEqual(lastEntryBefore);

    const zeroActiveDb = new Database(join(userDataDir, "library.db"));
    try {
      zeroActiveDb
        .prepare(
          "UPDATE highlight_palette SET deleted_at = ?, updated_at = ? WHERE deleted_at IS NULL",
        )
        .run("2099-01-01T00:00:00.000Z", "2099-01-01T00:00:00.000Z");
    } finally {
      zeroActiveDb.close();
    }
    expect(await repo.listHighlightPalette()).toEqual([]);
    expect((await repo.listAnnotations("book-sample-1")).length).toBeGreaterThan(0);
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
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: { ...baseSeed, books },
    });
    openRepos.push(repo);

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
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: { ...baseSeed, books },
    });
    openRepos.push(repo);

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
    openRepos.pop();
    const reopened = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: { ...baseSeed, books },
    });
    openRepos.push(reopened);
    expect(await reopened.undoLastBookRemoval()).toEqual([]);
    expect(await reopened.getBook("book-sample-4")).toBeNull();
    expect(await reopened.getBook("book-sample-1")).toBeNull();
    expect(await reopened.getBook("book-sample-2")).toBeNull();
    expect(blobStore.hasEpub(sharedEpub.sha256)).toBe(false);
  });

  it("keeps failed batch removal atomic and allows retrying a failed undo", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const baseSeed = TEST_LIBRARY_SEED;
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: baseSeed,
    });
    openRepos.push(repo);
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
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);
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
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: { ...baseSeed, books },
    });
    openRepos.push(repo);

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
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: { ...baseSeed, books },
    });
    openRepos.push(repo);

    await repo.removeBooks(["book-sample-1"]);
    repo.restoreLibraryBackup({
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
    });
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
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: { ...TEST_LIBRARY_SEED, books: seedBooks },
    });
    openRepos.push(repo);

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

  it("renames, unassigns, and soft-deletes Collections with tombstones that persist across restarts", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo1 = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo1);

    const renamed = await repo1.updateCollection("col-beta", { name: "  Studio Craft  " });
    expect(renamed).toMatchObject({ id: "col-beta", name: "Studio Craft" });
    await expect(repo1.updateCollection("col-beta", { name: "   " })).rejects.toThrow();
    await expect(repo1.updateCollection("missing-col", { name: "Nope" })).rejects.toThrow(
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
    await expect(repo2.updateCollection("col-beta", { name: "Ghost" })).rejects.toThrow(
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

  it("assigns and unassigns book batches atomically in SQLite and rolls back on missing IDs", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    const collection = await repo.createCollection({ name: "Batch Reading" });
    const assigned = await repo.assignBooksToCollection(
      ["book-sample-1", "book-sample-2", "book-sample-1"],
      collection.id,
    );
    expect(assigned.map((book) => book.id)).toEqual(["book-sample-1", "book-sample-2"]);
    expect(assigned.every((book) => book.collectionIds.includes(collection.id))).toBe(true);
    expect((await repo.listBooks({ collectionId: collection.id })).map((book) => book.id)).toEqual([
      "book-sample-1",
      "book-sample-2",
    ]);

    await expect(
      repo.assignBooksToCollection(["book-sample-3", "missing-book"], collection.id),
    ).rejects.toThrow(/Book not found/i);
    expect((await repo.getBook("book-sample-3"))?.collectionIds).not.toContain(collection.id);
    await expect(repo.assignBooksToCollection(["book-sample-1"], "missing-col")).rejects.toThrow(
      /Collection not found/i,
    );

    await expect(
      repo.unassignBooksFromCollection(["book-sample-1", "missing-book"], collection.id),
    ).rejects.toThrow(/Book not found/i);
    expect((await repo.getBook("book-sample-1"))?.collectionIds).toContain(collection.id);
    expect((await repo.getBook("book-sample-2"))?.collectionIds).toContain(collection.id);

    const unassigned = await repo.unassignBooksFromCollection(
      ["book-sample-1", "book-sample-2", "book-sample-1"],
      collection.id,
    );
    expect(unassigned.map((book) => book.id)).toEqual(["book-sample-1", "book-sample-2"]);
    expect(unassigned.every((book) => !book.collectionIds.includes(collection.id))).toBe(true);
    expect(await repo.listBooks({ collectionId: collection.id })).toEqual([]);
  });

  it("rolls back earlier batch writes when a later write fails inside the SQLite transaction", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    const collection = await repo.createCollection({ name: "Rollback Reading" });
    const adminDb = new Database(join(userDataDir, "library.db"));
    try {
      adminDb.exec(`
        CREATE TRIGGER fail_batch_assign
        BEFORE INSERT ON book_collections
        WHEN NEW.book_id = 'book-sample-2' AND NEW.collection_id = '${collection.id}'
        BEGIN
          SELECT RAISE(ABORT, 'forced batch assign failure');
        END;
      `);
      await expect(
        repo.assignBooksToCollection(["book-sample-1", "book-sample-2"], collection.id),
      ).rejects.toThrow(/forced batch assign failure/i);
      expect((await repo.getBook("book-sample-1"))?.collectionIds).not.toContain(collection.id);
      expect(await repo.listBooks({ collectionId: collection.id })).toEqual([]);
      adminDb.exec("DROP TRIGGER fail_batch_assign");

      await repo.assignBooksToCollection(["book-sample-1", "book-sample-2"], collection.id);
      adminDb.exec(`
        CREATE TRIGGER fail_batch_unassign
        BEFORE UPDATE ON book_collections
        WHEN OLD.book_id = 'book-sample-2' AND OLD.collection_id = '${collection.id}'
        BEGIN
          SELECT RAISE(ABORT, 'forced batch unassign failure');
        END;
      `);
      await expect(
        repo.unassignBooksFromCollection(["book-sample-1", "book-sample-2"], collection.id),
      ).rejects.toThrow(/forced batch unassign failure/i);
      expect((await repo.getBook("book-sample-1"))?.collectionIds).toContain(collection.id);
      expect((await repo.getBook("book-sample-2"))?.collectionIds).toContain(collection.id);
      expect(
        (await repo.listBooks({ collectionId: collection.id })).map((book) => book.id).sort(),
      ).toEqual(["book-sample-1", "book-sample-2"]);
    } finally {
      adminDb.close();
    }
  });

  it("persists nested Collections, cycle-free moves, same-parent no-ops, and reopen behavior", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo1 = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo1);

    const parent = await repo1.createCollection({ name: "Parent" });
    const otherRoot = await repo1.createCollection({ name: "Other Root", parentId: null });
    const child = await repo1.createCollection({ name: "Child", parentId: parent.id });
    const grandchild = await repo1.createCollection({ name: "Grandchild", parentId: child.id });
    expect(parent.parentId).toBeNull();
    expect(child.parentId).toBe(parent.id);
    expect(Object.keys(parent).sort()).toEqual(["createdAt", "icon", "id", "name", "parentId"]);

    await repo1.assignBookToCollection("book-sample-1", child.id);

    await expect(
      repo1.createCollection({ name: "Missing Parent Child", parentId: "missing-parent" }),
    ).rejects.toThrow(/Collection not found/i);
    await expect(repo1.moveCollection(child.id, { parentId: child.id })).rejects.toThrow(/itself/i);
    await expect(repo1.moveCollection(parent.id, { parentId: child.id })).rejects.toThrow(
      /descendant/i,
    );
    await expect(repo1.moveCollection("missing-col", { parentId: null })).rejects.toThrow(
      /Collection not found/i,
    );
    await expect(repo1.moveCollection(child.id, { parentId: "missing-parent" })).rejects.toThrow(
      /Collection not found/i,
    );
    const tombstonedParent = await repo1.createCollection({ name: "Tombstoned Parent" });
    await repo1.deleteCollection(tombstonedParent.id);
    await expect(
      repo1.createCollection({ name: "Tombstoned Parent Child", parentId: tombstonedParent.id }),
    ).rejects.toThrow(/Collection not found/i);
    await expect(repo1.moveCollection(child.id, { parentId: tombstonedParent.id })).rejects.toThrow(
      /Collection not found/i,
    );

    const inspectBeforeMove = new Database(join(userDataDir, "library.db"), { readonly: true });
    let childBefore: { parent_id: string | null; updated_at: string; device_id: string };
    try {
      childBefore = inspectBeforeMove
        .prepare("SELECT parent_id, updated_at, device_id FROM collections WHERE id = ?")
        .get(child.id) as { parent_id: string | null; updated_at: string; device_id: string };
      expect(childBefore.parent_id).toBe(parent.id);
    } finally {
      inspectBeforeMove.close();
    }

    const sameParent = await repo1.moveCollection(child.id, { parentId: parent.id });
    expect(sameParent.parentId).toBe(parent.id);
    const inspectAfterNoop = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const childNoop = inspectAfterNoop
        .prepare("SELECT parent_id, updated_at, device_id FROM collections WHERE id = ?")
        .get(child.id) as { parent_id: string | null; updated_at: string; device_id: string };
      expect(childNoop).toEqual(childBefore);
    } finally {
      inspectAfterNoop.close();
    }

    const moved = await repo1.moveCollection(child.id, { parentId: otherRoot.id });
    expect(moved.parentId).toBe(otherRoot.id);
    const toRoot = await repo1.moveCollection(grandchild.id, { parentId: null });
    expect(toRoot.parentId).toBeNull();
    expect((await repo1.getBook("book-sample-1"))?.collectionIds).toContain(child.id);
    expect(
      (await repo1.listBooks({ collectionId: child.id })).some(
        (book) => book.id === "book-sample-1",
      ),
    ).toBe(true);

    const inspectAfterMove = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const childAfter = inspectAfterMove
        .prepare("SELECT parent_id, updated_at, device_id FROM collections WHERE id = ?")
        .get(child.id) as { parent_id: string | null; updated_at: string; device_id: string };
      expect(childAfter.parent_id).toBe(otherRoot.id);
      expect(childAfter.device_id).toBe(repo1.deviceId);
      expect(Date.parse(childAfter.updated_at)).toBeGreaterThan(Date.parse(childBefore.updated_at));
    } finally {
      inspectAfterMove.close();
    }

    repo1.close();
    openRepos.splice(openRepos.indexOf(repo1), 1);

    const repo2 = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo2);
    const reopened = await repo2.listCollections();
    expect(reopened.find((c) => c.id === parent.id)?.parentId).toBeNull();
    expect(reopened.find((c) => c.id === child.id)?.parentId).toBe(otherRoot.id);
    expect(reopened.find((c) => c.id === grandchild.id)?.parentId).toBeNull();
    const createdOrder = reopened
      .filter((c) => [parent.id, otherRoot.id, child.id, grandchild.id].includes(c.id))
      .map((c) => c.id);
    expect(createdOrder).toEqual([parent.id, otherRoot.id, child.id, grandchild.id]);
  });

  it("limits Collection nesting to three levels while keeping existing deeper rows readable", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    const parent = await repo.createCollection({ name: "Parent" });
    const child = await repo.createCollection({ name: "Child", parentId: parent.id });
    const grandchild = await repo.createCollection({ name: "Grandchild", parentId: child.id });
    await expect(
      repo.createCollection({ name: "Too Deep", parentId: grandchild.id }),
    ).rejects.toThrow(/3 levels/i);

    const otherParent = await repo.createCollection({ name: "Other Parent" });
    const otherChild = await repo.createCollection({
      name: "Other Child",
      parentId: otherParent.id,
    });
    const otherGrandchild = await repo.createCollection({
      name: "Other Grandchild",
      parentId: otherChild.id,
    });
    await expect(repo.moveCollection(child.id, { parentId: otherChild.id })).rejects.toThrow(
      /3 levels/i,
    );
    const moved = await repo.moveCollection(child.id, { parentId: otherParent.id });
    expect(moved.parentId).toBe(otherParent.id);

    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      const now = "2026-01-01T00:00:00.000Z";
      const insert = rawDb.prepare(`
        INSERT INTO collections (id, name, parent_id, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, NULL, ?)
      `);
      insert.run("col-legacy-4", "Legacy 4", grandchild.id, now, now, repo.deviceId);
      insert.run("col-legacy-5", "Legacy 5", "col-legacy-4", now, now, repo.deviceId);
    } finally {
      rawDb.close();
    }

    const legacyCollections = await repo.listCollections();
    expect(legacyCollections.find((c) => c.id === "col-legacy-5")?.parentId).toBe("col-legacy-4");
    await expect(
      repo.createCollection({ name: "Legacy Child", parentId: "col-legacy-4" }),
    ).rejects.toThrow(/3 levels/i);
    await expect(
      repo.moveCollection("col-legacy-4", { parentId: otherGrandchild.id }),
    ).rejects.toThrow(/3 levels/i);
    const flattened = await repo.moveCollection("col-legacy-4", { parentId: null });
    expect(flattened.parentId).toBeNull();
  });

  it("promotes direct children on delete with fresh metadata and scoped tombstones", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    const parent = await repo.createCollection({ name: "Parent" });
    const child = await repo.createCollection({ name: "Child", parentId: parent.id });
    const grandchild = await repo.createCollection({ name: "Grandchild", parentId: child.id });
    await repo.assignBookToCollection("book-sample-1", parent.id);
    await repo.assignBookToCollection("book-sample-1", child.id);
    await repo.assignBookToCollection("book-sample-1", grandchild.id);
    const annotationsBefore = await repo.listAnnotations("book-sample-1");

    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      rawDb
        .prepare("UPDATE collections SET updated_at = ?, device_id = ? WHERE id = ?")
        .run("2000-01-01T00:00:00.000Z", "old-child-device", child.id);
      rawDb
        .prepare("UPDATE collections SET updated_at = ?, device_id = ? WHERE id = ?")
        .run("2000-01-01T00:00:00.000Z", "grand-device", grandchild.id);
    } finally {
      rawDb.close();
    }

    await repo.deleteCollection(parent.id);
    expect((await repo.listCollections()).some((c) => c.id === parent.id)).toBe(false);
    const afterDelete = await repo.listCollections();
    expect(afterDelete.find((c) => c.id === child.id)?.parentId).toBeNull();
    expect(afterDelete.find((c) => c.id === grandchild.id)?.parentId).toBe(child.id);
    expect((await repo.getBook("book-sample-1"))?.collectionIds).toEqual(
      expect.arrayContaining([child.id, grandchild.id]),
    );
    expect((await repo.getBook("book-sample-1"))?.collectionIds).not.toContain(parent.id);
    expect(await repo.listAnnotations("book-sample-1")).toEqual(annotationsBefore);

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const deletedRow = inspectDb
        .prepare("SELECT deleted_at, updated_at, device_id FROM collections WHERE id = ?")
        .get(parent.id) as { deleted_at: string | null; updated_at: string; device_id: string };
      expect(deletedRow.deleted_at).not.toBeNull();
      expect(deletedRow.device_id).toBe(repo.deviceId);

      const childRow = inspectDb
        .prepare("SELECT parent_id, updated_at, device_id FROM collections WHERE id = ?")
        .get(child.id) as { parent_id: string | null; updated_at: string; device_id: string };
      expect(childRow.parent_id).toBeNull();
      expect(childRow.device_id).toBe(repo.deviceId);
      expect(Date.parse(childRow.updated_at)).toBeGreaterThan(
        Date.parse("2000-01-01T00:00:00.000Z"),
      );

      const grandchildRow = inspectDb
        .prepare("SELECT parent_id, updated_at, device_id FROM collections WHERE id = ?")
        .get(grandchild.id) as { parent_id: string | null; updated_at: string; device_id: string };
      expect(grandchildRow).toEqual({
        parent_id: child.id,
        updated_at: "2000-01-01T00:00:00.000Z",
        device_id: "grand-device",
      });

      const parentActiveLinks = inspectDb
        .prepare(
          "SELECT COUNT(*) AS cnt FROM book_collections WHERE collection_id = ? AND deleted_at IS NULL",
        )
        .get(parent.id) as { cnt: number };
      expect(parentActiveLinks.cnt).toBe(0);
      const parentDeletedLinks = inspectDb
        .prepare(
          "SELECT COUNT(*) AS cnt FROM book_collections WHERE collection_id = ? AND deleted_at IS NOT NULL",
        )
        .get(parent.id) as { cnt: number };
      expect(parentDeletedLinks.cnt).toBe(1);
      for (const collection of [child, grandchild]) {
        const activeLinks = inspectDb
          .prepare(
            "SELECT COUNT(*) AS cnt FROM book_collections WHERE collection_id = ? AND deleted_at IS NULL",
          )
          .get(collection.id) as { cnt: number };
        expect(activeLinks.cnt).toBe(1);
      }
      const annotationsCount = inspectDb
        .prepare("SELECT COUNT(*) AS cnt FROM highlights WHERE book_id = ? AND deleted_at IS NULL")
        .get("book-sample-1") as { cnt: number };
      expect(annotationsCount.cnt).toBeGreaterThan(0);
    } finally {
      inspectDb.close();
    }

    // Deleting a Collection with an orphan stored parent promotes direct children to root.
    const orphanParent = await repo.createCollection({ name: "Orphan Parent" });
    const orphanChild = await repo.createCollection({
      name: "Orphan Child",
      parentId: orphanParent.id,
    });
    const mutateDb = new Database(join(userDataDir, "library.db"));
    try {
      mutateDb
        .prepare("UPDATE collections SET parent_id = ? WHERE id = ?")
        .run("ghost-parent", orphanParent.id);
    } finally {
      mutateDb.close();
    }
    await repo.deleteCollection(orphanParent.id);
    const afterOrphanDelete = await repo.listCollections();
    expect(afterOrphanDelete.find((c) => c.id === orphanChild.id)?.parentId).toBeNull();
  });

  it("projects missing, tombstoned, and cyclic stored parents without rewriting stored rows", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    const mutateDb = new Database(join(userDataDir, "library.db"));
    try {
      const insertCollection = mutateDb.prepare(`
        INSERT INTO collections (id, name, parent_id, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      insertCollection.run(
        "col-cycle-a",
        "Cycle A",
        "col-cycle-b",
        "2026-02-01T00:00:00.000Z",
        "2026-02-01T00:00:00.000Z",
        null,
        repo.deviceId,
      );
      insertCollection.run(
        "col-cycle-b",
        "Cycle B",
        "col-cycle-c",
        "2026-02-02T00:00:00.000Z",
        "2026-02-02T00:00:00.000Z",
        null,
        repo.deviceId,
      );
      insertCollection.run(
        "col-cycle-c",
        "Cycle C",
        "col-cycle-a",
        "2026-02-03T00:00:00.000Z",
        "2026-02-03T00:00:00.000Z",
        null,
        repo.deviceId,
      );
      insertCollection.run(
        "col-orphan",
        "Orphan",
        "missing-parent",
        "2026-02-04T00:00:00.000Z",
        "2026-02-04T00:00:00.000Z",
        null,
        repo.deviceId,
      );
      insertCollection.run(
        "col-tombstoned-parent",
        "Tombstoned Parent",
        null,
        "2026-02-05T00:00:00.000Z",
        "2026-02-05T00:00:00.000Z",
        "2026-02-06T00:00:00.000Z",
        repo.deviceId,
      );
      insertCollection.run(
        "col-tombstoned-child",
        "Tombstoned Child",
        "col-tombstoned-parent",
        "2026-02-06T00:00:00.000Z",
        "2026-02-06T00:00:00.000Z",
        null,
        repo.deviceId,
      );
      insertCollection.run(
        "col-revive-parent",
        "Revive Parent",
        null,
        "2026-02-07T00:00:00.000Z",
        "2026-02-07T00:00:00.000Z",
        "2026-02-08T00:00:00.000Z",
        repo.deviceId,
      );
      insertCollection.run(
        "col-revive-child",
        "Revive Child",
        "col-revive-parent",
        "2026-02-08T00:00:00.000Z",
        "2026-02-08T00:00:00.000Z",
        null,
        repo.deviceId,
      );
    } finally {
      mutateDb.close();
    }

    const rawBefore = new Database(join(userDataDir, "library.db"), { readonly: true });
    let storedBefore: Array<{
      id: string;
      parent_id: string | null;
      updated_at: string;
      deleted_at: string | null;
    }>;
    try {
      storedBefore = rawBefore
        .prepare(
          "SELECT id, parent_id, updated_at, deleted_at FROM collections WHERE id LIKE 'col-%' ORDER BY id ASC",
        )
        .all() as typeof storedBefore;
    } finally {
      rawBefore.close();
    }

    const projected = await repo.listCollections();
    const byId = new Map(projected.map((collection) => [collection.id, collection]));
    expect(byId.get("col-cycle-a")?.parentId).toBeNull();
    expect(byId.get("col-cycle-b")?.parentId).toBe("col-cycle-c");
    expect(byId.get("col-cycle-c")?.parentId).toBe("col-cycle-a");
    expect(byId.get("col-orphan")?.parentId).toBeNull();
    expect(byId.get("col-tombstoned-parent")).toBeUndefined();
    expect(byId.get("col-tombstoned-child")?.parentId).toBeNull();
    expect(byId.get("col-revive-parent")).toBeUndefined();
    expect(byId.get("col-revive-child")?.parentId).toBeNull();

    const projectedCycleIds = projected
      .filter((collection) => collection.id.startsWith("col-cycle-"))
      .map((collection) => collection.id);
    expect(projectedCycleIds).toEqual(["col-cycle-a", "col-cycle-b", "col-cycle-c"]);

    const rawAfterRead = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const storedAfter = rawAfterRead
        .prepare(
          "SELECT id, parent_id, updated_at, deleted_at FROM collections WHERE id LIKE 'col-%' ORDER BY id ASC",
        )
        .all() as typeof storedBefore;
      expect(storedAfter).toEqual(storedBefore);
    } finally {
      rawAfterRead.close();
    }

    const reviveDb = new Database(join(userDataDir, "library.db"));
    try {
      reviveDb
        .prepare("UPDATE collections SET deleted_at = NULL WHERE id = ?")
        .run("col-revive-parent");
    } finally {
      reviveDb.close();
    }
    const afterRevive = await repo.listCollections();
    expect(afterRevive.find((c) => c.id === "col-revive-parent")?.parentId).toBeNull();
    expect(afterRevive.find((c) => c.id === "col-revive-child")?.parentId).toBe(
      "col-revive-parent",
    );

    const rawAfterRevive = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const reviveChildRow = rawAfterRevive
        .prepare("SELECT parent_id FROM collections WHERE id = ?")
        .get("col-revive-child") as { parent_id: string | null };
      expect(reviveChildRow.parent_id).toBe("col-revive-parent");
    } finally {
      rawAfterRevive.close();
    }
  });

  it("imports valid EPUBs, deduplicates active imports, restores soft-deleted ones, and rejects invalid files atomically", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    let pickedPaths: string[] | null = null;
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      pickEpubFiles: async () => pickedPaths,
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
    pickedPaths = [validPath];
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

  it("imports multiple selected EPUBs in order with per-file restore, duplicate, and error outcomes without aborting", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    let pickedPaths: string[] | null = null;
    const pickEpubFiles = vi.fn(async () => pickedPaths);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      pickEpubFiles,
    });
    openRepos.push(repo);

    const restorePath = join(userDataDir, "revive.epub");
    const activePath = join(userDataDir, "active.epub");
    const newPath = join(userDataDir, "new.epub");
    const badPath = join(userDataDir, "bad.epub");
    writeFileSync(restorePath, createMinimalEpubBuffer("Revive", "Author A", "Fiction"));
    writeFileSync(activePath, createMinimalEpubBuffer("Active Dup", "Author B", "History"));
    writeFileSync(newPath, createMinimalEpubBuffer("Batch New", "Author C", "Science"));
    writeFileSync(badPath, "not-an-epub");

    const restoreSeed = await repo.importEpub(restorePath);
    const activeSeed = await repo.importEpub(activePath);
    if (restoreSeed.status !== "imported" || activeSeed.status !== "imported") {
      throw new Error("Expected seeded imports to succeed");
    }
    await repo.removeBook(restoreSeed.book.id);
    const countBeforeBatch = (await repo.listBooks()).length;

    pickedPaths = [restorePath, badPath, activePath, newPath];
    const batch = await repo.importEpubs();

    expect(pickEpubFiles).toHaveBeenCalledTimes(1);
    expect(batch.status).toBe("completed");
    if (batch.status !== "completed") {
      throw new Error("Expected completed batch");
    }
    expect(batch.results.map((result) => result.status)).toEqual([
      "restored",
      "error",
      "duplicate",
      "imported",
    ]);
    expect(batch.results.map((result) => result.filePath)).toEqual([
      restorePath,
      badPath,
      activePath,
      newPath,
    ]);
    expect(batch.results[0]).toMatchObject({
      status: "restored",
      book: { id: restoreSeed.book.id, title: "Revive" },
    });
    expect(batch.results[1]).toMatchObject({
      status: "error",
      filePath: badPath,
      message: expect.stringContaining("Invalid EPUB archive"),
    });
    expect(batch.results[2]).toMatchObject({
      status: "duplicate",
      book: { id: activeSeed.book.id, title: "Active Dup" },
    });
    const imported = batch.results[3];
    if (!imported || imported.status !== "imported") {
      throw new Error("Expected imported result");
    }
    expect(imported.book.title).toBe("Batch New");
    if (!imported.book.epubSha256) {
      throw new Error("Expected epubSha256");
    }
    expect(blobStore.hasEpub(imported.book.epubSha256)).toBe(true);

    const booksAfterBatch = await repo.listBooks();
    expect(booksAfterBatch.length).toBe(countBeforeBatch + 2);
    expect(booksAfterBatch.map((book) => book.title)).toEqual(
      expect.arrayContaining(["Active Dup", "Batch New", "Revive"]),
    );
    expect(await repo.getBook(restoreSeed.book.id)).not.toBeNull();

    // Explicit paths do not reopen the picker and an empty/array cancel no-ops.
    pickEpubFiles.mockClear();
    const explicit = await repo.importEpubs([badPath]);
    expect(pickEpubFiles).not.toHaveBeenCalled();
    expect(explicit).toMatchObject({
      status: "completed",
      results: [{ status: "error", filePath: badPath }],
    });

    pickedPaths = null;
    await expect(repo.importEpubs()).resolves.toMatchObject({ status: "cancelled" });
    pickedPaths = [];
    await expect(repo.importEpubs()).resolves.toMatchObject({ status: "cancelled" });
    await expect(repo.importEpubs([])).resolves.toMatchObject({ status: "cancelled" });
  });

  it("imports an exploded EPUB package directory into a deterministic stored EPUB blob and deduplicates reimports", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore });
    openRepos.push(repo);
    const coverBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const explodedDir = writeExplodedEpubDirectory(
      userDataDir,
      "The Hobbit.epub",
      createExplodedEpubEntries("The Hobbit", "J. R. R. Tolkien", "Fantasy", coverBytes),
    );

    const imported = await repo.importEpub(explodedDir);
    expect(imported.status).toBe("imported");
    if (imported.status !== "imported") {
      throw new Error("Expected imported");
    }
    expect(imported.filePath).toBe(explodedDir);
    expect(imported.book).toMatchObject({
      title: "The Hobbit",
      author: "J. R. R. Tolkien",
      category: "Fantasy",
    });
    if (!imported.book.epubSha256 || !imported.book.coverSha256) {
      throw new Error("Expected EPUB and cover digests");
    }
    const storedPath = blobStore.getEpubPath(imported.book.epubSha256);
    expect(existsSync(storedPath)).toBe(true);
    const storedBytes = readFileSync(storedPath);
    expect(createHash("sha256").update(storedBytes).digest("hex")).toBe(imported.book.epubSha256);
    expect(blobStore.hasCover(imported.book.coverSha256, "png")).toBe(true);

    const storedParsed = await parseEpubFile(storedPath);
    expect(storedParsed).toMatchObject({
      title: "The Hobbit",
      author: "J. R. R. Tolkien",
      category: "Fantasy",
      language: "en",
    });
    expect(storedParsed.cover).not.toBeNull();
    expect(Buffer.from(storedParsed.cover?.bytes ?? []).equals(Buffer.from(coverBytes))).toBe(true);

    const duplicate = await repo.importEpub(explodedDir);
    expect(duplicate).toMatchObject({
      status: "duplicate",
      filePath: explodedDir,
      book: { id: imported.book.id, epubSha256: imported.book.epubSha256 },
    });
    expect((await repo.listBooks()).filter((book) => book.title === "The Hobbit")).toHaveLength(1);

    await repo.removeBook(imported.book.id);
    const restored = await repo.importEpub(explodedDir);
    expect(restored).toMatchObject({
      status: "restored",
      filePath: explodedDir,
      book: { id: imported.book.id, epubSha256: imported.book.epubSha256 },
    });
    expect(await repo.getBook(imported.book.id)).not.toBeNull();
  });

  it("imports mixed batches of zip EPUBs, exploded EPUB directories, duplicates, and malformed directories in order", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore });
    openRepos.push(repo);
    const coverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

    const regularPath = join(userDataDir, "regular.epub");
    writeFileSync(regularPath, createMinimalEpubBuffer("Regular Zip", "Author A", "Fiction"));
    const explodedDir = writeExplodedEpubDirectory(
      userDataDir,
      "Exploded Book.epub",
      createExplodedEpubEntries("Exploded Book", "Author B", "History", coverBytes),
    );
    const restoreDir = writeExplodedEpubDirectory(
      userDataDir,
      "Restore Book.epub",
      createExplodedEpubEntries("Restore Book", "Author C", "Science", coverBytes),
    );
    const malformedDir = writeExplodedEpubDirectory(userDataDir, "Malformed.epub", [
      { name: "notes.txt", data: "not an EPUB package" },
    ]);
    const badPath = join(userDataDir, "bad.epub");
    writeFileSync(badPath, "not-an-epub");

    const regularSeed = await repo.importEpub(regularPath);
    const restoreSeed = await repo.importEpub(restoreDir);
    if (regularSeed.status !== "imported" || restoreSeed.status !== "imported") {
      throw new Error("Expected seeded imports to succeed");
    }
    await repo.removeBook(restoreSeed.book.id);
    const countBeforeBatch = (await repo.listBooks()).length;

    const batch = await repo.importEpubs([
      explodedDir,
      malformedDir,
      regularPath,
      restoreDir,
      explodedDir,
      badPath,
    ]);

    expect(batch.status).toBe("completed");
    if (batch.status !== "completed") {
      throw new Error("Expected completed batch");
    }
    expect(batch.results.map((result) => result.status)).toEqual([
      "imported",
      "error",
      "duplicate",
      "restored",
      "duplicate",
      "error",
    ]);
    expect(batch.results.map((result) => result.filePath)).toEqual([
      explodedDir,
      malformedDir,
      regularPath,
      restoreDir,
      explodedDir,
      badPath,
    ]);
    const imported = batch.results[0];
    if (!imported || imported.status !== "imported") {
      throw new Error("Expected imported result");
    }
    expect(imported.book).toMatchObject({
      title: "Exploded Book",
      author: "Author B",
      category: "History",
    });
    if (!imported.book.epubSha256) {
      throw new Error("Expected epubSha256");
    }
    expect(blobStore.hasEpub(imported.book.epubSha256)).toBe(true);
    expect(batch.results[1]).toMatchObject({
      status: "error",
      filePath: malformedDir,
      message: expect.stringMatching(/missing META-INF\/container\.xml/i),
    });
    expect(batch.results[1]?.message).not.toMatch(/EISDIR/);
    expect(batch.results[2]).toMatchObject({
      status: "duplicate",
      book: { id: regularSeed.book.id, title: "Regular Zip" },
    });
    expect(batch.results[3]).toMatchObject({
      status: "restored",
      book: { id: restoreSeed.book.id, title: "Restore Book" },
    });
    expect(batch.results[4]).toMatchObject({
      status: "duplicate",
      book: { id: imported.book.id, title: "Exploded Book" },
    });
    expect(batch.results[5]).toMatchObject({
      status: "error",
      filePath: badPath,
      message: expect.stringContaining("Invalid EPUB archive"),
    });

    const booksAfterBatch = await repo.listBooks();
    expect(booksAfterBatch).toHaveLength(countBeforeBatch + 2);
    expect(booksAfterBatch.map((book) => book.title)).toEqual(
      expect.arrayContaining(["Regular Zip", "Exploded Book", "Restore Book"]),
    );
    expect(await repo.getBook(restoreSeed.book.id)).not.toBeNull();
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

  it("replaces a Book cover with a large-ish JPEG, preserving metadata and tone and syncing new cover refs", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const baseBook = TEST_LIBRARY_SEED.books?.[0];
    if (!baseBook) {
      throw new Error("Expected fixture Book");
    }
    const epubBlob = blobStore.putEpubBytes(Buffer.from("large-cover-epub"));
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: {
        ...TEST_LIBRARY_SEED,
        books: [
          {
            ...structuredClone(baseBook),
            id: "book-sample-1",
            epubSha256: epubBlob.sha256,
            coverSha256: null,
            coverExt: null,
            collectionIds: [],
            pendingBlobs: [],
          },
        ],
      },
    });
    openRepos.push(repo);
    const before = await repo.getBook("book-sample-1");
    if (!before) {
      throw new Error("Expected seeded book-sample-1");
    }

    const firstCover = Buffer.from("initial-cover-bytes");
    const firstUpdate = await repo.updateBook("book-sample-1", {
      cover: { bytesBase64: firstCover.toString("base64"), ext: "png" },
    });
    const firstCoverPath = blobStore.getCoverPath(firstUpdate.coverSha256 ?? "", "png");

    const largeCoverBytes = Buffer.alloc(3_500_000);
    largeCoverBytes[0] = 0xff;
    largeCoverBytes[1] = 0xd8;
    largeCoverBytes[2] = 0xff;
    largeCoverBytes[3] = 0xe0;
    for (let index = 4; index < largeCoverBytes.length; index += 1) {
      largeCoverBytes[index] = (index * 31 + 7) & 0xff;
    }
    const largeCoverSha = createHash("sha256").update(largeCoverBytes).digest("hex");
    const replaced = await repo.updateBook("book-sample-1", {
      title: "  Renamed With Large Cover  ",
      author: "  Preserved Author  ",
      category: "  Preserved Category  ",
      cover: { bytesBase64: largeCoverBytes.toString("base64"), ext: "jpg" },
    });

    expect(replaced).toMatchObject({
      id: "book-sample-1",
      title: "Renamed With Large Cover",
      author: "Preserved Author",
      category: "Preserved Category",
      coverTone: before.coverTone,
      coverSha256: largeCoverSha,
      coverExt: "jpg",
    });
    expect(existsSync(firstCoverPath)).toBe(false);
    const newCoverPath = blobStore.getCoverPath(largeCoverSha, "jpg");
    expect(existsSync(newCoverPath)).toBe(true);
    expect(readFileSync(newCoverPath).equals(largeCoverBytes)).toBe(true);

    const syncedBook = repo
      .exportSyncRecords()
      .books.find((record) => record.id === "book-sample-1");
    expect(syncedBook).toMatchObject({
      coverSha256: largeCoverSha,
      coverExt: "jpg",
    });
    expect(
      repo
        .readLibraryBackupSource()
        .blobs.some(
          (blob) =>
            blob.kind === "cover" &&
            blob.sha256 === largeCoverSha &&
            blob.ext === "jpg" &&
            blob.path === newCoverPath,
        ),
    ).toBe(true);

    repo.close();
    openRepos.splice(openRepos.indexOf(repo), 1);
    const reopened = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: {
        ...TEST_LIBRARY_SEED,
        books: [
          {
            ...structuredClone(baseBook),
            id: "book-sample-1",
            epubSha256: epubBlob.sha256,
            coverSha256: null,
            coverExt: null,
            collectionIds: [],
            pendingBlobs: [],
          },
        ],
      },
    });
    openRepos.push(reopened);
    expect(await reopened.getBook("book-sample-1")).toMatchObject({
      title: "Renamed With Large Cover",
      author: "Preserved Author",
      category: "Preserved Category",
      coverTone: before.coverTone,
      coverSha256: largeCoverSha,
      coverExt: "jpg",
      pendingBlobs: [],
    });
  });

  it("rolls back a failed cover update, cleans up the new blob, and keeps the old cover and metadata", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);
    const existing = await repo.updateBook("book-sample-1", {
      cover: { bytesBase64: Buffer.from("existing-cover").toString("base64"), ext: "png" },
    });
    const existingPath = blobStore.getCoverPath(
      existing.coverSha256 ?? "",
      existing.coverExt ?? "",
    );
    const newCoverBytes = Buffer.from("failed-replacement-cover");
    const newCoverSha = createHash("sha256").update(newCoverBytes).digest("hex");
    const newCoverPath = blobStore.getCoverPath(newCoverSha, "jpg");

    const triggerDb = new Database(join(userDataDir, "library.db"));
    triggerDb.exec(`
      CREATE TRIGGER fail_book_update
      BEFORE UPDATE ON books
      BEGIN
        SELECT RAISE(ABORT, 'forced update failure');
      END;
    `);
    try {
      await expect(
        repo.updateBook("book-sample-1", {
          title: "Should Not Persist",
          cover: { bytesBase64: newCoverBytes.toString("base64"), ext: "jpg" },
        }),
      ).rejects.toThrow(/forced update failure/i);
    } finally {
      triggerDb.exec("DROP TRIGGER fail_book_update");
      triggerDb.close();
    }

    expect(existsSync(existingPath)).toBe(true);
    expect(existsSync(newCoverPath)).toBe(false);
    expect(await repo.getBook("book-sample-1")).toEqual(existing);
  });

  it("keeps an old cover blob when another Book still references it", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);
    const sharedCover = Buffer.from("shared-cover-bytes").toString("base64");
    const first = await repo.updateBook("book-sample-1", {
      cover: { bytesBase64: sharedCover, ext: "png" },
    });
    await repo.updateBook("book-sample-2", {
      cover: { bytesBase64: sharedCover, ext: "png" },
    });
    const sharedPath = blobStore.getCoverPath(first.coverSha256 ?? "", "png");

    const replaced = await repo.updateBook("book-sample-1", {
      cover: { bytesBase64: Buffer.from("new-first-cover").toString("base64"), ext: "jpg" },
    });

    expect(replaced.coverSha256).not.toBe(first.coverSha256);
    expect(existsSync(sharedPath)).toBe(true);
    expect((await repo.getBook("book-sample-2"))?.coverSha256).toBe(first.coverSha256);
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

function createExplodedEpubEntries(
  title: string,
  author: string,
  subject: string,
  coverBytes: Uint8Array,
): Array<{ name: string; data: string | Uint8Array }> {
  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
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
    <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
  return [
    { name: "mimetype", data: "application/epub+zip" },
    { name: "META-INF/container.xml", data: container },
    { name: "OEBPS/content.opf", data: opf },
    { name: "OEBPS/nav.xhtml", data: "<html/>" },
    { name: "OEBPS/ch1.xhtml", data: "<html/>" },
    { name: "OEBPS/images/cover.png", data: coverBytes },
  ];
}
