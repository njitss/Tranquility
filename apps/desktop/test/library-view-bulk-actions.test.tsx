// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Book, Collection } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import {
  createFakeRepository,
  makeTestBook,
  openBookCollectionMenu,
  testCollection,
} from "./helpers/library-view-fixtures.js";

describe("LibraryView — bulk actions", () => {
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
});
