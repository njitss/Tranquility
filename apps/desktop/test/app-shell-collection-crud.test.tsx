// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { Book, Collection } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";
import {
  installBridgeMock,
  openCollectionOptions,
  renderLibraryShell,
  testBook,
  testCollection,
} from "./helpers/app-shell-fixtures.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("AppShell — collection crud", () => {
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    canvasContextSpy.mockRestore();
  });

  it("creates a child Collection inside a collapsed parent with inline form focus, failure retry, pending state, and Escape cancel", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
      ],
    });
    const createSpy = vi.spyOn(repository, "createCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const craftRow = await within(nav).findByRole("group", {
        name: "Collection Craft & Design",
      });
      const craftItem = craftRow.closest("li");
      expect(craftItem).not.toBeNull();
      const parentItem = craftItem as HTMLElement;

      fireEvent.click(within(craftRow).getByRole("button", { name: "Collapse Craft & Design" }));
      expect(within(nav).queryByRole("button", { name: /^Ceramics$/ })).not.toBeInTheDocument();

      const inlineAction = within(craftRow).getByRole("button", {
        name: "New Collection Inside Craft & Design",
      });
      expect(inlineAction).toHaveAttribute("title", "New Collection Inside");
      fireEvent.click(inlineAction);
      expect(
        within(craftRow).getByRole("button", { name: "Collapse Craft & Design" }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(await within(nav).findByRole("button", { name: /^Ceramics$/ })).toBeInTheDocument();

      const input = within(parentItem).getByLabelText("Collection name");
      expect(input).toHaveFocus();
      fireEvent.change(input, { target: { value: "Abandoned" } });
      fireEvent.keyDown(input, { key: "Escape" });
      expect(within(parentItem).queryByLabelText("Collection name")).not.toBeInTheDocument();
      expect(createSpy).not.toHaveBeenCalled();

      fireEvent.click(
        within(craftRow).getByRole("button", { name: "New Collection Inside Craft & Design" }),
      );
      expect(within(parentItem).getByLabelText("Collection name")).toHaveFocus();
      fireEvent.click(within(parentItem).getByRole("button", { name: "Cancel" }));
      expect(within(parentItem).queryByLabelText("Collection name")).not.toBeInTheDocument();
      expect(createSpy).not.toHaveBeenCalled();

      const { menu: retryMenu } = await openCollectionOptions(craftRow, "Craft & Design");
      fireEvent.click(
        within(retryMenu).getByRole("button", { name: "New Collection Inside Craft & Design" }),
      );
      const failureInput = within(parentItem).getByLabelText("Collection name");
      expect(failureInput).toHaveFocus();
      createSpy.mockRejectedValueOnce(new Error("Disk write failed"));
      fireEvent.change(failureInput, { target: { value: "  Stoneware  " } });
      fireEvent.submit(failureInput.closest("form") as HTMLFormElement);

      expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to create Collection/i);
      expect(createSpy).toHaveBeenCalledWith({ name: "Stoneware", parentId: "col-beta" });
      expect(within(parentItem).getByLabelText("Collection name")).toHaveValue("  Stoneware  ");

      let resolveCreate: ((value: Collection) => void) | undefined;
      createSpy.mockImplementationOnce(
        () =>
          new Promise<Collection>((resolve) => {
            resolveCreate = resolve;
          }),
      );
      fireEvent.submit(
        within(parentItem).getByLabelText("Collection name").closest("form") as HTMLFormElement,
      );
      await vi.waitFor(() => {
        expect(createSpy).toHaveBeenCalledTimes(2);
      });
      expect(within(parentItem).getByLabelText("Collection name")).toBeDisabled();
      expect(within(parentItem).getByRole("button", { name: /^Create$/i })).toBeDisabled();

      await act(async () => {
        resolveCreate?.({
          id: "col-stoneware",
          name: "Stoneware",
          parentId: "col-beta",
          icon: null,
          createdAt: "2026-12-01T10:00:00.000Z",
        });
      });

      await vi.waitFor(() => {
        expect(within(parentItem).queryByLabelText("Collection name")).not.toBeInTheDocument();
      });
      const stonewareButton = await within(nav).findByRole("button", { name: /^Stoneware$/ });
      const ceramicsButton = within(nav).getByRole("button", { name: /^Ceramics$/ });
      expect(parentItem).toContainElement(stonewareButton.closest("li"));
      expect(
        ceramicsButton.compareDocumentPosition(stonewareButton) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("hides child Collection creation at level 3 and disables Move destinations that exceed depth 3", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-parent", "Parent", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-child", "Child", "col-parent", "2026-11-16T10:00:00.000Z"),
        testCollection("col-grandchild", "Grandchild", "col-child", "2026-11-17T10:00:00.000Z"),
        testCollection("col-other", "Other", null, "2026-11-18T10:00:00.000Z"),
        testCollection("col-other-child", "Other Child", "col-other", "2026-11-19T10:00:00.000Z"),
        testCollection(
          "col-other-grandchild",
          "Other Grandchild",
          "col-other-child",
          "2026-11-20T10:00:00.000Z",
        ),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      const grandchildRow = await within(nav).findByRole("group", {
        name: "Collection Grandchild",
      });
      expect(
        within(grandchildRow).queryByRole("button", { name: "New Collection Inside Grandchild" }),
      ).not.toBeInTheDocument();
      const { menu: grandchildMenu } = await openCollectionOptions(grandchildRow, "Grandchild");
      expect(
        within(grandchildMenu).queryByRole("button", {
          name: "New Collection Inside Grandchild",
        }),
      ).not.toBeInTheDocument();
      expect(
        within(grandchildMenu).getByRole("button", { name: "Rename Collection Grandchild" }),
      ).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });

      const childRow = within(nav).getByRole("group", { name: "Collection Child" });
      expect(
        within(childRow).getByRole("button", { name: "New Collection Inside Child" }),
      ).toBeInTheDocument();
      const { menu: childMenu } = await openCollectionOptions(childRow, "Child");
      fireEvent.click(within(childMenu).getByRole("button", { name: "Move Collection Child" }));
      const childDialog = await screen.findByRole("dialog", { name: /Move Collection Child/ });
      expect(within(childDialog).getByRole("radio", { name: "Top level" })).toBeEnabled();
      expect(within(childDialog).getByRole("radio", { name: "Parent" })).toBeEnabled();
      expect(within(childDialog).getByRole("radio", { name: "Other" })).toBeEnabled();
      expect(within(childDialog).getByRole("radio", { name: "Other Child" })).toBeDisabled();
      expect(within(childDialog).getByRole("radio", { name: "Other Grandchild" })).toBeDisabled();
      expect(within(childDialog).queryByRole("radio", { name: "Child" })).not.toBeInTheDocument();
      expect(
        within(childDialog).queryByRole("radio", { name: "Grandchild" }),
      ).not.toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: /Move Collection Child/ }),
        ).not.toBeInTheDocument();
      });

      const { menu: grandchildMoveMenu } = await openCollectionOptions(grandchildRow, "Grandchild");
      fireEvent.click(
        within(grandchildMoveMenu).getByRole("button", { name: "Move Collection Grandchild" }),
      );
      const grandchildDialog = await screen.findByRole("dialog", {
        name: /Move Collection Grandchild/,
      });
      expect(within(grandchildDialog).getByRole("radio", { name: "Other Child" })).toBeEnabled();
      expect(
        within(grandchildDialog).getByRole("radio", { name: "Other Grandchild" }),
      ).toBeDisabled();
    } finally {
      restore();
    }
  });

  it("renames a nested Collection inline with focus, Escape cancel, and failure keeping the form open", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
      ],
    });
    const renameSpy = vi.spyOn(repository, "updateCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const craftRow = await within(nav).findByRole("group", {
        name: "Collection Craft & Design",
      });
      const ceramicsRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const ceramicsItem = ceramicsRow.closest("li");
      expect(ceramicsItem).not.toBeNull();

      const { menu } = await openCollectionOptions(ceramicsRow, "Ceramics");
      fireEvent.click(within(menu).getByRole("button", { name: "Rename Collection Ceramics" }));
      const input = within(ceramicsRow).getByLabelText("Collection name");
      expect(input).toHaveValue("Ceramics");
      expect(input).toHaveFocus();
      expect(craftRow.closest("li")).toContainElement(ceramicsItem);

      fireEvent.keyDown(input, { key: "Escape" });
      expect(within(ceramicsRow).queryByLabelText("Collection name")).not.toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /^Ceramics$/ })).toBeInTheDocument();

      const { menu: retryMenu } = await openCollectionOptions(ceramicsRow, "Ceramics");
      fireEvent.click(
        within(retryMenu).getByRole("button", { name: "Rename Collection Ceramics" }),
      );
      renameSpy.mockRejectedValueOnce(new Error("Disk write failed"));
      const failureInput = within(ceramicsRow).getByLabelText("Collection name");
      fireEvent.change(failureInput, { target: { value: "Glaze Studio" } });
      fireEvent.submit(failureInput.closest("form") as HTMLFormElement);
      expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to rename Collection/i);
      expect(within(ceramicsRow).getByLabelText("Collection name")).toHaveValue("Glaze Studio");

      fireEvent.submit(
        within(ceramicsRow).getByLabelText("Collection name").closest("form") as HTMLFormElement,
      );
      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^Glaze Studio$/ })).toBeInTheDocument();
      });
      expect(within(nav).queryByRole("button", { name: /^Ceramics$/ })).not.toBeInTheDocument();
      expect(renameSpy).toHaveBeenCalledWith("col-ceramics", { name: "Glaze Studio" });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("renames a Collection inline from LibrarySidebar and shows non-blocking feedback on failure", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Craft & Design" });
      const { menu } = await openCollectionOptions(row, "Craft & Design");
      fireEvent.click(
        within(menu).getByRole("button", { name: "Rename Collection Craft & Design" }),
      );

      const input = within(row).getByLabelText("Collection name");
      expect(input).toHaveValue("Craft & Design");
      fireEvent.change(input, { target: { value: "  Studio Craft  " } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);

      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^Studio Craft/ })).toBeInTheDocument();
      });
      expect((await repository.listCollections()).find((c) => c.id === "col-beta")?.name).toBe(
        "Studio Craft",
      );

      const renameSpy = vi
        .spyOn(repository, "updateCollection")
        .mockRejectedValueOnce(new Error("Disk write failed"));
      const fieldRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const { menu: fieldMenu } = await openCollectionOptions(fieldRow, "Field Notes");
      fireEvent.click(
        within(fieldMenu).getByRole("button", { name: "Rename Collection Field Notes" }),
      );
      const failureInput = within(fieldRow).getByLabelText("Collection name");
      fireEvent.change(failureInput, { target: { value: "Garden Notes" } });
      fireEvent.submit(failureInput.closest("form") as HTMLFormElement);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(/Unable to rename Collection/i);
      expect(within(fieldRow).getByLabelText("Collection name")).toHaveValue("Garden Notes");
      expect((await repository.listCollections()).find((c) => c.id === "col-alpha")?.name).toBe(
        "Field Notes",
      );
      expect(renameSpy).toHaveBeenCalledWith("col-alpha", { name: "Garden Notes" });
      expect(screen.getByRole("alert")).toHaveTextContent(/Unable to rename Collection/i);

      // Successful retry clears the stale failure state and completes the rename
      fireEvent.submit(
        within(fieldRow).getByLabelText("Collection name").closest("form") as HTMLFormElement,
      );
      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^Garden Notes/ })).toBeInTheDocument();
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect((await repository.listCollections()).find((c) => c.id === "col-alpha")?.name).toBe(
        "Garden Notes",
      );
    } finally {
      restore();
    }
  });

  it("clears LibrarySidebar failure feedback when navigating to another route", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      vi.spyOn(repository, "updateCollection").mockRejectedValueOnce(
        new Error("Disk write failed"),
      );
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const { menu } = await openCollectionOptions(row, "Field Notes");
      fireEvent.click(within(menu).getByRole("button", { name: "Rename Collection Field Notes" }));
      const input = within(row).getByLabelText("Collection name");
      fireEvent.change(input, { target: { value: "Garden Notes" } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);
      expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to rename Collection/i);

      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("deletes a Collection with confirmation, resets the active Collection to All Books, and keeps books", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const craftButton = await within(nav).findByRole("button", { name: /^Craft & Design/ });
      fireEvent.click(craftButton);
      expect(await screen.findByRole("heading", { name: "Craft & Design" })).toBeInTheDocument();

      const row = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      const { trigger: optionsButton, menu: craftMenu } = await openCollectionOptions(
        row,
        "Craft & Design",
      );
      const deleteButton = within(craftMenu).getByRole("button", {
        name: "Delete Collection Craft & Design",
      });
      fireEvent.click(deleteButton);
      const cancelDialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      const cancelButton = within(cancelDialog).getByRole("button", { name: /^Cancel$/i });
      const confirmButton = within(cancelDialog).getByRole("button", { name: /^Delete$/i });

      // Modal focuses first action, traps Tab/Shift+Tab, and restores focus on Escape
      await vi.waitFor(() => {
        expect(cancelButton).toHaveFocus();
      });
      fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
      expect(confirmButton).toHaveFocus();
      fireEvent.keyDown(document, { key: "Tab" });
      expect(cancelButton).toHaveFocus();
      fireEvent.keyDown(document, { key: "Escape" });
      await vi.waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(optionsButton).toHaveFocus();
      expect(within(nav).getByRole("button", { name: /^Craft & Design/ })).toBeInTheDocument();

      const { menu: retryMenu } = await openCollectionOptions(row, "Craft & Design");
      fireEvent.click(
        within(retryMenu).getByRole("button", { name: "Delete Collection Craft & Design" }),
      );
      const confirmDialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      expect(confirmDialog).toHaveTextContent(
        "This removes the Collection from your Library. Books and Annotations stay in your Library.",
      );
      fireEvent.click(within(confirmDialog).getByRole("button", { name: /^Delete$/i }));

      await vi.waitFor(() => {
        expect(
          within(nav).queryByRole("button", { name: /^Craft & Design/ }),
        ).not.toBeInTheDocument();
      });
      expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
      expect(await screen.findByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
      expect((await repository.listCollections()).some((c) => c.id === "col-beta")).toBe(false);
      expect(await repository.getBook("book-sample-2")).not.toBeNull();

      vi.spyOn(repository, "deleteCollection").mockRejectedValueOnce(
        new Error("Disk write failed"),
      );
      const fieldRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const { menu: fieldDeleteMenu } = await openCollectionOptions(fieldRow, "Field Notes");
      fireEvent.click(
        within(fieldDeleteMenu).getByRole("button", { name: "Delete Collection Field Notes" }),
      );
      const failureDialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      fireEvent.click(within(failureDialog).getByRole("button", { name: /^Delete$/i }));
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(/Unable to delete Collection/i);
      expect(within(nav).getByRole("button", { name: /^Field Notes/ })).toBeInTheDocument();

      // Successful retry clears the stale failure notice
      const { menu: fieldRetryMenu } = await openCollectionOptions(fieldRow, "Field Notes");
      fireEvent.click(
        within(fieldRetryMenu).getByRole("button", { name: "Delete Collection Field Notes" }),
      );
      const retryDialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      fireEvent.click(within(retryDialog).getByRole("button", { name: /^Delete$/i }));
      await vi.waitFor(() => {
        expect(within(nav).queryByRole("button", { name: /^Field Notes/ })).not.toBeInTheDocument();
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("promotes child Collections to the effective parent when deleting a nested active Collection", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-phil", "Philosophy", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-phenom", "Phenomenology", "col-phil", "2026-11-16T10:00:00.000Z"),
        testCollection("col-aesthetics", "Aesthetics", "col-phenom", "2026-11-17T10:00:00.000Z"),
        testCollection("col-herm", "Hermeneutics", "col-aesthetics", "2026-11-18T10:00:00.000Z"),
      ],
    });
    await repository.assignBookToCollection("book-sample-1", "col-phenom");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      fireEvent.click(await within(nav).findByRole("button", { name: /^Phenomenology$/ }));
      expect(await screen.findByRole("heading", { name: "Phenomenology" })).toBeInTheDocument();

      const row = within(nav).getByRole("group", { name: "Collection Phenomenology" });
      const { menu } = await openCollectionOptions(row, "Phenomenology");
      fireEvent.click(
        within(menu).getByRole("button", { name: "Delete Collection Phenomenology" }),
      );
      const dialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      expect(dialog).toHaveTextContent("Delete “Phenomenology”?");
      expect(dialog).toHaveTextContent(
        "This removes the Collection from your Library. Its child Collections move to “Philosophy”. Books and Annotations stay in your Library.",
      );
      expect(within(dialog).getByRole("button", { name: /^Cancel$/ })).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: /^Delete$/ })).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("button", { name: /^Delete$/ }));

      await vi.waitFor(() => {
        expect(
          within(nav).queryByRole("button", { name: /^Phenomenology$/ }),
        ).not.toBeInTheDocument();
      });
      expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
      const philosophyRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      const aestheticsButton = within(nav).getByRole("button", { name: /^Aesthetics$/ });
      const hermeneuticsButton = within(nav).getByRole("button", { name: /^Hermeneutics$/ });
      expect(philosophyRow.closest("li")).toContainElement(aestheticsButton.closest("li"));
      expect(aestheticsButton.closest("li")).toContainElement(hermeneuticsButton.closest("li"));
      const collections = await repository.listCollections();
      expect(collections.some((collection) => collection.id === "col-phenom")).toBe(false);
      expect(collections.find((collection) => collection.id === "col-aesthetics")?.parentId).toBe(
        "col-phil",
      );
      expect(collections.find((collection) => collection.id === "col-herm")?.parentId).toBe(
        "col-aesthetics",
      );
      expect(await repository.listBooks({ collectionId: "col-phenom" })).toEqual([]);
      expect(
        (await repository.getBook("book-sample-1"))?.collectionIds.includes("col-phenom"),
      ).toBe(false);
    } finally {
      restore();
    }
  });

  it("promotes direct child Collections to the top level when deleting a top-level Collection", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-phil", "Philosophy", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-phenom", "Phenomenology", "col-phil", "2026-11-16T10:00:00.000Z"),
        testCollection("col-aesthetics", "Aesthetics", "col-phil", "2026-11-17T10:00:00.000Z"),
        testCollection("col-herm", "Hermeneutics", "col-phenom", "2026-11-18T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Philosophy" });
      const { menu } = await openCollectionOptions(row, "Philosophy");
      fireEvent.click(within(menu).getByRole("button", { name: "Delete Collection Philosophy" }));
      const dialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      expect(dialog).toHaveTextContent(
        "This removes the Collection from your Library. Its child Collections move to the top level. Books and Annotations stay in your Library.",
      );
      fireEvent.click(within(dialog).getByRole("button", { name: /^Delete$/ }));

      await vi.waitFor(() => {
        expect(within(nav).queryByRole("button", { name: /^Philosophy$/ })).not.toBeInTheDocument();
      });
      const rootList = within(nav).getByRole("list", { name: "Collections" });
      const phenomenologyButton = within(nav).getByRole("button", { name: /^Phenomenology$/ });
      const aestheticsButton = within(nav).getByRole("button", { name: /^Aesthetics$/ });
      const hermeneuticsButton = within(nav).getByRole("button", { name: /^Hermeneutics$/ });
      expect(phenomenologyButton.closest("ul")).toBe(rootList);
      expect(aestheticsButton.closest("ul")).toBe(rootList);
      expect(phenomenologyButton.closest("li")).toContainElement(hermeneuticsButton.closest("li"));
      const collections = await repository.listCollections();
      expect(collections.find((collection) => collection.id === "col-phenom")?.parentId).toBe(null);
      expect(collections.find((collection) => collection.id === "col-aesthetics")?.parentId).toBe(
        null,
      );
      expect(collections.find((collection) => collection.id === "col-herm")?.parentId).toBe(
        "col-phenom",
      );
    } finally {
      restore();
    }
  });

  it("reflects sidebar Move and Delete Collection actions in breadcrumbs, parent views, and child previews", async () => {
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
      testCollection("col-aesthetics", "Aesthetics", "col-philosophy", "2026-11-04T10:00:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-phil-1", "Direct Essays", ["col-philosophy"]),
      testBook("book-phen-1", "Being and Time", ["col-phenomenology"]),
      testBook("book-spatial-1", "Space and Place", ["col-spatiality"]),
      testBook("book-aes-1", "Aesthetic Theory", ["col-aesthetics"]),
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
      expect(within(main).getByText("Space and Place")).toBeInTheDocument();

      const phenomRow = within(nav).getByRole("group", { name: "Collection Phenomenology" });
      const { menu: movePhenomMenu } = await openCollectionOptions(phenomRow, "Phenomenology");
      fireEvent.click(
        within(movePhenomMenu).getByRole("button", { name: "Move Collection Phenomenology" }),
      );
      const moveDialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      fireEvent.click(within(moveDialog).getByRole("radio", { name: "Top level" }));
      fireEvent.click(within(moveDialog).getByRole("button", { name: /^Move$/ }));
      await vi.waitFor(() => {
        expect(screen.queryByRole("dialog", { name: /Move Collection/ })).not.toBeInTheDocument();
      });

      await vi.waitFor(() => {
        expect(within(main).getByRole("heading", { name: "Phenomenology" })).toBeInTheDocument();
        expect(
          within(main).queryByRole("navigation", { name: "Breadcrumb" }),
        ).not.toBeInTheDocument();
      });
      expect(await within(main).findByText("Being and Time")).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();

      fireEvent.click(within(nav).getByRole("button", { name: /^Philosophy$/ }));
      expect(await within(main).findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
      expect(
        within(main).queryByRole("navigation", { name: "Breadcrumb" }),
      ).not.toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Aesthetics\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(
        within(main).queryByRole("heading", { name: /^Phenomenology\s/ }),
      ).not.toBeInTheDocument();
      expect(within(main).queryByText("Being and Time")).not.toBeInTheDocument();

      const { menu: moveBackMenu } = await openCollectionOptions(
        within(nav).getByRole("group", { name: "Collection Phenomenology" }),
        "Phenomenology",
      );
      fireEvent.click(
        within(moveBackMenu).getByRole("button", { name: "Move Collection Phenomenology" }),
      );
      const moveBackDialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      fireEvent.click(within(moveBackDialog).getByRole("radio", { name: "Philosophy" }));
      fireEvent.click(within(moveBackDialog).getByRole("button", { name: /^Move$/ }));
      await vi.waitFor(() => {
        expect(screen.queryByRole("dialog", { name: /Move Collection/ })).not.toBeInTheDocument();
      });
      await vi.waitFor(() => {
        expect(
          within(main).getByRole("heading", { name: /^Phenomenology\s+1 book$/ }),
        ).toBeInTheDocument();
        expect(within(main).getByText("Being and Time")).toBeInTheDocument();
        expect(
          within(main).queryByRole("heading", { name: /^Spatiality\s/ }),
        ).not.toBeInTheDocument();
      });

      fireEvent.click(within(nav).getByRole("button", { name: /^Phenomenology$/ }));
      expect(
        await within(main).findByRole("heading", { name: "Phenomenology" }),
      ).toBeInTheDocument();
      const nestedBreadcrumb = within(main).getByRole("navigation", { name: "Breadcrumb" });
      expect(
        within(nestedBreadcrumb)
          .getAllByRole("listitem")
          .map((item) => item.textContent?.trim()),
      ).toEqual(["Philosophy", "Phenomenology"]);
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();

      const { menu: deleteMenu } = await openCollectionOptions(
        within(nav).getByRole("group", { name: "Collection Phenomenology" }),
        "Phenomenology",
      );
      fireEvent.click(
        within(deleteMenu).getByRole("button", { name: "Delete Collection Phenomenology" }),
      );
      const deleteDialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      expect(deleteDialog).toHaveTextContent(
        "This removes the Collection from your Library. Its child Collections move to “Philosophy”. Books and Annotations stay in your Library.",
      );
      fireEvent.click(within(deleteDialog).getByRole("button", { name: /^Delete$/ }));
      await vi.waitFor(() => {
        expect(within(main).getByRole("heading", { name: "All Books" })).toBeInTheDocument();
        expect(
          within(main).queryByRole("navigation", { name: "Breadcrumb" }),
        ).not.toBeInTheDocument();
      });
      expect(
        within(nav).queryByRole("button", { name: /^Phenomenology$/ }),
      ).not.toBeInTheDocument();
      const philosophyItem = within(nav)
        .getByRole("group", { name: "Collection Philosophy" })
        .closest("li");
      const promotedSpatiality = within(nav).getByRole("button", { name: /^Spatiality$/ });
      expect(philosophyItem).toContainElement(promotedSpatiality.closest("li"));

      fireEvent.click(within(nav).getByRole("button", { name: /^Philosophy$/ }));
      expect(await within(main).findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Aesthetics\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(within(main).getByText("Space and Place")).toBeInTheDocument();
      expect(
        within(main).queryByRole("heading", { name: /^Phenomenology\s/ }),
      ).not.toBeInTheDocument();
      expect(within(main).queryByText("Being and Time")).not.toBeInTheDocument();
      expect(
        (await repository.listCollections()).find((c) => c.id === "col-spatiality")?.parentId,
      ).toBe("col-philosophy");
    } finally {
      restore();
    }
  });
});
