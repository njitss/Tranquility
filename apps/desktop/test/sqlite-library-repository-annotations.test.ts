import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";

describe("SQLite Library repository Annotations and Highlight Palette", () => {
  const { createTempDir, openRepository, cleanup } = createSqliteRepositoryHarness();

  afterEach(cleanup);

  it("persists Annotation CRUD across restarts, cascades Highlight deletion to Notes, and rejects invalid Highlight links", async () => {
    const userDataDir = createTempDir();
    const { repo: repo1 } = await openRepository({ userDataDir });
    const books = await repo1.listBooks();
    const targetBook = books[0];
    if (!targetBook) {
      throw new Error("Expected at least one seeded book");
    }
    const firstChapterId = targetBook.chapters[0]?.id ?? "ch-1";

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

    const { repo: repo2 } = await openRepository({ userDataDir });

    const annotations = await repo2.listAnnotations(targetBook.id);
    expect(annotations.some((a) => a.id === hl.id && a.type === "highlight")).toBe(true);
    expect(annotations.some((a) => a.id === note.id && a.type === "note")).toBe(true);
    expect(annotations.some((a) => a.id === bm.id && a.type === "bookmark")).toBe(true);

    // Update and delete annotations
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
  });

  it("persists Highlight palette CRUD, delete/reassign rollback, last-entry guard, and orphan reads", async () => {
    const userDataDir = createTempDir();
    const { repo } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });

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
});
