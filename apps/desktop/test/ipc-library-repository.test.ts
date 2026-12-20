import type { LibraryRpcRequest } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { dispatchLibraryRpc } from "../src/main/core/library-ipc.js";
import { createIpcLibraryRepository } from "../src/renderer/src/lib/ipc-library-repository.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("createIpcLibraryRepository", () => {
  it("forwards all LibraryRepository operations over bridge.libraryCall with end-to-end RPC dispatch", async () => {
    const hostRepo = createTestLibraryRepository(undefined, {
      dictionary: {
        lookup: (term) =>
          term === "haven"
            ? {
                status: "found",
                term,
                definition: "a shelter serving as a place of safety or sanctuary",
              }
            : { status: "not-found", term, definition: null },
      },
    });
    const emittedEvents: unknown[] = [];
    const libraryCall = vi.fn((request: LibraryRpcRequest) =>
      dispatchLibraryRpc(hostRepo, request, (event) => {
        emittedEvents.push(event);
      }),
    );

    const repo = createIpcLibraryRepository({ libraryCall });

    const books = await repo.listBooks({ sortBy: "recent" });
    expect(books.length).toBeGreaterThanOrEqual(4);
    const firstBookId = books[0]?.id ?? "book-sample-1";
    expect((await repo.getBook(firstBookId))?.id).toBe(firstBookId);

    const collection = await repo.createCollection({ name: "Architecture" });
    expect(collection.name).toBe("Architecture");
    expect(collection.parentId).toBeNull();
    expect((await repo.listCollections()).some((c) => c.id === collection.id)).toBe(true);

    const childCollection = await repo.createCollection({
      name: "Architecture Details",
      parentId: collection.id,
    });
    expect(childCollection.parentId).toBe(collection.id);
    const movedChild = await repo.moveCollection(childCollection.id, { parentId: null });
    expect(movedChild.parentId).toBeNull();

    const assigned = await repo.assignBookToCollection(firstBookId, collection.id);
    expect(assigned.collectionIds).toContain(collection.id);

    const renamed = await repo.renameCollection(collection.id, { name: "Architecture & Space" });
    expect(renamed.name).toBe("Architecture & Space");
    const unassigned = await repo.unassignBookFromCollection(firstBookId, collection.id);
    expect(unassigned.collectionIds).not.toContain(collection.id);

    const progressed = await repo.updateReadingProgress(firstBookId, { currentPage: 25 });
    expect(progressed.currentPage).toBe(25);

    const formatting = await repo.updateReaderFormatting({ fontSizePx: 22 });
    expect(formatting.fontSizePx).toBe(22);
    expect((await repo.getReaderFormatting()).fontSizePx).toBe(22);
    expect((await repo.resetReaderFormatting()).fontSizePx).toBe(18);

    const hl = await repo.createHighlight({
      bookId: firstBookId,
      color: "botanical-sage",
      anchor: {
        cfi: "epubcfi(/6/4!/4/10,/1:0,/1:5)",
        chapterId: "sample-1-ch-01",
        pageNumber: 25,
        quote: "space",
      },
    });
    expect((await repo.updateHighlight(hl.id, { color: "coral-rose" })).color).toBe("coral-rose");

    const note = await repo.createNote({
      bookId: firstBookId,
      highlightId: hl.id,
      body: "Initial note",
    });
    expect((await repo.updateNote(note.id, { body: "Edited note" })).body).toBe("Edited note");

    const bm = await repo.createBookmark({
      bookId: firstBookId,
      anchor: {
        cfi: "epubcfi(/6/4!/4/10/1:0)",
        chapterId: "sample-1-ch-01",
        pageNumber: 25,
      },
      label: "Page 25",
    });
    expect((await repo.updateBookmark(bm.id, { label: "Updated" })).label).toBe("Updated");

    const annotations = await repo.listAnnotations(firstBookId);
    expect(annotations.some((a) => a.id === hl.id)).toBe(true);
    expect(annotations.some((a) => a.id === note.id)).toBe(true);
    expect(annotations.some((a) => a.id === bm.id)).toBe(true);

    await repo.deleteBookmark(bm.id);
    await repo.deleteNote(note.id);
    await repo.deleteHighlight(hl.id);

    expect((await repo.importEpub("/tmp/sample.epub")).status).toBe("stub");
    expect(await repo.lookupDefinition("  Haven, ")).toEqual({
      status: "found",
      term: "haven",
      definition: "a shelter serving as a place of safety or sanctuary",
    });
    expect(await repo.lookupDefinition("Unknown")).toEqual({
      status: "not-found",
      term: "unknown",
      definition: null,
    });
    await repo.deleteCollection(collection.id);
    expect((await repo.listCollections()).some((c) => c.id === collection.id)).toBe(false);

    const renamedBook = await repo.updateBook(firstBookId, { title: "Updated Book Title" });
    expect(renamedBook.title).toBe("Updated Book Title");

    await repo.removeBook(firstBookId);
    expect(await repo.getBook(firstBookId)).toBeNull();

    expect(libraryCall).toHaveBeenCalledTimes(31);
    expect(emittedEvents.length).toBe(21);
  });

  it("rejects cleanly when bridge.libraryCall is unavailable", async () => {
    const repo = createIpcLibraryRepository({});
    await expect(repo.listBooks()).rejects.toThrow(/libraryCall/i);
  });
});
