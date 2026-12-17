// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { LibraryChangeEvent, LibraryRepository, ListBooksQuery } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

function createFakeRepository() {
  const inner = createTestLibraryRepository();
  const listBooks = vi.fn((query?: ListBooksQuery) => inner.listBooks(query));
  const listCollections = vi.fn(() => inner.listCollections());
  const assignBookToCollection = vi.fn((bookId: string, collectionId: string) =>
    inner.assignBookToCollection(bookId, collectionId),
  );
  const removeBook = vi.fn((bookId: string) => inner.removeBook(bookId));
  const importEpub = vi.fn((filePath?: string) => inner.importEpub(filePath));

  const repository: LibraryRepository = {
    listBooks,
    getBook: (bookId) => inner.getBook(bookId),
    listCollections,
    createCollection: (input) => inner.createCollection(input),
    assignBookToCollection,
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
      assignBookToCollection,
      removeBook,
      importEpub,
    },
  };
}

describe("LibraryView", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders Continue Reading hero for the most recently read book and opens it on Resume", async () => {
    const { repository } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const hero = await screen.findByRole("region", { name: /Continue Reading/i });
    expect(within(hero).getByText("Lanterns at Dusk — Clara Vance")).toBeInTheDocument();
    expect(within(hero).getByText(/II\. Quiet Corners · p\. 12 of 60/)).toBeInTheDocument();
    expect(within(hero).getByText(/A quiet desk by a north window/i)).toBeInTheDocument();
    expect(within(hero).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "20");
    expect(within(hero).getByText("20%")).toBeInTheDocument();
    expect(within(hero).queryByText("LD")).not.toBeInTheDocument();

    fireEvent.click(within(hero).getByRole("button", { name: "Resume Lanterns at Dusk" }));
    expect(onOpenBook).toHaveBeenCalledTimes(1);
    expect(onOpenBook).toHaveBeenCalledWith("book-sample-1");
  });

  it("displays dynamic All Books / Collection heading, volume count, and switches sort order", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    const { rerender } = render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
    expect(screen.getByText("4 volumes")).toBeInTheDocument();
    expect(spies.listBooks).toHaveBeenCalledWith({ sortBy: "recent" });

    const grid = screen.getByRole("region", { name: "Book covers" });
    expect(grid).toHaveClass("lg:grid-cols-5");

    const sortSelect = screen.getByLabelText(/Sort books/i);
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
    expect(screen.getByText("2 volumes")).toBeInTheDocument();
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

    // Open Book options Popover and assign to a Collection
    fireEvent.click(within(sample3Card).getByRole("button", { name: /Book options/i }));
    const menu = await screen.findByRole("dialog", { name: /Book options/i });
    fireEvent.click(within(menu).getByRole("button", { name: /Field Notes/i }));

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
    expect(importBtn).toHaveClass("w-8", "h-8", "rounded-full");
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
