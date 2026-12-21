// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Book, Collection, ImportEpubBatchResult } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import {
  createFakeRepository,
  makeTestBook,
  testCollection,
} from "./helpers/library-view-fixtures.js";

describe("LibraryView — selection interactions", () => {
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
});
