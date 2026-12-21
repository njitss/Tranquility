// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";
import {
  installBridgeMock,
  openCollectionOptions,
  renderLibraryShell,
  testCollection,
} from "./helpers/app-shell-fixtures.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("AppShell — collection icons", () => {
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    canvasContextSpy.mockRestore();
  });

  it("sets and removes a Lucide Collection icon from the sidebar icon picker and persists it", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z")],
    });
    const updateSpy = vi.spyOn(repository, "updateCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const rowElement = row as HTMLElement;

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(
        within(dialog).getByRole("heading", { name: "Change Collection Icon" }),
      ).toBeInTheDocument();
      expect(within(dialog).getByRole("tab", { name: "Lucide" })).toBeInTheDocument();
      expect(within(dialog).getByText("Default Collection icon")).toBeInTheDocument();
      const search = within(dialog).getByRole("textbox", { name: "Search Lucide icons" });
      await vi.waitFor(() => {
        expect(search).toHaveFocus();
      });
      fireEvent.change(search, { target: { value: "book open" } });
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Select Lucide icon book-open" }),
      );
      expect(within(dialog).getByText("book-open")).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      await vi.waitFor(() => {
        const icon = rowElement.querySelector("svg.lucide-book-open");
        expect(icon).not.toBeNull();
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "lucide",
        name: "book-open",
        color: null,
      });
      expect(updateSpy).toHaveBeenLastCalledWith("col-alpha", {
        icon: { kind: "lucide", name: "book-open", color: null },
      });

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const removeDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(within(removeDialog).getByText("book-open")).toBeInTheDocument();
      fireEvent.click(within(removeDialog).getByRole("button", { name: "Remove icon" }));
      expect(within(removeDialog).getByText("Default Collection icon")).toBeInTheDocument();
      fireEvent.click(within(removeDialog).getByRole("button", { name: "Apply" }));

      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toBeNull();
      await vi.waitFor(() => {
        expect(rowElement.querySelector("svg.lucide-book-open")).toBeNull();
      });
    } finally {
      restore();
    }
  });

  it("opens the icon picker from the options menu, discards drafts on Escape and Cancel, and keeps icon clicks separate from selection", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z")],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const nameButton = within(row).getByRole("button", { name: "Field Notes" });

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      const lucideGrid = within(dialog).getByRole("group", { name: "Lucide icons" });
      expect(
        within(dialog).queryByRole("button", { name: "Next icon page" }),
      ).not.toBeInTheDocument();
      expect(within(lucideGrid).getAllByRole("button").length).toBeLessThan(100);
      expect(
        within(lucideGrid).queryByRole("button", { name: "Select Lucide icon zap" }),
      ).not.toBeInTheDocument();
      fireEvent.scroll(lucideGrid, { target: { scrollTop: 1_000_000 } });
      expect(
        await within(lucideGrid).findByRole("button", { name: "Select Lucide icon zap" }),
      ).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(within(dialog).getByRole("tab", { name: "Lucide" }));
      expect(
        within(dialog).getByRole("button", { name: "Select Lucide icon a-arrow-down" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: "Select Lucide icon zap" }),
      ).not.toBeInTheDocument();
      const remountedLucideGrid = within(dialog).getByRole("group", { name: "Lucide icons" });
      remountedLucideGrid.focus();
      fireEvent.keyDown(remountedLucideGrid, { key: "End" });
      expect(
        await within(dialog).findByRole("button", { name: "Select Lucide icon zap" }),
      ).toBeInTheDocument();
      fireEvent.keyDown(remountedLucideGrid, { key: "Home" });
      expect(
        within(dialog).getByRole("button", { name: "Select Lucide icon a-arrow-down" }),
      ).toBeInTheDocument();
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Search Lucide icons" }), {
        target: { value: "star" },
      });
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Select Lucide icon star" }),
      );
      expect(within(dialog).getByText("star")).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "Escape" });
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toBeNull();
      expect(screen.queryByRole("heading", { name: "Field Notes" })).not.toBeInTheDocument();

      fireEvent.click(nameButton);
      expect(await screen.findByRole("heading", { name: "Field Notes" })).toBeInTheDocument();

      const { menu } = await openCollectionOptions(row, "Field Notes");
      fireEvent.click(within(menu).getByRole("button", { name: "Change Icon Field Notes" }));
      const menuDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      fireEvent.change(within(menuDialog).getByRole("textbox", { name: "Search Lucide icons" }), {
        target: { value: "star" },
      });
      fireEvent.click(
        await within(menuDialog).findByRole("button", { name: "Select Lucide icon star" }),
      );
      fireEvent.click(within(menuDialog).getByRole("button", { name: "Cancel" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toBeNull();
    } finally {
      restore();
    }
  });

  it("renders stored custom-colored Lucide and emoji Collection icons through the shared sidebar renderer", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        {
          id: "col-colored",
          name: "Colored",
          parentId: null,
          icon: { kind: "lucide", name: "book-heart", color: "#3a7d44" },
          createdAt: "2026-11-15T10:00:00.000Z",
        },
        {
          id: "col-emoji",
          name: "Emoji",
          parentId: null,
          icon: { kind: "emoji", emoji: "📚" },
          createdAt: "2026-11-16T10:00:00.000Z",
        },
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const coloredRow = await within(nav).findByRole("group", { name: "Collection Colored" });
      await vi.waitFor(() => {
        const icon = coloredRow.querySelector("svg.lucide-book-heart");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#3a7d44");
      });

      const emojiRow = within(nav).getByRole("group", { name: "Collection Emoji" });
      const emoji = emojiRow.querySelector('[data-collection-icon="emoji"]');
      expect(emoji).toHaveTextContent("📚");
      fireEvent.click(within(emojiRow).getByRole("button", { name: "Emoji" }));
      await vi.waitFor(() => {
        expect(within(emojiRow).getByRole("button", { name: "Emoji" })).toHaveAttribute(
          "aria-current",
          "page",
        );
      });
    } finally {
      restore();
    }
  });

  it("edits, validates, clears, and persists a Lucide Collection icon color from the picker", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z")],
    });
    const customSettings = structuredClone(DEFAULT_APP_SETTINGS);
    customSettings.appearance.appTheme = {
      activeCustomThemeId: "theme-app-color",
      customThemes: [
        {
          id: "theme-app-color",
          name: "Color Theme",
          baseMode: "standard",
          colors: {
            accent: "#123456",
          },
        },
      ],
    };
    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(customSettings),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await vi.waitFor(() => {
        expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      });
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const rowElement = row as HTMLElement;

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      const hexInput = within(dialog).getByRole("textbox", { name: "Lucide icon hex color" });
      const colorPicker = within(dialog).getByLabelText("Lucide icon color picker");
      expect(hexInput).toHaveValue("#123456");
      expect(colorPicker).toHaveValue("#123456");
      expect(within(dialog).queryByRole("button", { name: /default/i })).not.toBeInTheDocument();

      fireEvent.change(within(dialog).getByRole("textbox", { name: "Search Lucide icons" }), {
        target: { value: "book-open" },
      });
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Select Lucide icon book-open" }),
      );
      const preview = within(dialog).getByRole("img", { name: "Collection icon preview" });
      await vi.waitFor(() => {});

      fireEvent.change(hexInput, { target: { value: "not-a-color" } });
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Enter a 6-digit hex color like #3A7D44.",
      );
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeDisabled();
      expect((await repository.listCollections())[0]?.icon).toBeNull();

      fireEvent.change(hexInput, { target: { value: "#AA3344" } });
      expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
      await vi.waitFor(() => {
        const icon = preview.querySelector("svg.lucide-book-open");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#aa3344");
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "lucide",
        name: "book-open",
        color: "#aa3344",
      });
      await vi.waitFor(() => {
        const icon = rowElement.querySelector("svg.lucide-book-open");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#aa3344");
      });

      fireEvent.click(within(row).getByRole("button", { name: "Field Notes" }));
      expect(await screen.findByRole("heading", { name: "Field Notes" })).toBeInTheDocument();
      await vi.waitFor(() => {
        const icon = rowElement.querySelector("svg.lucide-book-open");
        expect(icon).toHaveAttribute("stroke", "#aa3344");
      });

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const reopenDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      const reopenHex = within(reopenDialog).getByRole("textbox", {
        name: "Lucide icon hex color",
      });
      const reopenPicker = within(reopenDialog).getByLabelText("Lucide icon color picker");
      expect(reopenHex).toHaveValue("#AA3344");
      expect(reopenPicker).toHaveValue("#aa3344");

      fireEvent.change(reopenPicker, { target: { value: "#00ff00" } });
      expect(reopenHex).toHaveValue("#00FF00");
      const reopenPreview = within(reopenDialog).getByRole("img", {
        name: "Collection icon preview",
      });
      await vi.waitFor(() => {
        const icon = reopenPreview.querySelector("svg.lucide-book-open");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#00ff00");
      });

      fireEvent.change(reopenHex, { target: { value: "" } });
      await vi.waitFor(() => {});
      fireEvent.blur(reopenHex);
      expect(reopenHex).toHaveValue("#123456");
      fireEvent.click(within(reopenDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "lucide",
        name: "book-open",
        color: null,
      });
      await vi.waitFor(() => {});
    } finally {
      restore();
    }
  });

  it("selects an emoji from the Emoji tab, preserves Lucide drafts across tabs, and drops Lucide color on Apply", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        {
          ...testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
          icon: { kind: "lucide", name: "star", color: "#aa3344" },
        },
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const rowElement = row as HTMLElement;

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(within(dialog).getByRole("tab", { name: "Lucide" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(within(dialog).getByRole("tab", { name: "Emoji" })).toHaveAttribute(
        "aria-selected",
        "false",
      );
      const preview = within(dialog).getByRole("img", { name: "Collection icon preview" });
      await vi.waitFor(() => {
        const icon = preview.querySelector("svg.lucide-star");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#aa3344");
      });

      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      expect(
        within(dialog).queryByRole("textbox", { name: "Lucide icon hex color" }),
      ).not.toBeInTheDocument();
      expect(within(dialog).queryByLabelText("Lucide icon color picker")).not.toBeInTheDocument();
      const emojiSearch = within(dialog).getByRole("textbox", { name: "Search emoji" });
      fireEvent.change(emojiSearch, { target: { value: "coffee" } });
      expect(
        await within(dialog).findByRole("button", { name: "Select emoji ☕" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: "Select emoji 📚" }),
      ).not.toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Nature" }));
      fireEvent.change(emojiSearch, { target: { value: "books" } });
      expect(within(dialog).getByText(/No emoji match/)).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: "Select emoji 📚" }),
      ).not.toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "herb" } });
      expect(
        await within(dialog).findByRole("button", { name: "Select emoji 🌿" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: "Select emoji 📚" }),
      ).not.toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "All" }));
      fireEvent.change(emojiSearch, { target: { value: "books" } });
      fireEvent.click(await within(dialog).findByRole("button", { name: "Select emoji 📚" }));
      expect(within(dialog).getByRole("textbox", { name: "Custom emoji" })).toHaveValue("📚");
      expect(preview.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");

      fireEvent.click(within(dialog).getByRole("tab", { name: "Lucide" }));
      expect(within(dialog).getByRole("textbox", { name: "Lucide icon hex color" })).toHaveValue(
        "#AA3344",
      );
      await vi.waitFor(() => {
        const icon = preview.querySelector("svg.lucide-star");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#aa3344");
      });

      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      expect(preview.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "emoji",
        emoji: "📚",
      });
      await vi.waitFor(() => {
        const icon = rowElement.querySelector('[data-collection-icon="emoji"]');
        expect(icon).toHaveTextContent("📚");
        expect(rowElement.querySelector("svg.lucide-star")).toBeNull();
      });

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const reopenDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(within(reopenDialog).getByRole("tab", { name: "Emoji" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(within(reopenDialog).getByRole("textbox", { name: "Custom emoji" })).toHaveValue("📚");
      fireEvent.click(within(reopenDialog).getByRole("tab", { name: "Lucide" }));
      const hexInput = within(reopenDialog).getByRole("textbox", {
        name: "Lucide icon hex color",
      });
      expect((hexInput as HTMLInputElement).value).toMatch(/^#[0-9A-F]{6}$/);
      expect(hexInput).not.toHaveValue("#AA3344");

      fireEvent.click(within(reopenDialog).getByRole("button", { name: "Remove icon" }));
      expect(within(reopenDialog).getByText("Default Collection icon")).toBeInTheDocument();
      fireEvent.click(within(reopenDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toBeNull();
      await vi.waitFor(() => {
        expect(rowElement.querySelector('[data-collection-icon="emoji"]')).toBeNull();
      });
    } finally {
      restore();
    }
  });

  it("accepts any single emoji typed in the Emoji tab and rejects invalid input without saving", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z")],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      const emojiInput = within(dialog).getByRole("textbox", { name: "Custom emoji" });
      const preview = within(dialog).getByRole("img", { name: "Collection icon preview" });

      fireEvent.change(emojiInput, { target: { value: "a" } });
      expect(emojiInput).toHaveValue("");
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a single emoji.");
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeDisabled();
      fireEvent.change(emojiInput, { target: { value: "abc" } });
      expect(emojiInput).toHaveValue("");
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a single emoji.");
      fireEvent.change(emojiInput, { target: { value: "📚📖" } });
      expect(emojiInput).toHaveValue("");
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a single emoji.");
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeDisabled();
      expect((await repository.listCollections())[0]?.icon).toBeNull();

      fireEvent.change(emojiInput, { target: { value: "🦊" } });
      expect(emojiInput).toHaveValue("🦊");
      expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
      expect(preview.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("🦊");
      fireEvent.change(emojiInput, { target: { value: "🦊x" } });
      expect(emojiInput).toHaveValue("🦊");
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a single emoji.");
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeEnabled();
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "emoji",
        emoji: "🦊",
      });
      await vi.waitFor(() => {
        expect(row.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("🦊");
      });
    } finally {
      restore();
    }
  });

  it("stages and commits a top-level New Collection icon with modal Apply, Remove icon reset, outer cancel, and error retry", async () => {
    const repository = createTestLibraryRepository({ collections: [] });
    const createSpy = vi.spyOn(repository, "createCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      fireEvent.click(within(nav).getByRole("button", { name: "New collection" }));
      const input = within(nav).getByLabelText("Collection name");
      const form = input.closest("form") as HTMLFormElement;
      const iconButton = within(form).getByRole("button", { name: "Choose Collection icon" });
      expect(iconButton.querySelector("svg.lucide-folder-open")).not.toBeNull();

      fireEvent.change(input, { target: { value: "New Top" } });
      fireEvent.click(iconButton);
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon New Top",
      });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Search Lucide icons" }), {
        target: { value: "book-open" },
      });
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Select Lucide icon book-open" }),
      );
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Lucide icon hex color" }), {
        target: { value: "#AA3344" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon New Top" }),
        ).not.toBeInTheDocument();
      });
      expect(createSpy).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        const staged = iconButton.querySelector("svg.lucide-book-open");
        expect(staged).not.toBeNull();
        expect(staged).toHaveAttribute("stroke", "#aa3344");
      });

      createSpy.mockRejectedValueOnce(new Error("Disk write failed"));
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to create Collection/i);
      expect(within(form).getByLabelText("Collection name")).toHaveValue("New Top");
      expect(iconButton.querySelector("svg.lucide-book-open")).toHaveAttribute("stroke", "#aa3344");

      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^New Top$/ })).toBeInTheDocument();
      });
      expect(createSpy).toHaveBeenLastCalledWith({
        name: "New Top",
        icon: { kind: "lucide", name: "book-open", color: "#aa3344" },
      });

      fireEvent.click(within(nav).getByRole("button", { name: "New collection" }));
      const resetInput = within(nav).getByLabelText("Collection name");
      const resetForm = resetInput.closest("form") as HTMLFormElement;
      const resetIconButton = within(resetForm).getByRole("button", {
        name: "Choose Collection icon",
      });
      fireEvent.change(resetInput, { target: { value: "Reset Icon" } });
      fireEvent.click(resetIconButton);
      const emojiDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Reset Icon",
      });
      fireEvent.click(within(emojiDialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(await within(emojiDialog).findByRole("button", { name: "Select emoji 📚" }));
      fireEvent.click(within(emojiDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Reset Icon" }),
        ).not.toBeInTheDocument();
      });
      expect(resetIconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent(
        "📚",
      );
      fireEvent.click(resetIconButton);
      const removeDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Reset Icon",
      });
      fireEvent.click(within(removeDialog).getByRole("button", { name: "Remove icon" }));
      fireEvent.click(within(removeDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Reset Icon" }),
        ).not.toBeInTheDocument();
      });
      expect(resetIconButton.querySelector('[data-collection-icon="emoji"]')).toBeNull();
      expect(resetIconButton.querySelector("svg.lucide-folder-open")).not.toBeNull();
      const callsBeforeResetCreate = createSpy.mock.calls.length;
      fireEvent.click(within(resetForm).getByRole("button", { name: "Create" }));
      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^Reset Icon$/ })).toBeInTheDocument();
      });
      expect(createSpy).toHaveBeenCalledTimes(callsBeforeResetCreate + 1);
      expect(createSpy).toHaveBeenLastCalledWith({ name: "Reset Icon" });

      fireEvent.click(within(nav).getByRole("button", { name: "New collection" }));
      const cancelInput = within(nav).getByLabelText("Collection name");
      const cancelForm = cancelInput.closest("form") as HTMLFormElement;
      const cancelIconButton = within(cancelForm).getByRole("button", {
        name: "Choose Collection icon",
      });
      fireEvent.change(cancelInput, { target: { value: "Abandoned" } });
      fireEvent.click(cancelIconButton);
      const cancelDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Abandoned",
      });
      fireEvent.click(within(cancelDialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(await within(cancelDialog).findByRole("button", { name: "Select emoji 📚" }));
      fireEvent.click(within(cancelDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Abandoned" }),
        ).not.toBeInTheDocument();
      });
      expect(cancelIconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent(
        "📚",
      );
      const callsBeforeCancel = createSpy.mock.calls.length;
      fireEvent.click(within(cancelForm).getByRole("button", { name: "Cancel" }));
      expect(within(nav).queryByLabelText("Collection name")).not.toBeInTheDocument();
      expect(within(nav).queryByRole("button", { name: /^Abandoned$/ })).not.toBeInTheDocument();
      expect(createSpy).toHaveBeenCalledTimes(callsBeforeCancel);
    } finally {
      restore();
    }
  });

  it("stages an emoji icon in the New Collection Inside form, preserves it when modal cancels, and commits it", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z")],
    });
    const createSpy = vi.spyOn(repository, "createCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const parentRow = await within(nav).findByRole("group", {
        name: "Collection Craft & Design",
      });
      fireEvent.click(
        within(parentRow).getByRole("button", {
          name: "New Collection Inside Craft & Design",
        }),
      );
      const input = within(parentRow.closest("li") as HTMLElement).getByLabelText(
        "Collection name",
      );
      const form = input.closest("form") as HTMLFormElement;
      const iconButton = within(form).getByRole("button", { name: "Choose Collection icon" });
      expect(iconButton.querySelector("svg.lucide-folder-open")).not.toBeNull();

      fireEvent.click(iconButton);
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon New Collection",
      });
      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(await within(dialog).findByRole("button", { name: "Select emoji 📚" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon New Collection" }),
        ).not.toBeInTheDocument();
      });
      expect(iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");
      expect(createSpy).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: "Art" } });
      fireEvent.click(iconButton);
      const cancelDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Art",
      });
      expect(within(cancelDialog).getByRole("tab", { name: "Emoji" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(within(cancelDialog).getByRole("textbox", { name: "Custom emoji" })).toHaveValue("📚");
      fireEvent.click(within(cancelDialog).getByRole("button", { name: "Select emoji 🎨" }));
      fireEvent.click(within(cancelDialog).getByRole("button", { name: "Cancel" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Art" }),
        ).not.toBeInTheDocument();
      });
      expect(iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");

      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^Art$/ })).toBeInTheDocument();
      });
      expect(createSpy).toHaveBeenLastCalledWith({
        name: "Art",
        parentId: "col-beta",
        icon: { kind: "emoji", emoji: "📚" },
      });
      const artRow = within(nav).getByRole("group", { name: "Collection Art" });
      expect(artRow.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");
    } finally {
      restore();
    }
  });

  it("stages, commits, preserves, and clears Collection icons through the inline rename form", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        {
          ...testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
          icon: { kind: "lucide", name: "star", color: "#aa3344" },
        },
      ],
    });
    const updateSpy = vi.spyOn(repository, "updateCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      const openRename = async (name: string) => {
        const row = await within(nav).findByRole("group", { name: `Collection ${name}` });
        const { menu } = await openCollectionOptions(row, name);
        fireEvent.click(within(menu).getByRole("button", { name: `Rename Collection ${name}` }));
        const input = within(row).getByLabelText("Collection name") as HTMLInputElement;
        const form = input.closest("form") as HTMLFormElement;
        const iconButton = within(form).getByRole("button", { name: "Choose Collection icon" });
        return { row, input, form, iconButton };
      };

      const first = await openRename("Field Notes");
      expect(first.input).toHaveValue("Field Notes");
      await vi.waitFor(() => {
        const icon = first.iconButton.querySelector("svg.lucide-star");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#aa3344");
      });

      fireEvent.click(first.iconButton);
      const firstDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(within(firstDialog).getByRole("tab", { name: "Lucide" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      fireEvent.click(within(firstDialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(await within(firstDialog).findByRole("button", { name: "Select emoji 📚" }));
      fireEvent.click(within(firstDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect(first.iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent(
        "📚",
      );
      fireEvent.click(within(first.form).getByRole("button", { name: "Cancel" }));
      expect(updateSpy).not.toHaveBeenCalled();
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "lucide",
        name: "star",
        color: "#aa3344",
      });

      const staged = await openRename("Field Notes");
      fireEvent.click(staged.iconButton);
      const stageDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      fireEvent.click(within(stageDialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(await within(stageDialog).findByRole("button", { name: "Select emoji 📚" }));
      fireEvent.click(within(stageDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect(staged.iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent(
        "📚",
      );

      fireEvent.click(staged.iconButton);
      const modalCancelDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(within(modalCancelDialog).getByRole("textbox", { name: "Custom emoji" })).toHaveValue(
        "📚",
      );
      fireEvent.click(within(modalCancelDialog).getByRole("tab", { name: "Lucide" }));
      fireEvent.change(
        within(modalCancelDialog).getByRole("textbox", { name: "Search Lucide icons" }),
        { target: { value: "book-open" } },
      );
      fireEvent.click(
        await within(modalCancelDialog).findByRole("button", {
          name: "Select Lucide icon book-open",
        }),
      );
      fireEvent.click(within(modalCancelDialog).getByRole("button", { name: "Cancel" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect(staged.iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent(
        "📚",
      );
      fireEvent.change(staged.input, { target: { value: "  Field Notes Renamed  " } });
      fireEvent.click(within(staged.form).getByRole("button", { name: "Save" }));
      await vi.waitFor(() => {
        expect(
          within(nav).getByRole("button", { name: /^Field Notes Renamed$/ }),
        ).toBeInTheDocument();
      });
      expect(updateSpy).toHaveBeenLastCalledWith("col-alpha", {
        name: "Field Notes Renamed",
        icon: { kind: "emoji", emoji: "📚" },
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "emoji",
        emoji: "📚",
      });

      const untouched = await openRename("Field Notes Renamed");
      expect(
        untouched.iconButton.querySelector('[data-collection-icon="emoji"]'),
      ).toHaveTextContent("📚");
      fireEvent.change(untouched.input, { target: { value: "Field Notes Kept Icon" } });
      fireEvent.click(within(untouched.form).getByRole("button", { name: "Save" }));
      await vi.waitFor(() => {
        expect(
          within(nav).getByRole("button", { name: /^Field Notes Kept Icon$/ }),
        ).toBeInTheDocument();
      });
      expect(updateSpy).toHaveBeenLastCalledWith("col-alpha", {
        name: "Field Notes Kept Icon",
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "emoji",
        emoji: "📚",
      });

      const cancelClear = await openRename("Field Notes Kept Icon");
      fireEvent.click(cancelClear.iconButton);
      const clearCancelDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes Kept Icon",
      });
      expect(within(clearCancelDialog).getByRole("tab", { name: "Emoji" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      fireEvent.click(within(clearCancelDialog).getByRole("button", { name: "Remove icon" }));
      fireEvent.click(within(clearCancelDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes Kept Icon" }),
        ).not.toBeInTheDocument();
      });
      expect(cancelClear.iconButton.querySelector("[data-collection-icon]")).toBeNull();
      fireEvent.click(within(cancelClear.form).getByRole("button", { name: "Cancel" }));
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "emoji",
        emoji: "📚",
      });

      const clear = await openRename("Field Notes Kept Icon");
      fireEvent.click(clear.iconButton);
      const clearDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes Kept Icon",
      });
      fireEvent.click(within(clearDialog).getByRole("button", { name: "Remove icon" }));
      fireEvent.click(within(clearDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes Kept Icon" }),
        ).not.toBeInTheDocument();
      });
      expect(clear.iconButton.querySelector("[data-collection-icon]")).toBeNull();
      fireEvent.click(within(clear.form).getByRole("button", { name: "Save" }));
      await vi.waitFor(() => {
        expect(updateSpy).toHaveBeenLastCalledWith("col-alpha", {
          name: "Field Notes Kept Icon",
          icon: null,
        });
      });
      expect((await repository.listCollections())[0]?.icon).toBeNull();
      await vi.waitFor(() => {
        const row = within(nav).getByRole("group", { name: "Collection Field Notes Kept Icon" });
        expect(row.querySelector("[data-collection-icon]")).toBeNull();
      });
    } finally {
      restore();
    }
  });

  it("searches and virtualizes the full Unicode emoji catalog", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z")],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      const emojiGrid = within(dialog).getByRole("group", { name: "Emoji icons" });
      expect(within(emojiGrid).getAllByRole("button").length).toBeLessThan(200);
      const emojiSearch = within(dialog).getByRole("textbox", { name: "Search emoji" });

      emojiGrid.focus();
      fireEvent.keyDown(emojiGrid, { key: "End" });
      expect(
        await within(emojiGrid).findByRole("button", {
          name: "Select emoji 🏴󠁧󠁢󠁷󠁬󠁳󠁿",
        }),
      ).toBeInTheDocument();
      expect(
        within(emojiGrid).queryByRole("button", { name: "Select emoji 📚" }),
      ).not.toBeInTheDocument();
      fireEvent.keyDown(emojiGrid, { key: "Home" });
      expect(
        await within(emojiGrid).findByRole("button", { name: "Select emoji 📚" }),
      ).toBeInTheDocument();
      fireEvent.scroll(emojiGrid, { target: { scrollTop: 1_000_000 } });
      expect(
        await within(emojiGrid).findByRole("button", {
          name: "Select emoji 🏴󠁧󠁢󠁷󠁬󠁳󠁿",
        }),
      ).toBeInTheDocument();
      expect(
        within(emojiGrid).queryByRole("button", { name: "Select emoji 😀" }),
      ).not.toBeInTheDocument();
      expect(within(emojiGrid).getAllByRole("button").length).toBeLessThan(200);

      fireEvent.change(emojiSearch, { target: { value: "fox" } });
      expect(
        await within(dialog).findByRole("button", { name: "Select emoji 🦊" }),
      ).toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "coffee" } });
      expect(
        await within(dialog).findByRole("button", { name: "Select emoji ☕" }),
      ).toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Flags" }));
      expect(
        await within(emojiGrid).findByRole("button", { name: "Select emoji 🏁" }),
      ).toBeInTheDocument();
      expect(
        within(emojiGrid).queryByRole("button", { name: "Select emoji 😀" }),
      ).not.toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "Japan" } });
      expect(
        await within(dialog).findByRole("button", { name: "Select emoji 🇯🇵" }),
      ).toBeInTheDocument();
    } finally {
      restore();
    }
  });
});
