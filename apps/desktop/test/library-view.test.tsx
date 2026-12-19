// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type {
  Book,
  LibraryChangeEvent,
  LibraryRepository,
  ListBooksQuery,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import {
  BOOK_SPINE_SHADOW_CLASS,
  COVER_TONE_STYLES,
} from "../src/renderer/src/views/library/coverTones.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

function createFakeRepository() {
  const inner = createTestLibraryRepository();
  const listBooks = vi.fn((query?: ListBooksQuery) => inner.listBooks(query));
  const listCollections = vi.fn(() => inner.listCollections());
  const assignBookToCollection = vi.fn((bookId: string, collectionId: string) =>
    inner.assignBookToCollection(bookId, collectionId),
  );
  const unassignBookFromCollection = vi.fn((bookId: string, collectionId: string) =>
    inner.unassignBookFromCollection(bookId, collectionId),
  );
  const renameCollection = vi.fn((collectionId: string, input: { name: string }) =>
    inner.renameCollection(collectionId, input),
  );
  const deleteCollection = vi.fn((collectionId: string) => inner.deleteCollection(collectionId));
  const createCollection = vi.fn((input: { name: string }) => inner.createCollection(input));
  const removeBook = vi.fn((bookId: string) => inner.removeBook(bookId));
  const importEpub = vi.fn((filePath?: string) => inner.importEpub(filePath));

  const repository: LibraryRepository = {
    listBooks,
    getBook: (bookId) => inner.getBook(bookId),
    listCollections,
    createCollection,
    renameCollection,
    deleteCollection,
    assignBookToCollection,
    unassignBookFromCollection,
    removeBook,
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
    importEpub,
    lookupDefinition: (term) => inner.lookupDefinition(term),
  };

  return {
    repository,
    spies: {
      listBooks,
      listCollections,
      createCollection,
      renameCollection,
      deleteCollection,
      assignBookToCollection,
      unassignBookFromCollection,
      removeBook,
      importEpub,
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
    expect(sample1Card).toHaveClass("max-w-[152px]");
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

    expect(spies.importEpub).toHaveBeenCalledTimes(1);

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
    spies.importEpub.mockResolvedValueOnce({
      status: "error",
      filePath: "/tmp/corrupt.epub",
      message: "Corrupt EPUB archive",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Corrupt EPUB archive");

    // Duplicate -> opens existing book
    spies.importEpub.mockResolvedValueOnce({
      status: "duplicate",
      book: withCover,
      message: `"${withCover.title}" is already in your Library.`,
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));
    await vi.waitFor(() => {
      expect(onOpenBook).toHaveBeenCalledWith(withCover.id);
    });

    // Cancelled -> no alert/status banner
    spies.importEpub.mockResolvedValueOnce({
      status: "cancelled",
      message: "EPUB import cancelled.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));
    await vi.waitFor(() => {
      expect(spies.importEpub).toHaveBeenCalledTimes(3);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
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
    const { collectionMenu: retryCollectionMenu } = await openBookCollectionMenu(failureCard);
    fireEvent.click(
      within(retryCollectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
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
      expect(screen.queryByRole("dialog", { name: "Book options" })).not.toBeInTheDocument();
    });

    const { collectionMenu: retryCollectionMenu } = await openBookCollectionMenu(card);
    const addButton = within(retryCollectionMenu).getByRole("button", {
      name: "Add to Field Notes",
    });
    fireEvent.click(addButton);
    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith("book-sample-1", "col-alpha");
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
    expect(
      (await repository.listCollections()).some((collection) => collection.name === "Poetry"),
    ).toBe(true);
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Book options" })).not.toBeInTheDocument();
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

  it("confirms Remove Book in BookOptionsMenu and removes the book from the Library", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const card = await screen.findByRole("article", { name: "Harbor Sketches" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));

    const removeMenuBtn = await screen.findByRole("button", { name: /Remove Book/i });
    fireEvent.click(removeMenuBtn);

    const confirmDialog = await screen.findByRole("alertdialog", { name: /Remove Book/i });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: /^Remove$/i }));

    await vi.waitFor(() => {
      expect(spies.removeBook).toHaveBeenCalledWith("book-sample-2");
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Harbor Sketches" })).not.toBeInTheDocument();
    });

    // Failed removeBook -> closes dialog and shows non-blocking error banner
    spies.removeBook.mockRejectedValueOnce(new Error("Disk write failed"));
    const secondCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(secondCard).getByRole("button", { name: "Book options" }));
    fireEvent.click(await screen.findByRole("button", { name: /Remove Book/i }));
    const secondDialog = await screen.findByRole("alertdialog", { name: /Remove Book/i });
    fireEvent.click(within(secondDialog).getByRole("button", { name: /^Remove$/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Unable to remove book/i);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
