// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Book, Collection, LibraryChangeEvent } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import {
  BOOK_SPINE_SHADOW_CLASS,
  COVER_TONE_STYLES,
} from "../src/renderer/src/views/library/coverTones.js";
import { createTestBridge, installTestBridge } from "./helpers/bridge-factory.js";
import {
  createFakeRepository,
  makeTestBook,
  openBookCollectionMenu,
} from "./helpers/library-view-fixtures.js";

describe("LibraryView — browsing", () => {
  it("renders compact Continue Reading shell Card for the most recently read book and opens it on Resume", async () => {
    const { repository } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const hero = await screen.findByRole("region", { name: /Continue Reading/i });
    expect(within(hero).getByText("CONTINUE READING")).toBeInTheDocument();
    expect(within(hero).getByText("Lanterns at Dusk — Clara Vance")).toBeInTheDocument();
    const progressReadout = within(hero).getByText(/II\. Quiet Corners · p\. 12 of 60/);
    expect(progressReadout).toBeInTheDocument();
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

    const hero = await screen.findByRole("region", { name: /Continue Reading/i });
    const sortSelect = screen.getByLabelText(/Sort books/i);
    const toolbar = sortSelect.parentElement;
    expect(toolbar).toContainElement(screen.getByRole("radiogroup", { name: "Library view mode" }));
    expect(toolbar).toContainElement(screen.getByRole("button", { name: /Import EPUB/i }));
    expect(hero.compareDocumentPosition(sortSelect)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const importButton = screen.getByRole("button", { name: /Import EPUB/i });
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
    let libraryListener: ((event: LibraryChangeEvent) => void) | null = null;
    const unsubscribe = vi.fn();

    const restoreBridge = installTestBridge(
      createTestBridge({
        onLibraryChanged: vi.fn((listener: (event: LibraryChangeEvent) => void) => {
          libraryListener = listener;
          return unsubscribe;
        }),
      }),
    );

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
      restoreBridge();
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

  it("refreshes progress and annotation counts when onLibraryChanged broadcasts", async () => {
    const { repository } = createFakeRepository();
    let libraryListener: ((event: LibraryChangeEvent) => void) | null = null;
    const unsubscribe = vi.fn();

    const restoreBridge = installTestBridge(
      createTestBridge({
        onLibraryChanged: vi.fn((listener: (event: LibraryChangeEvent) => void) => {
          libraryListener = listener;
          return unsubscribe;
        }),
      }),
    );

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
      restoreBridge();
    }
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
});
