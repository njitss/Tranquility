// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Book, Collection } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import { TEST_BOOKS } from "./helpers/library-fixtures.js";
import {
  clickWithPointerSequence,
  createFakeRepository,
  openBookCollectionMenu,
  testCollection,
} from "./helpers/library-view-fixtures.js";

describe("LibraryView — add to collection", () => {
  it("renders the full Collection tree in Add to Collection with hierarchy toggling, removal, and pending disable", async () => {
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
});
