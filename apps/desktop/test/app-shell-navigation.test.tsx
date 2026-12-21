// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Collection, LibraryRepository } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";
import {
  installBridgeMock,
  openCollectionOptions,
  renderLibraryShell,
  testCollection,
} from "./helpers/app-shell-fixtures.js";
import { TEST_BOOKS, createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("AppShell — navigation", () => {
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    canvasContextSpy.mockRestore();
  });

  it("renders Library after choosing it and filters books by Collection and All Books", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const titlebar = screen.getByTestId("window-titlebar");
      expect(within(titlebar).queryByText("Tranquility")).not.toBeInTheDocument();

      const sidebar = await screen.findByRole("complementary", { name: /library sidebar/i });
      expect(within(sidebar).getByText("Tranquility")).toBeInTheDocument();
      expect(within(sidebar).queryByText("Reading Room")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("E-Books")).not.toBeInTheDocument();

      const nav = within(sidebar).getByRole("navigation", { name: /library/i });
      expect(within(nav).queryByText("Tranquility")).not.toBeInTheDocument();
      const libraryToggle = within(nav).getByRole("button", { name: /^Library$/i });
      expect(libraryToggle).toHaveAttribute("aria-expanded", "true");
      expect(within(nav).getByText("Collections")).toBeInTheDocument();

      const allBooksButton = await within(nav).findByRole("button", { name: /All Books.*4/i });
      expect(allBooksButton).toHaveTextContent("4");

      const craftButton = await within(nav).findByRole("button", {
        name: /^Craft & Design/,
      });
      expect(craftButton.textContent).toBe("Craft & Design");

      expect(await screen.findByText("Lanterns at Dusk")).toBeInTheDocument();
      expect(screen.getByText("Harbor Sketches")).toBeInTheDocument();

      fireEvent.click(craftButton);

      expect(await screen.findByText("Harbor Sketches")).toBeInTheDocument();
      expect(screen.queryByText("Lanterns at Dusk")).not.toBeInTheDocument();

      fireEvent.click(allBooksButton);

      expect(await screen.findByText("Lanterns at Dusk")).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("renders nested Collections as a creation-ordered tree with accessible chevrons, selection, and transient expansion", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-studio", "Studio", "col-beta", "2026-11-20T10:00:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-21T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      const { unmount } = renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      const fieldRow = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const craftRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      expect(
        fieldRow.compareDocumentPosition(craftRow) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        within(nav).queryByRole("button", { name: /Expand|Collapse Field Notes/ }),
      ).not.toBeInTheDocument();

      const collapseCraft = within(craftRow).getByRole("button", {
        name: "Collapse Craft & Design",
      });
      expect(collapseCraft).toHaveAttribute("aria-expanded", "true");

      const ceramicsButton = within(nav).getByRole("button", { name: /^Ceramics$/ });
      const studioButton = within(nav).getByRole("button", { name: /^Studio$/ });
      const glazeButton = within(nav).getByRole("button", { name: /^Glaze$/ });
      const craftItem = craftRow.closest("li");
      const ceramicsItem = ceramicsButton.closest("li");
      const craftChildList = ceramicsButton.closest("ul");
      const glazeChildList = glazeButton.closest("ul");
      expect(craftItem).not.toBeNull();
      expect(ceramicsItem).not.toBeNull();
      expect(craftChildList).not.toBeNull();
      expect(glazeChildList).not.toBeNull();
      expect(craftItem).toContainElement(craftChildList);
      expect(ceramicsItem).toContainElement(glazeChildList);
      expect(
        ceramicsButton.compareDocumentPosition(studioButton) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(within(nav).getByRole("button", { name: "Collapse Ceramics" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );

      const ceramicsRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
      const { menu } = await openCollectionOptions(ceramicsRow, "Ceramics");
      const renameItem = within(menu).getByRole("button", {
        name: "Rename Collection Ceramics",
      });
      const newInsideItem = within(menu).getByRole("button", {
        name: "New Collection Inside Ceramics",
      });
      const moveItem = within(menu).getByRole("button", {
        name: "Move Collection Ceramics",
      });
      const deleteItem = within(menu).getByRole("button", {
        name: "Delete Collection Ceramics",
      });
      expect(moveItem).toHaveTextContent("Move Collection…");
      for (const [before, after] of [
        [renameItem, newInsideItem],
        [newInsideItem, moveItem],
        [moveItem, deleteItem],
      ] as const) {
        expect(
          before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      }
      fireEvent.keyDown(document, { key: "Escape" });

      fireEvent.click(ceramicsButton);
      expect(await screen.findByRole("heading", { name: "Ceramics" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /^Ceramics$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );

      fireEvent.click(collapseCraft);
      expect(
        within(craftRow).getByRole("button", { name: "Expand Craft & Design" }),
      ).toHaveAttribute("aria-expanded", "false");
      expect(within(nav).queryByRole("button", { name: /^Ceramics$/ })).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Ceramics" })).toBeInTheDocument();

      fireEvent.click(within(craftRow).getByRole("button", { name: "Expand Craft & Design" }));
      expect(within(nav).getByRole("button", { name: /^Ceramics$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );

      fireEvent.click(within(craftRow).getByRole("button", { name: "Collapse Craft & Design" }));
      unmount();
      renderLibraryShell(<AppShell repository={repository} />);
      const remountedNav = await screen.findByRole("navigation", { name: /library/i });
      const remountedCraftRow = await within(remountedNav).findByRole("group", {
        name: "Collection Craft & Design",
      });
      expect(
        within(remountedCraftRow).getByRole("button", { name: "Collapse Craft & Design" }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(
        await within(remountedNav).findByRole("button", { name: /^Ceramics$/ }),
      ).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("organizes parent, child, grandchild, and leaf Collection rows with accessible expand controls and nested forms", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-fiction", "Fiction", null, "2026-12-01T00:00:00.000Z"),
        testCollection(
          "col-harry-potter",
          "Harry Potter",
          "col-fiction",
          "2026-12-01T00:00:01.000Z",
        ),
        testCollection("col-test-nested", "test", "col-harry-potter", "2026-12-01T00:00:02.000Z"),
        testCollection("col-test-root", "test", null, "2026-12-01T00:00:03.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const fictionRow = await within(nav).findByRole("group", { name: "Collection Fiction" });
      const harryRow = within(nav).getByRole("group", { name: "Collection Harry Potter" });
      const rootList = within(nav).getByRole("list", { name: "Collections" });
      const testRows = within(nav).getAllByRole("group", { name: "Collection test" });
      expect(testRows).toHaveLength(2);
      const rootTestRow = testRows.find((row) => row.closest("ul") === rootList);
      const nestedTestRow = testRows.find((row) => row.closest("ul") !== rootList);
      if (!rootTestRow || !nestedTestRow) {
        throw new Error("Expected root and nested leaf Collection rows");
      }

      const harryList = harryRow.closest("ul");
      const nestedTestList = nestedTestRow.closest("ul");
      expect(harryList).not.toBeNull();
      expect(nestedTestList).not.toBeNull();
      expect(harryList).not.toBe(rootList);
      expect(nestedTestList).not.toBe(harryList);
      expect(fictionRow.closest("li")).toContainElement(harryList);
      expect(harryRow.closest("li")).toContainElement(nestedTestList);
      expect(rootTestRow.closest("ul")).toBe(rootList);

      const fictionToggle = within(fictionRow).getByRole("button", { name: "Collapse Fiction" });
      const harryToggle = within(harryRow).getByRole("button", {
        name: "Collapse Harry Potter",
      });
      expect(fictionToggle).toHaveAttribute("aria-expanded", "true");
      expect(harryToggle).toHaveAttribute("aria-expanded", "true");
      expect((fictionRow.firstElementChild as HTMLElement).firstElementChild).toBe(fictionToggle);
      expect((harryRow.firstElementChild as HTMLElement).firstElementChild).toBe(harryToggle);

      for (const row of [nestedTestRow, rootTestRow]) {
        const rowBody = row.firstElementChild as HTMLElement;
        const toggleSlot = rowBody.firstElementChild as HTMLElement;
        expect(
          within(row).queryByRole("button", { name: /Expand|Collapse/ }),
        ).not.toBeInTheDocument();
        expect(toggleSlot.tagName).toBe("SPAN");
        expect(toggleSlot).toHaveAttribute("aria-hidden", "true");
        const iconAndName = rowBody.children[1] as HTMLElement;
        expect(iconAndName).toContainElement(
          within(row).getByRole("button", { name: "Change icon for Collection test" }),
        );
        const nameButton = within(row).getByRole("button", { name: /^test$/ });
        expect(iconAndName).toContainElement(nameButton);
        expect(nameButton).toHaveClass("justify-start");
      }

      fireEvent.click(
        within(harryRow).getByRole("button", { name: "New Collection Inside Harry Potter" }),
      );
      expect(
        within(harryRow.closest("li") as HTMLElement).getByLabelText("Collection name"),
      ).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("renders legacy Collections beyond three levels readable and operable", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-level-1", "Level 1", null, "2026-12-01T00:00:01.000Z"),
        testCollection("col-level-2", "Level 2", "col-level-1", "2026-12-01T00:00:02.000Z"),
        testCollection("col-level-3", "Level 3", "col-level-2", "2026-12-01T00:00:03.000Z"),
        testCollection("col-level-4", "Level 4", "col-level-3", "2026-12-01T00:00:04.000Z"),
        testCollection("col-level-5", "Level 5", "col-level-4", "2026-12-01T00:00:05.000Z"),
        testCollection("col-level-6", "Level 6", "col-level-5", "2026-12-01T00:00:06.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      const levelButtons = Array.from({ length: 6 }, (_, index) =>
        within(nav).getByRole("button", { name: new RegExp(`^Level ${index + 1}$`) }),
      );
      expect(levelButtons).toHaveLength(6);
      for (let level = 2; level <= 6; level += 1) {
        const childList = levelButtons[level - 1]?.closest("ul");
        expect(childList, `Level ${level} nested list`).not.toBeNull();
      }
      for (let level = 1; level <= 5; level += 1) {
        expect(
          within(nav).getByRole("button", { name: `Collapse Level ${level}` }),
        ).toHaveAttribute("aria-expanded", "true");
      }
      expect(
        within(nav).queryByRole("button", { name: /Expand|Collapse Level 6/ }),
      ).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("collapses and expands LibrarySidebar while preserving navigation toggle", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");

      const collapseBtn = screen.getByRole("button", { name: /Collapse sidebar/i });
      expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(collapseBtn);

      const expandBtn = screen.getByRole("button", { name: /Expand sidebar/i });
      expect(expandBtn).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("button", { name: /^Library$/i })).not.toBeInTheDocument();

      fireEvent.click(expandBtn);

      expect(screen.getByRole("button", { name: /Collapse sidebar/i })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.getByRole("button", { name: /All Books/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Voice Design/i })).toHaveClass("justify-start");
      expect(screen.getByRole("button", { name: /^Settings$/ })).toHaveClass("justify-start");
    } finally {
      restore();
    }
  });

  it("shows empty Collection state and creates a Collection from Add and inline + form", async () => {
    const baseRepo = createTestLibraryRepository();
    const emptyCollections: Collection[] = [];
    const emptyRepo: LibraryRepository = {
      ...baseRepo,
      listBooks: (query) => baseRepo.listBooks(query),
      getBook: (bookId) => baseRepo.getBook(bookId),
      listCollections: vi.fn(async () => [...emptyCollections]),
      createCollection: vi.fn(async ({ name }) => {
        const created: Collection = {
          id: `col-${emptyCollections.length + 1}`,
          name: name.trim(),
          parentId: null,
          createdAt: "2026-12-10T10:00:00.000Z",
        };
        emptyCollections.push(created);
        return created;
      }),
    };
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={emptyRepo} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      expect(await within(nav).findByText("No collections yet")).toBeInTheDocument();
      fireEvent.click(within(nav).getByRole("button", { name: /^Add$/i }));

      const input = within(nav).getByLabelText("Collection name");
      fireEvent.change(input, { target: { value: "   " } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);
      expect(emptyRepo.createCollection).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: "Architecture" } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);

      const createdBtn = await within(nav).findByRole("button", { name: /^Architecture/ });
      expect(createdBtn.textContent).toBe("Architecture");
      expect(within(nav).queryByText("No collections yet")).not.toBeInTheDocument();
      expect(emptyRepo.createCollection).toHaveBeenCalledWith({ name: "Architecture" });

      fireEvent.click(within(nav).getByRole("button", { name: "New collection" }));
      const nextInput = within(nav).getByLabelText("Collection name");
      fireEvent.change(nextInput, { target: { value: "Poetry" } });
      fireEvent.submit(nextInput.closest("form") as HTMLFormElement);

      expect(await within(nav).findByRole("button", { name: /^Poetry/ })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("opens on Home with a collapsed sidebar, resumes the recent book, and navigates Home, Library, and Voice Design", async () => {
    const repository = createTestLibraryRepository();
    const onOpenBook = vi.fn();
    const { restore } = installBridgeMock();

    try {
      render(<AppShell repository={repository} onOpenBook={onOpenBook} />);

      expect(
        await screen.findByRole("heading", { level: 1, name: "Tranquility" }),
      ).toBeInTheDocument();
      expect(screen.getByText("Select a space to begin")).toBeInTheDocument();

      const sidebar = await screen.findByRole("complementary", { name: /library sidebar/i });
      expect(sidebar).toHaveClass("w-16");
      const homeButton = within(sidebar).getByRole("button", { name: "Home" });
      expect(homeButton).toHaveAttribute("aria-current", "page");
      expect(within(sidebar).getByRole("button", { name: /Expand sidebar/i })).toBeInTheDocument();

      const continueCard = await screen.findByRole("button", {
        name: "Continue reading Lanterns at Dusk by Clara Vance, 20% complete",
      });
      fireEvent.click(continueCard);
      expect(onOpenBook).toHaveBeenCalledWith("book-sample-1");

      const main = screen.getByRole("main");
      fireEvent.click(within(main).getByRole("button", { name: "Voice Design" }));
      expect(await screen.findByTestId("saved-voices-section")).toBeInTheDocument();
      expect(within(sidebar).getByRole("button", { name: "Home" })).not.toHaveAttribute(
        "aria-current",
      );

      fireEvent.click(within(sidebar).getByRole("button", { name: "Home" }));
      expect(
        await screen.findByRole("heading", { level: 1, name: "Tranquility" }),
      ).toBeInTheDocument();

      fireEvent.click(within(main).getByRole("button", { name: "Library" }));
      expect(await within(main).findByRole("heading", { name: "All Books" })).toBeInTheDocument();
      expect(within(sidebar).getByRole("button", { name: "Home" })).not.toHaveAttribute(
        "aria-current",
      );

      fireEvent.click(within(sidebar).getByRole("button", { name: "Home" }));
      fireEvent.click(within(sidebar).getByRole("button", { name: /Expand sidebar/i }));
      expect(within(sidebar).getByRole("button", { name: /^Home$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );
    } finally {
      restore();
    }
  });

  it("does not render the Continue Reading hover card when no book has been opened", async () => {
    const unreadBooks = TEST_BOOKS.map((book) => ({
      ...book,
      progressPercent: 0,
      lastOpenedAt: null,
    }));
    const repository = createTestLibraryRepository({ books: unreadBooks });
    const { restore } = installBridgeMock();

    try {
      render(<AppShell repository={repository} />);
      await screen.findByRole("heading", { level: 1, name: "Tranquility" });
      const sidebar = await screen.findByRole("complementary", { name: /library sidebar/i });
      fireEvent.click(within(sidebar).getByRole("button", { name: /Expand sidebar/i }));
      await within(sidebar).findByRole("button", { name: /^All Books\s+4$/ });

      const libraryButton = within(screen.getByRole("main")).getByRole("button", {
        name: "Library",
      });
      fireEvent.focus(libraryButton);
      fireEvent.mouseEnter(libraryButton);
      expect(screen.queryByTestId("home-continue-reading-popover")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Continue reading/i })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });
});
