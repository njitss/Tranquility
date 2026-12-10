// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  InMemoryLibraryRepository,
  type LibraryChangeEvent,
  type LibraryRepository,
  type ListBooksQuery,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";

function createFakeRepository() {
  const inner = new InMemoryLibraryRepository();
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
    expect(within(hero).getByText("The Poetics of Space — Gaston Bachelard")).toBeInTheDocument();
    expect(within(hero).getByText(/IV\. Corners · p\. 142 of 210/)).toBeInTheDocument();
    expect(
      within(hero).getByText(/Every corner in a house, every angle in a room/i),
    ).toBeInTheDocument();
    expect(within(hero).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "68");
    expect(within(hero).getByText("68%")).toBeInTheDocument();
    expect(within(hero).queryByText("TP")).not.toBeInTheDocument();

    fireEvent.click(within(hero).getByRole("button", { name: "Resume The Poetics of Space" }));
    expect(onOpenBook).toHaveBeenCalledTimes(1);
    expect(onOpenBook).toHaveBeenCalledWith("book-poetics-of-space");
  });

  it("displays dynamic All Books / Collection heading, volume count, and switches sort order", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    const { rerender } = render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
    expect(screen.getByText("7 volumes")).toBeInTheDocument();
    expect(spies.listBooks).toHaveBeenCalledWith({ sortBy: "recent" });

    const grid = screen.getByRole("region", { name: "Book covers" });
    expect(grid).toHaveClass("lg:grid-cols-5");

    const sortSelect = screen.getByLabelText(/Sort books/i);
    fireEvent.change(sortSelect, { target: { value: "title" } });

    await screen.findByText("In Praise of Shadows");
    expect(spies.listBooks).toHaveBeenLastCalledWith({ sortBy: "title" });

    const cardsByTitle = screen.getAllByRole("article").map((el) => el.getAttribute("aria-label"));
    expect(cardsByTitle).toEqual([
      "How to Think Like a Roman Emperor",
      "In Praise of Shadows",
      "Invisible Cities",
      "Letters to a Young Poet",
      "On Photography",
      "The Architecture of Happiness",
      "The Poetics of Space",
    ]);

    fireEvent.change(sortSelect, { target: { value: "progress" } });
    await screen.findByText("Invisible Cities");
    expect(spies.listBooks).toHaveBeenLastCalledWith({ sortBy: "progress" });

    const cardsByProgress = screen
      .getAllByRole("article")
      .map((el) => el.getAttribute("aria-label"));
    expect(cardsByProgress[0]).toBe("Invisible Cities");

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-fiction"
        onOpenBook={onOpenBook}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Fiction & Classics" })).toBeInTheDocument();
    expect(screen.getByText("2 volumes")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Continue Reading/i })).not.toBeInTheDocument();
    expect(spies.listBooks).toHaveBeenLastCalledWith({
      collectionId: "col-fiction",
      sortBy: "progress",
    });
  });

  it("renders Cover Grid metadata, NEW/completed/% badges, Annotation counts, and Book options menu", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const poeticsCard = await screen.findByRole("article", { name: "The Poetics of Space" });
    expect(within(poeticsCard).getByText("Philosophy")).toBeInTheDocument();
    expect(within(poeticsCard).getByText("Gaston Bachelard")).toBeInTheDocument();
    expect(within(poeticsCard).getByText("68%")).toBeInTheDocument();
    expect(within(poeticsCard).getByLabelText("5 Annotations")).toBeInTheDocument();

    const rilkeCard = screen.getByRole("article", { name: "Letters to a Young Poet" });
    expect(within(rilkeCard).getByText("Essays")).toBeInTheDocument();
    expect(within(rilkeCard).getByText("Rainer Maria Rilke")).toBeInTheDocument();
    expect(within(rilkeCard).getByText("NEW")).toBeInTheDocument();
    expect(within(rilkeCard).queryByLabelText("0 Annotations")).not.toBeInTheDocument();
    expect(within(rilkeCard).queryByText("LT")).not.toBeInTheDocument();

    const coverButton = within(rilkeCard).getByRole("button", {
      name: "Letters to a Young Poet by Rainer Maria Rilke",
    });
    expect(coverButton).toHaveClass("aspect-[2/3]");

    const grid = screen.getByRole("region", { name: "Book covers" });
    expect(within(grid).queryByRole("progressbar")).not.toBeInTheDocument();

    const calvinoCard = screen.getByRole("article", { name: "Invisible Cities" });
    expect(within(calvinoCard).getByText("Fiction")).toBeInTheDocument();
    expect(within(calvinoCard).getByText("100%")).toBeInTheDocument();
    expect(within(calvinoCard).getByText(/Completed/i)).toBeInTheDocument();

    const bottonCard = screen.getByRole("article", { name: "The Architecture of Happiness" });
    expect(within(bottonCard).getByText("Architecture")).toBeInTheDocument();
    expect(within(bottonCard).getByText("35%")).toBeInTheDocument();

    // Open Book options Popover and assign to a Collection
    fireEvent.click(within(rilkeCard).getByRole("button", { name: /Book options/i }));
    const menu = await screen.findByRole("dialog", { name: /Book options/i });
    fireEvent.click(within(menu).getByRole("button", { name: /Philosophy & Space/i }));

    await vi.waitFor(() => {
      expect(spies.assignBookToCollection).toHaveBeenCalledWith(
        "book-letters-to-a-young-poet",
        "col-philosophy",
      );
    });

    // Clicking a card opens that book in Reading Room
    fireEvent.click(within(calvinoCard).getByRole("button", { name: /Invisible Cities/i }));
    expect(onOpenBook).toHaveBeenCalledWith("book-invisible-cities");
  });

  it("toggles between Cover Grid and Editorial List view and opens a book on row click", async () => {
    const { repository } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    await screen.findByRole("article", { name: "Invisible Cities" });

    const listToggle = screen.getByRole("radio", { name: "Editorial list view" });
    fireEvent.click(listToggle);
    expect(listToggle).toBeChecked();

    const list = screen.getByRole("list", { name: /Editorial list/i });
    const poeticsRow = within(list).getByRole("listitem", { name: "The Poetics of Space" });
    expect(within(poeticsRow).getByLabelText("5 Annotations")).toBeInTheDocument();

    const shadowsRow = within(list).getByRole("listitem", { name: "In Praise of Shadows" });
    expect(within(shadowsRow).getByText("Jun'ichiro Tanizaki · Essays")).toBeInTheDocument();
    expect(within(shadowsRow).queryByLabelText("0 Annotations")).not.toBeInTheDocument();
    expect(within(shadowsRow).getByText("39%")).toBeInTheDocument();

    fireEvent.click(within(shadowsRow).getByRole("button", { name: /In Praise of Shadows/i }));
    expect(onOpenBook).toHaveBeenCalledWith("book-in-praise-of-shadows");

    const gridToggle = screen.getByRole("radio", { name: "Cover grid view" });
    fireEvent.click(gridToggle);
    expect(gridToggle).toBeChecked();
    expect(screen.getByRole("article", { name: "In Praise of Shadows" })).toBeInTheDocument();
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
    expect(screen.getByRole("article", { name: "Invisible Cities" })).toBeInTheDocument();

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

      const poeticsCard = await screen.findByRole("article", { name: "The Poetics of Space" });
      expect(within(poeticsCard).getByLabelText("5 Annotations")).toBeInTheDocument();

      await repository.updateReadingProgress("book-letters-to-a-young-poet", {
        currentPage: 50,
      });
      await repository.createBookmark({
        bookId: "book-poetics-of-space",
        anchor: {
          cfi: "epubcfi(/6/8!/4/2/1:0)",
          chapterId: "poetics-ch-04",
          pageNumber: 142,
        },
        label: "Corner note",
      });

      await act(async () => {
        libraryListener?.({ kind: "annotations", bookId: "book-poetics-of-space" });
      });

      await vi.waitFor(() => {
        const updatedPoetics = screen.getByRole("article", { name: "The Poetics of Space" });
        expect(within(updatedPoetics).getByLabelText("6 Annotations")).toBeInTheDocument();
        const updatedRilke = screen.getByRole("article", { name: "Letters to a Young Poet" });
        expect(within(updatedRilke).getByText("52%")).toBeInTheDocument();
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

    const card = await screen.findByRole("article", { name: "Invisible Cities" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));

    const removeMenuBtn = await screen.findByRole("button", { name: /Remove Book/i });
    fireEvent.click(removeMenuBtn);

    const confirmDialog = await screen.findByRole("alertdialog", { name: /Remove Book/i });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: /^Remove$/i }));

    await vi.waitFor(() => {
      expect(spies.removeBook).toHaveBeenCalledWith("book-invisible-cities");
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Invisible Cities" })).not.toBeInTheDocument();
    });

    // Failed removeBook -> closes dialog and shows non-blocking error banner
    spies.removeBook.mockRejectedValueOnce(new Error("Disk write failed"));
    const secondCard = screen.getByRole("article", { name: "In Praise of Shadows" });
    fireEvent.click(within(secondCard).getByRole("button", { name: "Book options" }));
    fireEvent.click(await screen.findByRole("button", { name: /Remove Book/i }));
    const secondDialog = await screen.findByRole("alertdialog", { name: /Remove Book/i });
    fireEvent.click(within(secondDialog).getByRole("button", { name: /^Remove$/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Unable to remove book/i);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
