// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Book, Collection } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import { createFakeRepository } from "./helpers/library-view-fixtures.js";

describe("LibraryView — deletion undo", () => {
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
});
