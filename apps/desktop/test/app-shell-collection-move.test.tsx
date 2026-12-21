// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { Collection } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";
import {
  installBridgeMock,
  openCollectionOptions,
  renderLibraryShell,
  testCollection,
} from "./helpers/app-shell-fixtures.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("AppShell — collection move", () => {
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    canvasContextSpy.mockRestore();
  });

  it("opens Move Collection from the sidebar menu with cycle-safe indented destinations and preselected effective parent", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-20T10:00:00.000Z"),
        testCollection("col-studio", "Studio", "col-beta", "2026-11-21T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const ceramicsRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const { menu } = await openCollectionOptions(ceramicsRow, "Ceramics");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Ceramics" }));

      const dialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      expect(within(dialog).getByRole("heading", { name: /Move Collection/ })).toBeInTheDocument();
      const destinations = within(dialog).getByRole("radiogroup", {
        name: "Destination collection",
      });
      const topLevel = within(destinations).getByRole("radio", { name: "Top level" });
      const fieldNotes = within(destinations).getByRole("radio", { name: "Field Notes" });
      const craft = within(destinations).getByRole("radio", { name: "Craft & Design" });
      const studio = within(destinations).getByRole("radio", { name: "Studio" });
      expect(studio).toBeDisabled();
      expect(
        within(destinations).queryByRole("radio", { name: "Ceramics" }),
      ).not.toBeInTheDocument();
      expect(within(destinations).queryByRole("radio", { name: "Glaze" })).not.toBeInTheDocument();
      expect(
        topLevel.compareDocumentPosition(fieldNotes) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        fieldNotes.compareDocumentPosition(craft) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(craft.compareDocumentPosition(studio) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      expect(craft).toBeChecked();
      expect(topLevel).not.toBeChecked();
      expect(within(dialog).getByRole("button", { name: /^Move$/ })).toBeDisabled();
      expect(within(dialog).getByRole("button", { name: /^Cancel$/ })).toBeEnabled();

      const craftItem = craft.closest("li");
      const studioList = studio.closest("ul");
      expect(craftItem).not.toBeNull();
      expect(studioList).not.toBeNull();
      expect(craftItem).toContainElement(studioList);
      expect(fieldNotes.closest("ul")).toBe(destinations.querySelector("ul"));

      fireEvent.keyDown(document, { key: "Escape" });
      await vi.waitFor(() => {
        expect(screen.queryByRole("dialog", { name: /Move Collection/ })).not.toBeInTheDocument();
      });

      const fieldRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const { menu: fieldMenu } = await openCollectionOptions(fieldRow, "Field Notes");
      fireEvent.click(
        within(fieldMenu).getByRole("button", { name: "Move Collection Field Notes" }),
      );
      const fieldDialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      expect(within(fieldDialog).getByRole("radio", { name: "Top level" })).toBeChecked();
      expect(within(fieldDialog).getByRole("button", { name: /^Move$/ })).toBeDisabled();
    } finally {
      restore();
    }
  });

  it("renders custom icons in Move Collection destinations and unset fallbacks", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-source", "Source", null, "2026-11-15T10:00:00.000Z"),
        {
          ...testCollection("col-lucid", "Lucid", null, "2026-11-16T10:00:00.000Z"),
          icon: { kind: "lucide", name: "book-open", color: null },
        },
        {
          ...testCollection("col-colored", "Colored", null, "2026-11-17T10:00:00.000Z"),
          icon: { kind: "lucide", name: "star", color: "#3a7d44" },
        },
        {
          ...testCollection("col-emoji", "Emoji", null, "2026-11-18T10:00:00.000Z"),
          icon: { kind: "emoji", emoji: "📚" },
        },
        testCollection("col-unset", "Plain", null, "2026-11-19T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Source" });
      const { menu } = await openCollectionOptions(sourceRow, "Source");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Source" }));

      const dialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      const destinations = within(dialog).getByRole("radiogroup", {
        name: "Destination collection",
      });
      const lucid = within(destinations).getByRole("radio", { name: "Lucid" });
      const colored = within(destinations).getByRole("radio", { name: "Colored" });
      const emoji = within(destinations).getByRole("radio", { name: "Emoji" });
      const plain = within(destinations).getByRole("radio", { name: "Plain" });

      await vi.waitFor(() => {
        const icon = lucid.closest("label")?.querySelector("svg.lucide-book-open");
        expect(icon).not.toBeNull();
      });

      fireEvent.click(colored);
      expect(colored).toBeChecked();
      const coloredLabel = colored.closest("label") as HTMLElement;
      await vi.waitFor(() => {
        const icon = coloredLabel.querySelector("svg.lucide-star");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#3a7d44");
      });

      fireEvent.click(emoji);
      expect(emoji).toBeChecked();
      const emojiIcon = (emoji.closest("label") as HTMLElement).querySelector(
        '[data-collection-icon="emoji"]',
      );
      expect(emojiIcon).toHaveTextContent("📚");

      fireEvent.click(plain);
      expect(plain).toBeChecked();
      expect(
        screen.queryByRole("dialog", { name: /Change Collection icon/ }),
      ).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("moves an active Collection with busy and dismissal guards, keeps selection, auto-expands the destination, and restores row focus", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-20T10:00:00.000Z"),
        testCollection("col-target", "Philosophy", null, "2026-11-21T10:00:00.000Z"),
        testCollection("col-inner", "Aesthetics", "col-target", "2026-11-22T10:00:00.000Z"),
      ],
    });
    await repository.assignBookToCollection("book-sample-1", "col-ceramics");
    const originalMove = repository.moveCollection.bind(repository);
    let resolveMove: (() => Promise<void>) | undefined;
    const moveSpy = vi.spyOn(repository, "moveCollection").mockImplementationOnce(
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
      fireEvent.click(await within(nav).findByRole("button", { name: /^Ceramics$/ }));
      expect(await screen.findByRole("heading", { name: "Ceramics" })).toBeInTheDocument();

      const philosophyRow = within(nav).getByRole("group", {
        name: "Collection Philosophy",
      });
      fireEvent.click(within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }));
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();

      const ceramicsRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
      const { menu } = await openCollectionOptions(ceramicsRow, "Ceramics");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Ceramics" }));
      const dialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      const moveButton = within(dialog).getByRole("button", { name: /^Move$/ });
      expect(moveButton).toBeDisabled();

      const topLevel = within(dialog).getByRole("radio", { name: "Top level" });
      const currentParent = within(dialog).getByRole("radio", { name: "Craft & Design" });
      const aesthetics = within(dialog).getByRole("radio", { name: "Aesthetics" });
      const philosophy = within(dialog).getByRole("radio", { name: "Philosophy" });
      expect(aesthetics).toBeDisabled();
      fireEvent.click(topLevel);
      expect(moveButton).toBeEnabled();
      fireEvent.click(currentParent);
      expect(moveButton).toBeDisabled();
      fireEvent.click(philosophy);
      expect(moveButton).toBeEnabled();
      expect(philosophy).toBeChecked();

      const backdrop = dialog.parentElement as HTMLElement;
      fireEvent.click(moveButton);
      await vi.waitFor(() => {
        expect(moveSpy).toHaveBeenCalledWith("col-ceramics", { parentId: "col-target" });
      });
      const busyButton = within(dialog).getByRole("button", { name: "Moving…" });
      expect(busyButton).toBeDisabled();
      expect(within(dialog).getByRole("button", { name: /^Cancel$/ })).toBeDisabled();
      expect(within(dialog).getByRole("radio", { name: "Philosophy" })).toBeDisabled();
      fireEvent.keyDown(document, { key: "Escape" });
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);
      expect(screen.getByRole("dialog", { name: /Move Collection/ })).toBeInTheDocument();

      await act(async () => {
        await resolveMove?.();
      });

      await vi.waitFor(() => {
        expect(screen.queryByRole("dialog", { name: /Move Collection/ })).not.toBeInTheDocument();
      });
      expect(await screen.findByRole("heading", { name: "Ceramics" })).toBeInTheDocument();

      const expandedPhilosophyRow = within(nav).getByRole("group", {
        name: "Collection Philosophy",
      });
      expect(
        within(expandedPhilosophyRow).getByRole("button", { name: "Collapse Philosophy" }),
      ).toHaveAttribute("aria-expanded", "true");
      const aestheticsButton = within(nav).getByRole("button", { name: /^Aesthetics$/ });
      const ceramicsButton = within(nav).getByRole("button", { name: /^Ceramics$/ });
      const glazeButton = within(nav).getByRole("button", { name: /^Glaze$/ });
      expect(ceramicsButton).toHaveAttribute("aria-current", "page");
      expect(expandedPhilosophyRow.closest("li")).toContainElement(aestheticsButton.closest("li"));
      expect(expandedPhilosophyRow.closest("li")).toContainElement(ceramicsButton.closest("li"));
      expect(ceramicsButton.closest("li")).toContainElement(glazeButton.closest("li"));
      expect(
        (await repository.listCollections()).find((c) => c.id === "col-ceramics")?.parentId,
      ).toBe("col-target");
      expect(await repository.listBooks({ collectionId: "col-ceramics" })).toEqual([
        expect.objectContaining({ id: "book-sample-1" }),
      ]);
      expect(await repository.listBooks({ collectionId: "col-inner" })).toEqual([]);
      await vi.waitFor(() => {
        const movedRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
        expect(
          within(movedRow).getByRole("button", { name: "Collection options Ceramics" }),
        ).toHaveFocus();
      });
    } finally {
      restore();
    }
  });

  it("shows an inline move failure alert inside the open dialog, preserves the destination, and allows retry", async () => {
    const repository = createTestLibraryRepository();
    const moveSpy = vi
      .spyOn(repository, "moveCollection")
      .mockRejectedValueOnce(new Error("Disk write failed"));
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Craft & Design" });
      const { menu } = await openCollectionOptions(row, "Craft & Design");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Craft & Design" }));
      const dialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      fireEvent.click(within(dialog).getByRole("radio", { name: "Field Notes" }));
      fireEvent.click(within(dialog).getByRole("button", { name: /^Move$/ }));

      const alerts = await screen.findAllByRole("alert");
      expect(alerts).toHaveLength(1);
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Unable to move Collection.");
      expect(screen.getByRole("dialog", { name: /Move Collection/ })).toBeInTheDocument();
      expect(within(dialog).getByRole("radio", { name: "Field Notes" })).toBeChecked();
      expect(within(dialog).getByRole("button", { name: /^Move$/ })).toBeEnabled();
      expect(within(dialog).getByRole("button", { name: /^Cancel$/ })).toBeEnabled();
      expect(within(dialog).getByRole("radio", { name: "Top level" })).toBeEnabled();
      expect(moveSpy).toHaveBeenCalledTimes(1);
      expect(moveSpy).toHaveBeenCalledWith("col-beta", { parentId: "col-alpha" });

      fireEvent.click(within(dialog).getByRole("button", { name: /^Move$/ }));
      await vi.waitFor(() => {
        expect(screen.queryByRole("dialog", { name: /Move Collection/ })).not.toBeInTheDocument();
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(moveSpy).toHaveBeenCalledTimes(2);
      expect(moveSpy).toHaveBeenLastCalledWith("col-beta", { parentId: "col-alpha" });
      expect((await repository.listCollections()).find((c) => c.id === "col-beta")?.parentId).toBe(
        "col-alpha",
      );
      await vi.waitFor(() => {
        const alphaRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
        const movedRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
        expect(alphaRow.closest("li")).toContainElement(movedRow);
      });
    } finally {
      restore();
    }
  });

  it("cancels Move Collection with Escape and backdrop only while idle and restores trigger focus", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const { trigger, menu } = await openCollectionOptions(row, "Field Notes");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Field Notes" }));
      const openedDialog = await screen.findByRole("dialog", {
        name: /Move Collection Field Notes/,
      });
      expect(within(openedDialog).getByRole("radio", { name: "Top level" })).toHaveFocus();

      fireEvent.keyDown(document, { key: "Escape" });
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: /Move Collection Field Notes/ }),
        ).not.toBeInTheDocument();
      });
      expect(trigger).toHaveFocus();

      const { menu: nextMenu } = await openCollectionOptions(row, "Field Notes");
      fireEvent.click(
        within(nextMenu).getByRole("button", { name: "Move Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: /Move Collection Field Notes/,
      });
      const backdrop = dialog.parentElement as HTMLElement;
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: /Move Collection Field Notes/ }),
        ).not.toBeInTheDocument();
      });
      expect(trigger).toHaveFocus();
    } finally {
      restore();
    }
  });

  it("disables Move Collection destinations beyond three levels for legacy deeper Collections", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-move", "Field Notes", null, "2026-12-01T00:00:00.000Z"),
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
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const { menu } = await openCollectionOptions(row, "Field Notes");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Field Notes" }));
      const dialog = await screen.findByRole("dialog", { name: /Move Collection/ });

      for (let level = 2; level <= 6; level += 1) {
        const radio = within(dialog).getByRole("radio", { name: `Level ${level}` });
        const parentList = radio.closest("ul");
        expect(parentList, `Level ${level} destination list`).not.toBeNull();
        if (level <= 2) {
          expect(radio).toBeEnabled();
        } else {
          expect(radio).toBeDisabled();
        }
      }
    } finally {
      restore();
    }
  });
});
