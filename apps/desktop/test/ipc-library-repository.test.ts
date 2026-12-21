import { readFileSync } from "node:fs";
import { type LibraryRpcRequest, LibraryRpcRequestSchema } from "@tranquility/shared";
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

    const collection = await repo.createCollection({
      name: "Architecture",
      icon: { kind: "lucide", name: "building-2", color: "#3A7D44" },
    });
    expect(collection.name).toBe("Architecture");
    expect(collection.parentId).toBeNull();
    expect(collection.icon).toEqual({ kind: "lucide", name: "building-2", color: "#3a7d44" });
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

    const renamed = await repo.updateCollection(collection.id, {
      name: "Architecture & Space",
      icon: { kind: "emoji", emoji: "🏛️" },
    });
    expect(renamed.name).toBe("Architecture & Space");
    expect(renamed.icon).toEqual({ kind: "emoji", emoji: "🏛️" });
    const iconCleared = await repo.updateCollection(collection.id, { icon: null });
    expect(iconCleared.icon).toBeNull();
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
    const batchImport = await repo.importEpubs(["/tmp/a.epub", "/tmp/b.epub"]);
    expect(batchImport.status).toBe("completed");
    if (batchImport.status === "completed") {
      expect(batchImport.results.map((result) => result.status)).toEqual(["stub", "stub"]);
      expect(batchImport.results.map((result) => result.filePath)).toEqual([
        "/tmp/a.epub",
        "/tmp/b.epub",
      ]);
    }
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

    expect(libraryCall).toHaveBeenCalledTimes(33);
    expect(emittedEvents.length).toBe(22);
  });

  it("assigns and unassigns book batches atomically over IPC with one Library change event each", async () => {
    const hostRepo = createTestLibraryRepository();
    const books = await hostRepo.listBooks();
    const first = books[0];
    const second = books[1];
    const third = books[2];
    if (!first || !second || !third) {
      throw new Error("Expected at least three seeded books");
    }
    const collection = await hostRepo.createCollection({ name: "Batch Reading" });
    const emittedEvents: unknown[] = [];
    const libraryCall = vi.fn((request: LibraryRpcRequest) =>
      dispatchLibraryRpc(hostRepo, request, (event) => {
        emittedEvents.push(event);
      }),
    );
    const repo = createIpcLibraryRepository({ libraryCall });

    const assigned = await repo.assignBooksToCollection([first.id, second.id], collection.id);
    expect(assigned.map((book) => book.id)).toEqual([first.id, second.id]);
    expect(assigned.every((book) => book.collectionIds.includes(collection.id))).toBe(true);
    expect(emittedEvents).toEqual([{ kind: "library" }]);

    await expect(
      repo.assignBooksToCollection([third.id, "missing-book"], collection.id),
    ).rejects.toThrow(/Book not found/i);
    expect((await hostRepo.getBook(third.id))?.collectionIds).not.toContain(collection.id);
    await expect(
      repo.unassignBooksFromCollection([first.id, "missing-book"], collection.id),
    ).rejects.toThrow(/Book not found/i);
    expect((await hostRepo.getBook(first.id))?.collectionIds).toContain(collection.id);
    expect(emittedEvents).toEqual([{ kind: "library" }]);

    const unassigned = await repo.unassignBooksFromCollection([first.id, second.id], collection.id);
    expect(unassigned.map((book) => book.id)).toEqual([first.id, second.id]);
    expect(unassigned.every((book) => !book.collectionIds.includes(collection.id))).toBe(true);
    expect(emittedEvents).toEqual([{ kind: "library" }, { kind: "library" }]);
  });

  it("batch-removes and undoes books over IPC with one serializable Library change event per mutation", async () => {
    const hostRepo = createTestLibraryRepository();
    const books = await hostRepo.listBooks();
    const first = books[0];
    const second = books[1];
    if (!first || !second) {
      throw new Error("Expected at least two seeded books");
    }
    const emittedEvents: unknown[] = [];
    const libraryCall = vi.fn((request: LibraryRpcRequest) =>
      dispatchLibraryRpc(hostRepo, request, (event) => {
        emittedEvents.push(event);
      }),
    );
    const repo = createIpcLibraryRepository({ libraryCall });

    await repo.removeBooks([first.id, second.id]);
    expect(libraryCall).toHaveBeenLastCalledWith({
      method: "removeBooks",
      bookIds: [first.id, second.id],
    });
    expect(await repo.getBook(first.id)).toBeNull();
    expect(await repo.getBook(second.id)).toBeNull();
    expect(emittedEvents).toEqual([{ kind: "library" }]);

    const restored = await repo.undoLastBookRemoval();
    expect(restored.map((book) => book.id).sort()).toEqual([first.id, second.id].sort());
    expect(emittedEvents).toEqual([{ kind: "library" }, { kind: "library" }]);
    expect(libraryCall).toHaveBeenLastCalledWith({ method: "undoLastBookRemoval" });
    expect(await repo.undoLastBookRemoval()).toEqual([]);
    expect(emittedEvents).toEqual([{ kind: "library" }, { kind: "library" }]);

    await expect(repo.removeBooks([first.id, "missing-book"])).rejects.toThrow(/Book not found/i);
    expect(await repo.getBook(first.id)).not.toBeNull();
    expect(emittedEvents).toEqual([{ kind: "library" }, { kind: "library" }]);
  });

  it("replaces a Book cover with the reported 758 KB attached JPEG fixture through IPC", async () => {
    const fixture = readFileSync(new URL("./fixtures/holy-bible-cover-758kb.jpg", import.meta.url));
    expect(fixture.length).toBe(758_680);
    const hostRepo = createTestLibraryRepository();
    const [book] = await hostRepo.listBooks();
    if (!book) {
      throw new Error("Expected a seeded book");
    }
    const emittedEvents: unknown[] = [];
    const libraryCall = vi.fn((request: LibraryRpcRequest) =>
      dispatchLibraryRpc(hostRepo, request, (event) => {
        emittedEvents.push(event);
      }),
    );
    const repo = createIpcLibraryRepository({ libraryCall });

    const updated = await repo.updateBook(book.id, {
      title: "  Reported JPEG Cover  ",
      author: book.author,
      category: book.category,
      cover: { bytesBase64: fixture.toString("base64"), ext: "jpg" },
    });

    expect(updated).toMatchObject({
      id: book.id,
      title: "Reported JPEG Cover",
      author: book.author,
      category: book.category,
      coverSha256: "a22dc173b129e0fe225dd9c80e31ce07a2337aa6adeadc1a676405a4496990fd",
      coverExt: "jpg",
    });
    expect(emittedEvents).toEqual([{ kind: "library", bookId: book.id }]);
  });

  it("forwards a large-ish JPEG cover replacement through the IPC schema and emits a library event", async () => {
    const hostRepo = createTestLibraryRepository();
    const [book] = await hostRepo.listBooks();
    if (!book) {
      throw new Error("Expected a seeded book");
    }
    const bytes = new Uint8Array(4 * 1024 * 1024);
    bytes.set([0xff, 0xd8, 0xff, 0xe0]);
    for (let index = 4; index < bytes.length; index += 1) {
      bytes[index] = (index * 31 + 7) & 0xff;
    }
    const bytesBase64 = Buffer.from(bytes).toString("base64");
    const updateBook = vi
      .spyOn(hostRepo, "updateBook")
      .mockImplementationOnce(async (bookId, patch) => ({
        ...book,
        id: bookId,
        title: patch.title ?? book.title,
        coverSha256: "c".repeat(64),
        coverExt: patch.cover && patch.cover !== null ? patch.cover.ext : null,
      }));
    const emittedEvents: unknown[] = [];
    const libraryCall = vi.fn((request: LibraryRpcRequest) =>
      dispatchLibraryRpc(hostRepo, request, (event) => {
        emittedEvents.push(event);
      }),
    );
    const repo = createIpcLibraryRepository({ libraryCall });

    const updated = await repo.updateBook(book.id, {
      title: "  Large Cover Title  ",
      cover: { bytesBase64, ext: "jpg" },
    });

    expect(updated).toMatchObject({
      id: book.id,
      title: "Large Cover Title",
      coverSha256: "c".repeat(64),
      coverExt: "jpg",
    });
    expect(updateBook).toHaveBeenCalledWith(book.id, {
      title: "Large Cover Title",
      cover: { bytesBase64, ext: "jpg" },
    });
    expect(emittedEvents).toEqual([{ kind: "library", bookId: book.id }]);
  });

  it("emits a single library change event when a batch import imports or restores books", async () => {
    const hostRepo = createTestLibraryRepository();
    const [book] = await hostRepo.listBooks();
    if (!book) {
      throw new Error("Expected a seeded book");
    }
    const emittedEvents: unknown[] = [];
    const importEpubs = vi.fn(async () => ({
      status: "completed" as const,
      results: [
        {
          status: "imported" as const,
          book,
          filePath: "/tmp/a.epub",
          message: 'Imported "A".',
        },
        {
          status: "restored" as const,
          book,
          filePath: "/tmp/b.epub",
          message: 'Restored "B".',
        },
      ],
      message: "Processed 2 files.",
    }));
    const libraryCall = vi.fn((request: LibraryRpcRequest) =>
      dispatchLibraryRpc(
        { ...hostRepo, importEpubs } as unknown as Parameters<typeof dispatchLibraryRpc>[0],
        request,
        (event) => {
          emittedEvents.push(event);
        },
      ),
    );
    const repo = createIpcLibraryRepository({ libraryCall });

    const result = await repo.importEpubs();

    expect(result.status).toBe("completed");
    expect(importEpubs).toHaveBeenCalledTimes(1);
    expect(emittedEvents).toEqual([{ kind: "library" }]);
  });

  it("forwards Highlight palette RPC operations, emits palette events only on mutations, and hides raw sync metadata", async () => {
    const hostRepo = createTestLibraryRepository();
    const emittedEvents: unknown[] = [];
    const libraryCall = vi.fn((request: LibraryRpcRequest) =>
      dispatchLibraryRpc(hostRepo, request, (event) => {
        emittedEvents.push(event);
      }),
    );
    const repo = createIpcLibraryRepository({ libraryCall });

    const defaults = await repo.listHighlightPalette();
    expect(defaults.map((entry) => entry.id)).toEqual([
      "botanical-sage",
      "seafoam-teal",
      "cerulean",
      "iris-plum",
      "coral-rose",
    ]);
    for (const entry of defaults) {
      expect(Object.keys(entry).sort()).toEqual([
        "color",
        "createdAt",
        "id",
        "name",
        "sortOrder",
        "updatedAt",
      ]);
    }
    expect(emittedEvents).toEqual([]);

    const created = await repo.createHighlightPaletteEntry({
      name: "Study Blue",
      color: "#3a7d44",
    });
    expect(created.id).toMatch(/^hlc-/);
    expect(emittedEvents).toEqual([{ kind: "palette" }]);

    const updated = await repo.updateHighlightPaletteEntry(created.id, {
      name: "Ocean",
      color: "#224466",
    });
    expect(updated).toMatchObject({ name: "Ocean", color: "#224466" });
    expect(emittedEvents).toEqual([{ kind: "palette" }, { kind: "palette" }]);

    const inUse = await repo.createHighlight({
      bookId: "book-sample-1",
      color: created.id,
      anchor: {
        cfi: "epubcfi(/6/4!/4/10,/1:0,/1:5)",
        chapterId: "sample-1-ch-02",
        pageNumber: 12,
        quote: "quiet",
      },
    });
    expect((await repo.updateHighlight(inUse.id, { color: created.id })).color).toBe(created.id);
    const eventsBeforeNoopDelete = emittedEvents.length;
    expect(await repo.deleteHighlightPaletteEntry(created.id)).toEqual({
      status: "in-use",
      highlightCount: 1,
    });
    expect(emittedEvents).toHaveLength(eventsBeforeNoopDelete);
    expect(await repo.deleteHighlightPaletteEntry(created.id, { reassignTo: "cerulean" })).toEqual({
      status: "reassigned",
      reassignedHighlightCount: 1,
    });
    expect(emittedEvents.at(-1)).toEqual({ kind: "palette" });

    expect(LibraryRpcRequestSchema.safeParse({ method: "exportSyncRecords" }).success).toBe(false);
    expect(Object.keys(repo)).not.toContain("exportSyncRecords");
    expect(Object.keys(repo)).not.toContain("writeSyncMerge");
    expect(Object.keys(repo)).not.toContain("deviceId");
  });

  it("rejects Collection depth violations over IPC without emitting Library change events", async () => {
    const hostRepo = createTestLibraryRepository({ collections: [] });
    const emittedEvents: unknown[] = [];
    const libraryCall = vi.fn((request: LibraryRpcRequest) =>
      dispatchLibraryRpc(hostRepo, request, (event) => {
        emittedEvents.push(event);
      }),
    );
    const repo = createIpcLibraryRepository({ libraryCall });

    const root = await repo.createCollection({ name: "Root" });
    const child = await repo.createCollection({ name: "Child", parentId: root.id });
    const grandchild = await repo.createCollection({ name: "Grandchild", parentId: child.id });
    const otherRoot = await repo.createCollection({ name: "Other Root" });
    const otherChild = await repo.createCollection({
      name: "Other Child",
      parentId: otherRoot.id,
    });
    await repo.createCollection({ name: "Other Grandchild", parentId: otherChild.id });
    const eventCountBeforeRejections = emittedEvents.length;

    await expect(
      repo.createCollection({ name: "Too Deep", parentId: grandchild.id }),
    ).rejects.toThrow(/3 levels/i);
    await expect(repo.moveCollection(child.id, { parentId: otherChild.id })).rejects.toThrow(
      /3 levels/i,
    );
    expect(emittedEvents).toHaveLength(eventCountBeforeRejections);
  });

  it("rejects cleanly when bridge.libraryCall is unavailable", async () => {
    const repo = createIpcLibraryRepository({});
    await expect(repo.listBooks()).rejects.toThrow(/libraryCall/i);
  });
});
