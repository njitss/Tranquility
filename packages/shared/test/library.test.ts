import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  AnnotationAnchorSchema,
  AnnotationSchema,
  BookSchema,
  BookmarkSchema,
  CollectionIconSchema,
  CollectionSchema,
  CreateCollectionInputSchema,
  DEFAULT_HIGHLIGHT_COLOR,
  DEFAULT_HIGHLIGHT_PALETTE,
  DEFAULT_READER_FORMATTING,
  type DefinitionDictionary,
  DefinitionLookupResultSchema,
  EpubCfiSchema,
  HighlightColorSchema,
  HighlightSchema,
  ImportEpubBatchResultSchema,
  ImportEpubResultSchema,
  InMemoryLibraryRepository,
  LibraryChangeEventSchema,
  type LibraryRepository,
  LibraryRpcRequestSchema,
  MoveCollectionInputSchema,
  NoteSchema,
  ReaderFormattingSchema,
  UpdateBookCoverInputSchema,
  UpdateCollectionInputSchema,
  decodeBookCoverBase64,
  nextCoverTone,
  normalizeDefinitionTerm,
} from "../src/index.js";
import { TEST_LIBRARY_SEED } from "./fixtures.js";

describe("Library domain schemas", () => {
  it("validates EPUB CFI strings, AnnotationAnchor, and Annotation union variants", () => {
    expect(EpubCfiSchema.parse("epubcfi(/6/4!/4/10/1:0)")).toBe("epubcfi(/6/4!/4/10/1:0)");
    expect(() => EpubCfiSchema.parse("not-a-cfi")).toThrow();
    expect(() => EpubCfiSchema.parse("epubcfi()")).toThrow();

    expect(DEFAULT_HIGHLIGHT_COLOR).toBe("botanical-sage");
    expect(DEFAULT_HIGHLIGHT_PALETTE.map((entry) => entry.id)).toEqual([
      "botanical-sage",
      "seafoam-teal",
      "cerulean",
      "iris-plum",
      "coral-rose",
    ]);
    expect(HighlightColorSchema.parse("botanical-sage")).toBe("botanical-sage");
    expect(HighlightColorSchema.parse("hlc-123e4567-e89b-12d3-a456-426614174000")).toBe(
      "hlc-123e4567-e89b-12d3-a456-426614174000",
    );
    expect(() => HighlightColorSchema.parse("Not A Color")).toThrow();

    const highlightAnchor = AnnotationAnchorSchema.parse({
      cfi: "epubcfi(/6/4!/4/10,/1:0,/1:14)",
      chapterId: "ch-01",
      pageNumber: 3,
      textOffset: 0,
      quote: "Call me Ishmael",
    });
    expect(highlightAnchor.quote).toBe("Call me Ishmael");

    const bookmarkAnchor = AnnotationAnchorSchema.parse({
      cfi: "epubcfi(/6/4!/4/10/1:0)",
      chapterId: "ch-01",
      pageNumber: 3,
    });
    expect(bookmarkAnchor.quote).toBeUndefined();

    const highlight = HighlightSchema.parse({
      id: "hl-1",
      type: "highlight",
      bookId: "book-1",
      color: "botanical-sage",
      anchor: highlightAnchor,
      createdAt: "2026-12-10T10:00:00.000Z",
      updatedAt: "2026-12-10T10:00:00.000Z",
    });

    const note = NoteSchema.parse({
      id: "note-1",
      type: "note",
      bookId: "book-1",
      highlightId: "hl-1",
      body: "Opening line sets the contemplative voice.",
      createdAt: "2026-12-10T10:01:00.000Z",
      updatedAt: "2026-12-10T10:01:00.000Z",
    });

    const bookmark = BookmarkSchema.parse({
      id: "bm-1",
      type: "bookmark",
      bookId: "book-1",
      anchor: bookmarkAnchor,
      label: "Ch. I · p. 3",
      createdAt: "2026-12-10T10:02:00.000Z",
    });

    expect(AnnotationSchema.parse(highlight).type).toBe("highlight");
    expect(AnnotationSchema.parse(note).type).toBe("note");
    expect(AnnotationSchema.parse(bookmark).type).toBe("bookmark");
    expect(() =>
      AnnotationAnchorSchema.parse({
        cfi: "epubcfi(/6/4!/4/10/1:0)",
        chapterId: "ch-01",
        pageNumber: 0,
      }),
    ).toThrow();
  });

  it("manages ReaderFormatting defaults, partial updates, validation bounds, and reset", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository();
    const initial = await repo.getReaderFormatting();
    expect(initial).toEqual(DEFAULT_READER_FORMATTING);
    expect(initial).toEqual({
      brightness: 100,
      fontSizePx: 18,
      surfaceTheme: "paper",
      fontFamily: "gelasio",
      fontWeight: "regular",
      lineHeight: 1.65,
      paragraphSpacingPx: 16,
      margins: "standard",
      columnGapPx: 56,
      justifyText: true,
      autoHyphenation: true,
      publisherFont: false,
      showPageNumbers: true,
      matchSystemTheme: true,
      alignment: "left",
      zenMode: false,
      dimImagesInDarkMode: 30,
    });

    const updated = await repo.updateReaderFormatting({
      brightness: 80,
      fontSizePx: 22,
      surfaceTheme: "obsidian",
      fontFamily: "commissioner",
      fontWeight: "medium",
      lineHeight: 1.85,
      paragraphSpacingPx: 24,
      margins: "wide",
      columnGapPx: 72,
      justifyText: false,
      autoHyphenation: false,
      publisherFont: true,
      showPageNumbers: false,
      matchSystemTheme: true,
      alignment: "center",
      zenMode: true,
      dimImagesInDarkMode: 15,
    });
    expect(updated.surfaceTheme).toBe("obsidian");
    expect(updated.showPageNumbers).toBe(false);
    expect(updated.alignment).toBe("center");
    expect(updated.zenMode).toBe(true);
    expect(updated.dimImagesInDarkMode).toBe(15);
    expect(await repo.getReaderFormatting()).toEqual(updated);

    const partial = await repo.updateReaderFormatting({ fontSizePx: 24 });
    expect(partial.fontSizePx).toBe(24);
    expect(partial.dimImagesInDarkMode).toBe(15);

    await expect(repo.updateReaderFormatting({ brightness: 25 })).rejects.toThrow();
    await expect(repo.updateReaderFormatting({ alignment: "justify" as never })).rejects.toThrow();
    await expect(
      repo.updateReaderFormatting({ dimImagesInDarkMode: "yes" as never }),
    ).rejects.toThrow();
    await expect(
      repo.updateReaderFormatting({ dimImagesInDarkMode: 101 as never }),
    ).rejects.toThrow();
    expect(() => ReaderFormattingSchema.parse({ lineHeight: 2.5 })).toThrow();
    expect(ReaderFormattingSchema.safeParse({ dimImagesInDarkMode: "yes" }).success).toBe(false);
    expect(ReaderFormattingSchema.safeParse({ dimImagesInDarkMode: -1 }).success).toBe(false);

    // Legacy persisted formatting JSON without alignment/zenMode parses with defaults
    const legacy = ReaderFormattingSchema.parse({
      brightness: 90,
      fontSizePx: 20,
      surfaceTheme: "warm",
      fontFamily: "gelasio",
      fontWeight: "regular",
      lineHeight: 1.65,
      paragraphSpacingPx: 16,
      margins: "standard",
      columnGapPx: 56,
      justifyText: true,
      autoHyphenation: true,
      publisherFont: false,
      showPageNumbers: true,
      matchSystemTheme: false,
    });
    expect(legacy.alignment).toBe("left");
    expect(legacy.zenMode).toBe(false);
    expect(legacy.dimImagesInDarkMode).toBe(30);
    expect(
      ReaderFormattingSchema.parse({ ...legacy, dimImagesInDarkMode: true }).dimImagesInDarkMode,
    ).toBe(30);
    expect(
      ReaderFormattingSchema.parse({ ...legacy, dimImagesInDarkMode: false }).dimImagesInDarkMode,
    ).toBe(0);

    const reset = await repo.resetReaderFormatting();
    expect(reset).toEqual(DEFAULT_READER_FORMATTING);
    expect(reset.dimImagesInDarkMode).toBe(30);
    expect(await repo.getReaderFormatting()).toEqual(DEFAULT_READER_FORMATTING);
  });

  it("lists, sorts, and filters Library books and Collections", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    const collections = await repo.listCollections();
    expect(collections.length).toBeGreaterThanOrEqual(2);
    for (const collection of collections) {
      expect(() => CollectionSchema.parse(collection)).not.toThrow();
    }

    const recentBooks = await repo.listBooks({ sortBy: "recent" });
    expect(recentBooks.length).toBeGreaterThanOrEqual(4);
    for (const book of recentBooks) {
      expect(() => BookSchema.parse(book)).not.toThrow();
    }
    // Most recently read book is Lanterns at Dusk
    expect(recentBooks[0]?.title).toBe("Lanterns at Dusk");
    expect(recentBooks[0]?.author).toBe("Clara Vance");
    expect(recentBooks[0]?.currentPage).toBe(12);
    expect(recentBooks[0]?.totalPages).toBe(60);
    expect(recentBooks[0]?.chapters.some((c) => c.pages.length >= 2)).toBe(true);
    expect(recentBooks[0]?.chapters.some((c) => c.parentChapterId !== null)).toBe(true);

    // Includes NEW (unopened) and 100% completed books
    expect(recentBooks.some((b) => b.progressPercent === 0 && b.lastOpenedAt === null)).toBe(true);
    expect(recentBooks.some((b) => b.progressPercent === 100)).toBe(true);

    const byTitle = await repo.listBooks({ sortBy: "title" });
    expect(byTitle.map((b) => b.title)).toEqual(
      [...byTitle.map((b) => b.title)].sort((a, b) => a.localeCompare(b)),
    );

    const byAuthor = await repo.listBooks({ sortBy: "author" });
    expect(byAuthor.map((b) => b.author)).toEqual(
      [...byAuthor.map((b) => b.author)].sort((a, b) => a.localeCompare(b)),
    );

    const byProgress = await repo.listBooks({ sortBy: "progress" });
    expect(byProgress[0]?.progressPercent).toBe(100);
    expect(byProgress[byProgress.length - 1]?.progressPercent).toBe(0);

    const firstCollection = collections[0];
    if (!firstCollection) throw new Error("Expected fixture collection");
    const filtered = await repo.listBooks({ collectionId: firstCollection.id });
    expect(filtered.length).toBeGreaterThanOrEqual(2);
    expect(filtered.every((b) => b.collectionIds.includes(firstCollection.id))).toBe(true);

    const sample = await repo.getBook(recentBooks[0].id);
    expect(sample?.title).toBe("Lanterns at Dusk");
    expect(await repo.getBook("missing-book-id")).toBeNull();
  });

  it("creates Collections and assigns books idempotently", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    const created = await repo.createCollection({ name: "  Winter Reading  " });
    expect(created.name).toBe("Winter Reading");
    expect(created.id).toBeTruthy();

    const collections = await repo.listCollections();
    expect(collections.some((c) => c.id === created.id && c.name === "Winter Reading")).toBe(true);

    const books = await repo.listBooks();
    const targetBook = books[0];
    if (!targetBook) throw new Error("Expected fixture book");

    const assigned = await repo.assignBookToCollection(targetBook.id, created.id);
    expect(assigned.collectionIds).toContain(created.id);

    const assignedAgain = await repo.assignBookToCollection(targetBook.id, created.id);
    expect(assignedAgain.collectionIds.filter((id) => id === created.id)).toHaveLength(1);

    const inNewCollection = await repo.listBooks({ collectionId: created.id });
    expect(inNewCollection.map((b) => b.id)).toEqual([targetBook.id]);

    await expect(repo.createCollection({ name: "   " })).rejects.toThrow();
    await expect(repo.assignBookToCollection("missing-book", created.id)).rejects.toThrow();
    await expect(repo.assignBookToCollection(targetBook.id, "missing-col")).rejects.toThrow();
  });

  it("assigns and unassigns book batches atomically and validates batch RPC payloads", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    const created = await repo.createCollection({ name: "Batch Reading" });
    const books = await repo.listBooks();
    const first = books[0];
    const second = books[1];
    if (!first || !second) throw new Error("Expected at least two fixture books");

    const assigned = await repo.assignBooksToCollection(
      [first.id, second.id, first.id],
      created.id,
    );
    expect(assigned.map((book) => book.id)).toEqual([first.id, second.id]);
    expect(assigned.every((book) => book.collectionIds.includes(created.id))).toBe(true);
    expect((await repo.getBook(first.id))?.collectionIds).toContain(created.id);
    expect((await repo.getBook(second.id))?.collectionIds).toContain(created.id);

    const unassigned = await repo.unassignBooksFromCollection([first.id, second.id], created.id);
    expect(unassigned.map((book) => book.id)).toEqual([first.id, second.id]);
    expect(unassigned.every((book) => !book.collectionIds.includes(created.id))).toBe(true);

    await repo.assignBooksToCollection([first.id], created.id);
    await expect(
      repo.assignBooksToCollection([second.id, "missing-book"], created.id),
    ).rejects.toThrow(/Book not found/i);
    expect((await repo.getBook(first.id))?.collectionIds).toContain(created.id);
    expect((await repo.getBook(second.id))?.collectionIds).not.toContain(created.id);
    await expect(repo.assignBooksToCollection([first.id], "missing-col")).rejects.toThrow(
      /Collection not found/i,
    );

    await expect(
      repo.unassignBooksFromCollection([first.id, "missing-book"], created.id),
    ).rejects.toThrow(/Book not found/i);
    expect((await repo.getBook(first.id))?.collectionIds).toContain(created.id);

    expect(
      LibraryRpcRequestSchema.parse({
        method: "assignBooksToCollection",
        bookIds: [first.id, second.id],
        collectionId: created.id,
      }),
    ).toEqual({
      method: "assignBooksToCollection",
      bookIds: [first.id, second.id],
      collectionId: created.id,
    });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "unassignBooksFromCollection",
        bookIds: [first.id],
        collectionId: created.id,
      }),
    ).toEqual({
      method: "unassignBooksFromCollection",
      bookIds: [first.id],
      collectionId: created.id,
    });
    expect(() =>
      LibraryRpcRequestSchema.parse({
        method: "assignBooksToCollection",
        bookIds: [],
        collectionId: created.id,
      }),
    ).toThrow();
    expect(() =>
      LibraryRpcRequestSchema.parse({
        method: "unassignBooksFromCollection",
        bookIds: [""],
        collectionId: created.id,
      }),
    ).toThrow();
  });

  it("validates Collection icon variants and creates, updates, preserves, and clears icons", async () => {
    expect(
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        createdAt: "2026-12-20T10:00:00.000Z",
      }).icon,
    ).toBeNull();
    expect(
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        icon: { kind: "lucide", name: "book-open", color: "#3A7D44" },
        createdAt: "2026-12-20T10:00:00.000Z",
      }).icon,
    ).toEqual({ kind: "lucide", name: "book-open", color: "#3a7d44" });
    expect(
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        icon: { kind: "emoji", emoji: "📚" },
        createdAt: "2026-12-20T10:00:00.000Z",
      }).icon,
    ).toEqual({ kind: "emoji", emoji: "📚" });

    expect(() =>
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        icon: { kind: "lucide", name: "  ", color: null },
        createdAt: "2026-12-20T10:00:00.000Z",
      }),
    ).toThrow();
    expect(() =>
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        icon: { kind: "lucide", name: "book-open", color: "green" },
        createdAt: "2026-12-20T10:00:00.000Z",
      }),
    ).toThrow();
    expect(
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        icon: { kind: "emoji", emoji: "❤️" },
        createdAt: "2026-12-20T10:00:00.000Z",
      }).icon,
    ).toEqual({ kind: "emoji", emoji: "❤️" });
    expect(
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        icon: { kind: "emoji", emoji: "👨‍👩‍👧‍👦" },
        createdAt: "2026-12-20T10:00:00.000Z",
      }).icon,
    ).toEqual({ kind: "emoji", emoji: "👨‍👩‍👧‍👦" });
    expect(
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        icon: { kind: "emoji", emoji: "🇺🇸" },
        createdAt: "2026-12-20T10:00:00.000Z",
      }).icon,
    ).toEqual({ kind: "emoji", emoji: "🇺🇸" });
    for (const plainText of ["a", "1", "©"]) {
      expect(() => CollectionIconSchema.parse({ kind: "emoji", emoji: plainText })).toThrow();
    }
    expect(
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        icon: { kind: "emoji", emoji: "a" },
        createdAt: "2026-12-20T10:00:00.000Z",
      }).icon,
    ).toBeNull();
    expect(() =>
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        icon: { kind: "emoji", emoji: "📚📖" },
        createdAt: "2026-12-20T10:00:00.000Z",
      }),
    ).toThrow();
    expect(() =>
      CollectionSchema.parse({
        id: "col-icon",
        name: "Icons",
        parentId: null,
        icon: { kind: "emoji", emoji: "📚", color: "#3a7d44" },
        createdAt: "2026-12-20T10:00:00.000Z",
      }),
    ).toThrow();
    expect(() => UpdateCollectionInputSchema.parse({})).toThrow();

    const repo: LibraryRepository = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    const lucideCollection = await repo.createCollection({
      name: "Lucide Icon",
      icon: { kind: "lucide", name: "book-open", color: "#3A7D44" },
    });
    expect(lucideCollection.icon).toEqual({
      kind: "lucide",
      name: "book-open",
      color: "#3a7d44",
    });

    const emojiCollection = await repo.createCollection({
      name: "Emoji Icon",
      icon: { kind: "emoji", emoji: "📚" },
    });
    expect(emojiCollection.icon).toEqual({ kind: "emoji", emoji: "📚" });

    const renamed = await repo.updateCollection(lucideCollection.id, { name: "Renamed Icon" });
    expect(renamed.icon).toEqual(lucideCollection.icon);
    expect(renamed.name).toBe("Renamed Icon");

    const iconUpdated = await repo.updateCollection(lucideCollection.id, {
      icon: { kind: "lucide", name: "star", color: null },
    });
    expect(iconUpdated.icon).toEqual({ kind: "lucide", name: "star", color: null });

    const cleared = await repo.updateCollection(emojiCollection.id, { icon: null });
    expect(cleared.icon).toBeNull();
    expect((await repo.listCollections()).find((c) => c.id === lucideCollection.id)?.icon).toEqual({
      kind: "lucide",
      name: "star",
      color: null,
    });
  });

  it("renames, deletes, and unassigns Collections while preserving books and Annotations", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);

    const renamed = await repo.updateCollection("col-beta", { name: "  Studio Craft  " });
    expect(renamed).toMatchObject({ id: "col-beta", name: "Studio Craft" });
    expect((await repo.listCollections()).find((c) => c.id === "col-beta")?.name).toBe(
      "Studio Craft",
    );
    await expect(repo.updateCollection("col-beta", { name: "   " })).rejects.toThrow();
    await expect(repo.updateCollection("missing-col", { name: "Nope" })).rejects.toThrow(
      /Collection not found/i,
    );

    const beforeAnnotations = await repo.listAnnotations("book-sample-1");
    const unassigned = await repo.unassignBookFromCollection("book-sample-1", "col-alpha");
    expect(unassigned.collectionIds).not.toContain("col-alpha");
    expect((await repo.getBook("book-sample-1"))?.collectionIds).not.toContain("col-alpha");
    expect(await repo.listAnnotations("book-sample-1")).toEqual(beforeAnnotations);
    expect(
      (await repo.listBooks({ collectionId: "col-alpha" })).some((b) => b.id === "book-sample-1"),
    ).toBe(false);

    const unassignedAgain = await repo.unassignBookFromCollection("book-sample-1", "col-alpha");
    expect(unassignedAgain.collectionIds).not.toContain("col-alpha");
    await expect(repo.unassignBookFromCollection("missing-book", "col-alpha")).rejects.toThrow(
      /Book not found/i,
    );
    await expect(repo.unassignBookFromCollection("book-sample-1", "missing-col")).rejects.toThrow(
      /Collection not found/i,
    );

    const booksBeforeDelete = await repo.listBooks();
    const annotationsBeforeDelete = await repo.listAnnotations("book-sample-2");
    await repo.deleteCollection("col-beta");

    expect((await repo.listCollections()).some((c) => c.id === "col-beta")).toBe(false);
    const booksAfterDelete = await repo.listBooks();
    expect(booksAfterDelete).toHaveLength(booksBeforeDelete.length);
    expect(booksAfterDelete.some((book) => book.collectionIds.includes("col-beta"))).toBe(false);
    expect(await repo.listAnnotations("book-sample-2")).toEqual(annotationsBeforeDelete);
    expect(await repo.listBooks({ collectionId: "col-beta" })).toEqual([]);
    await expect(repo.deleteCollection("col-beta")).rejects.toThrow(/Collection not found/i);
    await expect(repo.assignBookToCollection("book-sample-2", "col-beta")).rejects.toThrow(
      /Collection not found/i,
    );
  });

  it("extends Collection contracts with nullable parentId and moveCollection inputs", () => {
    expect(
      CollectionSchema.parse({
        id: "col-1",
        name: "  Field Notes  ",
        parentId: null,
        createdAt: "2026-12-10T10:00:00.000Z",
      }),
    ).toEqual({
      id: "col-1",
      name: "Field Notes",
      parentId: null,
      icon: null,
      createdAt: "2026-12-10T10:00:00.000Z",
    });
    expect(
      CollectionSchema.parse({
        id: "col-2",
        name: "Child",
        parentId: "col-1",
        createdAt: "2026-12-10T10:01:00.000Z",
      }).parentId,
    ).toBe("col-1");
    expect(() =>
      CollectionSchema.parse({
        id: "col-1",
        name: "Missing Parent",
        createdAt: "2026-12-10T10:00:00.000Z",
      }),
    ).toThrow();

    expect(CreateCollectionInputSchema.parse({ name: "  Root  " })).toEqual({ name: "Root" });
    expect(CreateCollectionInputSchema.parse({ name: "Root", parentId: null })).toEqual({
      name: "Root",
      parentId: null,
    });
    expect(CreateCollectionInputSchema.parse({ name: "Child", parentId: "col-1" })).toEqual({
      name: "Child",
      parentId: "col-1",
    });
    expect(() => CreateCollectionInputSchema.parse({ name: "Child", parentId: "" })).toThrow();
    expect(() =>
      UpdateCollectionInputSchema.parse({ name: "Renamed", parentId: null }),
    ).not.toThrow();
    expect(UpdateCollectionInputSchema.parse({ name: "Renamed", parentId: null })).toEqual({
      name: "Renamed",
    });

    expect(MoveCollectionInputSchema.parse({ parentId: null })).toEqual({ parentId: null });
    expect(MoveCollectionInputSchema.parse({ parentId: "col-1" })).toEqual({ parentId: "col-1" });
    expect(() => MoveCollectionInputSchema.parse({})).toThrow();
    expect(() => MoveCollectionInputSchema.parse({ parentId: "" })).toThrow();

    expect(
      LibraryRpcRequestSchema.parse({
        method: "createCollection",
        input: { name: "Child", parentId: "col-1" },
      }),
    ).toEqual({
      method: "createCollection",
      input: { name: "Child", parentId: "col-1" },
    });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "moveCollection",
        collectionId: "col-2",
        input: { parentId: "col-1" },
      }),
    ).toEqual({
      method: "moveCollection",
      collectionId: "col-2",
      input: { parentId: "col-1" },
    });
    expect(() =>
      LibraryRpcRequestSchema.parse({
        method: "moveCollection",
        collectionId: "",
        input: { parentId: null },
      }),
    ).toThrow();
    expect(() =>
      LibraryRpcRequestSchema.parse({
        method: "moveCollection",
        collectionId: "col-2",
        input: { parentId: "" },
      }),
    ).toThrow();
    expect(
      LibraryRpcRequestSchema.parse({
        method: "importEpubs",
        filePaths: ["/tmp/a.epub", "/tmp/b.epub"],
      }),
    ).toEqual({
      method: "importEpubs",
      filePaths: ["/tmp/a.epub", "/tmp/b.epub"],
    });
  });

  it("supports nested Collections, cycle-free moves, promotion on delete, and membership independence in memory", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository({
      ...TEST_LIBRARY_SEED,
      collections: [],
    });

    const root = await repo.createCollection({ name: "Root" });
    expect(root.parentId).toBeNull();
    const secondRoot = await repo.createCollection({ name: "Second Root", parentId: null });
    expect(secondRoot.parentId).toBeNull();
    const child = await repo.createCollection({ name: "Child", parentId: root.id });
    expect(child.parentId).toBe(root.id);
    const duplicateChild = await repo.createCollection({ name: "Child", parentId: root.id });
    expect(duplicateChild.parentId).toBe(root.id);
    const grandchild = await repo.createCollection({ name: "Grandchild", parentId: child.id });
    expect(grandchild.parentId).toBe(child.id);

    await expect(
      repo.createCollection({ name: "Orphan", parentId: "missing-col" }),
    ).rejects.toThrow(/Collection not found/i);

    expect((await repo.listCollections()).map((collection) => collection.id)).toEqual([
      root.id,
      secondRoot.id,
      child.id,
      duplicateChild.id,
      grandchild.id,
    ]);

    const moved = await repo.moveCollection(child.id, { parentId: secondRoot.id });
    expect(moved.parentId).toBe(secondRoot.id);
    expect((await repo.listCollections()).find((c) => c.id === grandchild.id)?.parentId).toBe(
      child.id,
    );

    const sameParent = await repo.moveCollection(child.id, { parentId: secondRoot.id });
    expect(sameParent.parentId).toBe(secondRoot.id);

    await expect(repo.moveCollection(child.id, { parentId: child.id })).rejects.toThrow(/itself/i);
    await expect(repo.moveCollection(secondRoot.id, { parentId: child.id })).rejects.toThrow(
      /descendant/i,
    );
    await expect(repo.moveCollection("missing-col", { parentId: null })).rejects.toThrow(
      /Collection not found/i,
    );
    await expect(repo.moveCollection(child.id, { parentId: "missing-col" })).rejects.toThrow(
      /Collection not found/i,
    );

    const toRoot = await repo.moveCollection(grandchild.id, { parentId: null });
    expect(toRoot.parentId).toBeNull();

    const bookId = "book-sample-1";
    await repo.assignBookToCollection(bookId, root.id);
    const afterParentAssignment = await repo.getBook(bookId);
    expect(afterParentAssignment?.collectionIds).toContain(root.id);
    expect(afterParentAssignment?.collectionIds).not.toContain(child.id);
    expect(await repo.listBooks({ collectionId: child.id })).toEqual([]);

    await repo.assignBookToCollection(bookId, child.id);
    expect((await repo.getBook(bookId))?.collectionIds).toEqual(
      expect.arrayContaining([root.id, child.id]),
    );
    await repo.unassignBookFromCollection(bookId, root.id);
    const afterUnassign = await repo.getBook(bookId);
    expect(afterUnassign?.collectionIds).toContain(child.id);
    expect(afterUnassign?.collectionIds).not.toContain(root.id);

    const annotationsBefore = await repo.listAnnotations(bookId);
    await repo.deleteCollection(root.id);
    const afterRootDelete = await repo.listCollections();
    expect(afterRootDelete.some((c) => c.id === root.id)).toBe(false);
    expect(afterRootDelete.find((c) => c.id === duplicateChild.id)?.parentId).toBeNull();
    expect(afterRootDelete.find((c) => c.id === grandchild.id)?.parentId).toBeNull();
    const afterDeleteBook = await repo.getBook(bookId);
    expect(afterDeleteBook?.collectionIds).toContain(child.id);
    expect(afterDeleteBook?.collectionIds).not.toContain(root.id);
    expect(await repo.listAnnotations(bookId)).toEqual(annotationsBefore);

    const parent = await repo.createCollection({ name: "Parent" });
    const middle = await repo.createCollection({ name: "Middle", parentId: parent.id });
    const leaf = await repo.createCollection({ name: "Leaf", parentId: middle.id });
    await repo.deleteCollection(middle.id);
    const afterMiddleDelete = await repo.listCollections();
    expect(afterMiddleDelete.some((c) => c.id === middle.id)).toBe(false);
    expect(afterMiddleDelete.find((c) => c.id === leaf.id)?.parentId).toBe(parent.id);
    expect(afterMiddleDelete.find((c) => c.id === parent.id)?.parentId).toBeNull();
  });

  it("limits Collection nesting to three levels while keeping existing deeper data readable in memory", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository({
      ...TEST_LIBRARY_SEED,
      collections: [],
    });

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
    await expect(
      repo.moveCollection(grandchild.id, { parentId: otherGrandchild.id }),
    ).rejects.toThrow(/3 levels/i);
    const movedSubtree = await repo.moveCollection(child.id, { parentId: otherParent.id });
    expect(movedSubtree.parentId).toBe(otherParent.id);
    expect((await repo.listCollections()).find((c) => c.id === grandchild.id)?.parentId).toBe(
      child.id,
    );

    const legacy = new InMemoryLibraryRepository({
      ...TEST_LIBRARY_SEED,
      collections: [
        {
          id: "col-level-1",
          name: "Level 1",
          parentId: null,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "col-level-2",
          name: "Level 2",
          parentId: "col-level-1",
          createdAt: "2026-01-02T00:00:00.000Z",
        },
        {
          id: "col-level-3",
          name: "Level 3",
          parentId: "col-level-2",
          createdAt: "2026-01-03T00:00:00.000Z",
        },
        {
          id: "col-level-4",
          name: "Level 4",
          parentId: "col-level-3",
          createdAt: "2026-01-04T00:00:00.000Z",
        },
        {
          id: "col-level-5",
          name: "Level 5",
          parentId: "col-level-4",
          createdAt: "2026-01-05T00:00:00.000Z",
        },
      ],
    });
    expect((await legacy.listCollections()).find((c) => c.id === "col-level-5")?.parentId).toBe(
      "col-level-4",
    );
    await expect(
      legacy.createCollection({ name: "Level 4 Child", parentId: "col-level-3" }),
    ).rejects.toThrow(/3 levels/i);
    expect(await legacy.moveCollection("col-level-4", { parentId: "col-level-3" })).toMatchObject({
      id: "col-level-4",
      parentId: "col-level-3",
    });
    await expect(legacy.moveCollection("col-level-4", { parentId: "col-level-2" })).rejects.toThrow(
      /3 levels/i,
    );
    const flattened = await legacy.moveCollection("col-level-4", { parentId: null });
    expect(flattened.parentId).toBeNull();
  });

  it("projects orphaned and cyclic stored Collections to deterministic effective parents in memory", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository({
      ...TEST_LIBRARY_SEED,
      collections: [
        {
          id: "col-orphan",
          name: "Orphan",
          parentId: "col-missing",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "col-alpha",
          name: "Alpha",
          parentId: "col-gamma",
          createdAt: "2026-01-02T00:00:00.000Z",
        },
        {
          id: "col-beta",
          name: "Beta",
          parentId: "col-alpha",
          createdAt: "2026-01-03T00:00:00.000Z",
        },
        {
          id: "col-gamma",
          name: "Gamma",
          parentId: "col-beta",
          createdAt: "2026-01-04T00:00:00.000Z",
        },
        {
          id: "col-delta",
          name: "Delta",
          parentId: "col-beta",
          createdAt: "2026-01-05T00:00:00.000Z",
        },
      ],
    });

    const collections = await repo.listCollections();
    expect(collections.map((c) => [c.id, c.parentId])).toEqual([
      ["col-orphan", null],
      ["col-alpha", null],
      ["col-beta", "col-alpha"],
      ["col-gamma", "col-beta"],
      ["col-delta", "col-beta"],
    ]);
    expect(await repo.listCollections()).toEqual(collections);
  });

  it("updates Book details and cover via updateBook while validating cover input", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    const updated = await repo.updateBook("book-sample-1", {
      title: "  Revised Title  ",
      author: "  Revised Author  ",
      category: "  Revised Category  ",
      cover: { bytesBase64: "Y292ZXItYnl0ZXM=", ext: ".PNG" },
    });
    expect(updated.title).toBe("Revised Title");
    expect(updated.author).toBe("Revised Author");
    expect(updated.category).toBe("Revised Category");
    expect(updated.coverSha256).toBe(
      "9a0f821fde188ef603685fbc02801d6fdeb281a270bc4cec06512703ab8dae1f",
    );
    expect(updated.coverExt).toBe("png");
    expect((await repo.getBook("book-sample-1"))?.title).toBe("Revised Title");

    const removedCover = await repo.updateBook("book-sample-1", { cover: null });
    expect(removedCover.coverSha256).toBeNull();
    expect(removedCover.coverExt).toBeNull();

    // Rejected updates are atomic and leave every Book field unchanged.
    const beforeRejectedUpdate = await repo.getBook("book-sample-1");
    await expect(
      repo.updateBook("book-sample-1", {
        title: "Should Not Persist",
        cover: { bytesBase64: "A", ext: "png" },
      }),
    ).rejects.toThrow();
    expect(await repo.getBook("book-sample-1")).toEqual(beforeRejectedUpdate);

    await expect(repo.updateBook("missing-book", { title: "Nope" })).rejects.toThrow(/not found/i);
    await expect(repo.updateBook("book-sample-1", { title: "   " })).rejects.toThrow();
    await expect(
      repo.updateBook("book-sample-1", {
        cover: { bytesBase64: "not-base64!", ext: "png" },
      }),
    ).rejects.toThrow();
    await expect(
      repo.updateBook("book-sample-1", {
        cover: { bytesBase64: "Y292ZXI=", ext: "exe" },
      }),
    ).rejects.toThrow();
    expect(
      LibraryRpcRequestSchema.parse({
        method: "updateBook",
        bookId: "book-1",
        patch: { title: "New Title", cover: null },
      }),
    ).toEqual({
      method: "updateBook",
      bookId: "book-1",
      patch: { title: "New Title", cover: null },
    });
  });

  it("hashes InMemory cover uploads with SHA-256 across padding boundaries", async () => {
    const repo = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    for (const length of [1, 55, 56, 63, 64, 65, 128]) {
      const bytes = new Uint8Array(length).fill(7);
      const updated = await repo.updateBook("book-sample-1", {
        cover: { bytesBase64: Buffer.from(bytes).toString("base64"), ext: "png" },
      });
      expect(updated.coverSha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
  });

  it("validates and decodes large cover uploads without overflowing base64 validation", () => {
    const pattern = Buffer.from(Array.from({ length: 256 }, (_, index) => (index * 31 + 7) & 0xff));
    const bytes = Buffer.alloc(4 * 1024 * 1024);
    for (let offset = 0; offset < bytes.length; offset += pattern.length) {
      pattern.copy(bytes, offset);
    }
    const bytesBase64 = bytes.toString("base64");
    expect(UpdateBookCoverInputSchema.parse({ bytesBase64, ext: "JPG" })).toEqual({
      bytesBase64,
      ext: "jpg",
    });
    const decoded = decodeBookCoverBase64(bytesBase64);
    expect(decoded.length).toBe(bytes.length);
    expect(createHash("sha256").update(decoded).digest("hex")).toBe(
      createHash("sha256").update(bytes).digest("hex"),
    );
    for (const length of [3, 4, 5]) {
      const boundaryBytes = Buffer.alloc(length, 7);
      const boundaryBase64 = boundaryBytes.toString("base64");
      expect(
        UpdateBookCoverInputSchema.safeParse({ bytesBase64: boundaryBase64, ext: "png" }).success,
      ).toBe(true);
      expect(Buffer.from(decodeBookCoverBase64(boundaryBase64))).toEqual(boundaryBytes);
    }
    expect(
      UpdateBookCoverInputSchema.safeParse({
        bytesBase64: `${bytesBase64.slice(0, -1)}!`,
        ext: "jpg",
      }),
    ).toMatchObject({ success: false });
  });

  it("rejects malformed base64 characters and padding edges", () => {
    for (const bytesBase64 of ["AAAA", "AAA=", "AA=="]) {
      expect(UpdateBookCoverInputSchema.safeParse({ bytesBase64, ext: "jpg" }).success).toBe(true);
    }
    for (const bytesBase64 of ["AAA!", "not-base64!", "A", "A===", "AAAA====", "AA=A"]) {
      expect(UpdateBookCoverInputSchema.safeParse({ bytesBase64, ext: "jpg" }).success).toBe(false);
    }
  });

  it("updates reading progress, recalculates percentage, and promotes book in recent sort", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    const initialRecent = await repo.listBooks({ sortBy: "recent" });
    const unreadBook = initialRecent.find((b) => b.progressPercent === 0);
    if (!unreadBook) throw new Error("Expected an unread book");

    const updated = await repo.updateReadingProgress(unreadBook.id, {
      currentPage: 48,
      currentChapterId: unreadBook.chapters[0]?.id ?? null,
      currentCfi: "epubcfi(/6/2!/4/4/1:0)",
    });

    expect(updated.currentPage).toBe(48);
    expect(updated.progressPercent).toBe(Math.round((48 / unreadBook.totalPages) * 100));
    expect(updated.currentCfi).toBe("epubcfi(/6/2!/4/4/1:0)");
    expect(updated.lastOpenedAt).not.toBeNull();

    const afterRecent = await repo.listBooks({ sortBy: "recent" });
    expect(afterRecent[0]?.id).toBe(unreadBook.id);

    await expect(
      repo.updateReadingProgress(unreadBook.id, { currentPage: unreadBook.totalPages + 1 }),
    ).rejects.toThrow();
    await expect(repo.updateReadingProgress("missing-book", { currentPage: 1 })).rejects.toThrow();
  });

  it("supports Annotations and full CRUD for Highlights, Notes, and Bookmarks", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    const sample = await repo.getBook("book-sample-1");
    if (!sample) throw new Error("Expected fixture book-sample-1");

    const seededAnnotations = await repo.listAnnotations(sample.id);
    const seededHighlights = seededAnnotations.filter((a) => a.type === "highlight");
    const seededNotes = seededAnnotations.filter((a) => a.type === "note");
    const seededBookmarks = seededAnnotations.filter((a) => a.type === "bookmark");

    expect(seededHighlights.length).toBeGreaterThanOrEqual(2);
    expect(seededNotes.length).toBeGreaterThanOrEqual(1);
    expect(seededBookmarks.length).toBeGreaterThanOrEqual(1);
    expect(sample.annotationCount).toBe(seededAnnotations.length);

    // Highlights use range CFIs (with comma) and quotes; bookmarks use point CFIs without quotes
    for (const hl of seededHighlights) {
      expect(hl.anchor.cfi).toContain(",");
      expect(hl.anchor.quote).toBeTruthy();
    }
    for (const bm of seededBookmarks) {
      expect(bm.anchor.cfi).not.toContain(",");
      expect(bm.anchor.quote).toBeUndefined();
    }

    // Create + recolor Highlight
    const createdHl = await repo.createHighlight({
      bookId: sample.id,
      color: "seafoam-teal",
      anchor: {
        cfi: "epubcfi(/6/4!/4/2,/1:96,/1:145)",
        chapterId: "sample-1-ch-02",
        pageNumber: 12,
        textOffset: 96,
        quote: "Warm lamplight across cedar shelves invites slow",
      },
    });
    expect(createdHl.type).toBe("highlight");
    expect(createdHl.color).toBe("seafoam-teal");

    const recoloredHl = await repo.updateHighlight(createdHl.id, {
      color: "coral-rose",
      anchor: {
        ...createdHl.anchor,
        quote: "Warm lamplight across cedar shelves",
      },
    });
    expect(recoloredHl.color).toBe("coral-rose");
    expect(recoloredHl.anchor.quote).toBe("Warm lamplight across cedar shelves");

    // Create + update + delete Note attached to Highlight
    const createdNote = await repo.createNote({
      bookId: sample.id,
      highlightId: createdHl.id,
      body: "  Warm lighting keeps evenings calm.  ",
    });
    expect(createdNote.body).toBe("Warm lighting keeps evenings calm.");

    const updatedNote = await repo.updateNote(createdNote.id, {
      body: "Warm lighting keeps evening study calm.",
    });
    expect(updatedNote.body).toBe("Warm lighting keeps evening study calm.");

    // Create + update + delete Bookmark
    const createdBm = await repo.createBookmark({
      bookId: sample.id,
      anchor: {
        cfi: "epubcfi(/6/4!/4/4/1:0)",
        chapterId: "sample-1-ch-02",
        pageNumber: 13,
      },
      label: "II. Quiet Corners · p. 13",
    });
    expect(createdBm.type).toBe("bookmark");
    const updatedBm = await repo.updateBookmark(createdBm.id, { label: "Corners spread" });
    expect(updatedBm.label).toBe("Corners spread");

    const bmWithoutLabel = await repo.createBookmark({
      bookId: sample.id,
      anchor: {
        cfi: "epubcfi(/6/6!/4/2/1:0)",
        chapterId: "sample-1-ch-03",
        pageNumber: 24,
      },
    });
    expect(bmWithoutLabel.label).toBeUndefined();
    await repo.deleteBookmark(bmWithoutLabel.id);

    const afterCreates = await repo.getBook(sample.id);
    expect(afterCreates?.annotationCount).toBe(seededAnnotations.length + 3);

    // Deleting a Highlight cascades attached Notes
    const secondNote = await repo.createNote({
      bookId: sample.id,
      highlightId: createdHl.id,
      body: "Note to cascade-delete.",
    });
    await repo.deleteNote(createdNote.id);
    await repo.deleteHighlight(createdHl.id);
    await repo.deleteBookmark(createdBm.id);

    const finalAnnotations = await repo.listAnnotations(sample.id);
    expect(finalAnnotations.some((a) => a.id === createdHl.id)).toBe(false);
    expect(finalAnnotations.some((a) => a.id === secondNote.id)).toBe(false);
    expect(finalAnnotations.some((a) => a.id === createdBm.id)).toBe(false);
    expect((await repo.getBook(sample.id))?.annotationCount).toBe(seededAnnotations.length);

    // Error guards
    await expect(repo.listAnnotations("missing-book")).rejects.toThrow();
    await expect(
      repo.createHighlight({
        bookId: "missing-book",
        color: "cerulean",
        anchor: {
          cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
          chapterId: "ch-1",
          pageNumber: 1,
        },
      }),
    ).rejects.toThrow();
    await expect(repo.updateHighlight("missing-hl", { color: "cerulean" })).rejects.toThrow();
    await expect(repo.deleteHighlight("missing-hl")).rejects.toThrow();
    await expect(
      repo.createNote({ bookId: sample.id, highlightId: "missing-hl", body: "orphan" }),
    ).rejects.toThrow();
    await expect(
      repo.createNote({
        bookId: "book-sample-2",
        highlightId: seededHighlights[0]?.id ?? "hl-sample-1",
        body: "wrong book",
      }),
    ).rejects.toThrow();
    await expect(repo.updateNote("missing-note", { body: "nope" })).rejects.toThrow();
    await expect(repo.deleteNote("missing-note")).rejects.toThrow();
    await expect(
      repo.createBookmark({
        bookId: "missing-book",
        anchor: { cfi: "epubcfi(/6/2!/4/2/1:0)", chapterId: "ch-1", pageNumber: 1 },
      }),
    ).rejects.toThrow();
    await expect(repo.updateBookmark("missing-bm", { label: "nope" })).rejects.toThrow();
    await expect(repo.deleteBookmark("missing-bm")).rejects.toThrow();
  });

  it("normalizes definition terms while preserving common contractions and stripping possessives", () => {
    expect(normalizeDefinitionTerm("  Immobility's, ")).toBe("immobility");
    expect(normalizeDefinitionTerm("Let’s")).toBe("let's");
    expect(normalizeDefinitionTerm("It's")).toBe("it's");
    expect(normalizeDefinitionTerm("  “Reflection,” ")).toBe("reflection");
    expect(() => normalizeDefinitionTerm("   ")).toThrow();
  });

  it("returns explicit Sprint 1 stub results for importEpub and delegated dictionary results for lookupDefinition", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository();

    const importWithoutPath = ImportEpubResultSchema.parse(await repo.importEpub());
    expect(importWithoutPath.status).toBe("stub");
    expect(importWithoutPath.supportedInSprint).toBe(2);
    expect(importWithoutPath.filePath).toBeUndefined();
    expect(importWithoutPath.message).toContain("Sprint 2");

    const importWithPath = ImportEpubResultSchema.parse(
      await repo.importEpub("/Users/stijn/Books/sample.epub"),
    );
    expect(importWithPath.status).toBe("stub");
    expect(importWithPath.filePath).toBe("/Users/stijn/Books/sample.epub");

    const cancelledBatch = ImportEpubBatchResultSchema.parse(await repo.importEpubs([]));
    expect(cancelledBatch.status).toBe("cancelled");
    const batchWithoutPaths = ImportEpubBatchResultSchema.parse(await repo.importEpubs());
    expect(batchWithoutPaths.status).toBe("completed");
    if (batchWithoutPaths.status === "completed") {
      expect(batchWithoutPaths.results).toHaveLength(1);
      expect(batchWithoutPaths.results[0]?.status).toBe("stub");
    }
    const batchWithPaths = ImportEpubBatchResultSchema.parse(
      await repo.importEpubs(["/Users/stijn/Books/a.epub", "/Users/stijn/Books/b.epub"]),
    );
    expect(batchWithPaths.status).toBe("completed");
    if (batchWithPaths.status === "completed") {
      expect(batchWithPaths.results.map((result) => result.status)).toEqual(["stub", "stub"]);
      expect(batchWithPaths.results.map((result) => result.filePath)).toEqual([
        "/Users/stijn/Books/a.epub",
        "/Users/stijn/Books/b.epub",
      ]);
    }

    const lookup = DefinitionLookupResultSchema.parse(
      await repo.lookupDefinition("  Immobility,  "),
    );
    expect(lookup).toEqual({
      status: "not-found",
      term: "immobility",
      definition: null,
    });

    const dictionary: DefinitionDictionary = {
      lookup: (term) =>
        DefinitionLookupResultSchema.parse({
          status: "found",
          term,
          definition: "remaining in place",
        }),
    };
    const repoWithDictionary: LibraryRepository = new InMemoryLibraryRepository({}, { dictionary });
    expect(await repoWithDictionary.lookupDefinition("  Immobility's  ")).toEqual({
      status: "found",
      term: "immobility",
      definition: "remaining in place",
    });

    expect(() =>
      DefinitionLookupResultSchema.parse({
        status: "found",
        term: "immobility",
        definition: null,
      }),
    ).toThrow();
    expect(() =>
      DefinitionLookupResultSchema.parse({
        status: "not-found",
        term: "immobility",
        definition: "remaining in place",
      }),
    ).toThrow();

    await expect(repo.lookupDefinition("   ")).rejects.toThrow();
  });

  it("validates LibraryRpcRequestSchema and LibraryChangeEventSchema payloads", () => {
    expect(
      LibraryRpcRequestSchema.parse({
        method: "listBooks",
        query: { sortBy: "recent" },
      }),
    ).toEqual({
      method: "listBooks",
      query: { sortBy: "recent" },
    });

    expect(
      LibraryRpcRequestSchema.parse({
        method: "updateReaderFormatting",
        patch: { fontSizePx: 20, showPageNumbers: false },
      }),
    ).toEqual({
      method: "updateReaderFormatting",
      patch: { fontSizePx: 20, showPageNumbers: false },
    });

    expect(
      LibraryRpcRequestSchema.parse({
        method: "createHighlight",
        input: {
          bookId: "book-1",
          color: "botanical-sage",
          anchor: {
            cfi: "epubcfi(/6/4!/4/10,/1:0,/1:5)",
            chapterId: "ch-1",
            pageNumber: 1,
            quote: "Hello",
          },
        },
      }),
    ).toMatchObject({ method: "createHighlight" });

    expect(
      LibraryRpcRequestSchema.parse({
        method: "updateCollection",
        collectionId: "col-1",
        input: { name: "  Renamed  " },
      }),
    ).toEqual({
      method: "updateCollection",
      collectionId: "col-1",
      input: { name: "Renamed" },
    });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "updateCollection",
        collectionId: "col-1",
        input: { icon: { kind: "lucide", name: "book-open", color: null } },
      }),
    ).toEqual({
      method: "updateCollection",
      collectionId: "col-1",
      input: { icon: { kind: "lucide", name: "book-open", color: null } },
    });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "updateCollection",
        collectionId: "col-1",
        input: { icon: null },
      }),
    ).toEqual({
      method: "updateCollection",
      collectionId: "col-1",
      input: { icon: null },
    });
    expect(
      LibraryRpcRequestSchema.parse({ method: "deleteCollection", collectionId: "col-1" }),
    ).toEqual({ method: "deleteCollection", collectionId: "col-1" });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "unassignBookFromCollection",
        bookId: "book-1",
        collectionId: "col-1",
      }),
    ).toEqual({
      method: "unassignBookFromCollection",
      bookId: "book-1",
      collectionId: "col-1",
    });

    expect(() => LibraryRpcRequestSchema.parse({ method: "unknownMethod" })).toThrow();
    expect(() =>
      LibraryRpcRequestSchema.parse({
        method: "updateCollection",
        collectionId: "col-1",
        input: { name: " " },
      }),
    ).toThrow();
    expect(() =>
      LibraryRpcRequestSchema.parse({ method: "deleteCollection", collectionId: "" }),
    ).toThrow();
    expect(() =>
      LibraryRpcRequestSchema.parse({
        method: "unassignBookFromCollection",
        bookId: "",
        collectionId: "col-1",
      }),
    ).toThrow();
    expect(() => LibraryRpcRequestSchema.parse({ method: "getBook", bookId: "" })).toThrow();
    expect(() =>
      LibraryRpcRequestSchema.parse({
        method: "updateReaderFormatting",
        patch: { brightness: 10 },
      }),
    ).toThrow();
    expect(() =>
      LibraryRpcRequestSchema.parse({ method: "lookupDefinition", term: "   " }),
    ).toThrow();

    expect(LibraryChangeEventSchema.parse({ kind: "library", bookId: "book-1" })).toEqual({
      kind: "library",
      bookId: "book-1",
    });
    expect(LibraryChangeEventSchema.parse({ kind: "formatting" })).toEqual({
      kind: "formatting",
    });
    expect(LibraryChangeEventSchema.parse({ kind: "annotations", bookId: "book-1" })).toEqual({
      kind: "annotations",
      bookId: "book-1",
    });
    expect(() => LibraryChangeEventSchema.parse({ kind: "unknown" })).toThrow();
    expect(() => LibraryChangeEventSchema.parse({ kind: "library", bookId: "" })).toThrow();
  });

  it("seeds only the Welcome to Tranquility guide with empty collections and annotations by default", async () => {
    const repo = new InMemoryLibraryRepository();
    const books = await repo.listBooks();
    expect(books).toHaveLength(1);
    expect(await repo.listCollections()).toEqual([]);

    const welcome = books[0];
    if (!welcome) throw new Error("Expected Welcome to Tranquility seed book");
    expect(BookSchema.parse(welcome)).toMatchObject({
      id: "book-welcome-to-tranquility",
      title: "Welcome to Tranquility",
      author: "Tranquility",
      category: "Guide",
      coverTone: "sage",
      epubSha256: null,
      coverSha256: null,
      coverExt: null,
      collectionIds: [],
      currentPage: 1,
      progressPercent: 0,
      currentChapterId: "welcome-ch-01",
      currentCfi: "epubcfi(/6/2!/4/2/1:0)",
      lastOpenedAt: null,
      annotationCount: 0,
      pendingBlobs: [],
    });
    expect(welcome.chapters.map((c) => c.title)).toEqual([
      "Getting Started",
      "Reading & Annotations",
      "Read-Aloud & Settings",
    ]);
    const totalChapterPages = welcome.chapters.reduce((sum, ch) => sum + ch.pages.length, 0);
    expect(welcome.totalPages).toBe(totalChapterPages);
    expect(await repo.listAnnotations("book-welcome-to-tranquility")).toEqual([]);
  });

  it("defaults epubSha256, coverSha256, and coverExt to null on BookSchema and accepts asset hashes", () => {
    const baseBook = {
      id: "book-asset-test",
      title: "Meditations",
      author: "Marcus Aurelius",
      category: "Philosophy",
      totalPages: 100,
      chapters: [
        {
          id: "ch-1",
          title: "Book One",
          order: 1,
          startPage: 1,
          endPage: 100,
          pages: [
            {
              pageNumber: 1,
              cfi: "epubcfi(/6/2!/4/2/1:0)",
              paragraphs: ["From my grandfather Verus."],
            },
          ],
        },
      ],
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    const withDefaults = BookSchema.parse(baseBook);
    expect(withDefaults.epubSha256).toBeNull();
    expect(withDefaults.coverSha256).toBeNull();
    expect(withDefaults.coverExt).toBeNull();

    const withAssets = BookSchema.parse({
      ...baseBook,
      epubSha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      coverSha256: "a1b2c3d4",
      coverExt: "jpg",
    });
    expect(withAssets.epubSha256).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(withAssets.coverSha256).toBe("a1b2c3d4");
    expect(withAssets.coverExt).toBe("jpg");
  });

  it("defaults derived Book.pendingBlobs to an empty list and accepts epub/cover pending kinds", () => {
    const baseBook = {
      id: "book-pending-test",
      title: "Meditations",
      author: "Marcus Aurelius",
      category: "Philosophy",
      totalPages: 100,
      chapters: [
        {
          id: "ch-1",
          title: "Book One",
          order: 1,
          startPage: 1,
          endPage: 100,
          pages: [
            {
              pageNumber: 1,
              cfi: "epubcfi(/6/2!/4/2/1:0)",
              paragraphs: ["From my grandfather Verus."],
            },
          ],
        },
      ],
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    expect(BookSchema.parse(baseBook).pendingBlobs).toEqual([]);
    expect(BookSchema.parse({ ...baseBook, pendingBlobs: ["epub"] }).pendingBlobs).toEqual([
      "epub",
    ]);
    expect(BookSchema.parse({ ...baseBook, pendingBlobs: ["epub", "cover"] }).pendingBlobs).toEqual(
      ["epub", "cover"],
    );
    expect(BookSchema.safeParse({ ...baseBook, pendingBlobs: ["audio"] }).success).toBe(false);
  });

  it("removes a book and its annotations via removeBook and validates removeBook RPC", async () => {
    const repo: LibraryRepository = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    const initialBooks = await repo.listBooks();
    const target = initialBooks[0];
    if (!target) {
      throw new Error("Expected at least one fixture book");
    }

    await repo.removeBook(target.id);

    expect(await repo.getBook(target.id)).toBeNull();
    expect((await repo.listBooks()).some((b) => b.id === target.id)).toBe(false);
    await expect(repo.listAnnotations(target.id)).rejects.toThrow(/not found/i);
    await expect(repo.removeBook("missing-book")).rejects.toThrow(/not found/i);

    expect(LibraryRpcRequestSchema.parse({ method: "removeBook", bookId: "book-1" })).toEqual({
      method: "removeBook",
      bookId: "book-1",
    });
    expect(() => LibraryRpcRequestSchema.parse({ method: "removeBook", bookId: "" })).toThrow();
    expect(
      LibraryRpcRequestSchema.parse({ method: "removeBooks", bookIds: ["book-1", "book-2"] }),
    ).toEqual({
      method: "removeBooks",
      bookIds: ["book-1", "book-2"],
    });
    expect(() => LibraryRpcRequestSchema.parse({ method: "removeBooks", bookIds: [] })).toThrow();
    expect(() =>
      LibraryRpcRequestSchema.parse({ method: "removeBooks", bookIds: ["book-1", ""] }),
    ).toThrow();
    expect(LibraryRpcRequestSchema.parse({ method: "undoLastBookRemoval" })).toEqual({
      method: "undoLastBookRemoval",
    });
  });

  it("batch-removes books with active dependent records and restores the latest removal in one undo step", async () => {
    const repo = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    const first = "book-sample-1";
    const second = "book-sample-2";
    const untouched = "book-sample-4";
    await repo.updateNarrationSettings(first, { voiceId: "custom-voice", speed: 1.25 });
    await repo.saveSpokenPlace(first, {
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "A quiet desk by a north window.",
      sectionIndex: 2,
    });
    await repo.createPronunciationEntry({
      bookId: first,
      phrase: "Tranquility",
      respelling: "tran-KWIL-ih-tee",
    });
    const annotationsBefore = await repo.listAnnotations(first);
    const highlightBefore = annotationsBefore.find((item) => item.type === "highlight");
    const pronunciationBefore = await repo.listPronunciationEntries(first);

    await repo.removeBooks([first, second]);

    expect(await repo.getBook(first)).toBeNull();
    expect(await repo.getBook(second)).toBeNull();
    expect(await repo.getBook(untouched)).not.toBeNull();
    expect((await repo.listBooks()).some((book) => book.id === untouched)).toBe(true);
    await expect(repo.listAnnotations(first)).rejects.toThrow(/Book not found/i);
    expect(await repo.listPronunciationEntries(first)).toEqual([]);
    expect(await repo.getNarrationSettings(first)).toBeNull();
    expect(await repo.getSpokenPlace(first)).toBeNull();

    const restored = await repo.undoLastBookRemoval();
    expect(restored.map((book) => book.id).sort()).toEqual([first, second].sort());
    expect(await repo.undoLastBookRemoval()).toEqual([]);
    expect((await repo.getBook(first))?.collectionIds).toEqual(["col-alpha"]);
    expect((await repo.getBook(second))?.collectionIds).toEqual(["col-beta"]);
    const restoredAnnotations = await repo.listAnnotations(first);
    expect(restoredAnnotations.map((item) => item.id).sort()).toEqual(
      annotationsBefore.map((item) => item.id).sort(),
    );
    const restoredHighlight = restoredAnnotations.find((item) => item.id === highlightBefore?.id);
    expect(restoredHighlight?.type).toBe("highlight");
    if (restoredHighlight?.type === "highlight" && highlightBefore?.type === "highlight") {
      expect(Date.parse(restoredHighlight.updatedAt)).toBeGreaterThan(
        Date.parse(highlightBefore.updatedAt),
      );
    }
    expect(await repo.listPronunciationEntries(first)).toEqual([
      expect.objectContaining({
        id: pronunciationBefore[0]?.id,
        phrase: "Tranquility",
        respelling: pronunciationBefore[0]?.respelling,
      }),
    ]);
    expect(await repo.getNarrationSettings(first)).toMatchObject({
      voiceId: "custom-voice",
      speed: 1.25,
    });
    expect(await repo.getSpokenPlace(first)).toMatchObject({
      quote: "A quiet desk by a north window.",
      sectionIndex: 2,
    });
  });

  it("keeps batch removal atomic and supersedes undo on later removals", async () => {
    const first = "book-sample-1";
    const second = "book-sample-2";
    const third = "book-sample-4";

    const atomicRepo = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    await atomicRepo.removeBooks([first, second]);
    await expect(atomicRepo.removeBooks([third, "missing-book"])).rejects.toThrow(
      /Book not found/i,
    );
    expect(await atomicRepo.getBook(third)).not.toBeNull();
    expect((await atomicRepo.undoLastBookRemoval()).map((book) => book.id).sort()).toEqual(
      [first, second].sort(),
    );

    const supersededBatchRepo = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    await supersededBatchRepo.removeBooks([first, second]);
    await supersededBatchRepo.removeBooks([third]);
    expect((await supersededBatchRepo.undoLastBookRemoval()).map((book) => book.id)).toEqual([
      third,
    ]);
    expect(await supersededBatchRepo.getBook(first)).toBeNull();
    expect(await supersededBatchRepo.getBook(second)).toBeNull();
    expect(await supersededBatchRepo.undoLastBookRemoval()).toEqual([]);

    const supersededSingleRepo = new InMemoryLibraryRepository(TEST_LIBRARY_SEED);
    await supersededSingleRepo.removeBooks([first]);
    await supersededSingleRepo.removeBook(second);
    expect(await supersededSingleRepo.undoLastBookRemoval()).toEqual([]);
    expect(await supersededSingleRepo.getBook(first)).toBeNull();
    expect(await supersededSingleRepo.getBook(second)).toBeNull();
  });

  it("cycles BookCoverTone deterministically via nextCoverTone without repeating the previous tone", () => {
    expect(nextCoverTone([])).toBe("sage");
    expect(nextCoverTone([{ coverTone: "sage" }])).toBe("slate");
    expect(nextCoverTone([{ coverTone: "slate" }])).toBe("terracotta");
    expect(nextCoverTone([{ coverTone: "terracotta" }])).toBe("plum");
    expect(nextCoverTone([{ coverTone: "plum" }])).toBe("ochre");
    expect(nextCoverTone([{ coverTone: "ochre" }])).toBe("pine");
    expect(nextCoverTone([{ coverTone: "pine" }])).toBe("sage");
    expect(nextCoverTone([{ coverTone: "sage" }, { coverTone: "ochre" }])).toBe("pine");
  });

  it("validates structured ImportEpubResultSchema statuses for imported, duplicate, restored, cancelled, and error", async () => {
    const repo = new InMemoryLibraryRepository();
    const [sampleBook] = await repo.listBooks();
    if (!sampleBook) {
      throw new Error("Expected at least one seeded book");
    }

    for (const status of ["imported", "duplicate", "restored"] as const) {
      const parsed = ImportEpubResultSchema.parse({
        status,
        book: sampleBook,
        filePath: "/tmp/book.epub",
        message: `Book ${status}`,
      });
      expect(parsed.status).toBe(status);
      if ("book" in parsed) {
        expect(parsed.book.id).toBe(sampleBook.id);
      }
    }

    expect(
      ImportEpubResultSchema.parse({
        status: "cancelled",
        message: "Import cancelled.",
      }),
    ).toEqual({
      status: "cancelled",
      message: "Import cancelled.",
    });

    expect(
      ImportEpubResultSchema.parse({
        status: "error",
        filePath: "/tmp/corrupt.epub",
        message: "Invalid EPUB archive.",
      }),
    ).toEqual({
      status: "error",
      filePath: "/tmp/corrupt.epub",
      message: "Invalid EPUB archive.",
    });

    const cancelledBatch = ImportEpubBatchResultSchema.parse({
      status: "cancelled",
      message: "EPUB import cancelled.",
    });
    expect(cancelledBatch.status).toBe("cancelled");

    const importedResult = ImportEpubResultSchema.parse({
      status: "imported",
      book: sampleBook,
      filePath: "/tmp/book.epub",
      message: "Imported Book",
    });
    const completedBatch = ImportEpubBatchResultSchema.parse({
      status: "completed",
      results: [importedResult, { status: "error", filePath: "/tmp/bad.epub", message: "Bad" }],
      message: "Imported 1 book.",
    });
    expect(completedBatch.status).toBe("completed");
    if (completedBatch.status === "completed") {
      expect(completedBatch.results.map((result) => result.status)).toEqual(["imported", "error"]);
    }
    expect(() =>
      ImportEpubBatchResultSchema.parse({
        status: "completed",
        results: [],
        message: "",
      }),
    ).toThrow();
  });

  it("supports optional constructor seed overrides without mutating inputs or colliding IDs", async () => {
    const repo = new InMemoryLibraryRepository({
      ...TEST_LIBRARY_SEED,
      highlights: [
        {
          id: "hl-1",
          type: "highlight",
          bookId: "book-sample-1",
          color: "botanical-sage",
          anchor: {
            cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
            chapterId: "sample-1-ch-02",
            pageNumber: 12,
            quote: "quiet",
          },
          createdAt: "2026-12-10T09:00:00.000Z",
          updatedAt: "2026-12-10T09:00:00.000Z",
        },
      ],
    });

    const books = await repo.listBooks();
    expect(books.map((b) => b.id)).toContain("book-sample-1");
    expect((await repo.listCollections()).map((c) => c.id)).toEqual(["col-alpha", "col-beta"]);

    const createdHl = await repo.createHighlight({
      bookId: "book-sample-1",
      color: "cerulean",
      anchor: {
        cfi: "epubcfi(/6/4!/4/2,/1:6,/1:10)",
        chapterId: "sample-1-ch-02",
        pageNumber: 12,
        quote: "desk",
      },
    });
    expect(createdHl.id).not.toBe("hl-1");

    const emptyRepo = new InMemoryLibraryRepository({
      books: [],
      collections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    });
    expect(await emptyRepo.listBooks()).toEqual([]);
    expect(await emptyRepo.listCollections()).toEqual([]);
  });
});
