// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  Book,
  Collection,
  CreateCollectionInput,
  ImportEpubBatchResult,
  LibraryChangeEvent,
  LibraryRepository,
  LibrarySeedData,
  ListBooksQuery,
  UpdateBookInput,
} from "@tranquility/shared";
import { MAX_BOOK_COVER_BYTES } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import {
  BOOK_SPINE_SHADOW_CLASS,
  COVER_TONE_STYLES,
} from "../src/renderer/src/views/library/coverTones.js";
import { TEST_BOOKS, createTestLibraryRepository } from "./helpers/library-fixtures.js";

function testCollection(
  id: string,
  name: string,
  parentId: string | null,
  createdAt: string,
): Collection {
  return { id, name, parentId, icon: null, createdAt };
}

function makeTestBook(
  id: string,
  title: string,
  collectionIds: string[],
  overrides: Partial<Book> = {},
): Book {
  const base = TEST_BOOKS[0];
  if (!base) {
    throw new Error("Expected TEST_BOOKS fixture");
  }
  return {
    ...base,
    id,
    title,
    collectionIds,
    ...overrides,
  };
}

function createFakeRepository(overrides?: Partial<LibrarySeedData>) {
  const inner = createTestLibraryRepository(overrides);
  const listBooks = vi.fn((query?: ListBooksQuery) => inner.listBooks(query));
  const listCollections = vi.fn(() => inner.listCollections());
  const assignBookToCollection = vi.fn((bookId: string, collectionId: string) =>
    inner.assignBookToCollection(bookId, collectionId),
  );
  const assignBooksToCollection = vi.fn((bookIds: readonly string[], collectionId: string) =>
    inner.assignBooksToCollection(bookIds, collectionId),
  );
  const unassignBookFromCollection = vi.fn((bookId: string, collectionId: string) =>
    inner.unassignBookFromCollection(bookId, collectionId),
  );
  const unassignBooksFromCollection = vi.fn((bookIds: readonly string[], collectionId: string) =>
    inner.unassignBooksFromCollection(bookIds, collectionId),
  );
  const updateCollection = vi.fn((collectionId: string, input: { name: string }) =>
    inner.updateCollection(collectionId, input),
  );
  const deleteCollection = vi.fn((collectionId: string) => inner.deleteCollection(collectionId));
  const createCollection = vi.fn((input: CreateCollectionInput) => inner.createCollection(input));
  const updateBook = vi.fn((bookId: string, patch: UpdateBookInput) =>
    inner.updateBook(bookId, patch),
  );
  const removeBook = vi.fn((bookId: string) => inner.removeBook(bookId));
  const removeBooks = vi.fn((bookIds: readonly string[]) => inner.removeBooks(bookIds));
  const undoLastBookRemoval = vi.fn(() => inner.undoLastBookRemoval());
  const importEpub = vi.fn((filePath?: string) => inner.importEpub(filePath));
  const importEpubs = vi.fn((filePaths?: string[]) => inner.importEpubs(filePaths));

  const repository: LibraryRepository = {
    listBooks,
    getBook: (bookId) => inner.getBook(bookId),
    listCollections,
    createCollection,
    updateCollection,
    deleteCollection,
    assignBookToCollection,
    assignBooksToCollection,
    unassignBookFromCollection,
    unassignBooksFromCollection,
    updateBook,
    removeBook,
    removeBooks,
    undoLastBookRemoval,
    updateReadingProgress: (bookId, progress) => inner.updateReadingProgress(bookId, progress),
    getReaderFormatting: () => inner.getReaderFormatting(),
    updateReaderFormatting: (patch) => inner.updateReaderFormatting(patch),
    resetReaderFormatting: () => inner.resetReaderFormatting(),
    listAnnotations: (bookId) => inner.listAnnotations(bookId),
    createHighlight: (input) => inner.createHighlight(input),
    updateHighlight: (highlightId, patch) => inner.updateHighlight(highlightId, patch),
    deleteHighlight: (highlightId) => inner.deleteHighlight(highlightId),
    createNote: (input) => inner.createNote(input),
    updateNote: (noteId, patch) => inner.updateNote(noteId, patch),
    deleteNote: (noteId) => inner.deleteNote(noteId),
    createBookmark: (input) => inner.createBookmark(input),
    updateBookmark: (bookmarkId, patch) => inner.updateBookmark(bookmarkId, patch),
    deleteBookmark: (bookmarkId) => inner.deleteBookmark(bookmarkId),
    getNarrationSettings: (bookId) => inner.getNarrationSettings(bookId),
    updateNarrationSettings: (bookId, patch) => inner.updateNarrationSettings(bookId, patch),
    clearNarrationSetting: (bookId, field) => inner.clearNarrationSetting(bookId, field),
    resetNarrationSettings: (bookId) => inner.resetNarrationSettings(bookId),
    importEpub,
    importEpubs,
    lookupDefinition: (term) => inner.lookupDefinition(term),
  };

  return {
    repository,
    spies: {
      listBooks,
      listCollections,
      createCollection,
      updateCollection,
      deleteCollection,
      assignBookToCollection,
      assignBooksToCollection,
      unassignBookFromCollection,
      unassignBooksFromCollection,
      updateBook,
      removeBook,
      removeBooks,
      undoLastBookRemoval,
      importEpub,
      importEpubs,
    },
  };
}

async function openBookCollectionMenu(card: HTMLElement) {
  fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
  const menu = await screen.findByRole("dialog", { name: "Book options" });
  fireEvent.click(within(menu).getByRole("button", { name: "Add to Collection" }));
  const collectionMenu = await screen.findByRole("dialog", { name: "Add to Collection" });
  return { menu, collectionMenu };
}

function clickWithPointerSequence(element: HTMLElement) {
  fireEvent.mouseDown(element);
  fireEvent.click(element);
}

describe("LibraryView", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders compact Continue Reading shell Card for the most recently read book and opens it on Resume", async () => {
    const { repository } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const hero = await screen.findByRole("region", { name: /Continue Reading/i });
    expect(hero).toHaveClass(
      "rounded-shell",
      "bg-surface-card",
      "shadow-card",
      "flex",
      "items-center",
    );
    expect(within(hero).getByText("CONTINUE READING")).toBeInTheDocument();
    expect(within(hero).getByText("Lanterns at Dusk — Clara Vance")).toBeInTheDocument();
    const progressReadout = within(hero).getByText(/II\. Quiet Corners · p\. 12 of 60/);
    expect(progressReadout).toBeInTheDocument();
    expect(progressReadout).toHaveClass("font-mono", "tabular-nums");
    expect(within(hero).queryByText(/A quiet desk by a north window/i)).not.toBeInTheDocument();
    expect(within(hero).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "20");
    expect(within(hero).getByText("20%")).toBeInTheDocument();
    expect(within(hero).queryByText("LD")).not.toBeInTheDocument();

    fireEvent.click(within(hero).getByRole("button", { name: "Resume Lanterns at Dusk" }));
    expect(onOpenBook).toHaveBeenCalledTimes(1);
    expect(onOpenBook).toHaveBeenCalledWith("book-sample-1");
  });

  it("displays dynamic All Books / Collection heading without volume count and switches sort order", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    const { rerender } = render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
    expect(screen.queryByText(/volumes?/i)).not.toBeInTheDocument();
    expect(spies.listBooks).toHaveBeenCalledWith({ sortBy: "recent" });

    const grid = screen.getByRole("region", { name: "Book covers" });
    expect(grid).toHaveClass("grid-cols-2", "sm:grid-cols-3", "md:grid-cols-4", "lg:grid-cols-6");

    const hero = await screen.findByRole("region", { name: /Continue Reading/i });
    const sortSelect = screen.getByLabelText(/Sort books/i);
    const toolbar = sortSelect.parentElement;
    expect(toolbar).toHaveClass("justify-end");
    expect(toolbar).toContainElement(screen.getByRole("radiogroup", { name: "Library view mode" }));
    expect(toolbar).toContainElement(screen.getByRole("button", { name: /Import EPUB/i }));
    expect(hero.compareDocumentPosition(sortSelect)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(sortSelect).toHaveClass("border-0", "bg-transparent");
    const importButton = screen.getByRole("button", { name: /Import EPUB/i });
    expect(importButton).toHaveClass("bg-transparent", "border-0", "rounded-full");
    expect(importButton).toHaveTextContent(/Import/i);

    fireEvent.change(sortSelect, { target: { value: "title" } });

    await screen.findByText("Paper and Ink");
    expect(spies.listBooks).toHaveBeenLastCalledWith({ sortBy: "title" });

    const cardsByTitle = screen.getAllByRole("article").map((el) => el.getAttribute("aria-label"));
    expect(cardsByTitle).toEqual([
      "Harbor Sketches",
      "Lanterns at Dusk",
      "Paper and Ink",
      "Quiet Workshops",
    ]);

    fireEvent.change(sortSelect, { target: { value: "progress" } });
    await screen.findByText("Harbor Sketches");
    expect(spies.listBooks).toHaveBeenLastCalledWith({ sortBy: "progress" });

    const cardsByProgress = screen
      .getAllByRole("article")
      .map((el) => el.getAttribute("aria-label"));
    expect(cardsByProgress[0]).toBe("Harbor Sketches");

    rerender(
      <LibraryView repository={repository} activeCollectionId="col-beta" onOpenBook={onOpenBook} />,
    );

    expect(await screen.findByRole("heading", { name: "Craft & Design" })).toBeInTheDocument();
    expect(screen.queryByText(/volumes?/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Continue Reading/i })).not.toBeInTheDocument();
    expect(spies.listBooks).toHaveBeenLastCalledWith({
      collectionId: "col-beta",
      sortBy: "progress",
    });
  });

  it("renders Cover Grid metadata, NEW/completed/% badges, Annotation counts, and Book options menu", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const sample1Card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    expect(sample1Card).toHaveClass("max-w-(--tq-layout-library-cover-card-max-width)");
    expect(within(sample1Card).getByText("Essays")).toBeInTheDocument();
    expect(within(sample1Card).getByText("Clara Vance")).toBeInTheDocument();
    expect(within(sample1Card).getByText("20%")).toBeInTheDocument();
    expect(within(sample1Card).getByLabelText("5 Annotations")).toBeInTheDocument();

    const sample3Card = screen.getByRole("article", { name: "Quiet Workshops" });
    expect(within(sample3Card).getByText("Design")).toBeInTheDocument();
    expect(within(sample3Card).getByText("Nora Lind")).toBeInTheDocument();
    expect(within(sample3Card).getByText("NEW")).toBeInTheDocument();
    expect(within(sample3Card).queryByLabelText("0 Annotations")).not.toBeInTheDocument();
    expect(within(sample3Card).queryByText("QW")).not.toBeInTheDocument();

    const coverButton = within(sample3Card).getByRole("button", {
      name: "Quiet Workshops by Nora Lind",
    });
    expect(coverButton).toHaveClass("aspect-[2/3]");

    const grid = screen.getByRole("region", { name: "Book covers" });
    expect(within(grid).queryByRole("progressbar")).not.toBeInTheDocument();

    const sample2Card = screen.getByRole("article", { name: "Harbor Sketches" });
    expect(within(sample2Card).getByText("Fiction")).toBeInTheDocument();
    expect(within(sample2Card).getByText("100%")).toBeInTheDocument();
    expect(within(sample2Card).getByText(/Completed/i)).toBeInTheDocument();

    const sample4Card = screen.getByRole("article", { name: "Paper and Ink" });
    expect(within(sample4Card).getByText("Criticism")).toBeInTheDocument();
    expect(within(sample4Card).getByText("34%")).toBeInTheDocument();

    // Open Book options Popover and assign to a Collection from the side submenu
    const { collectionMenu } = await openBookCollectionMenu(sample3Card);
    fireEvent.click(within(collectionMenu).getByRole("button", { name: /Field Notes/i }));

    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith("book-sample-3", "col-alpha");
    });

    // Clicking a card opens that book in Reading Room
    fireEvent.click(within(sample2Card).getByRole("button", { name: /Harbor Sketches/i }));
    expect(onOpenBook).toHaveBeenCalledWith("book-sample-2");
  });

  it("renders a neutral pending placeholder cover with decorative spinner and Downloading… in grid cards", async () => {
    const pendingBook = makeTestBook("book-pending", "The Rings of Saturn", [], {
      author: "W. G. Sebald",
      category: "Travel",
      coverTone: "plum",
      coverSha256: "a".repeat(64),
      coverExt: "png",
      pendingBlobs: ["epub", "cover"],
    });
    const { repository } = createFakeRepository({ books: [pendingBook] });
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const card = await screen.findByRole("article", { name: "The Rings of Saturn" });
    expect(card).toHaveAttribute("aria-busy", "true");
    expect(within(card).getByText("Travel")).toBeInTheDocument();
    expect(within(card).getByText("W. G. Sebald")).toBeInTheDocument();
    expect(within(card).getByText("Downloading…")).toBeInTheDocument();

    const button = within(card).getByRole("button", {
      name: /The Rings of Saturn by W\. G\. Sebald, Downloading…/,
    });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveClass("bg-surface-container-low/75", "border-dashed");
    expect(button.style.backgroundColor).toBe("");
    expect(within(button).queryByRole("img")).not.toBeInTheDocument();

    const spinner = button.querySelector("svg.animate-spin");
    expect(spinner).not.toBeNull();
    expect(spinner).toHaveAttribute("aria-hidden", "true");

    fireEvent.click(button);
    expect(onOpenBook).toHaveBeenCalledWith("book-pending");
  });

  it("renders a neutral bordered spinner thumbnail and Downloading… in pending list rows", async () => {
    const pendingBook = makeTestBook("book-pending-list", "The Rings of Saturn", [], {
      author: "W. G. Sebald",
      category: "Travel",
      coverTone: "sage",
      coverSha256: "a".repeat(64),
      coverExt: "png",
      pendingBlobs: ["epub"],
    });
    const { repository } = createFakeRepository({ books: [pendingBook] });
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    await screen.findByRole("article", { name: "The Rings of Saturn" });
    fireEvent.click(screen.getByRole("radio", { name: "Editorial list view" }));

    const list = screen.getByRole("list", { name: /Editorial list/i });
    const row = within(list).getByRole("listitem", { name: "The Rings of Saturn" });
    expect(row).toHaveAttribute("aria-busy", "true");
    expect(within(row).getByText("The Rings of Saturn")).toBeInTheDocument();
    expect(within(row).getByText("W. G. Sebald · Travel")).toBeInTheDocument();
    expect(within(row).getByText("Downloading…")).toBeInTheDocument();

    const button = within(row).getByRole("button", {
      name: /The Rings of Saturn.*Downloading…/,
    });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(within(button).queryByRole("img")).not.toBeInTheDocument();

    const spinner = button.querySelector("svg.animate-spin");
    expect(spinner).not.toBeNull();
    expect(spinner).toHaveAttribute("aria-hidden", "true");
    const thumbnail = spinner?.closest("div");
    expect(thumbnail).toHaveClass("h-10", "w-8", "border", "bg-surface-container-low/75");
    expect(thumbnail?.style.backgroundColor).toBe("");

    fireEvent.click(button);
    expect(onOpenBook).toHaveBeenCalledWith("book-pending-list");
  });

  it("clears Library pending presentation automatically when LIBRARY_CHANGED refreshes the book", async () => {
    const pendingBook = makeTestBook("book-pending-refresh", "The Rings of Saturn", [], {
      author: "W. G. Sebald",
      category: "Travel",
      epubSha256: "a".repeat(64),
      pendingBlobs: ["epub", "cover"],
    });
    const { repository, spies } = createFakeRepository({ books: [pendingBook] });
    const original = window.tranquility;
    let libraryListener: ((event: LibraryChangeEvent) => void) | null = null;
    const unsubscribe = vi.fn();

    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        onLibraryChanged: vi.fn((listener: (event: LibraryChangeEvent) => void) => {
          libraryListener = listener;
          return unsubscribe;
        }),
      },
    });

    try {
      const { unmount } = render(
        <LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />,
      );

      const card = await screen.findByRole("article", { name: "The Rings of Saturn" });
      expect(card).toHaveAttribute("aria-busy", "true");
      expect(within(card).getByText("Downloading…")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Try Again/i })).not.toBeInTheDocument();

      spies.listBooks.mockImplementation(async () => [{ ...pendingBook, pendingBlobs: [] }]);
      await act(async () => {
        libraryListener?.({ kind: "library" });
      });

      await vi.waitFor(() => {
        const refreshed = screen.getByRole("article", { name: "The Rings of Saturn" });
        expect(refreshed).not.toHaveAttribute("aria-busy");
        expect(within(refreshed).queryByText("Downloading…")).not.toBeInTheDocument();
      });
      expect(
        screen.getByRole("button", { name: "The Rings of Saturn by W. G. Sebald" }),
      ).toBeInTheDocument();

      unmount();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: original,
      });
    }
  });

  it("toggles between Cover Grid and Editorial List view and opens a book on row click", async () => {
    const { repository } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    await screen.findByRole("article", { name: "Harbor Sketches" });

    const listToggle = screen.getByRole("radio", { name: "Editorial list view" });
    fireEvent.click(listToggle);
    expect(listToggle).toBeChecked();

    const list = screen.getByRole("list", { name: /Editorial list/i });
    const sample1Row = within(list).getByRole("listitem", { name: "Lanterns at Dusk" });
    expect(within(sample1Row).getByLabelText("5 Annotations")).toBeInTheDocument();

    const sample4Row = within(list).getByRole("listitem", { name: "Paper and Ink" });
    expect(within(sample4Row).getByText("Soren Holt · Criticism")).toBeInTheDocument();
    expect(within(sample4Row).queryByLabelText("0 Annotations")).not.toBeInTheDocument();
    expect(within(sample4Row).getByText("34%")).toBeInTheDocument();

    fireEvent.click(within(sample4Row).getByRole("button", { name: /Paper and Ink/i }));
    expect(onOpenBook).toHaveBeenCalledWith("book-sample-4");

    const gridToggle = screen.getByRole("radio", { name: "Cover grid view" });
    fireEvent.click(gridToggle);
    expect(gridToggle).toBeChecked();
    expect(screen.getByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
  });

  it("triggers Import EPUB stub via + button and shows non-blocking dismissible feedback", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const importBtn = await screen.findByRole("button", { name: /Import EPUB/i });
    expect(importBtn).toHaveClass("bg-transparent", "border-0", "rounded-full");
    fireEvent.click(importBtn);

    expect(spies.importEpubs).toHaveBeenCalledTimes(1);

    const statusBanner = await screen.findByRole("status");
    expect(statusBanner).toHaveTextContent(/Sprint 2/i);

    // Library remains usable and non-blocked while feedback is visible
    expect(screen.getByRole("article", { name: "Harbor Sketches" })).toBeInTheDocument();

    fireEvent.click(within(statusBanner).getByRole("button", { name: /Dismiss/i }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("refreshes progress and annotation counts when onLibraryChanged broadcasts", async () => {
    const { repository } = createFakeRepository();
    const original = window.tranquility;
    let libraryListener: ((event: LibraryChangeEvent) => void) | null = null;
    const unsubscribe = vi.fn();

    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        onLibraryChanged: vi.fn((listener: (event: LibraryChangeEvent) => void) => {
          libraryListener = listener;
          return unsubscribe;
        }),
      },
    });

    try {
      const { unmount } = render(
        <LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />,
      );

      const sample1Card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
      expect(within(sample1Card).getByLabelText("5 Annotations")).toBeInTheDocument();

      await repository.updateReadingProgress("book-sample-3", {
        currentPage: 50,
      });
      await repository.createBookmark({
        bookId: "book-sample-1",
        anchor: {
          cfi: "epubcfi(/6/4!/4/2/1:0)",
          chapterId: "sample-1-ch-02",
          pageNumber: 12,
        },
        label: "Corner note",
      });

      await act(async () => {
        libraryListener?.({ kind: "annotations", bookId: "book-sample-1" });
      });

      await vi.waitFor(() => {
        const updatedSample1 = screen.getByRole("article", { name: "Lanterns at Dusk" });
        expect(within(updatedSample1).getByLabelText("6 Annotations")).toBeInTheDocument();
        const updatedSample3 = screen.getByRole("article", { name: "Quiet Workshops" });
        expect(within(updatedSample3).getByText("50%")).toBeInTheDocument();
      });

      unmount();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: original,
      });
    }
  });

  it("renders tranquility-blob://covers/... when coverSha256 is set and handles import error/duplicate/cancelled", async () => {
    const { repository, spies } = createFakeRepository();
    const baseBooks = await repository.listBooks();
    const first = baseBooks[0];
    if (!first) {
      throw new Error("Expected at least one book");
    }
    const withCover = {
      ...first,
      coverSha256: "a".repeat(64),
      coverExt: "png",
    };
    spies.listBooks.mockResolvedValue([withCover, ...baseBooks.slice(1)]);
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const card = await screen.findByRole("article", { name: withCover.title });
    const img = within(card).getByRole("img", { name: new RegExp(withCover.title, "i") });
    expect(img).toHaveAttribute("src", `tranquility-blob://covers/${"a".repeat(64)}.png`);

    const hero = screen.getByRole("region", { name: /Continue Reading/i });
    const heroImg = within(hero).getByRole("img", { name: new RegExp(withCover.title, "i") });
    expect(heroImg).toHaveAttribute("src", `tranquility-blob://covers/${"a".repeat(64)}.png`);

    // Error -> alert banner
    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "error",
          filePath: "/tmp/corrupt.epub",
          message: "Corrupt EPUB archive",
        },
      ],
      message: "Processed 1 file.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Corrupt EPUB archive");

    // Duplicate -> opens existing book
    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "duplicate",
          book: withCover,
          message: `"${withCover.title}" is already in your Library.`,
        },
      ],
      message: "Processed 1 file.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));
    await vi.waitFor(() => {
      expect(onOpenBook).toHaveBeenCalledWith(withCover.id);
    });

    // Cancelled -> no alert/status banner
    spies.importEpubs.mockResolvedValueOnce({
      status: "cancelled",
      message: "EPUB import cancelled.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));
    await vi.waitFor(() => {
      expect(spies.importEpubs).toHaveBeenCalledTimes(3);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an aggregate non-blocking notice, refreshes once, and keeps the Library usable for a mixed batch import", async () => {
    const { repository, spies } = createFakeRepository();
    const baseBooks = await repository.listBooks();
    const first = baseBooks[0];
    const duplicateBook = baseBooks[1];
    if (!first || !duplicateBook) {
      throw new Error("Expected at least two seeded books");
    }
    const importedOne = { ...first, id: "book-batch-imported-1", title: "Batch Imported One" };
    const importedTwo = { ...first, id: "book-batch-imported-2", title: "Batch Imported Two" };
    const restoredBook = { ...first, id: "book-batch-restored", title: "Batch Restored" };
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );
    await screen.findByRole("article", { name: first.title });

    spies.listBooks.mockClear();
    spies.listBooks.mockResolvedValueOnce([...baseBooks, importedOne, importedTwo, restoredBook]);
    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "imported",
          book: importedOne,
          filePath: "/tmp/one.epub",
          message: 'Imported "Batch Imported One".',
        },
        {
          status: "imported",
          book: importedTwo,
          filePath: "/tmp/two.epub",
          message: 'Imported "Batch Imported Two".',
        },
        {
          status: "restored",
          book: restoredBook,
          filePath: "/tmp/restored.epub",
          message: 'Restored "Batch Restored" to your Library.',
        },
        {
          status: "duplicate",
          book: duplicateBook,
          filePath: "/tmp/duplicate.epub",
          message: `"${duplicateBook.title}" is already in your Library.`,
        },
        {
          status: "error",
          filePath: "/tmp/corrupt.epub",
          message: "Corrupt EPUB archive",
        },
      ],
      message: "Processed 5 files.",
    });

    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Error");
    expect(alert).toHaveTextContent(
      "Imported 2 books, restored 1 book, 1 duplicate skipped, 1 file failed: Corrupt EPUB archive.",
    );
    expect(await screen.findByRole("article", { name: "Batch Imported One" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Batch Imported Two" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Batch Restored" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: first.title })).toBeInTheDocument();
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(spies.listBooks).toHaveBeenCalledTimes(1);
  });

  it("shows a success summary for a batch without errors and refreshes once", async () => {
    const { repository, spies } = createFakeRepository();
    const baseBooks = await repository.listBooks();
    const first = baseBooks[0];
    if (!first) {
      throw new Error("Expected a seeded book");
    }
    const importedBook = { ...first, id: "book-batch-only-imported", title: "Only Imported" };
    const restoredBook = { ...first, id: "book-batch-only-restored", title: "Only Restored" };

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);
    await screen.findByRole("article", { name: first.title });

    spies.listBooks.mockClear();
    spies.listBooks.mockResolvedValueOnce([...baseBooks, importedBook, restoredBook]);
    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "imported",
          book: importedBook,
          filePath: "/tmp/imported.epub",
          message: 'Imported "Only Imported".',
        },
        {
          status: "restored",
          book: restoredBook,
          filePath: "/tmp/restored.epub",
          message: 'Restored "Only Restored" to your Library.',
        },
      ],
      message: "Processed 2 files.",
    });

    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));

    const statusBanner = await screen.findByRole("status");
    expect(statusBanner).toHaveTextContent("Imported");
    expect(statusBanner).toHaveTextContent("Imported 1 book, restored 1 book.");
    expect(await screen.findByRole("article", { name: "Only Imported" })).toBeInTheDocument();
    expect(spies.listBooks).toHaveBeenCalledTimes(1);
  });

  it("capitalizes a batch summary that starts with restored outcomes", async () => {
    const { repository, spies } = createFakeRepository();
    const baseBooks = await repository.listBooks();
    const first = baseBooks[0];
    if (!first) {
      throw new Error("Expected a seeded book");
    }
    const restoredOne = { ...first, id: "book-restored-one", title: "Restored One" };
    const restoredTwo = { ...first, id: "book-restored-two", title: "Restored Two" };

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);
    await screen.findByRole("article", { name: first.title });

    spies.listBooks.mockClear();
    spies.listBooks.mockResolvedValueOnce([...baseBooks, restoredOne, restoredTwo]);
    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "restored",
          book: restoredOne,
          filePath: "/tmp/restored-one.epub",
          message: 'Restored "Restored One" to your Library.',
        },
        {
          status: "restored",
          book: restoredTwo,
          filePath: "/tmp/restored-two.epub",
          message: 'Restored "Restored Two" to your Library.',
        },
      ],
      message: "Processed 2 files.",
    });

    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));

    const statusBanner = await screen.findByRole("status");
    expect(statusBanner).toHaveTextContent("Restored");
    expect(statusBanner).toHaveTextContent("Restored 2 books.");
    expect(spies.listBooks).toHaveBeenCalledTimes(1);
  });

  it("preserves single-EPUB imported and restored feedback and refresh behavior", async () => {
    const { repository, spies } = createFakeRepository();
    const baseBooks = await repository.listBooks();
    const first = baseBooks[0];
    if (!first) {
      throw new Error("Expected a seeded book");
    }
    const importedBook = { ...first, id: "book-single-imported", title: "Single Imported" };
    const restoredBook = { ...first, id: "book-single-restored", title: "Single Restored" };
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );
    await screen.findByRole("article", { name: first.title });
    spies.listBooks.mockClear();

    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "imported",
          book: importedBook,
          filePath: "/tmp/single.epub",
          message: 'Imported "Single Imported".',
        },
      ],
      message: "Processed 1 file.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));

    const importedBanner = await screen.findByRole("status");
    expect(importedBanner).toHaveTextContent("Imported");
    expect(importedBanner).toHaveTextContent('Imported "Single Imported".');
    await vi.waitFor(() => {
      expect(spies.listBooks).toHaveBeenCalledTimes(1);
    });
    expect(onOpenBook).not.toHaveBeenCalled();

    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "restored",
          book: restoredBook,
          filePath: "/tmp/restored.epub",
          message: 'Restored "Single Restored" to your Library.',
        },
      ],
      message: "Processed 1 file.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));

    await vi.waitFor(() => {
      const restoredBanner = screen.getByRole("status");
      expect(restoredBanner).toHaveTextContent("Restored");
      expect(restoredBanner).toHaveTextContent('Restored "Single Restored" to your Library.');
    });
    expect(spies.listBooks).toHaveBeenCalledTimes(2);
    expect(onOpenBook).not.toHaveBeenCalled();
  });

  it("maps cover tones and Library surfaces onto --tq-* design tokens without hardcoded hex or rgba", () => {
    expect(BOOK_SPINE_SHADOW_CLASS).not.toMatch(/#[0-9a-f]{3,8}|rgba?\(|shadow-\[/i);
    for (const tone of Object.values(COVER_TONE_STYLES)) {
      expect(tone.background).toContain("var(--tq-");
      expect(tone.foreground).toContain("var(--tq-");
      expect(tone.accent).toContain("var(--tq-");
    }

    const libraryFiles = [
      "LibraryView.tsx",
      "library/ContinueReadingCard.tsx",
      "library/BookGridCard.tsx",
      "library/BookListRow.tsx",
      "library/coverTones.ts",
    ];
    for (const relativePath of libraryFiles) {
      const source = readFileSync(
        resolve(__dirname, "../src/renderer/src/views", relativePath),
        "utf-8",
      );
      expect(source, relativePath).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(source, relativePath).not.toMatch(/rgba?\(/i);
    }
  });

  it("unassigns a book from an assigned Collection via the book options menu and filters it out of the active Collection", async () => {
    const { repository, spies } = createFakeRepository();
    const onLibraryMutated = vi.fn();

    const { unmount } = render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-alpha"
        onOpenBook={vi.fn()}
        onLibraryMutated={onLibraryMutated}
      />,
    );

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    const removeFromCollection = within(collectionMenu).getByRole("button", {
      name: "Remove from Field Notes",
    });
    expect(
      within(collectionMenu).getByRole("button", { name: "Add to Craft & Design" }),
    ).toBeInTheDocument();

    fireEvent.click(removeFromCollection);

    await vi.waitFor(() => {
      expect(spies.unassignBookFromCollection).toHaveBeenCalledWith("book-sample-1", "col-alpha");
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Lanterns at Dusk" })).not.toBeInTheDocument();
    });
    expect(onLibraryMutated).toHaveBeenCalled();
    expect(spies.removeBook).not.toHaveBeenCalled();
    expect(await repository.getBook("book-sample-1")).not.toBeNull();

    unmount();

    // Failure surfaces non-blocking feedback
    const failure = createFakeRepository();
    failure.spies.unassignBookFromCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    render(
      <LibraryView
        repository={failure.repository}
        activeCollectionId={null}
        onOpenBook={vi.fn()}
      />,
    );
    const failureCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu: failureCollectionMenu } = await openBookCollectionMenu(failureCard);
    fireEvent.click(
      within(failureCollectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Unable to remove book from Collection/i);

    // Starting a retry clears the stale failure notice before it resolves
    const retryBook = await failure.repository.getBook("book-sample-1");
    if (!retryBook) {
      throw new Error("Expected fixture book-sample-1");
    }
    let resolveRetry: ((value: Book) => void) | undefined;
    failure.spies.unassignBookFromCollection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRetry = resolve;
        }),
    );
    fireEvent.click(
      within(failureCollectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    await vi.waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
    await act(async () => {
      resolveRetry?.({ ...retryBook, collectionIds: [] });
    });
  });

  it("clears LibraryView failure feedback when switching Collections", async () => {
    const { repository, spies } = createFakeRepository();
    spies.unassignBookFromCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    const onOpenBook = vi.fn();
    const { rerender } = render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-alpha"
        onOpenBook={onOpenBook}
      />,
    );

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    fireEvent.click(
      within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Unable to remove book from Collection/i,
    );

    rerender(
      <LibraryView repository={repository} activeCollectionId="col-beta" onOpenBook={onOpenBook} />,
    );
    await vi.waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("article", { name: "Harbor Sketches" })).toBeInTheDocument();
  });

  it("keeps the Add to Collection submenu and Book options open while adding and removing Collections", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { menu, collectionMenu } = await openBookCollectionMenu(card);

    fireEvent.click(
      within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    await vi.waitFor(() => {
      expect(spies.unassignBookFromCollection).toHaveBeenCalledWith("book-sample-1", "col-alpha");
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Add to Field Notes" }),
      ).toBeInTheDocument();
    });
    expect(
      within(collectionMenu).queryByRole("button", { name: "Remove from Field Notes" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Book options" })).toBe(menu);

    fireEvent.click(within(collectionMenu).getByRole("button", { name: "Add to Craft & Design" }));
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith("book-sample-1", "col-beta");
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Craft & Design" }),
      ).toBeInTheDocument();
    });
    expect(
      within(collectionMenu).getByRole("button", { name: "Remove from Craft & Design" }),
    ).toHaveTextContent("Remove");
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();

    fireEvent.click(within(collectionMenu).getByRole("button", { name: "Add to Field Notes" }));
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith("book-sample-1", "col-alpha");
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
      ).toBeInTheDocument();
    });
    expect((await repository.getBook("book-sample-1"))?.collectionIds).toEqual(
      expect.arrayContaining(["col-alpha", "col-beta"]),
    );
  });

  it("dismisses Add to Collection via outside click, Escape, and the close control", async () => {
    const { repository } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });

    await openBookCollectionMenu(card);
    fireEvent.mouseDown(screen.getByRole("heading", { name: "All Books" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add to Collection" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("dialog", { name: "Book options" })).not.toBeInTheDocument();

    await openBookCollectionMenu(card);
    fireEvent.keyDown(document, { key: "Escape" });
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add to Collection" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("dialog", { name: "Book options" })).not.toBeInTheDocument();

    const { menu, collectionMenu } = await openBookCollectionMenu(card);
    fireEvent.click(within(collectionMenu).getByRole("button", { name: "Close menu" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add to Collection" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("dialog", { name: "Book options" })).toBe(menu);
    expect(within(menu).getByRole("button", { name: "Add to Collection" })).toHaveFocus();
  });

  it("keeps Add to Collection open and retryable after failed add and remove operations", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);

    spies.unassignBookFromCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.click(
      within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Unable to remove book from Collection/i,
    );
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
      ).toHaveAttribute("aria-disabled", "false");
    });
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBe(collectionMenu);
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();

    fireEvent.click(
      within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    await vi.waitFor(() => {
      expect(spies.unassignBookFromCollection).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Add to Field Notes" }),
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    spies.assignBookToCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.click(within(collectionMenu).getByRole("button", { name: "Add to Craft & Design" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to add book to Collection/i);
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Add to Craft & Design" }),
      ).toHaveAttribute("aria-disabled", "false");
    });
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBe(collectionMenu);

    fireEvent.click(within(collectionMenu).getByRole("button", { name: "Add to Craft & Design" }));
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Craft & Design" }),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
  });

  it("toggles a Collection assignment off and back on from the book options menu", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    fireEvent.click(
      within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    await vi.waitFor(() => {
      expect(spies.unassignBookFromCollection).toHaveBeenCalledWith("book-sample-1", "col-alpha");
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Add to Field Notes" }),
      ).toBeInTheDocument();
    });

    const addButton = within(collectionMenu).getByRole("button", {
      name: "Add to Field Notes",
    });
    fireEvent.click(addButton);
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith("book-sample-1", "col-alpha");
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
      ).toBeInTheDocument();
    });
    expect((await repository.getBook("book-sample-1"))?.collectionIds).toContain("col-alpha");
  });

  it("opens Add to Collection submenu on hover and offers Remove for assigned Collections", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    expect(
      within(menu).queryByRole("button", { name: "Remove from Field Notes" }),
    ).not.toBeInTheDocument();

    fireEvent.mouseEnter(within(menu).getByRole("button", { name: "Add to Collection" }));
    const collectionMenu = await screen.findByRole("dialog", { name: "Add to Collection" });
    const removeButton = within(collectionMenu).getByRole("button", {
      name: "Remove from Field Notes",
    });
    expect(removeButton).toHaveTextContent("Remove");
    expect(
      within(collectionMenu).getByRole("button", { name: "Add to Craft & Design" }),
    ).not.toHaveTextContent("Remove");

    fireEvent.click(removeButton);
    await vi.waitFor(() => {
      expect(spies.unassignBookFromCollection).toHaveBeenCalledWith("book-sample-1", "col-alpha");
    });
  });

  it("renders the full indented Collection tree in Add to Collection with hierarchy toggling, removal, and pending disable", async () => {
    const nestedCollections: Collection[] = [
      {
        id: "col-alpha",
        name: "Field Notes",
        parentId: null,
        createdAt: "2026-11-15T10:00:00.000Z",
      },
      {
        id: "col-beta",
        name: "Craft & Design",
        parentId: null,
        createdAt: "2026-11-18T11:30:00.000Z",
      },
      {
        id: "col-architecture",
        name: "Architecture",
        parentId: null,
        createdAt: "2026-11-20T10:00:00.000Z",
      },
      {
        id: "col-ceramics",
        name: "Ceramics",
        parentId: "col-beta",
        createdAt: "2026-11-19T10:00:00.000Z",
      },
      {
        id: "col-glaze",
        name: "Glaze",
        parentId: "col-ceramics",
        createdAt: "2026-11-21T10:00:00.000Z",
      },
      {
        id: "col-kiln",
        name: "Kiln",
        parentId: "col-glaze",
        createdAt: "2026-11-22T10:00:00.000Z",
      },
      {
        id: "col-ash",
        name: "Ash",
        parentId: "col-kiln",
        createdAt: "2026-11-23T10:00:00.000Z",
      },
      {
        id: "col-bisque",
        name: "Bisque",
        parentId: "col-ash",
        createdAt: "2026-11-24T10:00:00.000Z",
      },
    ];
    const { repository, spies } = createFakeRepository({ collections: nestedCollections });

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);

    const fieldButton = within(collectionMenu).getByRole("button", {
      name: "Remove from Field Notes",
    });
    const craftButton = within(collectionMenu).getByRole("button", {
      name: "Add to Craft & Design",
    });
    const architectureButton = within(collectionMenu).getByRole("button", {
      name: "Add to Architecture",
    });
    const ceramicsButton = within(collectionMenu).getByRole("button", {
      name: "Add to Ceramics",
    });
    const glazeButton = within(collectionMenu).getByRole("button", { name: "Add to Glaze" });
    const kilnButton = within(collectionMenu).getByRole("button", { name: "Add to Kiln" });
    const ashButton = within(collectionMenu).getByRole("button", { name: "Add to Ash" });
    const bisqueButton = within(collectionMenu).getByRole("button", { name: "Add to Bisque" });
    expect(within(collectionMenu).getByRole("button", { name: "Close menu" })).toBeInTheDocument();
    expect(
      fieldButton.compareDocumentPosition(craftButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      craftButton.compareDocumentPosition(architectureButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(collectionMenu).queryByRole("button", { name: /Expand|Collapse/ }),
    ).not.toBeInTheDocument();

    const craftItem = craftButton.closest("li");
    const ceramicsItem = ceramicsButton.closest("li");
    const ceramicsList = ceramicsButton.closest("ul");
    const glazeList = glazeButton.closest("ul");
    expect(craftItem).not.toBeNull();
    expect(ceramicsItem).not.toBeNull();
    expect(ceramicsList).not.toBeNull();
    expect(glazeList).not.toBeNull();
    expect(craftItem).toContainElement(ceramicsList);
    expect(ceramicsItem).toContainElement(glazeList);
    expect(ceramicsList).toHaveClass("pl-gutter-md");
    expect(glazeList).toHaveClass("pl-gutter-md");
    expect(kilnButton.closest("ul")).toHaveClass("pl-gutter-md");
    expect(ashButton.closest("ul")).toHaveClass("pl-gutter-md");
    expect(bisqueButton.closest("ul")).toHaveClass("pl-0");
    expect(bisqueButton.closest("ul")).not.toHaveClass("pl-gutter-md");
    expect(
      ceramicsButton.compareDocumentPosition(glazeButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(glazeButton);
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith("book-sample-1", "col-glaze");
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Glaze" }),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
    const assignedBook = await repository.getBook("book-sample-1");
    expect(assignedBook?.collectionIds).toContain("col-glaze");
    expect(assignedBook?.collectionIds).not.toContain("col-ceramics");
    expect(assignedBook?.collectionIds).not.toContain("col-beta");

    const removeGlaze = within(collectionMenu).getByRole("button", { name: "Remove from Glaze" });
    expect(removeGlaze).toHaveTextContent("Remove");
    expect(
      within(collectionMenu).getByRole("button", { name: "Add to Ceramics" }),
    ).toBeInTheDocument();
    expect(
      within(collectionMenu).getByRole("button", { name: "Add to Craft & Design" }),
    ).toBeInTheDocument();
    fireEvent.click(removeGlaze);
    await vi.waitFor(() => {
      expect(spies.unassignBookFromCollection).toHaveBeenCalledWith("book-sample-1", "col-glaze");
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Add to Glaze" }),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
    expect((await repository.getBook("book-sample-1"))?.collectionIds).not.toContain("col-glaze");

    let resolveAssign: ((value: Book) => void) | undefined;
    spies.assignBookToCollection.mockImplementationOnce(
      () =>
        new Promise<Book>((resolve) => {
          resolveAssign = resolve;
        }),
    );
    const addCeramics = within(collectionMenu).getByRole("button", { name: "Add to Ceramics" });
    addCeramics.focus();
    expect(addCeramics).toHaveFocus();
    fireEvent.click(addCeramics);
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Add to Architecture" }),
      ).toHaveAttribute("aria-disabled", "true");
    });
    expect(within(collectionMenu).getByRole("button", { name: "Add to Glaze" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(addCeramics).not.toHaveAttribute("disabled");
    expect(addCeramics).toHaveFocus();
    const pendingArchitectureButton = within(collectionMenu).getByRole("button", {
      name: "Add to Architecture",
    });
    fireEvent.click(pendingArchitectureButton);
    expect(spies.assignBookToCollection).not.toHaveBeenCalledWith(
      "book-sample-1",
      "col-architecture",
    );
    expect(spies.assignBookToCollection).toHaveBeenCalledTimes(2);
    const currentBook = await repository.getBook("book-sample-1");
    if (!currentBook) {
      throw new Error("Expected fixture book-sample-1");
    }
    await act(async () => {
      resolveAssign?.({
        ...currentBook,
        collectionIds: [...currentBook.collectionIds, "col-ceramics"],
      });
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Ceramics" }),
      ).toBeInTheDocument();
    });
    const removeCeramics = within(collectionMenu).getByRole("button", {
      name: "Remove from Ceramics",
    });
    expect(removeCeramics).not.toHaveAttribute("aria-disabled", "true");
    expect(removeCeramics).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
  });

  it("creates a new Collection from the Add to Collection submenu and assigns the book to it", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    fireEvent.click(within(collectionMenu).getByRole("button", { name: "New Collection" }));

    const input = within(collectionMenu).getByLabelText("New Collection name");
    fireEvent.change(input, { target: { value: "  Poetry  " } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);

    await vi.waitFor(() => {
      expect(spies.createCollection).toHaveBeenCalledWith({ name: "Poetry" });
    });
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith(
        "book-sample-1",
        expect.stringMatching(/^col-/),
      );
    });
    const created = (await repository.listCollections()).find(
      (collection) => collection.name === "Poetry",
    );
    expect(created).toBeDefined();
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Poetry" }),
      ).toBeInTheDocument();
    });
    expect(
      within(collectionMenu).getByRole("button", { name: "Remove from Poetry" }),
    ).toHaveTextContent("Remove");
    expect(within(collectionMenu).queryByLabelText("New Collection name")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
    expect((await repository.getBook("book-sample-1"))?.collectionIds).toContain(created?.id);
  });

  it("stages an icon in the Add to Collection New Collection form and assigns the created Collection", async () => {
    const { repository, spies } = createFakeRepository();

    render(
      <LibraryView
        repository={repository}
        primaryColor="#123456"
        activeCollectionId={null}
        onOpenBook={vi.fn()}
      />,
    );

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    fireEvent.click(within(collectionMenu).getByRole("button", { name: "New Collection" }));

    const input = within(collectionMenu).getByLabelText("New Collection name");
    const form = input.closest("form") as HTMLFormElement;
    const iconButton = within(form).getByRole("button", { name: "Choose Collection icon" });
    expect(iconButton.querySelector("svg.lucide-folder-open")).not.toBeNull();

    fireEvent.click(iconButton);
    const dialog = await screen.findByRole("dialog", {
      name: "Change Collection icon New Collection",
    });
    expect(within(dialog).getByRole("textbox", { name: "Lucide icon hex color" })).toHaveValue(
      "#123456",
    );
    fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Select emoji 📚" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await vi.waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Change Collection icon New Collection" }),
      ).not.toBeInTheDocument();
    });
    expect(iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBe(collectionMenu);
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "  Poetry  " } });
    fireEvent.click(iconButton);
    const cancelDialog = await screen.findByRole("dialog", {
      name: "Change Collection icon Poetry",
    });
    fireEvent.click(await within(cancelDialog).findByRole("button", { name: "Select emoji 🎨" }));
    fireEvent.click(within(cancelDialog).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Change Collection icon Poetry" }),
      ).not.toBeInTheDocument();
    });
    expect(iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");

    fireEvent.submit(form);
    await vi.waitFor(() => {
      expect(spies.createCollection).toHaveBeenCalledWith({
        name: "Poetry",
        icon: { kind: "emoji", emoji: "📚" },
      });
    });
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith(
        "book-sample-1",
        expect.stringMatching(/^col-/),
      );
    });
    const created = (await repository.listCollections()).find(
      (collection) => collection.name === "Poetry",
    );
    expect(created?.icon).toEqual({ kind: "emoji", emoji: "📚" });
    await vi.waitFor(() => {
      const removeButton = within(collectionMenu).getByRole("button", {
        name: "Remove from Poetry",
      });
      expect(removeButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");
    });
  });

  it("guards New Collection while post-create assignment is pending and restores focus afterward", async () => {
    const { repository, spies } = createFakeRepository();
    let resolveAssign: ((value: Book) => void) | undefined;
    spies.assignBookToCollection.mockImplementationOnce(
      () =>
        new Promise<Book>((resolve) => {
          resolveAssign = resolve;
        }),
    );

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    fireEvent.click(within(collectionMenu).getByRole("button", { name: "New Collection" }));
    const input = within(collectionMenu).getByLabelText("New Collection name");
    fireEvent.change(input, { target: { value: "Poetry" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);

    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith(
        "book-sample-1",
        expect.stringMatching(/^col-/),
      );
    });
    const created = (await repository.listCollections()).find(
      (collection) => collection.name === "Poetry",
    );
    if (!created) {
      throw new Error("Expected created Poetry Collection");
    }
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "New Collection" }),
      ).toBeInTheDocument();
    });
    const newCollectionButton = within(collectionMenu).getByRole("button", {
      name: "New Collection",
    });
    expect(newCollectionButton).toHaveAttribute("aria-disabled", "true");
    expect(within(collectionMenu).queryByLabelText("New Collection name")).not.toBeInTheDocument();
    fireEvent.click(newCollectionButton);
    expect(within(collectionMenu).queryByLabelText("New Collection name")).not.toBeInTheDocument();
    expect(newCollectionButton).not.toHaveFocus();

    const currentBook = await repository.getBook("book-sample-1");
    if (!currentBook) {
      throw new Error("Expected fixture book-sample-1");
    }
    await act(async () => {
      resolveAssign?.({
        ...currentBook,
        collectionIds: [...currentBook.collectionIds, created.id],
      });
    });

    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Poetry" }),
      ).toBeInTheDocument();
    });
    const enabledNewCollectionButton = within(collectionMenu).getByRole("button", {
      name: "New Collection",
    });
    expect(enabledNewCollectionButton).toHaveAttribute("aria-disabled", "false");
    await vi.waitFor(() => {
      expect(enabledNewCollectionButton).toHaveFocus();
    });
    fireEvent.click(enabledNewCollectionButton);
    const reopenedInput = within(collectionMenu).getByLabelText("New Collection name");
    expect(reopenedInput).toHaveFocus();
    expect(reopenedInput).toBeEnabled();
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBe(collectionMenu);
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
  });

  it("keeps both menus open and retries assignment when a new Collection is created but assigning it fails", async () => {
    const { repository, spies } = createFakeRepository();
    spies.assignBookToCollection.mockRejectedValueOnce(new Error("Disk write failed"));

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    fireEvent.click(within(collectionMenu).getByRole("button", { name: "New Collection" }));
    const input = within(collectionMenu).getByLabelText("New Collection name");
    fireEvent.change(input, { target: { value: "Poetry" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);

    await vi.waitFor(() => {
      expect(spies.createCollection).toHaveBeenCalledWith({ name: "Poetry" });
    });
    const created = (await repository.listCollections()).find(
      (collection) => collection.name === "Poetry",
    );
    expect(created).toBeDefined();
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith("book-sample-1", created?.id);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to add book to Collection/i);
    expect(within(collectionMenu).queryByLabelText("New Collection name")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBe(collectionMenu);
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
    const addPoetry = within(collectionMenu).getByRole("button", { name: "Add to Poetry" });
    expect(addPoetry).toBeInTheDocument();
    expect(
      within(collectionMenu).queryByRole("button", { name: "Remove from Poetry" }),
    ).not.toBeInTheDocument();
    expect((await repository.getBook("book-sample-1"))?.collectionIds).not.toContain(created?.id);

    fireEvent.click(addPoetry);
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenNthCalledWith(2, "book-sample-1", created?.id);
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Poetry" }),
      ).toBeInTheDocument();
    });
    expect(
      within(collectionMenu).getByRole("button", { name: "Remove from Poetry" }),
    ).toHaveTextContent("Remove");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBe(collectionMenu);
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
    expect((await repository.getBook("book-sample-1"))?.collectionIds).toContain(created?.id);
  });

  it("keeps top-level Collection creation available alongside legacy Collections nested beyond three levels", async () => {
    const { repository, spies } = createFakeRepository({
      collections: [
        testCollection("col-level-1", "Level 1", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-level-2", "Level 2", "col-level-1", "2026-11-16T10:00:00.000Z"),
        testCollection("col-level-3", "Level 3", "col-level-2", "2026-11-17T10:00:00.000Z"),
        testCollection("col-level-4", "Level 4", "col-level-3", "2026-11-18T10:00:00.000Z"),
      ],
    });

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    expect(
      within(collectionMenu).getByRole("button", { name: "Add to Level 4" }),
    ).toBeInTheDocument();

    fireEvent.click(within(collectionMenu).getByRole("button", { name: "New Collection" }));
    const input = within(collectionMenu).getByLabelText("New Collection name");
    fireEvent.change(input, { target: { value: "Top Level New" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);

    await vi.waitFor(() => {
      expect(spies.createCollection).toHaveBeenCalledWith({ name: "Top Level New" });
    });
    const created = (await repository.listCollections()).find(
      (collection) => collection.name === "Top Level New",
    );
    expect(created?.parentId).toBeNull();
  });

  it("reproduces the nested Add to Collection hierarchy and creates a top-level Collection in place without disturbing assignments", async () => {
    const screenshotCollections: Collection[] = [
      testCollection("col-fiction", "Fiction", null, "2026-11-15T10:00:00.000Z"),
      testCollection("col-harry-potter", "Harry Potter", "col-fiction", "2026-11-16T10:00:00.000Z"),
      testCollection("col-nested-test", "test", "col-harry-potter", "2026-11-17T10:00:00.000Z"),
      testCollection("col-root-test", "test", null, "2026-11-18T10:00:00.000Z"),
    ];
    const baseBook = TEST_BOOKS[0];
    if (!baseBook) {
      throw new Error("Expected TEST_BOOKS fixture");
    }
    const { repository, spies } = createFakeRepository({
      collections: screenshotCollections,
      books: [{ ...baseBook, collectionIds: ["col-root-test"] }],
    });

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);

    const fictionButton = within(collectionMenu).getByRole("button", { name: "Add to Fiction" });
    const harryPotterButton = within(collectionMenu).getByRole("button", {
      name: "Add to Harry Potter",
    });
    const nestedTestButton = within(collectionMenu).getByRole("button", { name: "Add to test" });
    const rootTestButton = within(collectionMenu).getByRole("button", {
      name: "Remove from test",
    });
    expect(
      fictionButton.compareDocumentPosition(harryPotterButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      harryPotterButton.compareDocumentPosition(nestedTestButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      nestedTestButton.compareDocumentPosition(rootTestButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(harryPotterButton.closest("ul")).toHaveClass("pl-gutter-md");
    expect(nestedTestButton.closest("ul")).toHaveClass("pl-gutter-md");
    const rootTestList = rootTestButton.closest("ul");
    expect(rootTestList).toHaveClass("p-0");
    expect(rootTestList).not.toHaveClass("pl-gutter-md");
    expect(rootTestButton).toHaveTextContent("Remove");

    const newCollectionButton = within(collectionMenu).getByRole("button", {
      name: "New Collection",
    });
    clickWithPointerSequence(newCollectionButton);
    const input = within(collectionMenu).getByLabelText("New Collection name");
    expect(input).toHaveFocus();
    expect(within(collectionMenu).getByRole("button", { name: "Create" })).toBeDisabled();

    fireEvent.change(input, { target: { value: "  Biographies  " } });
    expect(within(collectionMenu).getByRole("button", { name: "Create" })).toBeEnabled();
    fireEvent.submit(input.closest("form") as HTMLFormElement);

    await vi.waitFor(() => {
      expect(spies.createCollection).toHaveBeenCalledWith({ name: "Biographies" });
    });
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith(
        "book-sample-1",
        expect.stringMatching(/^col-/),
      );
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Biographies" }),
      ).toBeInTheDocument();
    });

    const collectionsAfterCreate = await repository.listCollections();
    const created = collectionsAfterCreate.find((collection) => collection.name === "Biographies");
    expect(created?.parentId).toBeNull();
    const assignedBook = await repository.getBook("book-sample-1");
    expect(assignedBook?.collectionIds).toContain("col-root-test");
    expect(assignedBook?.collectionIds).toContain(created?.id);

    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBe(collectionMenu);
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
    const createdButton = within(collectionMenu).getByRole("button", {
      name: "Remove from Biographies",
    });
    expect(createdButton).toBeInTheDocument();
    expect(createdButton.closest("ul")).toHaveClass("p-0");
    expect(createdButton.closest("ul")).not.toHaveClass("pl-gutter-md");
    expect(
      within(collectionMenu).getByRole("button", { name: "Remove from test" }),
    ).toBeInTheDocument();
    expect(within(collectionMenu).getByRole("button", { name: "Add to test" })).toBeInTheDocument();

    fireEvent.click(within(collectionMenu).getByRole("button", { name: "Add to test" }));
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith("book-sample-1", "col-nested-test");
    });
    const toggledBook = await repository.getBook("book-sample-1");
    expect(toggledBook?.collectionIds).toEqual(
      expect.arrayContaining(["col-root-test", created?.id, "col-nested-test"]),
    );
  });

  it("handles empty, canceled, Escape, failed, pending, and retried New Collection submissions", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    const newCollectionButton = within(collectionMenu).getByRole("button", {
      name: "New Collection",
    });
    clickWithPointerSequence(newCollectionButton);
    expect(within(collectionMenu).getByLabelText("New Collection name")).toHaveFocus();

    const emptyInput = within(collectionMenu).getByLabelText("New Collection name");
    fireEvent.change(emptyInput, { target: { value: "   " } });
    expect(within(collectionMenu).getByRole("button", { name: "Create" })).toBeDisabled();
    fireEvent.submit(emptyInput.closest("form") as HTMLFormElement);
    expect(spies.createCollection).not.toHaveBeenCalled();

    fireEvent.change(emptyInput, { target: { value: "Poetry" } });
    fireEvent.click(within(collectionMenu).getByRole("button", { name: "Cancel" }));
    expect(within(collectionMenu).queryByLabelText("New Collection name")).not.toBeInTheDocument();
    const newCollectionButtonAfterCancel = within(collectionMenu).getByRole("button", {
      name: "New Collection",
    });
    expect(newCollectionButtonAfterCancel).toHaveFocus();

    clickWithPointerSequence(newCollectionButtonAfterCancel);
    const escapeInput = within(collectionMenu).getByLabelText("New Collection name");
    fireEvent.change(escapeInput, { target: { value: "Discarded" } });
    fireEvent.keyDown(escapeInput, { key: "Escape" });
    expect(within(collectionMenu).queryByLabelText("New Collection name")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBeInTheDocument();
    expect(within(collectionMenu).getByRole("button", { name: "New Collection" })).toHaveFocus();
    expect(spies.createCollection).not.toHaveBeenCalled();

    clickWithPointerSequence(
      within(collectionMenu).getByRole("button", { name: "New Collection" }),
    );
    const failureInput = within(collectionMenu).getByLabelText("New Collection name");
    spies.createCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.change(failureInput, { target: { value: "Poetry" } });
    fireEvent.submit(failureInput.closest("form") as HTMLFormElement);

    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to create Collection.");
    expect(spies.createCollection).toHaveBeenCalledWith({ name: "Poetry" });
    expect(spies.assignBookToCollection).not.toHaveBeenCalled();
    expect(within(collectionMenu).getByLabelText("New Collection name")).toHaveValue("Poetry");
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBe(collectionMenu);

    await vi.waitFor(() => {
      expect(within(collectionMenu).getByRole("button", { name: "Create" })).toBeEnabled();
    });

    const createCollectionImpl = spies.createCollection.getMockImplementation();
    if (!createCollectionImpl) {
      throw new Error("Expected default createCollection implementation");
    }
    let releaseCreate: (() => void) | undefined;
    spies.createCollection.mockImplementationOnce(
      (input) =>
        new Promise<Collection>((resolve, reject) => {
          releaseCreate = () => {
            Promise.resolve(createCollectionImpl(input)).then(resolve, reject);
          };
        }),
    );
    const form = within(collectionMenu)
      .getByLabelText("New Collection name")
      .closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    await vi.waitFor(() => {
      expect(spies.createCollection).toHaveBeenCalledTimes(2);
    });
    expect(within(collectionMenu).getByLabelText("New Collection name")).toBeDisabled();
    expect(within(collectionMenu).getByRole("button", { name: "Create" })).toBeDisabled();
    fireEvent.submit(form);
    expect(spies.createCollection).toHaveBeenCalledTimes(2);

    const addCraftDuringCreate = within(collectionMenu).getByRole("button", {
      name: "Add to Craft & Design",
    });
    expect(addCraftDuringCreate).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(addCraftDuringCreate);
    expect(spies.assignBookToCollection).not.toHaveBeenCalled();

    await act(async () => {
      releaseCreate?.();
    });

    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith(
        "book-sample-1",
        expect.stringMatching(/^col-/),
      );
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Poetry" }),
      ).toBeInTheDocument();
    });
    expect(within(collectionMenu).getByRole("button", { name: "New Collection" })).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBe(collectionMenu);
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
  });

  it("restores focus to the create input after failed creation so Escape only cancels create mode", async () => {
    const { repository, spies } = createFakeRepository();
    let rejectCreate: ((reason?: unknown) => void) | undefined;
    spies.createCollection.mockImplementationOnce(
      () =>
        new Promise<Collection>((_resolve, reject) => {
          rejectCreate = reject;
        }),
    );

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    fireEvent.click(within(collectionMenu).getByRole("button", { name: "New Collection" }));
    const input = within(collectionMenu).getByLabelText("New Collection name");
    fireEvent.change(input, { target: { value: "Poetry" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    await vi.waitFor(() => {
      expect(within(collectionMenu).getByLabelText("New Collection name")).toBeDisabled();
    });

    // Chromium blurs a focused control when it becomes disabled.
    within(card).getByRole("button", { name: "Book options" }).focus();
    expect(input).not.toHaveFocus();

    await act(async () => {
      rejectCreate?.(new Error("Disk write failed"));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to create Collection.");
    await vi.waitFor(() => {
      expect(within(collectionMenu).getByLabelText("New Collection name")).toHaveFocus();
    });
    const focusedInput = within(collectionMenu).getByLabelText("New Collection name");
    expect(focusedInput).toHaveValue("Poetry");

    fireEvent.keyDown(focusedInput, { key: "Escape" });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).queryByLabelText("New Collection name"),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole("dialog", { name: "Add to Collection" })).toBe(collectionMenu);
    expect(screen.getByRole("dialog", { name: "Book options" })).toBeInTheDocument();
    expect(within(collectionMenu).getByRole("button", { name: "New Collection" })).toHaveFocus();
  });

  it("edits Book details from the book options menu, falls back to defaults for blank fields, and refreshes the Library", async () => {
    const { repository, spies } = createFakeRepository();
    const onLibraryMutated = vi.fn();

    render(
      <LibraryView
        repository={repository}
        activeCollectionId={null}
        onOpenBook={vi.fn()}
        onLibraryMutated={onLibraryMutated}
      />,
    );

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: /Edit Book Details/i }));

    const dialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Lanterns at Dusk");
    expect(within(dialog).getByLabelText("Author")).toHaveValue("Clara Vance");
    expect(within(dialog).getByLabelText("Category")).toHaveValue("Essays");

    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "  Lanterns at Dawn  " },
    });
    fireEvent.change(within(dialog).getByLabelText("Author"), {
      target: { value: "Clara V." },
    });
    fireEvent.change(within(dialog).getByLabelText("Category"), {
      target: { value: "  Memoir  " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Save Changes/i }));

    await vi.waitFor(() => {
      expect(spies.updateBook).toHaveBeenCalledWith("book-sample-1", {
        title: "Lanterns at Dawn",
        author: "Clara V.",
        category: "Memoir",
      });
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Book Details" })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("article", { name: "Lanterns at Dawn" })).toBeInTheDocument();
    expect(onLibraryMutated).toHaveBeenCalled();
    expect((await repository.getBook("book-sample-1"))?.title).toBe("Lanterns at Dawn");

    // Blank fields save to the existing defaults.
    const updatedCard = await screen.findByRole("article", { name: "Lanterns at Dawn" });
    fireEvent.click(within(updatedCard).getByRole("button", { name: "Book options" }));
    const updatedMenu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(updatedMenu).getByRole("button", { name: /Edit Book Details/i }));
    const blankDialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    fireEvent.change(within(blankDialog).getByLabelText("Title"), { target: { value: "   " } });
    fireEvent.change(within(blankDialog).getByLabelText("Author"), { target: { value: "" } });
    fireEvent.change(within(blankDialog).getByLabelText("Category"), { target: { value: "" } });
    fireEvent.click(within(blankDialog).getByRole("button", { name: /Save Changes/i }));

    await vi.waitFor(() => {
      expect(spies.updateBook).toHaveBeenLastCalledWith("book-sample-1", {
        title: "Untitled Book",
        author: "Unknown Author",
        category: "General",
      });
    });
    expect(await screen.findByRole("article", { name: "Untitled Book" })).toBeInTheDocument();
  });

  it("replaces and removes Book covers from the edit dialog and keeps the dialog open on save failure", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: /Edit Book Details/i }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Book Details" });

    const file = new File([new Uint8Array([1, 2, 3])], "cover.png", { type: "image/png" });
    fireEvent.change(within(dialog).getByLabelText("Choose cover image"), {
      target: { files: [file] },
    });
    const preview = await within(dialog).findByTestId("book-details-cover-preview");
    expect(preview).toHaveAttribute("src", "data:image/png;base64,AQID");
    expect(preview).toHaveClass("object-cover");

    // Extremely small source images are contained instead of cropped.
    Object.defineProperty(preview, "naturalWidth", { configurable: true, value: 48 });
    Object.defineProperty(preview, "naturalHeight", { configurable: true, value: 64 });
    fireEvent.load(preview);
    expect(preview).toHaveClass("object-contain");

    fireEvent.click(within(dialog).getByRole("button", { name: /Save Changes/i }));
    await vi.waitFor(() => {
      expect(spies.updateBook).toHaveBeenCalledWith(
        "book-sample-1",
        expect.objectContaining({
          cover: { bytesBase64: "AQID", ext: "png" },
        }),
      );
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Book Details" })).not.toBeInTheDocument();
    });

    const saved = await repository.getBook("book-sample-1");
    expect(saved?.coverSha256).toMatch(/^[a-f0-9]{64}$/);
    const updatedCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const coverImage = within(updatedCard).getByRole("img", { name: /Lanterns at Dusk cover/i });
    expect(coverImage).toHaveClass("object-cover");
    expect(updatedCard.querySelector("button")?.style.backgroundColor).toBe(
      "var(--tq-palette-greens-forest-green)",
    );

    // Reopen and remove the saved cover.
    fireEvent.click(within(updatedCard).getByRole("button", { name: "Book options" }));
    const removeMenu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(removeMenu).getByRole("button", { name: /Edit Book Details/i }));
    const removeDialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    fireEvent.click(within(removeDialog).getByRole("button", { name: /Remove cover/i }));
    fireEvent.click(within(removeDialog).getByRole("button", { name: /Save Changes/i }));
    await vi.waitFor(() => {
      expect(spies.updateBook).toHaveBeenLastCalledWith("book-sample-1", {
        title: "Lanterns at Dusk",
        author: "Clara Vance",
        category: "Essays",
        cover: null,
      });
    });
    await vi.waitFor(async () => {
      expect((await repository.getBook("book-sample-1"))?.coverSha256).toBeNull();
    });

    // Save failure keeps the dialog and user edits visible with inline error feedback.
    spies.updateBook.mockRejectedValueOnce(new Error("Disk write failed"));
    const failureCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(failureCard).getByRole("button", { name: "Book options" }));
    const failureMenu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(failureMenu).getByRole("button", { name: /Edit Book Details/i }));
    const failureDialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    fireEvent.change(within(failureDialog).getByLabelText("Title"), {
      target: { value: "Keep My Edit" },
    });
    const failedCover = new File([new Uint8Array([4, 5, 6])], "retry.png", {
      type: "image/png",
    });
    fireEvent.change(within(failureDialog).getByLabelText("Choose cover image"), {
      target: { files: [failedCover] },
    });
    const failurePreview = await within(failureDialog).findByTestId("book-details-cover-preview");
    expect(failurePreview).toHaveAttribute("src", "data:image/png;base64,BAUG");
    fireEvent.click(within(failureDialog).getByRole("button", { name: /Save Changes/i }));
    expect(await within(failureDialog).findByRole("alert")).toHaveTextContent(
      /Unable to update Book details/i,
    );
    expect(within(failureDialog).getByLabelText("Title")).toHaveValue("Keep My Edit");
    expect(within(failureDialog).getByTestId("book-details-cover-preview")).toHaveAttribute(
      "src",
      "data:image/png;base64,BAUG",
    );
    expect(screen.getByRole("dialog", { name: "Edit Book Details" })).toBeInTheDocument();
  });

  it("cancels pending cover edits and rejects unsupported or oversized cover files", async () => {
    const { repository } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: /Edit Book Details/i }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Book Details" });

    const validFile = new File([new Uint8Array([7, 8, 9])], "cover.png", { type: "image/png" });
    fireEvent.change(within(dialog).getByLabelText("Choose cover image"), {
      target: { files: [validFile] },
    });
    expect(await within(dialog).findByTestId("book-details-cover-preview")).toHaveAttribute(
      "src",
      "data:image/png;base64,BwgJ",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: /^Cancel$/i }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Book Details" })).not.toBeInTheDocument();
    });
    expect((await repository.getBook("book-sample-1"))?.coverSha256).toBeNull();

    // Reopening mounts a fresh draft without the discarded cover.
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const reopenMenu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(reopenMenu).getByRole("button", { name: /Edit Book Details/i }));
    const reopenedDialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    expect(
      within(reopenedDialog).queryByTestId("book-details-cover-preview"),
    ).not.toBeInTheDocument();

    const unsupported = new File([new Uint8Array([1])], "cover.bmp", { type: "image/bmp" });
    fireEvent.change(within(reopenedDialog).getByLabelText("Choose cover image"), {
      target: { files: [unsupported] },
    });
    expect(await within(reopenedDialog).findByRole("alert")).toHaveTextContent(
      /Choose a JPEG, PNG, WebP, GIF, SVG, or AVIF image/i,
    );
    expect(
      within(reopenedDialog).queryByTestId("book-details-cover-preview"),
    ).not.toBeInTheDocument();

    const oversized = new File([new Uint8Array([1])], "huge.png", { type: "image/png" });
    Object.defineProperty(oversized, "size", {
      configurable: true,
      value: MAX_BOOK_COVER_BYTES + 1,
    });
    fireEvent.change(within(reopenedDialog).getByLabelText("Choose cover image"), {
      target: { files: [oversized] },
    });
    expect(await within(reopenedDialog).findByRole("alert")).toHaveTextContent(
      /Cover image must be 20 MB or smaller/i,
    );
    expect(
      within(reopenedDialog).queryByTestId("book-details-cover-preview"),
    ).not.toBeInTheDocument();
  });

  it("serializes a large-ish JPEG cover draft in Book Details and preserves metadata edits", async () => {
    const { repository, spies } = createFakeRepository();
    const book = await repository.getBook("book-sample-1");
    if (!book) {
      throw new Error("Expected fixture book-sample-1");
    }
    spies.updateBook.mockResolvedValueOnce({
      ...book,
      title: "Large Cover Title",
      coverSha256: "b".repeat(64),
      coverExt: "jpg",
    });
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: /Edit Book Details/i }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Book Details" });

    const bytes = new Uint8Array(3_500_000);
    bytes.set([0xff, 0xd8, 0xff, 0xe0]);
    for (let index = 4; index < bytes.length; index += 1) {
      bytes[index] = (index * 17 + 3) & 0xff;
    }
    const bytesBase64 = Buffer.from(bytes).toString("base64");
    const largeJpeg = new File([bytes], "holy-bible.jpg", { type: "image/jpeg" });
    fireEvent.change(within(dialog).getByLabelText("Choose cover image"), {
      target: { files: [largeJpeg] },
    });
    expect(await within(dialog).findByTestId("book-details-cover-preview")).toHaveAttribute(
      "src",
      `data:image/jpeg;base64,${bytesBase64}`,
    );
    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "Large Cover Title" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Save Changes/i }));
    await vi.waitFor(() => {
      expect(spies.updateBook).toHaveBeenCalledWith("book-sample-1", {
        title: "Large Cover Title",
        author: "Clara Vance",
        category: "Essays",
        cover: { bytesBase64, ext: "jpg" },
      });
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Book Details" })).not.toBeInTheDocument();
    });
  });

  it("keeps the book visible when switching to All Books while an unassign is pending", async () => {
    const { repository, spies } = createFakeRepository();
    const book = await repository.getBook("book-sample-1");
    if (!book) {
      throw new Error("Expected fixture book-sample-1");
    }
    let resolveUnassign: ((value: typeof book) => void) | undefined;
    spies.unassignBookFromCollection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUnassign = resolve;
        }),
    );
    const onOpenBook = vi.fn();
    const { rerender } = render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-alpha"
        onOpenBook={onOpenBook}
      />,
    );

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const { collectionMenu } = await openBookCollectionMenu(card);
    fireEvent.click(
      within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    await vi.waitFor(() => {
      expect(spies.unassignBookFromCollection).toHaveBeenCalledWith("book-sample-1", "col-alpha");
    });

    rerender(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );
    await vi.waitFor(() => {
      expect(spies.listBooks).toHaveBeenLastCalledWith({ sortBy: "recent" });
    });
    expect(await screen.findByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();

    await act(async () => {
      resolveUnassign?.({ ...book, collectionIds: [] });
    });
    expect(screen.getByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
  });

  it("uses supplied Collections without fetching a local Collections copy", async () => {
    const { repository, spies } = createFakeRepository();
    const collections = await repository.listCollections();
    spies.listCollections.mockClear();

    render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-beta"
        onOpenBook={vi.fn()}
        collections={collections}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Craft & Design" })).toBeInTheDocument();
    expect(spies.listCollections).not.toHaveBeenCalled();
  });

  it("deletes immediately from BookOptionsMenu with Delete Book wording, undo, and non-blocking errors", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const card = await screen.findByRole("article", { name: "Harbor Sketches" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    expect(within(menu).queryByRole("button", { name: /Remove Book/i })).not.toBeInTheDocument();
    const deleteMenuButton = within(menu).getByRole("button", { name: "Delete Book" });
    fireEvent.click(deleteMenuButton);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(spies.removeBooks).toHaveBeenCalledWith(["book-sample-2"]);
    });
    expect(spies.removeBook).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Harbor Sketches" })).not.toBeInTheDocument();
    });
    const undoBanner = await screen.findByRole("status");
    expect(undoBanner).toHaveTextContent("Deleted 1 book.");
    fireEvent.click(within(undoBanner).getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("article", { name: "Harbor Sketches" })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    // Failed batch delete -> closes menu and shows non-blocking error banner
    spies.removeBooks.mockRejectedValueOnce(new Error("Disk write failed"));
    const secondCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(secondCard).getByRole("button", { name: "Book options" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete Book" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Unable to delete book/i);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("opens Book options at the pointer on right-click, clears prior selection for an unselected book, and targets just that book", async () => {
    const { repository } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    const harborCard = screen.getByRole("article", { name: "Harbor Sketches" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "2 selected",
    );

    const contextEvent = createEvent.contextMenu(harborCard, { clientX: 140, clientY: 90 });
    fireEvent(harborCard, contextEvent);
    expect(contextEvent.defaultPrevented).toBe(true);

    const menu = await screen.findByRole("dialog", { name: "Book options" });
    expect(menu).toHaveStyle({ left: "140px", top: "90px" });
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
    expect(within(menu).getByRole("button", { name: "Open in Reading Room" })).not.toBeDisabled();
    expect(within(menu).getByRole("button", { name: "Edit Book Details" })).not.toBeDisabled();
    expect(within(menu).getByRole("button", { name: "Delete Book" })).toBeInTheDocument();
    expect(within(menu).queryByRole("button", { name: "Delete Books" })).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("button", { name: "Open in Reading Room" }));
    expect(onOpenBook).toHaveBeenCalledWith("book-sample-2");
    expect(screen.queryByRole("dialog", { name: "Book options" })).not.toBeInTheDocument();
  });

  it("opens Edit Book Details from the right-click menu for a single book", async () => {
    const { repository } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Harbor Sketches" });
    fireEvent.contextMenu(card, { clientX: 40, clientY: 50 });
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: "Edit Book Details" }));

    const dialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Harbor Sketches");
    expect(screen.queryByRole("dialog", { name: "Book options" })).not.toBeInTheDocument();
  });

  it("right-clicks a selected multi-selection, disables single-book actions, and deletes all selected books immediately with undo", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const contextEvent = createEvent.contextMenu(lanternsCard, { clientX: 52, clientY: 64 });
    fireEvent(lanternsCard, contextEvent);
    expect(contextEvent.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    expect(menu).toHaveStyle({ left: "52px", top: "64px" });
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "2 selected",
    );

    const openButton = within(menu).getByRole("button", { name: "Open in Reading Room" });
    const editButton = within(menu).getByRole("button", { name: "Edit Book Details" });
    expect(openButton).toBeDisabled();
    expect(editButton).toBeDisabled();
    fireEvent.click(openButton);
    fireEvent.click(editButton);
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Edit Book Details" })).not.toBeInTheDocument();
    expect(within(menu).queryByRole("button", { name: "Delete Book" })).not.toBeInTheDocument();
    const deleteBooksButton = within(menu).getByRole("button", { name: "Delete Books" });
    expect(deleteBooksButton).not.toBeDisabled();
    fireEvent.click(deleteBooksButton);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(spies.removeBooks).toHaveBeenCalledWith(["book-sample-1", "book-sample-4"]);
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Lanterns at Dusk" })).not.toBeInTheDocument();
      expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
    });
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent("Deleted 2 books.");

    fireEvent.keyDown(document, { key: "z", metaKey: true });
    await vi.waitFor(() => {
      expect(spies.undoLastBookRemoval).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
    expect(await screen.findByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
  });

  it("uses tri-state Collection membership in the right-click multi-selection menu, keeps it open, and recovers from errors", async () => {
    const { repository, spies } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    const harborCard = screen.getByRole("article", { name: "Harbor Sketches" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });
    fireEvent.click(within(harborCard).getByRole("button", { name: /Harbor Sketches by / }), {
      metaKey: true,
    });

    fireEvent.contextMenu(lanternsCard, { clientX: 40, clientY: 50 });
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: "Add to Collection" }));
    const collectionMenu = await screen.findByRole("dialog", { name: "Add to Collection" });

    const mixedFieldNotes = within(collectionMenu).getByRole("checkbox", {
      name: "Add missing selected books to Field Notes",
    });
    expect(mixedFieldNotes).toHaveAttribute("aria-checked", "mixed");
    const mixedCraft = within(collectionMenu).getByRole("checkbox", {
      name: "Add missing selected books to Craft & Design",
    });
    expect(mixedCraft).toHaveAttribute("aria-checked", "mixed");

    fireEvent.click(mixedFieldNotes);
    await vi.waitFor(() => {
      expect(spies.assignBooksToCollection).toHaveBeenCalledWith(["book-sample-2"], "col-alpha");
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("checkbox", {
          name: "Remove all selected books from Field Notes",
        }),
      ).toHaveAttribute("aria-checked", "true");
    });
    expect(menu).toBeInTheDocument();

    spies.unassignBooksFromCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.click(
      within(collectionMenu).getByRole("checkbox", {
        name: "Remove all selected books from Field Notes",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Unable to remove book from Collection/i,
    );
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("checkbox", {
          name: "Remove all selected books from Field Notes",
        }),
      ).toHaveAttribute("aria-disabled", "false");
    });
    expect(menu).toBeInTheDocument();
    expect(collectionMenu).toBeInTheDocument();
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "3 selected",
    );

    fireEvent.click(
      within(collectionMenu).getByRole("checkbox", {
        name: "Remove all selected books from Field Notes",
      }),
    );
    await vi.waitFor(() => {
      expect(spies.unassignBooksFromCollection).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("checkbox", {
          name: "Add all selected books to Field Notes",
        }),
      ).toHaveAttribute("aria-checked", "false");
    });
    expect(menu).toBeInTheDocument();
  });

  it("opens Book options on right-click for a list row and keeps single-book Add to Collection open and retryable on failure", async () => {
    const { repository, spies } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(screen.getByRole("radio", { name: "Editorial list view" }));
    const row = await screen.findByRole("listitem", { name: "Lanterns at Dusk" });
    const contextEvent = createEvent.contextMenu(row, { clientX: 33, clientY: 77 });
    fireEvent(row, contextEvent);
    expect(contextEvent.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    expect(menu).toHaveStyle({ left: "33px", top: "77px" });
    expect(within(menu).getByRole("button", { name: "Delete Book" })).toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("button", { name: "Add to Collection" }));
    const collectionMenu = await screen.findByRole("dialog", { name: "Add to Collection" });
    const removeFieldNotes = within(collectionMenu).getByRole("button", {
      name: "Remove from Field Notes",
    });
    spies.unassignBookFromCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.click(removeFieldNotes);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Unable to remove book from Collection/i,
    );
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
      ).toHaveAttribute("aria-disabled", "false");
    });
    expect(menu).toBeInTheDocument();
    expect(collectionMenu).toBeInTheDocument();

    fireEvent.click(
      within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    await vi.waitFor(() => {
      expect(spies.unassignBookFromCollection).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Add to Field Notes" }),
      ).toBeInTheDocument();
    });
    expect(menu).toBeInTheDocument();
  });

  it("renders direct books first and immediate child Collection sections in creation order with counts and all direct-book previews", async () => {
    const collections: Collection[] = [
      testCollection("col-philosophy", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection(
        "col-phenomenology",
        "Phenomenology",
        "col-philosophy",
        "2026-11-03T10:00:00.000Z",
      ),
      testCollection("col-aesthetics", "Aesthetics", "col-philosophy", "2026-11-02T10:00:00.000Z"),
      testCollection("col-criticism", "Criticism", "col-philosophy", "2026-11-04T10:00:00.000Z"),
      testCollection(
        "col-spatiality",
        "Spatiality",
        "col-phenomenology",
        "2026-11-05T10:00:00.000Z",
      ),
      testCollection("col-poetry", "Poetry", null, "2026-11-06T10:00:00.000Z"),
    ];
    const books: Book[] = [
      makeTestBook("book-direct-1", "Direct Essays", ["col-philosophy"], {
        lastOpenedAt: "2026-12-05T10:00:00.000Z",
      }),
      makeTestBook("book-direct-2", "Direct Letters", ["col-philosophy"], {
        lastOpenedAt: "2026-12-06T10:00:00.000Z",
      }),
      makeTestBook("book-phen-1", "Middle Ground", ["col-phenomenology"], {
        lastOpenedAt: "2026-12-01T10:00:00.000Z",
      }),
      makeTestBook("book-phen-2", "Zeno's Paradox", ["col-phenomenology"], {
        lastOpenedAt: "2026-12-03T10:00:00.000Z",
      }),
      makeTestBook("book-phen-3", "Aesthetics of Space", ["col-phenomenology"], {
        lastOpenedAt: "2026-12-02T10:00:00.000Z",
      }),
      makeTestBook("book-aes-1", "Aesthetic Theory", ["col-aesthetics"], {
        lastOpenedAt: "2026-12-04T10:00:00.000Z",
      }),
      makeTestBook("book-grand-1", "Grandchild Only", ["col-spatiality"], {
        lastOpenedAt: "2026-12-07T10:00:00.000Z",
      }),
      makeTestBook("book-poetry-1", "Unrelated Poetry", ["col-poetry"], {
        lastOpenedAt: "2026-12-08T10:00:00.000Z",
      }),
    ];
    const { repository } = createFakeRepository({ collections, books });
    const onOpenBook = vi.fn();
    const onSelectCollection = vi.fn();

    render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-philosophy"
        onOpenBook={onOpenBook}
        onSelectCollection={onSelectCollection}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Continue Reading" })).not.toBeInTheDocument();
    expect(screen.queryByText("No books in this Collection yet.")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Sort books/i)).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Library view mode" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Import EPUB/i })).toBeInTheDocument();

    const directGrid = (
      await screen.findAllByRole("region", { name: "Book covers" })
    )[0] as HTMLElement;
    expect(
      within(directGrid)
        .getAllByRole("article")
        .map((article) => article.getAttribute("aria-label")),
    ).toEqual(["Direct Letters", "Direct Essays"]);

    const aestheticsHeading = screen.getByRole("heading", { name: /^Aesthetics\s+1 book$/ });
    const phenomenologyHeading = screen.getByRole("heading", {
      name: /^Phenomenology\s+3 books$/,
    });
    const criticismHeading = screen.getByRole("heading", { name: /^Criticism\s+0 books$/ });
    expect(aestheticsHeading).toHaveTextContent("Aesthetics 1 book");
    expect(phenomenologyHeading).toHaveTextContent("Phenomenology 3 books");
    expect(criticismHeading).toHaveTextContent("Criticism 0 books");
    expect(
      directGrid.compareDocumentPosition(aestheticsHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      aestheticsHeading.compareDocumentPosition(phenomenologyHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      phenomenologyHeading.compareDocumentPosition(criticismHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const criticismSection = screen.getByRole("region", { name: /^Criticism/ });
    expect(
      within(criticismSection).getByText("No books added directly to this Collection yet."),
    ).toBeInTheDocument();
    expect(screen.getAllByText("No books added directly to this Collection yet.")).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: /^Spatiality/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Grandchild Only")).not.toBeInTheDocument();
    expect(screen.queryByText("Unrelated Poetry")).not.toBeInTheDocument();

    const phenomenologySection = screen.getByRole("region", { name: /^Phenomenology/ });
    const previewGrid = within(phenomenologySection).getByRole("region", { name: "Book covers" });
    expect(
      within(previewGrid)
        .getAllByRole("article")
        .map((article) => article.getAttribute("aria-label")),
    ).toEqual(["Zeno's Paradox", "Aesthetics of Space", "Middle Ground"]);

    const aestheticsSection = screen.getByRole("region", { name: /^Aesthetics/ });
    expect(
      within(within(aestheticsSection).getByRole("region", { name: "Book covers" })).getByRole(
        "article",
        { name: "Aesthetic Theory" },
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(phenomenologyHeading).getByRole("button", { name: "Phenomenology" }));
    expect(onSelectCollection).toHaveBeenCalledWith("col-phenomenology");

    fireEvent.click(within(previewGrid).getByRole("button", { name: /^Zeno's Paradox by / }));
    expect(onOpenBook).toHaveBeenCalledWith("book-phen-2");

    fireEvent.change(screen.getByLabelText(/Sort books/i), { target: { value: "title" } });
    await vi.waitFor(() => {
      const sortedDirect = screen.getAllByRole("region", { name: "Book covers" })[0];
      expect(
        within(sortedDirect as HTMLElement)
          .getAllByRole("article")
          .map((article) => article.getAttribute("aria-label")),
      ).toEqual(["Direct Essays", "Direct Letters"]);
      const sortedSection = screen.getByRole("region", { name: /^Phenomenology/ });
      expect(
        within(within(sortedSection).getByRole("region", { name: "Book covers" }))
          .getAllByRole("article")
          .map((article) => article.getAttribute("aria-label")),
      ).toEqual(["Aesthetics of Space", "Middle Ground", "Zeno's Paradox"]);
    });

    fireEvent.click(screen.getByRole("radio", { name: "Editorial list view" }));
    const listSection = screen.getByRole("region", { name: /^Phenomenology/ });
    const previewList = within(listSection).getByRole("list", { name: "Editorial list" });
    expect(
      within(previewList)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["Aesthetics of Space", "Middle Ground", "Zeno's Paradox"]);
    const directList = within(
      screen.getAllByRole("region", { name: "Book list" })[0] as HTMLElement,
    ).getByRole("list", { name: "Editorial list" });
    expect(
      within(directList)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["Direct Essays", "Direct Letters"]);
  });

  it("suppresses the parent Collection empty banner when a child Collection has books and preserves child sections", async () => {
    const collections: Collection[] = [
      testCollection("col-parent", "Parent Shelf", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-filled", "Filled Child", "col-parent", "2026-11-02T10:00:00.000Z"),
      testCollection("col-child-empty", "Empty Child", "col-parent", "2026-11-03T10:00:00.000Z"),
    ];
    const books: Book[] = [
      makeTestBook("book-filled", "Child Book", ["col-filled"], {
        lastOpenedAt: "2026-12-01T10:00:00.000Z",
      }),
    ];
    const { repository } = createFakeRepository({ collections, books });
    render(
      <LibraryView repository={repository} activeCollectionId="col-parent" onOpenBook={vi.fn()} />,
    );

    expect(await screen.findByRole("heading", { name: "Parent Shelf" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Continue Reading" })).not.toBeInTheDocument();

    const filledSection = await screen.findByRole("region", { name: /^Filled Child/ });
    expect(within(filledSection).getByText("Child Book")).toBeInTheDocument();
    expect(
      within(filledSection).queryByText("No books added directly to this Collection yet."),
    ).not.toBeInTheDocument();

    const emptySection = screen.getByRole("region", { name: /^Empty Child/ });
    expect(
      within(emptySection).getByText("No books added directly to this Collection yet."),
    ).toBeInTheDocument();
    const directEmptyMessages = screen.getAllByText(
      "No books added directly to this Collection yet.",
    );
    expect(directEmptyMessages).toHaveLength(1);
    expect(directEmptyMessages[0]).toBe(
      within(emptySection).getByText("No books added directly to this Collection yet."),
    );
    expect(screen.queryByText("No books in this Collection yet.")).not.toBeInTheDocument();
  });

  it("shows the parent Collection empty banner when all child Collections are empty", async () => {
    const collections: Collection[] = [
      testCollection("col-parent", "Parent Shelf", null, "2026-11-01T10:00:00.000Z"),
      testCollection(
        "col-empty-child",
        "Only Empty Child",
        "col-parent",
        "2026-11-02T10:00:00.000Z",
      ),
    ];
    const { repository } = createFakeRepository({ collections, books: [] });
    render(
      <LibraryView repository={repository} activeCollectionId="col-parent" onOpenBook={vi.fn()} />,
    );

    expect(await screen.findByRole("heading", { name: "Parent Shelf" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Continue Reading" })).not.toBeInTheDocument();
    const emptyChildSection = await screen.findByRole("region", { name: /^Only Empty Child/ });
    expect(
      within(emptyChildSection).getByText("No books added directly to this Collection yet."),
    ).toBeInTheDocument();
    const directEmptyMessages = screen.getAllByText(
      "No books added directly to this Collection yet.",
    );
    expect(directEmptyMessages).toHaveLength(2);
    expect(
      directEmptyMessages[0]?.compareDocumentPosition(emptyChildSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(emptyChildSection.contains(directEmptyMessages[0] ?? null)).toBe(false);
    expect(screen.queryByText("No books in this Collection yet.")).not.toBeInTheDocument();
  });

  it("renders the truly empty Collection copy for a Collection with no direct books or child Collections", async () => {
    const collections: Collection[] = [
      testCollection("col-empty", "Empty Shelf", null, "2026-11-04T10:00:00.000Z"),
    ];
    const { repository } = createFakeRepository({ collections, books: [] });
    render(
      <LibraryView repository={repository} activeCollectionId="col-empty" onOpenBook={vi.fn()} />,
    );

    expect(await screen.findByRole("heading", { name: "Empty Shelf" })).toBeInTheDocument();
    expect(await screen.findByText("No books in this Collection yet.")).toBeInTheDocument();
    expect(
      screen.queryByText("No books added directly to this Collection yet."),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Continue Reading" })).not.toBeInTheDocument();
  });

  it("renders a semantic breadcrumb only for nested Collections with ancestor navigation and current page marker", async () => {
    const collections: Collection[] = [
      testCollection("col-philosophy", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection(
        "col-phenomenology",
        "Phenomenology",
        "col-philosophy",
        "2026-11-02T10:00:00.000Z",
      ),
      testCollection(
        "col-spatiality",
        "Spatiality",
        "col-phenomenology",
        "2026-11-03T10:00:00.000Z",
      ),
    ];
    const { repository } = createFakeRepository({ collections, books: [] });
    const onSelectCollection = vi.fn();
    const { rerender } = render(
      <LibraryView
        repository={repository}
        activeCollectionId={null}
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );

    expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-philosophy"
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-phenomenology"
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    const philosophyHeading = await screen.findByRole("heading", { name: "Phenomenology" });
    const nestedBreadcrumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(
      nestedBreadcrumb.compareDocumentPosition(philosophyHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const orderedList = within(nestedBreadcrumb).getByRole("list");
    expect(orderedList.tagName).toBe("OL");
    expect(
      within(orderedList)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Philosophy", "Phenomenology"]);
    expect(within(nestedBreadcrumb).queryByText("All Books")).not.toBeInTheDocument();
    const ancestorButton = within(nestedBreadcrumb).getByRole("button", { name: "Philosophy" });
    expect(ancestorButton.tagName).toBe("BUTTON");
    expect(ancestorButton).toHaveAttribute("type", "button");
    expect(ancestorButton).toHaveClass("focus-visible:outline-2", "focus-visible:outline-primary");
    ancestorButton.focus();
    expect(ancestorButton).toHaveFocus();
    const currentSegment = within(nestedBreadcrumb).getByText("Phenomenology");
    expect(currentSegment).toHaveAttribute("aria-current", "page");
    expect(currentSegment.closest("button")).toBeNull();
    fireEvent.click(ancestorButton);
    expect(onSelectCollection).toHaveBeenCalledWith("col-philosophy");

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-spatiality"
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Spatiality" })).toBeInTheDocument();
    const deepBreadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(deepBreadcrumb)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Philosophy", "Phenomenology", "Spatiality"]);
    expect(
      within(deepBreadcrumb)
        .getAllByRole("button")
        .map((button) => button.textContent?.trim()),
    ).toEqual(["Philosophy", "Phenomenology"]);
    expect(within(deepBreadcrumb).getByText("Spatiality")).toHaveAttribute("aria-current", "page");
    fireEvent.click(within(deepBreadcrumb).getByRole("button", { name: "Phenomenology" }));
    expect(onSelectCollection).toHaveBeenCalledWith("col-phenomenology");
  });

  it("keeps the All Books empty-state copy unchanged", async () => {
    const { repository } = createFakeRepository({ books: [] });

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
    expect(await screen.findByText("No books in this collection yet.")).toBeInTheDocument();
    expect(screen.queryByText("No books in this Collection yet.")).not.toBeInTheDocument();
  });

  it("resolves breadcrumbs cycle-safely through effective Collection parents", async () => {
    const collections: Collection[] = [
      testCollection("col-a", "Cycle A", "col-b", "2026-11-01T10:00:00.000Z"),
      testCollection("col-b", "Cycle B", "col-a", "2026-11-02T10:00:00.000Z"),
      testCollection("col-orphan", "Orphan", "missing-parent", "2026-11-03T10:00:00.000Z"),
    ];
    const { repository } = createFakeRepository({ books: [] });
    const { rerender } = render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-b"
        onOpenBook={vi.fn()}
        collections={collections}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Cycle B" })).toBeInTheDocument();
    const breadcrumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(breadcrumb)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Cycle A", "Cycle B"]);
    expect(within(breadcrumb).getByRole("button", { name: "Cycle A" })).toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-a"
        onOpenBook={vi.fn()}
        collections={collections}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Cycle A" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-orphan"
        onOpenBook={vi.fn()}
        collections={collections}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Orphan" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
  });

  it("toggles book selection with Cmd/Ctrl click without opening and opens on normal click", async () => {
    const { repository } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const bookButton = within(card).getByRole("button", {
      name: /Lanterns at Dusk by Clara Vance/,
    });

    fireEvent.click(bookButton, { metaKey: true });
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(bookButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "1 selected",
    );

    fireEvent.click(bookButton, { ctrlKey: true });
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(bookButton).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();

    fireEvent.click(bookButton, { ctrlKey: true });
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "1 selected",
    );
    fireEvent.click(bookButton);
    expect(onOpenBook).toHaveBeenCalledWith("book-sample-1");
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
  });

  it("shows a visible selected state on grid cards, list rows, and child Collection previews without Shift-click range selection", async () => {
    const collections: Collection[] = [
      testCollection("col-parent", "Parent Collection", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-child", "Child Collection", "col-parent", "2026-11-02T10:00:00.000Z"),
    ];
    const books: Book[] = [
      makeTestBook("book-parent", "Parent Book", ["col-parent"]),
      makeTestBook("book-child-1", "Child Book One", ["col-child"]),
      makeTestBook("book-child-2", "Child Book Two", ["col-child"]),
    ];
    const { repository } = createFakeRepository({ collections, books });
    const onOpenBook = vi.fn();

    render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-parent"
        onOpenBook={onOpenBook}
      />,
    );

    const childSection = await screen.findByRole("region", { name: /^Child Collection/ });
    const firstCard = within(childSection).getByRole("article", { name: "Child Book One" });
    const secondCard = within(childSection).getByRole("article", { name: "Child Book Two" });
    const firstButton = within(firstCard).getByRole("button", { name: /Child Book One by / });
    const secondButton = within(secondCard).getByRole("button", { name: /Child Book Two by / });

    fireEvent.click(firstButton, { metaKey: true });
    expect(firstButton).toHaveAttribute("aria-pressed", "true");
    expect(within(firstCard).getByRole("img", { name: "Selected" })).toBeInTheDocument();
    expect(secondButton).toHaveAttribute("aria-pressed", "false");
    expect(within(secondCard).queryByRole("img", { name: "Selected" })).not.toBeInTheDocument();

    fireEvent.click(secondButton, { shiftKey: true });
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "1 selected",
    );
    expect(secondButton).toHaveAttribute("aria-pressed", "false");
    expect(within(secondCard).queryByRole("img", { name: "Selected" })).not.toBeInTheDocument();

    fireEvent.click(firstButton, { metaKey: true });
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
    expect(firstButton).toHaveAttribute("aria-pressed", "false");
    expect(within(firstCard).queryByRole("img", { name: "Selected" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Editorial list view" }));
    const listSection = screen.getByRole("region", { name: /^Child Collection/ });
    const previewList = within(listSection).getByRole("list", { name: "Editorial list" });
    const firstRow = within(previewList).getByRole("listitem", { name: "Child Book One" });
    const secondRow = within(previewList).getByRole("listitem", { name: "Child Book Two" });
    const firstRowButton = within(firstRow).getByRole("button", { name: /Child Book One/ });
    const secondRowButton = within(secondRow).getByRole("button", { name: /Child Book Two/ });

    fireEvent.click(firstRowButton, { ctrlKey: true });
    expect(firstRowButton).toHaveAttribute("aria-pressed", "true");
    expect(within(firstRow).getByRole("img", { name: "Selected" })).toBeInTheDocument();
    expect(secondRowButton).toHaveAttribute("aria-pressed", "false");
    expect(within(secondRow).queryByRole("img", { name: "Selected" })).not.toBeInTheDocument();

    fireEvent.click(secondRowButton, { shiftKey: true });
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "1 selected",
    );
    expect(secondRowButton).toHaveAttribute("aria-pressed", "false");
    expect(within(secondRow).queryByRole("img", { name: "Selected" })).not.toBeInTheDocument();
  });

  it("confirms single-book deletion from Backspace, restores focus on Escape, and undoes the removal", async () => {
    const { repository, spies } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const bookButton = within(card).getByRole("button", {
      name: /Lanterns at Dusk by Clara Vance/,
    });
    fireEvent.click(bookButton, { metaKey: true });
    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    const deleteBooksButton = within(bar).getByRole("button", {
      name: "Delete Book for 1 selected book",
    });
    expect(deleteBooksButton).toHaveTextContent("Delete Book");

    bookButton.focus();
    fireEvent.keyDown(document, { key: "Backspace" });
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete “Lanterns at Dusk”?",
    });
    expect(dialog).toHaveTextContent(
      "This deletes the book and its annotations from your Library. You can re-import the EPUB file later.",
    );
    const cancelButton = within(dialog).getByRole("button", { name: "Cancel" });
    expect(cancelButton).toHaveFocus();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    await vi.waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(bookButton).toHaveFocus();
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "1 selected",
    );
    expect(spies.removeBooks).not.toHaveBeenCalled();

    deleteBooksButton.focus();
    fireEvent.click(deleteBooksButton);
    const confirmDialog = await screen.findByRole("alertdialog", {
      name: "Delete “Lanterns at Dusk”?",
    });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

    await vi.waitFor(() => {
      expect(spies.removeBooks).toHaveBeenCalledWith(["book-sample-1"]);
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Lanterns at Dusk" })).not.toBeInTheDocument();
    });
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
    const undoBanner = await screen.findByRole("status");
    expect(undoBanner).toHaveTextContent("Deleted 1 book.");
    const undoButton = within(undoBanner).getByRole("button", { name: "Undo" });
    expect(undoButton).toBeEnabled();

    fireEvent.click(undoButton);
    await vi.waitFor(() => {
      expect(spies.undoLastBookRemoval).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("confirms multi-book deletion with count, guards keyboard shortcuts, and undoes via Cmd/Ctrl+Z", async () => {
    const { repository, spies } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    fireEvent.click(within(bar).getByRole("button", { name: /Add to Collection/i }));
    const collectionMenu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    fireEvent.keyDown(document, { key: "Delete" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    fireEvent.click(
      within(collectionMenu).getByRole("button", { name: "Close Add to Collection menu" }),
    );
    await vi.waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Add to Collection for 2 selected books" }),
      ).not.toBeInTheDocument();
    });

    const input = document.createElement("input");
    document.body.appendChild(input);
    try {
      input.focus();
      fireEvent.keyDown(input, { key: "Delete" });
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(spies.removeBooks).not.toHaveBeenCalled();
    } finally {
      input.remove();
    }

    fireEvent.keyDown(document, { key: "Delete" });
    const dialog = await screen.findByRole("alertdialog", { name: "Delete 2 books?" });
    expect(dialog).toHaveTextContent(
      "This deletes 2 books and their annotations from your Library. You can re-import the EPUB files later.",
    );
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await vi.waitFor(() => {
      expect(spies.removeBooks).toHaveBeenCalledWith(["book-sample-1", "book-sample-4"]);
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Lanterns at Dusk" })).not.toBeInTheDocument();
      expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
    });
    const undoBanner = await screen.findByRole("status");
    expect(undoBanner).toHaveTextContent("Deleted 2 books.");

    const undoInput = document.createElement("input");
    document.body.appendChild(undoInput);
    try {
      undoInput.focus();
      fireEvent.keyDown(undoInput, { key: "z", metaKey: true });
      expect(spies.undoLastBookRemoval).not.toHaveBeenCalled();
    } finally {
      undoInput.remove();
    }

    fireEvent.keyDown(document, { key: "z", ctrlKey: true });
    await vi.waitFor(() => {
      expect(spies.undoLastBookRemoval).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
    expect(await screen.findByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
  });

  it("disables confirmation actions and dismissal while a batch delete is in flight", async () => {
    const { repository, spies } = createFakeRepository();
    let resolveRemove: (() => void) | undefined;
    spies.removeBooks.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveRemove = resolve;
        }),
    );
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(card).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    fireEvent.click(within(bar).getByRole("button", { name: /Delete Book for/ }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete “Lanterns at Dusk”?",
    });
    const cancelButton = within(dialog).getByRole("button", { name: "Cancel" });
    const confirmButton = within(dialog).getByRole("button", { name: "Delete" });
    fireEvent.click(confirmButton);

    await vi.waitFor(() => {
      expect(spies.removeBooks).toHaveBeenCalledTimes(1);
    });
    expect(cancelButton).toBeDisabled();
    expect(confirmButton).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    {
      const backdrop = dialog.parentElement;
      if (!backdrop) {
        throw new Error("Expected modal backdrop");
      }
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);
    }
    expect(screen.getByRole("alertdialog")).toBe(dialog);
    fireEvent.click(cancelButton);
    expect(screen.getByRole("alertdialog")).toBe(dialog);

    await act(async () => {
      resolveRemove?.();
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Deleted 1 book.");
    expect(spies.removeBooks).toHaveBeenCalledTimes(1);
  });

  it("keeps selection retryable after a failed batch delete and keeps undo available after a failed undo", async () => {
    const { repository, spies } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const getBar = () => screen.getByRole("toolbar", { name: "Book selection actions" });
    spies.removeBooks.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.click(within(getBar()).getByRole("button", { name: /Delete Books for/ }));
    let dialog = await screen.findByRole("alertdialog", { name: "Delete 2 books?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to delete selected books/i);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(getBar()).toHaveTextContent("2 selected");
    expect(screen.getByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    fireEvent.click(within(getBar()).getByRole("button", { name: /Delete Books for/ }));
    dialog = await screen.findByRole("alertdialog", { name: "Delete 2 books?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Lanterns at Dusk" })).not.toBeInTheDocument();
      expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    let undoBanner = await screen.findByRole("status");
    expect(undoBanner).toHaveTextContent("Deleted 2 books.");

    spies.undoLastBookRemoval.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.click(within(undoBanner).getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to undo book removal/i);
    expect(screen.getByRole("status")).toHaveTextContent("Deleted 2 books.");
    expect(screen.queryByRole("article", { name: "Lanterns at Dusk" })).not.toBeInTheDocument();
    undoBanner = screen.getByRole("status");
    const retryUndo = within(undoBanner).getByRole("button", { name: "Undo" });
    expect(retryUndo).toBeEnabled();

    fireEvent.click(retryUndo);
    await vi.waitFor(() => {
      expect(spies.undoLastBookRemoval).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
    expect(await screen.findByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
  });

  it("supersedes the previous undo banner when another batch is deleted", async () => {
    const { repository, spies } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const paperCard = await screen.findByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Book selection actions" })).getByRole("button", {
        name: /Delete Book for/,
      }),
    );
    let dialog = await screen.findByRole("alertdialog", { name: "Delete “Paper and Ink”?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Deleted 1 book.");

    const lanternsCard = screen.getByRole("article", { name: "Lanterns at Dusk" });
    const harborCard = screen.getByRole("article", { name: "Harbor Sketches" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(harborCard).getByRole("button", { name: /Harbor Sketches by / }), {
      metaKey: true,
    });
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Book selection actions" })).getByRole("button", {
        name: /Delete Books for/,
      }),
    );
    dialog = await screen.findByRole("alertdialog", { name: "Delete 2 books?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Lanterns at Dusk" })).not.toBeInTheDocument();
      expect(screen.queryByRole("article", { name: "Harbor Sketches" })).not.toBeInTheDocument();
    });
    const undoBanner = await screen.findByRole("status");
    expect(undoBanner).toHaveTextContent("Deleted 2 books.");
    fireEvent.click(within(undoBanner).getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => {
      expect(spies.undoLastBookRemoval).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
    expect(await screen.findByRole("article", { name: "Harbor Sketches" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
  });

  it("keeps delete and undo success feedback when the refresh callback rejects", async () => {
    const { repository } = createFakeRepository();
    const onLibraryMutated = vi
      .fn()
      .mockRejectedValueOnce(new Error("Refresh failed"))
      .mockRejectedValueOnce(new Error("Refresh failed"));
    render(
      <LibraryView
        repository={repository}
        activeCollectionId={null}
        onOpenBook={vi.fn()}
        onLibraryMutated={onLibraryMutated}
      />,
    );

    const card = await screen.findByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(card).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Book selection actions" })).getByRole("button", {
        name: /Delete Book for/,
      }),
    );
    const dialog = await screen.findByRole("alertdialog", { name: "Delete “Paper and Ink”?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const undoBanner = await screen.findByRole("status");
    expect(undoBanner).toHaveTextContent("Deleted 1 book.");
    expect(onLibraryMutated).toHaveBeenCalledTimes(1);

    fireEvent.click(within(undoBanner).getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(onLibraryMutated).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
  });

  it("clears a stale undo banner when an import restores a removed book", async () => {
    const { repository, spies } = createFakeRepository();
    const restoredBook = await repository.getBook("book-sample-4");
    if (!restoredBook) {
      throw new Error("Expected fixture book");
    }
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(card).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Book selection actions" })).getByRole("button", {
        name: /Delete Book for/,
      }),
    );
    const dialog = await screen.findByRole("alertdialog", { name: "Delete “Paper and Ink”?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
    });
    const undoBanner = await screen.findByRole("status");
    expect(undoBanner).toHaveTextContent("Deleted 1 book.");

    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "restored",
          book: restoredBook,
          filePath: "/tmp/paper-and-ink.epub",
          message: 'Restored "Paper and Ink" to your Library.',
        },
      ],
      message: "Processed 1 file.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    });
    const statusBanner = screen.getByRole("status");
    expect(statusBanner).toHaveTextContent("Restored");
    expect(within(statusBanner).queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    expect(spies.undoLastBookRemoval).not.toHaveBeenCalled();
  });

  it("clears a stale undo banner without error when undo finds nothing to restore", async () => {
    const { repository, spies } = createFakeRepository();
    spies.undoLastBookRemoval.mockResolvedValueOnce([]);
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(card).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Book selection actions" })).getByRole("button", {
        name: /Delete Book for/,
      }),
    );
    const dialog = await screen.findByRole("alertdialog", { name: "Delete “Paper and Ink”?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const undoBanner = await screen.findByRole("status");
    expect(undoBanner).toHaveTextContent("Deleted 1 book.");

    fireEvent.click(within(undoBanner).getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
    expect(spies.undoLastBookRemoval).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
  });

  it("keeps single Delete Book success when the refresh callback rejects", async () => {
    const { repository } = createFakeRepository();
    const onLibraryMutated = vi.fn().mockRejectedValueOnce(new Error("Refresh failed"));
    render(
      <LibraryView
        repository={repository}
        activeCollectionId={null}
        onOpenBook={vi.fn()}
        onLibraryMutated={onLibraryMutated}
      />,
    );

    const card = await screen.findByRole("article", { name: "Harbor Sketches" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete Book" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Harbor Sketches" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent("Deleted 1 book.");
    expect(onLibraryMutated).toHaveBeenCalledTimes(1);
  });

  it("shows the selection bar above the Library content only while books are selected and clears it via Clear", async () => {
    const { repository } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const firstCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const secondCard = screen.getByRole("article", { name: "Harbor Sketches" });
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(firstCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(secondCard).getByRole("button", { name: /Harbor Sketches by / }), {
      metaKey: true,
    });

    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    expect(bar).toHaveTextContent("2 selected");
    const addButton = within(bar).getByRole("button", { name: /Add to Collection/i });
    expect(addButton).toHaveTextContent("Add to Collection");
    expect(addButton).toHaveAttribute("type", "button");
    expect(addButton).toHaveAttribute("aria-haspopup", "dialog");
    expect(addButton).toHaveAttribute("aria-expanded", "false");
    expect(addButton).toHaveAccessibleName(/2 selected books/i);
    addButton.focus();
    expect(addButton).toHaveFocus();
    const clearButton = within(bar).getByRole("button", { name: /Clear/i });
    expect(clearButton).toHaveTextContent("Clear");
    expect(clearButton).toHaveAttribute("type", "button");
    expect(clearButton).toHaveAccessibleName(/2 selected books/i);
    clearButton.focus();
    expect(clearButton).toHaveFocus();

    const grid = screen.getByRole("region", { name: "Book covers" });
    expect(bar.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(clearButton);
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
    expect(within(firstCard).getByRole("button", { name: /Lanterns at Dusk by / })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(within(secondCard).getByRole("button", { name: /Harbor Sketches by / })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(onOpenBook).not.toHaveBeenCalled();
  });

  it("clears book selection on Escape, empty-space click, Collection change, view change, and opening a book", async () => {
    const { repository } = createFakeRepository();
    const onOpenBook = vi.fn();
    const { rerender } = render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const getSelectionBar = () => screen.queryByRole("toolbar", { name: "Book selection actions" });
    const getCardButton = (title: string) => {
      const card = screen.getByRole("article", { name: title });
      return within(card).getByRole("button", { name: new RegExp(`^${title} by `) });
    };

    await screen.findByRole("article", { name: "Lanterns at Dusk" });

    fireEvent.click(getCardButton("Lanterns at Dusk"), { metaKey: true });
    expect(getSelectionBar()).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(getSelectionBar()).not.toBeInTheDocument();
    expect(getCardButton("Lanterns at Dusk")).toHaveAttribute("aria-pressed", "false");
    expect(onOpenBook).not.toHaveBeenCalled();

    fireEvent.click(getCardButton("Lanterns at Dusk"), { metaKey: true });
    expect(getSelectionBar()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("heading", { name: "All Books" }));
    expect(getSelectionBar()).not.toBeInTheDocument();
    expect(getCardButton("Lanterns at Dusk")).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(getCardButton("Lanterns at Dusk"), { metaKey: true });
    expect(getSelectionBar()).toBeInTheDocument();
    const listToggle = screen.getByRole("radio", { name: "Editorial list view" });
    listToggle.focus();
    fireEvent.click(listToggle);
    expect(getSelectionBar()).not.toBeInTheDocument();
    expect(listToggle).toHaveFocus();
    fireEvent.click(screen.getByRole("radio", { name: "Cover grid view" }));

    fireEvent.click(getCardButton("Lanterns at Dusk"), { metaKey: true });
    expect(getSelectionBar()).toBeInTheDocument();
    fireEvent.click(getCardButton("Lanterns at Dusk"));
    expect(onOpenBook).toHaveBeenCalledWith("book-sample-1");
    expect(getSelectionBar()).not.toBeInTheDocument();

    fireEvent.click(getCardButton("Harbor Sketches"), { metaKey: true });
    expect(getSelectionBar()).toBeInTheDocument();
    rerender(
      <LibraryView repository={repository} activeCollectionId="col-beta" onOpenBook={onOpenBook} />,
    );
    await screen.findByRole("heading", { name: "Craft & Design" });
    expect(getSelectionBar()).not.toBeInTheDocument();
  });

  it("shows tri-state Collection membership in the bulk menu and removes or adds all selected books while keeping selection", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    fireEvent.click(within(bar).getByRole("button", { name: /Add to Collection/i }));
    const menu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    expect(
      within(bar).getByRole("button", { name: "Add to Collection for 2 selected books" }),
    ).toHaveAttribute("aria-expanded", "true");

    const removeFieldNotes = within(menu).getByRole("checkbox", {
      name: "Remove all selected books from Field Notes",
    });
    expect(removeFieldNotes).toHaveAttribute("aria-checked", "true");
    expect(removeFieldNotes.closest("label")).toHaveTextContent("Field Notes");
    const addCraft = within(menu).getByRole("checkbox", {
      name: "Add all selected books to Craft & Design",
    });
    expect(addCraft).toHaveAttribute("aria-checked", "false");

    fireEvent.click(removeFieldNotes);
    await vi.waitFor(() => {
      expect(spies.unassignBooksFromCollection).toHaveBeenCalledTimes(1);
    });
    expect(spies.unassignBooksFromCollection).toHaveBeenCalledWith(
      ["book-sample-1", "book-sample-4"],
      "col-alpha",
    );
    await vi.waitFor(() => {
      expect(
        within(menu).getByRole("checkbox", { name: "Add all selected books to Field Notes" }),
      ).toHaveAttribute("aria-checked", "false");
    });
    expect(screen.getByRole("dialog", { name: "Add to Collection for 2 selected books" })).toBe(
      menu,
    );
    expect(bar).toHaveTextContent("2 selected");

    fireEvent.click(
      within(menu).getByRole("checkbox", { name: "Add all selected books to Field Notes" }),
    );
    await vi.waitFor(() => {
      expect(spies.assignBooksToCollection).toHaveBeenCalledTimes(1);
    });
    expect(spies.assignBooksToCollection).toHaveBeenCalledWith(
      ["book-sample-1", "book-sample-4"],
      "col-alpha",
    );
    await vi.waitFor(() => {
      expect(
        within(menu).getByRole("checkbox", { name: "Remove all selected books from Field Notes" }),
      ).toHaveAttribute("aria-checked", "true");
    });
    expect((await repository.getBook("book-sample-1"))?.collectionIds).toContain("col-alpha");
    expect((await repository.getBook("book-sample-4"))?.collectionIds).toContain("col-alpha");
    expect(screen.getByRole("dialog", { name: "Add to Collection for 2 selected books" })).toBe(
      menu,
    );
  });

  it("shows mixed Collection state and adds only missing selected books while preserving existing memberships", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const harborCard = screen.getByRole("article", { name: "Harbor Sketches" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(harborCard).getByRole("button", { name: /Harbor Sketches by / }), {
      metaKey: true,
    });

    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    fireEvent.click(within(bar).getByRole("button", { name: /Add to Collection/i }));
    const menu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });

    const mixedFieldNotes = within(menu).getByRole("checkbox", {
      name: "Add missing selected books to Field Notes",
    });
    expect(mixedFieldNotes).toHaveAttribute("aria-checked", "mixed");
    const mixedCraft = within(menu).getByRole("checkbox", {
      name: "Add missing selected books to Craft & Design",
    });
    expect(mixedCraft).toHaveAttribute("aria-checked", "mixed");

    fireEvent.click(mixedFieldNotes);
    await vi.waitFor(() => {
      expect(spies.assignBooksToCollection).toHaveBeenCalledTimes(1);
    });
    expect(spies.assignBooksToCollection).toHaveBeenCalledWith(["book-sample-2"], "col-alpha");
    await vi.waitFor(() => {
      expect(
        within(menu).getByRole("checkbox", {
          name: "Remove all selected books from Field Notes",
        }),
      ).toHaveAttribute("aria-checked", "true");
    });
    expect((await repository.getBook("book-sample-1"))?.collectionIds).toContain("col-alpha");
    expect((await repository.getBook("book-sample-2"))?.collectionIds).toEqual(
      expect.arrayContaining(["col-alpha", "col-beta"]),
    );
    expect(menu).toBeInTheDocument();
    expect(bar).toHaveTextContent("2 selected");

    fireEvent.click(
      within(menu).getByRole("checkbox", {
        name: "Remove all selected books from Field Notes",
      }),
    );
    await vi.waitFor(() => {
      expect(spies.unassignBooksFromCollection).toHaveBeenCalledTimes(1);
    });
    expect(spies.unassignBooksFromCollection).toHaveBeenCalledWith(
      ["book-sample-1", "book-sample-2"],
      "col-alpha",
    );
    expect((await repository.getBook("book-sample-2"))?.collectionIds).toEqual(["col-beta"]);
    expect(menu).toBeInTheDocument();
    expect(bar).toHaveTextContent("2 selected");
  });

  it("creates a new Collection from the bulk menu, assigns all selected books, keeps the menu open, and shows it checked", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    fireEvent.click(within(bar).getByRole("button", { name: /Add to Collection/i }));
    const menu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    const newCollectionButton = within(menu).getByRole("button", {
      name: "New Collection for selected books",
    });
    expect(newCollectionButton).toHaveAttribute("type", "button");
    expect(newCollectionButton).toHaveAccessibleName(/selected books/i);
    newCollectionButton.focus();
    expect(newCollectionButton).toHaveFocus();
    fireEvent.click(newCollectionButton);

    const input = within(menu).getByLabelText("New Collection name");
    fireEvent.change(input, { target: { value: "  Poetry  " } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);

    await vi.waitFor(() => {
      expect(spies.createCollection).toHaveBeenCalledWith({ name: "Poetry" });
    });
    await vi.waitFor(() => {
      expect(spies.assignBooksToCollection).toHaveBeenCalledTimes(1);
    });
    const created = (await repository.listCollections()).find(
      (collection) => collection.name === "Poetry",
    );
    if (!created) {
      throw new Error("Expected created Poetry Collection");
    }
    expect(spies.assignBooksToCollection).toHaveBeenCalledWith(
      ["book-sample-1", "book-sample-4"],
      created.id,
    );
    await vi.waitFor(() => {
      expect(
        within(menu).getByRole("checkbox", {
          name: "Remove all selected books from Poetry",
        }),
      ).toHaveAttribute("aria-checked", "true");
    });
    expect(within(menu).queryByLabelText("New Collection name")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Add to Collection for 2 selected books" })).toBe(
      menu,
    );
    expect(bar).toHaveTextContent("2 selected");
    await vi.waitFor(() => {
      expect(
        within(menu).getByRole("button", { name: "New Collection for selected books" }),
      ).toHaveFocus();
    });
    expect((await repository.getBook("book-sample-1"))?.collectionIds).toContain(created.id);
    expect((await repository.getBook("book-sample-4"))?.collectionIds).toContain(created.id);
  });

  it("keeps the bulk menu open and usable with non-blocking feedback after create and assignment failures", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    fireEvent.click(within(bar).getByRole("button", { name: /Add to Collection/i }));
    const menu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    fireEvent.click(
      within(menu).getByRole("button", { name: "New Collection for selected books" }),
    );

    spies.createCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    let input = within(menu).getByLabelText("New Collection name");
    fireEvent.change(input, { target: { value: "Poetry" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);

    expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to create Collection/i);
    await vi.waitFor(() => {
      expect(within(menu).getByLabelText("New Collection name")).toBeEnabled();
    });
    input = within(menu).getByLabelText("New Collection name");
    expect(input).toHaveValue("Poetry");
    await vi.waitFor(() => {
      expect(input).toHaveFocus();
    });
    expect(menu).toBeInTheDocument();
    expect(bar).toHaveTextContent("2 selected");

    spies.assignBooksToCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to add book to Collection/i);
    await vi.waitFor(() => {
      expect(spies.createCollection).toHaveBeenCalledTimes(2);
    });
    const created = (await repository.listCollections()).find(
      (collection) => collection.name === "Poetry",
    );
    if (!created) {
      throw new Error("Expected created Poetry Collection");
    }
    await vi.waitFor(() => {
      expect(spies.assignBooksToCollection).toHaveBeenCalledTimes(1);
    });
    expect(spies.assignBooksToCollection).toHaveBeenCalledWith(
      ["book-sample-1", "book-sample-4"],
      created.id,
    );
    await vi.waitFor(() => {
      expect(
        within(menu).getByRole("checkbox", {
          name: "Add all selected books to Poetry",
        }),
      ).toHaveAttribute("aria-checked", "false");
    });
    expect((await repository.getBook("book-sample-1"))?.collectionIds).not.toContain(created.id);
    expect((await repository.getBook("book-sample-4"))?.collectionIds).not.toContain(created.id);
    expect(screen.getByRole("dialog", { name: "Add to Collection for 2 selected books" })).toBe(
      menu,
    );
    expect(within(menu).queryByLabelText("New Collection name")).not.toBeInTheDocument();

    fireEvent.click(
      within(menu).getByRole("checkbox", {
        name: "Add all selected books to Poetry",
      }),
    );
    await vi.waitFor(() => {
      expect(spies.assignBooksToCollection).toHaveBeenCalledTimes(2);
    });
    expect(spies.assignBooksToCollection).toHaveBeenNthCalledWith(
      1,
      ["book-sample-1", "book-sample-4"],
      created.id,
    );
    expect(spies.assignBooksToCollection).toHaveBeenNthCalledWith(
      2,
      ["book-sample-1", "book-sample-4"],
      created.id,
    );
    await vi.waitFor(() => {
      expect(
        within(menu).getByRole("checkbox", {
          name: "Remove all selected books from Poetry",
        }),
      ).toHaveAttribute("aria-checked", "true");
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(menu).toBeInTheDocument();
    expect(bar).toHaveTextContent("2 selected");
  });

  it("keeps the bulk menu open while toggling and dismisses only via outside click, Escape, or close", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    const anchor = within(bar).getByRole("button", {
      name: "Add to Collection for 2 selected books",
    });
    expect(anchor).toHaveAttribute("type", "button");
    anchor.focus();
    expect(anchor).toHaveFocus();
    fireEvent.click(anchor);
    const menu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    expect(anchor).toHaveAttribute("aria-expanded", "true");
    const closeButton = within(menu).getByRole("button", {
      name: "Close Add to Collection menu",
    });
    expect(closeButton).toHaveAttribute("type", "button");
    expect(closeButton).toHaveAccessibleName(/close/i);

    fireEvent.click(anchor);
    expect(screen.getByRole("dialog", { name: "Add to Collection for 2 selected books" })).toBe(
      menu,
    );

    const fieldNotes = within(menu).getByRole("checkbox", {
      name: "Remove all selected books from Field Notes",
    });
    expect(fieldNotes).toHaveAttribute("aria-checked", "true");
    expect(fieldNotes).toHaveAttribute("aria-disabled", "false");
    fieldNotes.focus();
    expect(fieldNotes).toHaveFocus();
    fireEvent.click(fieldNotes);
    await vi.waitFor(() => {
      expect(spies.unassignBooksFromCollection).toHaveBeenCalledTimes(1);
    });
    await vi.waitFor(() => {
      expect(
        within(menu).getByRole("checkbox", { name: "Add all selected books to Field Notes" }),
      ).toHaveAttribute("aria-checked", "false");
    });
    expect(screen.getByRole("dialog", { name: "Add to Collection for 2 selected books" })).toBe(
      menu,
    );
    expect(bar).toHaveTextContent("2 selected");

    fireEvent.click(
      within(menu).getByRole("button", { name: "New Collection for selected books" }),
    );
    expect(within(menu).getByLabelText("New Collection name")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Add to Collection for 2 selected books" })).toBe(
      menu,
    );
    fireEvent.keyDown(within(menu).getByLabelText("New Collection name"), { key: "Escape" });
    expect(within(menu).queryByLabelText("New Collection name")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Add to Collection for 2 selected books" })).toBe(
      menu,
    );

    fireEvent.mouseDown(within(bar).getByText("2 selected"));
    await vi.waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Add to Collection for 2 selected books" }),
      ).not.toBeInTheDocument();
    });
    expect(anchor).toHaveAttribute("aria-expanded", "false");
    expect(bar).toHaveTextContent("2 selected");

    fireEvent.click(anchor);
    await screen.findByRole("dialog", { name: "Add to Collection for 2 selected books" });
    fireEvent.keyDown(document, { key: "Escape" });
    await vi.waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Add to Collection for 2 selected books" }),
      ).not.toBeInTheDocument();
    });
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });
    const reopenedBar = screen.getByRole("toolbar", { name: "Book selection actions" });
    const reopenedAnchor = within(reopenedBar).getByRole("button", {
      name: "Add to Collection for 2 selected books",
    });
    fireEvent.click(reopenedAnchor);
    const reopenedMenu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    fireEvent.click(
      within(reopenedMenu).getByRole("button", { name: "Close Add to Collection menu" }),
    );
    await vi.waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Add to Collection for 2 selected books" }),
      ).not.toBeInTheDocument();
    });
    expect(reopenedMenu).not.toBeInTheDocument();
    expect(reopenedAnchor).toHaveAttribute("aria-expanded", "false");
    expect(reopenedBar).toHaveTextContent("2 selected");
    expect(reopenedAnchor).toHaveFocus();
  });

  it("reconciles selection when bulk or single unassign hides books from the active Collection", async () => {
    const collections = [
      testCollection("col-active", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
    ];
    const books: Book[] = [
      makeTestBook("book-active-1", "Active One", ["col-active"]),
      makeTestBook("book-active-2", "Active Two", ["col-active"]),
      makeTestBook("book-active-3", "Active Three", ["col-active"]),
    ];
    const { repository, spies } = createFakeRepository({ collections, books });

    render(
      <LibraryView repository={repository} activeCollectionId="col-active" onOpenBook={vi.fn()} />,
    );

    const firstCard = await screen.findByRole("article", { name: "Active One" });
    const secondCard = screen.getByRole("article", { name: "Active Two" });
    fireEvent.click(within(firstCard).getByRole("button", { name: /Active One by / }), {
      metaKey: true,
    });
    fireEvent.click(within(secondCard).getByRole("button", { name: /Active Two by / }), {
      metaKey: true,
    });
    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    expect(bar).toHaveTextContent("2 selected");
    fireEvent.click(within(bar).getByRole("button", { name: /Add to Collection/i }));
    const menu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    const removeAllFromFieldNotes = within(menu).getByRole("checkbox", {
      name: "Remove all selected books from Field Notes",
    });
    removeAllFromFieldNotes.focus();
    expect(removeAllFromFieldNotes).toHaveFocus();
    fireEvent.click(removeAllFromFieldNotes);
    await vi.waitFor(() => {
      expect(spies.unassignBooksFromCollection).toHaveBeenCalledWith(
        ["book-active-1", "book-active-2"],
        "col-active",
      );
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Active One" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("article", { name: "Active Two" })).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Active Three" })).toBeInTheDocument();
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Add to Collection for 2 selected books" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Library" })).toHaveFocus();
    expect((await repository.getBook("book-active-1"))?.collectionIds).not.toContain("col-active");
    expect((await repository.getBook("book-active-2"))?.collectionIds).not.toContain("col-active");

    const thirdCard = screen.getByRole("article", { name: "Active Three" });
    fireEvent.click(within(thirdCard).getByRole("button", { name: /Active Three by / }), {
      metaKey: true,
    });
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "1 selected",
    );
    const { collectionMenu } = await openBookCollectionMenu(thirdCard);
    fireEvent.click(
      within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    await vi.waitFor(() => {
      expect(spies.unassignBookFromCollection).toHaveBeenCalledWith("book-active-3", "col-active");
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Active Three" })).not.toBeInTheDocument();
    });
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
  });

  it("reconciles selection when bulk unassign hides books from a child Collection preview", async () => {
    const collections: Collection[] = [
      testCollection("col-parent", "Reading Group", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-child", "Essays", "col-parent", "2026-11-02T10:00:00.000Z"),
    ];
    const books: Book[] = [
      makeTestBook("book-parent", "Parent Notes", ["col-parent"]),
      makeTestBook("book-child-1", "Child Essay", ["col-child"]),
      makeTestBook("book-child-2", "Second Essay", ["col-child"]),
    ];
    const { repository, spies } = createFakeRepository({ collections, books });

    render(
      <LibraryView repository={repository} activeCollectionId="col-parent" onOpenBook={vi.fn()} />,
    );

    const childSection = await screen.findByRole("region", { name: /^Essays/ });
    const childCard = within(childSection).getByRole("article", { name: "Child Essay" });
    fireEvent.click(within(childCard).getByRole("button", { name: /Child Essay by / }), {
      metaKey: true,
    });
    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    expect(bar).toHaveTextContent("1 selected");
    fireEvent.click(within(bar).getByRole("button", { name: /Add to Collection/i }));
    const menu = await screen.findByRole("dialog", {
      name: "Add to Collection for 1 selected book",
    });
    fireEvent.click(
      within(menu).getByRole("checkbox", { name: "Remove all selected books from Essays" }),
    );

    await vi.waitFor(() => {
      expect(spies.unassignBooksFromCollection).toHaveBeenCalledWith(["book-child-1"], "col-child");
    });
    await vi.waitFor(() => {
      expect(
        within(screen.getByRole("region", { name: /^Essays/ })).queryByRole("article", {
          name: "Child Essay",
        }),
      ).not.toBeInTheDocument();
    });
    expect(
      within(screen.getByRole("region", { name: /^Essays/ })).getByRole("article", {
        name: "Second Essay",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Add to Collection for 1 selected book" }),
    ).not.toBeInTheDocument();
    expect((await repository.getBook("book-child-1"))?.collectionIds).not.toContain("col-child");
  });

  it("keeps selection active while a duplicate EPUB import is pending and clears it when the result opens the book", async () => {
    const { repository, spies } = createFakeRepository();
    const books = await repository.listBooks();
    const duplicateBook = books[0];
    if (!duplicateBook) {
      throw new Error("Expected at least one fixture book");
    }
    const onOpenBook = vi.fn();
    const user = userEvent.setup();
    let resolveImport: ((result: ImportEpubBatchResult) => void) | undefined;
    spies.importEpubs.mockImplementationOnce(
      () =>
        new Promise<ImportEpubBatchResult>((resolve) => {
          resolveImport = resolve;
        }),
    );

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const importButton = await screen.findByRole("button", { name: /Import EPUB/i });
    importButton.focus();
    expect(importButton).toHaveFocus();
    await user.keyboard("{Enter}");
    await vi.waitFor(() => {
      expect(spies.importEpubs).toHaveBeenCalledTimes(1);
    });

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const bookButton = within(card).getByRole("button", { name: /Lanterns at Dusk by / });
    fireEvent.click(bookButton, { metaKey: true });
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "1 selected",
    );
    expect(bookButton).toHaveAttribute("aria-pressed", "true");

    await act(async () => {
      resolveImport?.({
        status: "completed",
        results: [
          {
            status: "duplicate",
            book: duplicateBook,
            message: `"${duplicateBook.title}" is already in your Library.`,
          },
        ],
        message: "Processed 1 file.",
      });
    });
    await vi.waitFor(() => {
      expect(onOpenBook).toHaveBeenCalledWith(duplicateBook.id);
    });
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
    expect(bookButton).toHaveAttribute("aria-pressed", "false");
    expect(within(card).queryByRole("img", { name: "Selected" })).not.toBeInTheDocument();
  });

  it("keeps a failed bulk unassign atomic and retryable from the checked state", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    fireEvent.click(within(bar).getByRole("button", { name: /Add to Collection/i }));
    const menu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    const removeFieldNotes = within(menu).getByRole("checkbox", {
      name: "Remove all selected books from Field Notes",
    });
    expect(removeFieldNotes).toHaveAttribute("aria-checked", "true");

    spies.unassignBooksFromCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.click(removeFieldNotes);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Unable to remove book from Collection/i,
    );
    await vi.waitFor(() => {
      expect(removeFieldNotes).toHaveAttribute("aria-disabled", "false");
    });
    expect(removeFieldNotes).toHaveAttribute("aria-checked", "true");
    expect((await repository.getBook("book-sample-1"))?.collectionIds).toContain("col-alpha");
    expect((await repository.getBook("book-sample-4"))?.collectionIds).toContain("col-alpha");
    expect(screen.getByRole("dialog", { name: "Add to Collection for 2 selected books" })).toBe(
      menu,
    );
    expect(bar).toHaveTextContent("2 selected");

    fireEvent.click(removeFieldNotes);
    await vi.waitFor(() => {
      expect(spies.unassignBooksFromCollection).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(
        within(menu).getByRole("checkbox", { name: "Add all selected books to Field Notes" }),
      ).toHaveAttribute("aria-checked", "false");
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect((await repository.getBook("book-sample-1"))?.collectionIds).not.toContain("col-alpha");
    expect((await repository.getBook("book-sample-4"))?.collectionIds).not.toContain("col-alpha");
    expect(menu).toBeInTheDocument();
    expect(bar).toHaveTextContent("2 selected");
  });

  it("gates duplicate bulk mutations with aria-disabled while a Collection change is pending", async () => {
    const { repository, spies } = createFakeRepository();
    const firstBook = await repository.getBook("book-sample-1");
    const secondBook = await repository.getBook("book-sample-4");
    if (!firstBook || !secondBook) {
      throw new Error("Expected fixture books");
    }
    let resolveUnassign: ((books: Book[]) => void) | undefined;
    spies.unassignBooksFromCollection.mockImplementationOnce(
      () =>
        new Promise<Book[]>((resolve) => {
          resolveUnassign = resolve;
        }),
    );

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    fireEvent.click(within(bar).getByRole("button", { name: /Add to Collection/i }));
    const menu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    const removeFieldNotes = within(menu).getByRole("checkbox", {
      name: "Remove all selected books from Field Notes",
    });
    fireEvent.click(removeFieldNotes);
    await vi.waitFor(() => {
      expect(spies.unassignBooksFromCollection).toHaveBeenCalledTimes(1);
    });

    const pendingFieldNotes = within(menu).getByRole("checkbox", {
      name: "Remove all selected books from Field Notes",
    });
    const craftCheckbox = within(menu).getByRole("checkbox", {
      name: "Add all selected books to Craft & Design",
    });
    const newCollectionButton = within(menu).getByRole("button", {
      name: "New Collection for selected books",
    });
    expect(pendingFieldNotes).toHaveAttribute("aria-disabled", "true");
    expect(craftCheckbox).toHaveAttribute("aria-disabled", "true");
    expect(newCollectionButton).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(pendingFieldNotes);
    fireEvent.click(craftCheckbox);
    fireEvent.click(newCollectionButton);
    expect(spies.unassignBooksFromCollection).toHaveBeenCalledTimes(1);
    expect(spies.assignBooksToCollection).not.toHaveBeenCalled();
    expect(within(menu).queryByLabelText("New Collection name")).not.toBeInTheDocument();

    await act(async () => {
      resolveUnassign?.([
        { ...firstBook, collectionIds: firstBook.collectionIds.filter((id) => id !== "col-alpha") },
        {
          ...secondBook,
          collectionIds: secondBook.collectionIds.filter((id) => id !== "col-alpha"),
        },
      ]);
    });
    await vi.waitFor(() => {
      expect(
        within(menu).getByRole("checkbox", { name: "Add all selected books to Field Notes" }),
      ).toHaveAttribute("aria-disabled", "false");
    });
    expect(
      within(menu).getByRole("button", { name: "New Collection for selected books" }),
    ).toHaveAttribute("aria-disabled", "false");
    expect(menu).toBeInTheDocument();
    expect(bar).toHaveTextContent("2 selected");
  });

  it("supports keyboard activation, tab navigation, and focus restoration in the selection bar and bulk menu", async () => {
    const { repository, spies } = createFakeRepository();
    const user = userEvent.setup();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const bar = screen.getByRole("toolbar", { name: "Book selection actions" });
    const addButton = within(bar).getByRole("button", {
      name: "Add to Collection for 2 selected books",
    });
    const clearButton = within(bar).getByRole("button", {
      name: "Clear selection of 2 selected books",
    });
    const deleteBooksButton = within(bar).getByRole("button", {
      name: "Delete Books for 2 selected books",
    });
    addButton.focus();
    expect(addButton).toHaveFocus();
    await user.tab();
    expect(deleteBooksButton).toHaveFocus();
    await user.tab();
    expect(clearButton).toHaveFocus();
    await user.tab({ shift: true });
    expect(deleteBooksButton).toHaveFocus();
    await user.tab({ shift: true });
    expect(addButton).toHaveFocus();

    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    expect(addButton).toHaveAttribute("aria-expanded", "true");
    await user.tab();
    const closeButton = within(menu).getByRole("button", {
      name: "Close Add to Collection menu",
    });
    expect(closeButton).toHaveFocus();
    await user.tab();
    const fieldNotes = within(menu).getByRole("checkbox", {
      name: "Remove all selected books from Field Notes",
    });
    expect(fieldNotes).toHaveFocus();
    await user.keyboard(" ");
    await vi.waitFor(() => {
      expect(spies.unassignBooksFromCollection).toHaveBeenCalledTimes(1);
    });
    await vi.waitFor(() => {
      expect(fieldNotes).toHaveAttribute("aria-checked", "false");
    });
    expect(fieldNotes).toHaveFocus();

    await user.keyboard("{Escape}");
    await vi.waitFor(() => {
      expect(
        screen.queryByRole("toolbar", { name: "Book selection actions" }),
      ).not.toBeInTheDocument();
    });
    expect(
      screen.queryByRole("dialog", { name: "Add to Collection for 2 selected books" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Library" })).toHaveFocus();

    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });
    const reopenedBar = screen.getByRole("toolbar", { name: "Book selection actions" });
    const reopenedAddButton = within(reopenedBar).getByRole("button", {
      name: "Add to Collection for 2 selected books",
    });
    reopenedAddButton.focus();
    await user.keyboard(" ");
    const reopenedMenu = await screen.findByRole("dialog", {
      name: "Add to Collection for 2 selected books",
    });
    const reopenedCloseButton = within(reopenedMenu).getByRole("button", {
      name: "Close Add to Collection menu",
    });
    reopenedCloseButton.focus();
    await user.keyboard("{Enter}");
    await vi.waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Add to Collection for 2 selected books" }),
      ).not.toBeInTheDocument();
    });
    expect(reopenedBar).toHaveTextContent("2 selected");
    expect(reopenedAddButton).toHaveFocus();

    const reopenedClearButton = within(reopenedBar).getByRole("button", {
      name: "Clear selection of 2 selected books",
    });
    reopenedClearButton.focus();
    expect(reopenedClearButton).toHaveFocus();
    await user.keyboard("{Enter}");
    await vi.waitFor(() => {
      expect(
        screen.queryByRole("toolbar", { name: "Book selection actions" }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole("region", { name: "Library" })).toHaveFocus();
  });
  it("renders custom Collection icons on the parent heading, breadcrumbs, and child section pills with display-only interactions", async () => {
    const collections: Collection[] = [
      {
        ...testCollection("col-field", "Field Notes", null, "2026-11-01T10:00:00.000Z"),
        icon: { kind: "lucide", name: "book-open", color: null },
      },
      testCollection("col-plain-parent", "Plain Parent", null, "2026-11-01T11:00:00.000Z"),
      {
        ...testCollection("col-arch", "Architecture", "col-field", "2026-11-02T10:00:00.000Z"),
        icon: { kind: "lucide", name: "book-open", color: null },
      },
      {
        ...testCollection("col-colored", "Colored", "col-field", "2026-11-03T10:00:00.000Z"),
        icon: { kind: "lucide", name: "star", color: "#3a7d44" },
      },
      {
        ...testCollection("col-emoji", "Emoji", "col-field", "2026-11-04T10:00:00.000Z"),
        icon: { kind: "emoji", emoji: "📚" },
      },
      testCollection("col-plain", "Plain", "col-field", "2026-11-05T10:00:00.000Z"),
    ];
    const { repository } = createFakeRepository({ collections, books: [] });
    const onSelectCollection = vi.fn();
    const { rerender } = render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-field"
        collections={collections}
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );

    const heading = await screen.findByRole("heading", { name: "Field Notes" });
    await vi.waitFor(() => {
      const icon = heading.querySelector("svg.lucide-book-open");
      expect(icon).not.toBeNull();
      expect(icon).toHaveClass("text-primary");
    });

    const architecturePill = screen.getByRole("button", { name: "Architecture" });
    await vi.waitFor(() => {
      const icon = architecturePill.querySelector("svg.lucide-book-open");
      expect(icon).not.toBeNull();
      expect(icon).toHaveClass("text-primary");
    });
    const coloredPill = screen.getByRole("button", { name: "Colored" });
    await vi.waitFor(() => {
      const icon = coloredPill.querySelector("svg.lucide-star");
      expect(icon).not.toBeNull();
      expect(icon).toHaveAttribute("stroke", "#3a7d44");
      expect(icon).not.toHaveClass("text-primary");
    });
    const emojiPill = screen.getByRole("button", { name: "Emoji" });
    const emojiIcon = emojiPill.querySelector('[data-collection-icon="emoji"]');
    expect(emojiIcon).toHaveTextContent("📚");
    expect(emojiIcon).not.toHaveClass("text-primary");
    const plainPill = screen.getByRole("button", { name: "Plain" });
    expect(plainPill.querySelector("svg")).toBeNull();
    expect(plainPill.querySelector("[data-collection-icon]")).toBeNull();

    fireEvent.click(coloredPill);
    expect(onSelectCollection).toHaveBeenCalledWith("col-colored");
    expect(
      screen.queryByRole("dialog", { name: /Change Collection icon/ }),
    ).not.toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-arch"
        collections={collections}
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    const architectureHeading = await screen.findByRole("heading", { name: "Architecture" });
    await vi.waitFor(() => {
      const icon = architectureHeading.querySelector("svg.lucide-book-open");
      expect(icon).not.toBeNull();
      expect(icon).toHaveClass("text-primary");
    });
    const breadcrumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(breadcrumb)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Field Notes", "Architecture"]);
    const ancestorButton = within(breadcrumb).getByRole("button", { name: "Field Notes" });
    await vi.waitFor(() => {
      const icon = ancestorButton.querySelector("svg.lucide-book-open");
      expect(icon).not.toBeNull();
      expect(icon).toHaveClass("text-primary");
    });
    const currentCrumb = within(breadcrumb).getByText("Architecture");
    expect(currentCrumb.querySelector("svg.lucide-book-open")).not.toBeNull();
    fireEvent.click(ancestorButton);
    expect(onSelectCollection).toHaveBeenLastCalledWith("col-field");
    expect(
      screen.queryByRole("dialog", { name: /Change Collection icon/ }),
    ).not.toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-emoji"
        collections={collections}
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    const emojiHeading = await screen.findByRole("heading", { name: "Emoji" });
    const headingEmoji = emojiHeading.querySelector('[data-collection-icon="emoji"]');
    expect(headingEmoji).toHaveTextContent("📚");
    expect(headingEmoji).not.toHaveClass("text-primary");
    const emojiBreadcrumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    const emojiCrumb = within(emojiBreadcrumb).getByText("Emoji");
    const crumbEmoji = emojiCrumb.querySelector('[data-collection-icon="emoji"]');
    expect(crumbEmoji).toHaveTextContent("📚");
    expect(crumbEmoji).not.toHaveClass("text-primary");

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-plain-parent"
        collections={collections}
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    const plainHeading = await screen.findByRole("heading", { name: "Plain Parent" });
    expect(plainHeading.querySelector("svg")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
  });

  it("renders custom Collection icons in the Add to Collection submenu while preserving hierarchy and assignment interactions", async () => {
    const collections: Collection[] = [
      {
        ...testCollection("col-field", "Field Notes", null, "2026-11-01T10:00:00.000Z"),
        icon: { kind: "lucide", name: "star", color: "#3a7d44" },
      },
      {
        ...testCollection("col-ceramics", "Ceramics", "col-field", "2026-11-02T10:00:00.000Z"),
        icon: { kind: "emoji", emoji: "🏺" },
      },
      {
        ...testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-03T10:00:00.000Z"),
        icon: { kind: "lucide", name: "flame", color: null },
      },
      testCollection("col-unset-child", "Unset Child", "col-field", "2026-11-04T10:00:00.000Z"),
    ];
    const books = [makeTestBook("book-add-icon", "Icon Book", ["col-field"])];
    const { repository, spies } = createFakeRepository({ collections, books });

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Icon Book" });
    const { collectionMenu } = await openBookCollectionMenu(card);

    const fieldButton = within(collectionMenu).getByRole("button", {
      name: "Remove from Field Notes",
    });
    await vi.waitFor(() => {
      const icon = fieldButton.querySelector("svg.lucide-star");
      expect(icon).not.toBeNull();
      expect(icon).toHaveAttribute("stroke", "#3a7d44");
      expect(icon).not.toHaveClass("text-primary");
    });

    const ceramicsButton = within(collectionMenu).getByRole("button", {
      name: "Add to Ceramics",
    });
    const ceramicsIcon = ceramicsButton.querySelector('[data-collection-icon="emoji"]');
    expect(ceramicsIcon).toHaveTextContent("🏺");
    expect(ceramicsButton.querySelector("svg.lucide-arrow-right")).toBeNull();

    const glazeButton = within(collectionMenu).getByRole("button", { name: "Add to Glaze" });
    await vi.waitFor(() => {
      const icon = glazeButton.querySelector("svg.lucide-flame");
      expect(icon).not.toBeNull();
      expect(icon).toHaveClass("text-primary");
    });
    expect(glazeButton.querySelector("svg.lucide-arrow-right")).toBeNull();

    const unsetButton = within(collectionMenu).getByRole("button", {
      name: "Add to Unset Child",
    });
    expect(unsetButton.querySelector("svg.lucide-arrow-right")).toHaveClass(
      "text-on-surface-variant",
    );

    fireEvent.click(ceramicsIcon as HTMLElement);
    expect(spies.assignBookToCollection).toHaveBeenCalledWith("book-add-icon", "col-ceramics");
    expect(
      screen.queryByRole("dialog", { name: /Change Collection icon/ }),
    ).not.toBeInTheDocument();
  });
});
