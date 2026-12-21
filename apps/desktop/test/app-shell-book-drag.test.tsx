// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { Book, Collection } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";
import {
  createDragDataTransfer,
  dispatchDragOver,
  installBridgeMock,
  renderLibraryShell,
  testBook,
  testCollection,
} from "./helpers/app-shell-fixtures.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("AppShell — book drag", () => {
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    canvasContextSpy.mockRestore();
  });

  it("adds a dragged single book to root and nested Collection rows without removing existing memberships", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
      testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
      testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-lanterns", "Lanterns at Dusk", ["col-alpha"]),
      testBook("book-harbor", "Harbor Sketches", []),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const lanternsCard = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const nestedRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(lanternsCard, { dataTransfer });
      expect(dispatchDragOver(nestedRow, dataTransfer).defaultPrevented).toBe(true);
      expect(nestedRow).toHaveAttribute("data-drop-target", "valid");
      expect(dataTransfer.dropEffect).toBe("copy");
      fireEvent.drop(nestedRow, { dataTransfer });
      fireEvent.dragEnd(lanternsCard, { dataTransfer });

      await vi.waitFor(() => {
        expect(assignSpy).toHaveBeenCalledWith(["book-lanterns"], "col-ceramics");
      });
      await vi.waitFor(async () => {
        expect((await repository.getBook("book-lanterns"))?.collectionIds).toEqual([
          "col-alpha",
          "col-ceramics",
        ]);
      });
      expect(nestedRow).not.toHaveAttribute("data-drop-target");

      const harborCard = within(main).getByRole("article", { name: "Harbor Sketches" });
      const rootRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      fireEvent.dragStart(harborCard, { dataTransfer });
      expect(dispatchDragOver(rootRow, dataTransfer).defaultPrevented).toBe(true);
      expect(rootRow).toHaveAttribute("data-drop-target", "valid");
      fireEvent.drop(rootRow, { dataTransfer });
      fireEvent.dragEnd(harborCard, { dataTransfer });

      await vi.waitFor(async () => {
        expect((await repository.getBook("book-harbor"))?.collectionIds).toEqual(["col-alpha"]);
      });
      expect((await repository.getBook("book-lanterns"))?.collectionIds).toEqual([
        "col-alpha",
        "col-ceramics",
      ]);
    } finally {
      restore();
    }
  });

  it("drags the whole selection with a visible selected count and skips books already in the target Collection", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
      testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-chosen-1", "Chosen One", ["col-beta"]),
      testBook("book-chosen-2", "Chosen Two", ["col-alpha"]),
      testBook("book-chosen-3", "Chosen Three", []),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const firstCard = await within(main).findByRole("article", { name: "Chosen One" });
      const secondCard = within(main).getByRole("article", { name: "Chosen Two" });
      const thirdCard = within(main).getByRole("article", { name: "Chosen Three" });
      fireEvent.click(within(firstCard).getByRole("button", { name: /Chosen One by / }), {
        metaKey: true,
      });
      fireEvent.click(within(secondCard).getByRole("button", { name: /Chosen Two by / }), {
        metaKey: true,
      });
      fireEvent.click(within(thirdCard).getByRole("button", { name: /Chosen Three by / }), {
        metaKey: true,
      });
      expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
        "3 selected",
      );

      const targetRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      const dataTransfer = createDragDataTransfer();
      fireEvent.dragStart(secondCard, { dataTransfer });
      expect(screen.getByRole("status", { name: "Dragging 3 selected books" })).toHaveTextContent(
        "3 selected",
      );
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      expect(targetRow).toHaveAttribute("data-drop-target", "valid");
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(secondCard, { dataTransfer });

      await vi.waitFor(() => {
        expect(assignSpy).toHaveBeenCalledTimes(1);
      });
      const [assignedIds, targetCollectionId] = assignSpy.mock.calls[0] ?? [];
      expect([...(assignedIds ?? [])].sort()).toEqual(["book-chosen-2", "book-chosen-3"]);
      expect(targetCollectionId).toBe("col-beta");
      await vi.waitFor(async () => {
        expect((await repository.getBook("book-chosen-1"))?.collectionIds).toEqual(["col-beta"]);
        expect((await repository.getBook("book-chosen-2"))?.collectionIds).toEqual([
          "col-alpha",
          "col-beta",
        ]);
        expect((await repository.getBook("book-chosen-3"))?.collectionIds).toEqual(["col-beta"]);
      });
      expect(screen.queryByRole("status", { name: /Dragging/ })).not.toBeInTheDocument();
      expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
        "3 selected",
      );
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("drags only an unselected book and clears the existing selection", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
      testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-selected-1", "Selected One", []),
      testBook("book-selected-2", "Selected Two", []),
      testBook("book-unselected", "Unselected Book", []),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const firstCard = await within(main).findByRole("article", { name: "Selected One" });
      const secondCard = within(main).getByRole("article", { name: "Selected Two" });
      const unselectedCard = within(main).getByRole("article", { name: "Unselected Book" });
      fireEvent.click(within(firstCard).getByRole("button", { name: /Selected One by / }), {
        metaKey: true,
      });
      fireEvent.click(within(secondCard).getByRole("button", { name: /Selected Two by / }), {
        metaKey: true,
      });
      expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
        "2 selected",
      );

      const targetRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      const dataTransfer = createDragDataTransfer();
      fireEvent.dragStart(unselectedCard, { dataTransfer });
      expect(screen.getByRole("status", { name: "Dragging 1 book" })).toHaveTextContent("1 book");
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("toolbar", { name: "Book selection actions" }),
        ).not.toBeInTheDocument();
      });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(unselectedCard, { dataTransfer });

      await vi.waitFor(() => {
        expect(assignSpy).toHaveBeenCalledWith(["book-unselected"], "col-beta");
      });
      expect((await repository.getBook("book-unselected"))?.collectionIds).toEqual(["col-beta"]);
      expect((await repository.getBook("book-selected-1"))?.collectionIds).toEqual([]);
      expect((await repository.getBook("book-selected-2"))?.collectionIds).toEqual([]);
      expect(screen.queryByRole("status", { name: /Dragging/ })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("auto-expands a collapsed Collection row on book drag hover and drops onto its nested child", async () => {
    const collections: Collection[] = [
      testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
      testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
      testCollection("col-philosophy", "Philosophy", null, "2026-11-20T10:00:00.000Z"),
      testCollection("col-inner", "Aesthetics", "col-philosophy", "2026-11-21T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-drag", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const philosophyRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.click(within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }));
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();

      const dataTransfer = createDragDataTransfer();
      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(philosophyRow, dataTransfer).defaultPrevented).toBe(true);
      expect(philosophyRow).toHaveAttribute("data-drop-target", "valid");
      expect(
        within(philosophyRow).getByRole("button", { name: "Expand Philosophy" }),
      ).toHaveAttribute("aria-expanded", "false");

      await vi.waitFor(
        () => {
          expect(
            within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }),
          ).toHaveAttribute("aria-expanded", "true");
          expect(within(nav).getByRole("button", { name: /^Aesthetics$/ })).toBeInTheDocument();
        },
        { timeout: 1500 },
      );

      const childRow = within(nav).getByRole("group", { name: "Collection Aesthetics" });
      expect(dispatchDragOver(childRow, dataTransfer).defaultPrevented).toBe(true);
      expect(childRow).toHaveAttribute("data-drop-target", "valid");
      fireEvent.drop(childRow, { dataTransfer });
      fireEvent.dragEnd(card, { dataTransfer });

      await vi.waitFor(async () => {
        expect((await repository.getBook("book-drag"))?.collectionIds).toEqual(["col-inner"]);
      });
      expect(screen.getByRole("heading", { name: "All Books" })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("silently skips books already assigned to the drop target Collection", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-assigned", "Lanterns at Dusk", ["col-alpha"])];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(card, { dataTransfer });

      await vi.waitFor(() => {
        expect(targetRow).not.toHaveAttribute("data-drop-target");
      });
      expect(assignSpy).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect((await repository.getBook("book-assigned"))?.collectionIds).toEqual(["col-alpha"]);
    } finally {
      restore();
    }
  });

  it("rejects All Books as a book drop target without changing memberships", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-unassigned", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const allBooks = within(nav).getByRole("button", { name: /^All Books/ });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(allBooks, dataTransfer).defaultPrevented).toBe(false);
      expect(allBooks).not.toHaveAttribute("data-drop-target");
      expect(dataTransfer.dropEffect).toBe("none");
      expect(
        within(nav).queryByRole("group", { name: "Top level drop target" }),
      ).not.toBeInTheDocument();
      fireEvent.drop(allBooks, { dataTransfer });
      fireEvent.dragEnd(card, { dataTransfer });

      await act(async () => {
        await Promise.resolve();
      });
      expect(assignSpy).not.toHaveBeenCalled();
      expect((await repository.getBook("book-unassigned"))?.collectionIds).toEqual([]);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("leaves memberships unchanged and shows non-blocking error feedback when a book drop fails", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-fail", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi
      .spyOn(repository, "assignBooksToCollection")
      .mockRejectedValueOnce(new Error("Disk write failed"));
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(card, { dataTransfer });

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Unable to add book to Collection.",
      );
      expect(assignSpy).toHaveBeenCalledWith(["book-fail"], "col-alpha");
      expect(targetRow).not.toHaveAttribute("data-drop-target");
      expect((await repository.getBook("book-fail"))?.collectionIds).toEqual([]);
      expect(within(main).getByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Dismiss Library notice" })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("drags a book from a child Collection preview in list view and refreshes the active Collection view", async () => {
    const collections: Collection[] = [
      testCollection("col-parent", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-child", "Phenomenology", "col-parent", "2026-11-02T10:00:00.000Z"),
      testCollection("col-target", "Ethics", null, "2026-11-03T10:00:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-child", "Being and Time", ["col-child"]),
      testBook("book-target", "After Virtue", ["col-target"]),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      fireEvent.click(await within(nav).findByRole("button", { name: /^Philosophy$/ }));
      expect(await within(main).findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Phenomenology\s+1 book$/ }),
      ).toBeInTheDocument();

      fireEvent.click(within(main).getByRole("radio", { name: "Editorial list view" }));
      const childSection = within(main).getByRole("region", { name: /^Phenomenology/ });
      const childPreviewItem = within(childSection).getByRole("listitem", {
        name: "Being and Time",
      });
      const parentRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(childPreviewItem, { dataTransfer });
      expect(dispatchDragOver(parentRow, dataTransfer).defaultPrevented).toBe(true);
      expect(parentRow).toHaveAttribute("data-drop-target", "valid");
      fireEvent.drop(parentRow, { dataTransfer });
      fireEvent.dragEnd(childPreviewItem, { dataTransfer });

      await vi.waitFor(() => {
        expect(within(main).getAllByRole("listitem", { name: "Being and Time" })).toHaveLength(2);
      });
      expect((await repository.getBook("book-child"))?.collectionIds).toEqual([
        "col-child",
        "col-parent",
      ]);
      expect(
        within(main).getByRole("heading", { name: /^Phenomenology\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /^All Books\s+2$/ })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("ignores drag starts from book options menu overlays and keeps the existing selection", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-overlay-1", "Selected One", []),
      testBook("book-overlay-2", "Selected Two", []),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const firstCard = await within(main).findByRole("article", { name: "Selected One" });
      const secondCard = within(main).getByRole("article", { name: "Selected Two" });
      fireEvent.click(within(firstCard).getByRole("button", { name: /Selected One by / }), {
        metaKey: true,
      });
      fireEvent.click(within(secondCard).getByRole("button", { name: /Selected Two by / }), {
        metaKey: true,
      });
      expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
        "2 selected",
      );

      fireEvent.click(within(firstCard).getByRole("button", { name: "Book options" }));
      const bookMenu = await screen.findByRole("dialog", { name: "Book options" });
      fireEvent.click(within(bookMenu).getByRole("button", { name: "Add to Collection" }));
      const collectionMenu = await screen.findByRole("dialog", { name: "Add to Collection" });
      fireEvent.click(within(collectionMenu).getByRole("button", { name: "New Collection" }));
      const overlayInput = await within(collectionMenu).findByLabelText("New Collection name");
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      for (const dragSource of [overlayInput, firstCard]) {
        fireEvent.dragStart(dragSource, { dataTransfer });
        expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
          "2 selected",
        );
        expect(screen.queryByRole("status", { name: /Dragging/ })).not.toBeInTheDocument();
        expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(false);
        expect(targetRow).not.toHaveAttribute("data-drop-target");
        fireEvent.drop(targetRow, { dataTransfer });
        fireEvent.dragEnd(dragSource, { dataTransfer });
      }

      expect(assignSpy).not.toHaveBeenCalled();
      expect((await repository.getBook("book-overlay-1"))?.collectionIds).toEqual([]);
      expect((await repository.getBook("book-overlay-2"))?.collectionIds).toEqual([]);
    } finally {
      restore();
    }
  });

  it("drops directly onto a collapsed Collection row after book hover auto-expands it", async () => {
    const collections: Collection[] = [
      testCollection("col-root", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-child", "Aesthetics", "col-root", "2026-11-02T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-collapsed", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const rootRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.click(within(rootRow).getByRole("button", { name: "Collapse Philosophy" }));
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();

      const dataTransfer = createDragDataTransfer();
      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(rootRow, dataTransfer).defaultPrevented).toBe(true);
      expect(rootRow).toHaveAttribute("data-drop-target", "valid");
      await vi.waitFor(
        () => {
          expect(
            within(rootRow).getByRole("button", { name: "Collapse Philosophy" }),
          ).toHaveAttribute("aria-expanded", "true");
        },
        { timeout: 1500 },
      );

      fireEvent.drop(rootRow, { dataTransfer });
      fireEvent.dragEnd(card, { dataTransfer });

      await vi.waitFor(async () => {
        expect((await repository.getBook("book-collapsed"))?.collectionIds).toEqual(["col-root"]);
      });
      expect(screen.queryByRole("status", { name: /Dragging/ })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("clears book drag preview, drop target, and pending hover expansion when a drag is cancelled", async () => {
    const collections: Collection[] = [
      testCollection("col-root", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-child", "Aesthetics", "col-root", "2026-11-02T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-cancel", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const rootRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.click(within(rootRow).getByRole("button", { name: "Collapse Philosophy" }));
      const dataTransfer = createDragDataTransfer();
      vi.useFakeTimers();

      fireEvent.dragStart(card, { dataTransfer });
      expect(screen.getByRole("status", { name: "Dragging 1 book" })).toBeInTheDocument();
      expect(dispatchDragOver(rootRow, dataTransfer).defaultPrevented).toBe(true);
      expect(rootRow).toHaveAttribute("data-drop-target", "valid");

      fireEvent.dragEnd(card, { dataTransfer });
      expect(screen.queryByRole("status", { name: /Dragging/ })).not.toBeInTheDocument();
      expect(rootRow).not.toHaveAttribute("data-drop-target");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(650);
      });
      expect(within(rootRow).getByRole("button", { name: "Expand Philosophy" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();
      expect(assignSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      restore();
    }
  });

  it("clears an unfinished book drag before starting a Collection drag", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
      testCollection("col-ceramics", "Ceramics", null, "2026-11-18T11:30:00.000Z"),
    ];
    const books: Book[] = [testBook("book-unfinished", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const moveSpy = vi.spyOn(repository, "moveCollection");
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const sourceRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      expect(dataTransfer.dropEffect).toBe("copy");

      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      expect(dataTransfer.dropEffect).toBe("move");
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      await vi.waitFor(() => {
        expect(moveSpy).toHaveBeenCalledWith("col-ceramics", { parentId: "col-alpha" });
      });
      expect(assignSpy).not.toHaveBeenCalled();
      expect((await repository.getBook("book-unfinished"))?.collectionIds).toEqual([]);
    } finally {
      restore();
    }
  });
});
