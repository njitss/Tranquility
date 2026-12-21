// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Book, Collection } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import { createFakeRepository, openBookCollectionMenu } from "./helpers/library-view-fixtures.js";

describe("LibraryView — collection options", () => {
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
});
