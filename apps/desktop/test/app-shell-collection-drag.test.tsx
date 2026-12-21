// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { Book, Collection, LibraryChangeEvent } from "@tranquility/shared";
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

describe("AppShell — collection drag", () => {
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    canvasContextSpy.mockRestore();
  });

  it("reparents a Collection by dragging its sidebar row onto another Collection row", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-studio", "Studio", "col-beta", "2026-11-20T10:00:00.000Z"),
        testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-21T10:00:00.000Z"),
        testCollection("col-plates", "Plates", "col-alpha", "2026-11-22T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      expect(targetRow).toHaveAttribute("data-drop-target", "valid");
      expect(dataTransfer.dropEffect).toBe("move");

      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      await vi.waitFor(() => {
        const fieldRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
        const ceramicsRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
        expect(fieldRow.closest("li")).toContainElement(ceramicsRow);
      });

      expect(targetRow).not.toHaveAttribute("data-drop-target");
      expect(
        (await repository.listCollections()).find((collection) => collection.id === "col-ceramics")
          ?.parentId,
      ).toBe("col-alpha");
      const ceramicsButton = within(nav).getByRole("button", { name: /^Ceramics$/ });
      const glazeButton = within(nav).getByRole("button", { name: /^Glaze$/ });
      const platesButton = within(nav).getByRole("button", { name: /^Plates$/ });
      expect(ceramicsButton.closest("li")).toContainElement(glazeButton.closest("li"));
      expect(ceramicsButton.closest("ul")).toBe(platesButton.closest("ul"));
      expect(
        ceramicsButton.compareDocumentPosition(platesButton) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      const craftRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      expect(
        within(nav)
          .getByRole("button", { name: /^Studio$/ })
          .closest("ul"),
      ).toBe(craftRow.closest("li")?.querySelector("ul"));
    } finally {
      restore();
    }
  });

  it("promotes a dragged Collection to the top level through the compact Top level drop target", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-studio", "Studio", "col-beta", "2026-11-20T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const dataTransfer = createDragDataTransfer();
      expect(
        within(nav).queryByRole("group", { name: "Top level drop target" }),
      ).not.toBeInTheDocument();

      fireEvent.dragStart(sourceRow, { dataTransfer });
      const topLevelTarget = within(nav).getByRole("group", {
        name: "Top level drop target",
      });
      expect(topLevelTarget).toHaveTextContent("Top level");
      expect(topLevelTarget).toHaveClass("absolute");
      const rootList = within(nav).getByRole("list", { name: "Collections" });
      expect(
        topLevelTarget.compareDocumentPosition(rootList) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      expect(dispatchDragOver(topLevelTarget, dataTransfer).defaultPrevented).toBe(true);
      expect(topLevelTarget).toHaveAttribute("data-drop-target", "valid");
      expect(dataTransfer.dropEffect).toBe("move");
      fireEvent.drop(topLevelTarget, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      await vi.waitFor(() => {
        expect(
          within(nav)
            .getByRole("button", { name: /^Ceramics$/ })
            .closest("ul"),
        ).toBe(rootList);
      });
      expect(
        within(nav).queryByRole("group", { name: "Top level drop target" }),
      ).not.toBeInTheDocument();
      expect(
        (await repository.listCollections()).find((collection) => collection.id === "col-ceramics")
          ?.parentId,
      ).toBeNull();
      const rootButtons = within(rootList).getAllByRole("button", {
        name: /^(Field Notes|Craft & Design|Ceramics)$/,
      });
      expect(rootButtons.map((button) => button.textContent)).toEqual([
        "Field Notes",
        "Craft & Design",
        "Ceramics",
      ]);
    } finally {
      restore();
    }
  });

  it("auto-expands a collapsed Collection after a brief hover during drag without changing selection", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-philosophy", "Philosophy", null, "2026-11-20T10:00:00.000Z"),
        testCollection("col-inner", "Aesthetics", "col-philosophy", "2026-11-21T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      fireEvent.click(await within(nav).findByRole("button", { name: /^Ceramics$/ }));
      expect(await screen.findByRole("heading", { name: "Ceramics" })).toBeInTheDocument();

      const philosophyRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.click(within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }));
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();

      const sourceRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
      const dataTransfer = createDragDataTransfer();
      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(dispatchDragOver(philosophyRow, dataTransfer).defaultPrevented).toBe(true);
      expect(philosophyRow).toHaveAttribute("data-drop-target", "valid");
      expect(
        within(philosophyRow).getByRole("button", { name: "Expand Philosophy" }),
      ).toHaveAttribute("aria-expanded", "false");
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /^Ceramics$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );

      await vi.waitFor(
        () => {
          expect(
            within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }),
          ).toHaveAttribute("aria-expanded", "true");
          expect(within(nav).getByRole("button", { name: /^Aesthetics$/ })).toBeInTheDocument();
        },
        { timeout: 1500 },
      );
      expect(screen.getByRole("heading", { name: "Ceramics" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /^Ceramics$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );

      const childRow = within(nav).getByRole("group", { name: "Collection Aesthetics" });
      expect(dispatchDragOver(childRow, dataTransfer).defaultPrevented).toBe(true);
      expect(childRow).toHaveAttribute("data-drop-target", "valid");
      fireEvent.drop(childRow, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      await vi.waitFor(() => {
        expect(
          within(nav).getByRole("group", { name: "Collection Philosophy" }).closest("li"),
        ).toContainElement(
          within(nav).getByRole("group", { name: "Collection Ceramics" }).closest("li"),
        );
      });
      expect(
        (await repository.listCollections()).find((collection) => collection.id === "col-ceramics")
          ?.parentId,
      ).toBe("col-inner");
    } finally {
      restore();
    }
  });

  it("rejects self, descendant, and depth-cap-violating Collection drops with an invalid target indication", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-20T10:00:00.000Z"),
        testCollection("col-philosophy", "Philosophy", null, "2026-11-21T10:00:00.000Z"),
        testCollection("col-inner", "Aesthetics", "col-philosophy", "2026-11-22T10:00:00.000Z"),
      ],
    });
    const moveSpy = vi.spyOn(repository, "moveCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const currentParentRow = within(nav).getByRole("group", {
        name: "Collection Craft & Design",
      });
      const descendantRow = within(nav).getByRole("group", { name: "Collection Glaze" });
      const depthTargetRow = within(nav).getByRole("group", { name: "Collection Aesthetics" });
      const dataTransfer = createDragDataTransfer();

      for (const invalidTarget of [sourceRow, currentParentRow, descendantRow, depthTargetRow]) {
        fireEvent.dragStart(sourceRow, { dataTransfer });
        expect(dispatchDragOver(invalidTarget, dataTransfer).defaultPrevented).toBe(false);
        expect(invalidTarget).toHaveAttribute("data-drop-target", "invalid");
        expect(dataTransfer.dropEffect).toBe("none");
        fireEvent.drop(invalidTarget, { dataTransfer });
        fireEvent.dragEnd(sourceRow, { dataTransfer });
        expect(invalidTarget).not.toHaveAttribute("data-drop-target");
      }

      expect(moveSpy).not.toHaveBeenCalled();
      expect(
        (await repository.listCollections()).find((collection) => collection.id === "col-ceramics")
          ?.parentId,
      ).toBe("col-beta");
      expect(
        within(nav).getByRole("group", { name: "Collection Craft & Design" }).closest("li"),
      ).toContainElement(
        within(nav).getByRole("group", { name: "Collection Ceramics" }).closest("li"),
      );
    } finally {
      restore();
    }
  });

  it("leaves the Collection hierarchy unchanged and shows non-blocking feedback when a dragged move fails", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-studio", "Studio", "col-beta", "2026-11-20T10:00:00.000Z"),
      ],
    });
    const moveSpy = vi
      .spyOn(repository, "moveCollection")
      .mockRejectedValueOnce(new Error("Disk write failed"));
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      expect(await screen.findByRole("alert")).toHaveTextContent("Unable to move Collection.");
      expect(moveSpy).toHaveBeenCalledWith("col-ceramics", { parentId: "col-alpha" });
      expect(
        within(nav).queryByRole("group", { name: "Top level drop target" }),
      ).not.toBeInTheDocument();
      expect(targetRow).not.toHaveAttribute("data-drop-target");
      expect(
        (await repository.listCollections()).find((collection) => collection.id === "col-ceramics")
          ?.parentId,
      ).toBe("col-beta");
      const craftRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      const ceramicsButton = within(nav).getByRole("button", { name: /^Ceramics$/ });
      const studioButton = within(nav).getByRole("button", { name: /^Studio$/ });
      expect(craftRow.closest("li")).toContainElement(ceramicsButton.closest("li"));
      expect(
        ceramicsButton.compareDocumentPosition(studioButton) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    } finally {
      restore();
    }
  });

  it("keeps the active Collection selected and refreshes breadcrumbs and child previews after dragged moves", async () => {
    const collections: Collection[] = [
      testCollection("col-philosophy", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection(
        "col-phenomenology",
        "Phenomenology",
        "col-philosophy",
        "2026-11-02T10:00:00.000Z",
      ),
      testCollection(
        "col-spatiality",
        "Spatiality",
        "col-phenomenology",
        "2026-11-03T10:00:00.000Z",
      ),
      testCollection("col-ethics", "Ethics", null, "2026-11-04T10:00:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-phen-1", "Being and Time", ["col-phenomenology"]),
      testBook("book-spatial-1", "Space and Place", ["col-spatiality"]),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      fireEvent.click(await within(nav).findByRole("button", { name: /^Phenomenology$/ }));
      expect(
        await within(main).findByRole("heading", { name: "Phenomenology" }),
      ).toBeInTheDocument();
      const initialBreadcrumb = within(main).getByRole("navigation", { name: "Breadcrumb" });
      expect(
        within(initialBreadcrumb)
          .getAllByRole("listitem")
          .map((item) => item.textContent?.trim()),
      ).toEqual(["Philosophy", "Phenomenology"]);
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();

      const dataTransfer = createDragDataTransfer();
      const phenomRow = within(nav).getByRole("group", { name: "Collection Phenomenology" });
      const ethicsRow = within(nav).getByRole("group", { name: "Collection Ethics" });
      fireEvent.dragStart(phenomRow, { dataTransfer });
      expect(dispatchDragOver(ethicsRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(ethicsRow, { dataTransfer });
      fireEvent.dragEnd(phenomRow, { dataTransfer });

      await vi.waitFor(() => {
        const breadcrumb = within(main).getByRole("navigation", { name: "Breadcrumb" });
        expect(
          within(breadcrumb)
            .getAllByRole("listitem")
            .map((item) => item.textContent?.trim()),
        ).toEqual(["Ethics", "Phenomenology"]);
      });
      expect(within(nav).getByRole("button", { name: /^Phenomenology$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(
        within(nav).getByRole("group", { name: "Collection Ethics" }).closest("li"),
      ).toContainElement(
        within(nav).getByRole("group", { name: "Collection Phenomenology" }).closest("li"),
      );

      const spatialityRow = within(nav).getByRole("group", { name: "Collection Spatiality" });
      const philosophyRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.dragStart(spatialityRow, { dataTransfer });
      expect(dispatchDragOver(philosophyRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(philosophyRow, { dataTransfer });
      fireEvent.dragEnd(spatialityRow, { dataTransfer });

      await vi.waitFor(() => {
        expect(
          within(nav).getByRole("group", { name: "Collection Philosophy" }).closest("li"),
        ).toContainElement(
          within(nav).getByRole("group", { name: "Collection Spatiality" }).closest("li"),
        );
      });
      expect(
        await within(main).findByRole("heading", { name: "Phenomenology" }),
      ).toBeInTheDocument();
      expect(
        within(main).queryByRole("heading", { name: /^Spatiality\s/ }),
      ).not.toBeInTheDocument();

      fireEvent.click(within(nav).getByRole("button", { name: /^Ethics$/ }));
      expect(await within(main).findByRole("heading", { name: "Ethics" })).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Phenomenology\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(within(main).getByText("Being and Time")).toBeInTheDocument();
      expect(within(main).queryByText("Space and Place")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("cancels hover auto-expand and clears drag state when a drag ends without dropping", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-philosophy", "Philosophy", null, "2026-11-20T10:00:00.000Z"),
        testCollection("col-inner", "Aesthetics", "col-philosophy", "2026-11-21T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const philosophyRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.click(within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }));
      const dataTransfer = createDragDataTransfer();

      vi.useFakeTimers();
      try {
        fireEvent.dragStart(sourceRow, { dataTransfer });
        expect(
          within(nav).getByRole("group", { name: "Top level drop target" }),
        ).toBeInTheDocument();
        expect(dispatchDragOver(philosophyRow, dataTransfer).defaultPrevented).toBe(true);
        expect(philosophyRow).toHaveAttribute("data-drop-target", "valid");

        fireEvent.dragLeave(philosophyRow, { relatedTarget: nav });
        expect(philosophyRow).not.toHaveAttribute("data-drop-target");
        await act(async () => {
          await vi.advanceTimersByTimeAsync(650);
        });
        expect(
          within(philosophyRow).getByRole("button", { name: "Expand Philosophy" }),
        ).toHaveAttribute("aria-expanded", "false");
        expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();

        fireEvent.dragEnd(sourceRow, { dataTransfer });
        expect(
          within(nav).queryByRole("group", { name: "Top level drop target" }),
        ).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    } finally {
      restore();
    }
  });

  it("blocks new drags while a dragged Collection move is in flight", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
      ],
    });
    const originalMove = repository.moveCollection.bind(repository);
    let resolveMove: (() => Promise<void>) | undefined;
    vi.spyOn(repository, "moveCollection").mockImplementationOnce(
      (collectionId, input) =>
        new Promise<Collection>((resolve) => {
          resolveMove = async () => {
            resolve(await originalMove(collectionId, input));
          };
        }),
    );
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      await vi.waitFor(() => {
        expect(sourceRow).toHaveAttribute("draggable", "false");
      });
      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(
        within(nav).queryByRole("group", { name: "Top level drop target" }),
      ).not.toBeInTheDocument();

      await act(async () => {
        await resolveMove?.();
      });
      await vi.waitFor(() => {
        expect(within(nav).getByRole("group", { name: "Collection Ceramics" })).toHaveAttribute(
          "draggable",
          "true",
        );
      });
      expect(
        within(nav).getByRole("group", { name: "Collection Field Notes" }).closest("li"),
      ).toContainElement(
        within(nav).getByRole("group", { name: "Collection Ceramics" }).closest("li"),
      );
    } finally {
      restore();
    }
  });

  it("auto-expands active Collection ancestors when a Library refresh moves the active Collection under a collapsed branch", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-studio", "Studio", null, "2026-11-20T10:00:00.000Z"),
      ],
    });
    const libraryListeners = new Set<(event: LibraryChangeEvent) => void>();
    const { restore } = installBridgeMock({
      onLibraryChanged: vi.fn().mockImplementation((listener) => {
        libraryListeners.add(listener);
        return () => {
          libraryListeners.delete(listener);
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const studioButton = await within(nav).findByRole("button", { name: /^Studio$/ });
      fireEvent.click(studioButton);
      expect(await screen.findByRole("heading", { name: "Studio" })).toBeInTheDocument();

      const craftRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      fireEvent.click(within(craftRow).getByRole("button", { name: "Collapse Craft & Design" }));
      expect(within(nav).queryByRole("button", { name: /Ceramics/ })).not.toBeInTheDocument();

      await repository.moveCollection("col-studio", { parentId: "col-beta" });
      await act(async () => {
        for (const listener of libraryListeners) {
          listener({ kind: "library" });
        }
      });

      await vi.waitFor(() => {
        expect(
          within(within(nav).getByRole("group", { name: "Collection Craft & Design" })).getByRole(
            "button",
            { name: "Collapse Craft & Design" },
          ),
        ).toHaveAttribute("aria-expanded", "true");
      });
      const movedStudio = within(nav).getByRole("button", { name: /^Studio$/ });
      expect(movedStudio).toHaveAttribute("aria-current", "page");
      expect(
        within(nav).getByRole("group", { name: "Collection Craft & Design" }).closest("li"),
      ).toContainElement(movedStudio.closest("li"));
    } finally {
      restore();
    }
  });

  it("keeps a manually collapsed active Collection ancestor collapsed through unrelated Library refreshes", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
      ],
    });
    const listCollectionsSpy = vi.spyOn(repository, "listCollections");
    const libraryListeners = new Set<(event: LibraryChangeEvent) => void>();
    const { restore } = installBridgeMock({
      onLibraryChanged: vi.fn().mockImplementation((listener) => {
        libraryListeners.add(listener);
        return () => {
          libraryListeners.delete(listener);
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      fireEvent.click(await within(nav).findByRole("button", { name: /^Ceramics$/ }));
      expect(await screen.findByRole("heading", { name: "Ceramics" })).toBeInTheDocument();

      const craftRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      fireEvent.click(within(craftRow).getByRole("button", { name: "Collapse Craft & Design" }));
      expect(within(nav).getByRole("button", { name: "Expand Craft & Design" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      expect(within(nav).queryByRole("button", { name: /^Ceramics$/ })).not.toBeInTheDocument();

      const listCallsBeforeRefresh = listCollectionsSpy.mock.calls.length;
      await repository.updateReadingProgress("book-sample-3", { currentPage: 50 });
      await act(async () => {
        for (const listener of libraryListeners) {
          listener({ kind: "annotations", bookId: "book-sample-3" });
        }
      });
      await vi.waitFor(() => {
        expect(listCollectionsSpy.mock.calls.length).toBeGreaterThan(listCallsBeforeRefresh);
      });

      expect(within(nav).getByRole("button", { name: "Expand Craft & Design" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      expect(within(nav).queryByRole("button", { name: /^Ceramics$/ })).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Ceramics" })).toBeInTheDocument();
    } finally {
      restore();
    }
  });
});
