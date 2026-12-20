// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type HighlightPaletteEntry,
  type LibraryRpcRequest,
  type TranquilityBridge,
  createDefaultHighlightPaletteEntries,
  evaluateHighlightPaletteContrast,
} from "@tranquility/shared";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";
import { HighlightColorsSection } from "../src/renderer/src/views/settings/HighlightColorsSection.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createPaletteRepository(
  overrides?: Partial<{
    listHighlightPalette: () => Promise<HighlightPaletteEntry[]>;
  }>,
) {
  return {
    listHighlightPalette:
      overrides?.listHighlightPalette ??
      vi.fn().mockResolvedValue(createDefaultHighlightPaletteEntries()),
    createHighlightPaletteEntry: vi.fn(),
    updateHighlightPaletteEntry: vi.fn(),
    deleteHighlightPaletteEntry: vi.fn(),
  };
}

describe("Highlight Colors Settings subsection", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders a compact collapsible header with count and info tooltip that expands to loading and disabled add row", async () => {
    const pending = deferred<HighlightPaletteEntry[]>();
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn(() => pending.promise),
    });
    render(<HighlightColorsSection repository={repository} lastHighlightColor="botanical-sage" />);

    const toggle = screen.getByRole("button", { name: /^Highlight Colors/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "About Highlight Colors" })).toBeInTheDocument();
    expect(toggle.querySelector("svg")).not.toBeNull();
    expect(toggle.querySelector("h3")).toBeNull();
    expect(screen.getByTestId("highlight-colors-panel")).toHaveAttribute("hidden");

    fireEvent.mouseEnter(screen.getByRole("button", { name: "About Highlight Colors" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Manage the highlight palette used across your Library and EPUB Reader.",
    );

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("highlight-colors-panel")).not.toHaveAttribute("hidden");

    expect(await screen.findByText("Loading highlight colors…")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.getByLabelText("Color name")).toBeDisabled();
    expect(screen.getByLabelText("Color name")).toHaveAttribute("placeholder", "e.g., Study Blue");
    expect(screen.getByLabelText("Choose highlight color")).toBeDisabled();
    expect(screen.getByLabelText("Hex color")).toHaveAttribute("placeholder", "#RRGGBB");
    expect(screen.getByLabelText("Hex color")).toHaveValue("#597D58");
    expect(screen.getByLabelText("Hex color")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add color" })).toBeDisabled();

    await act(async () => {
      pending.resolve(createDefaultHighlightPaletteEntries());
    });

    expect(screen.queryByText("Loading highlight colors…")).not.toBeInTheDocument();
    expect(screen.getByText("5 / 6")).toBeInTheDocument();
    expect(screen.getByLabelText("Color name")).toBeEnabled();
    expect(screen.getByLabelText("Hex color")).toHaveValue("#597D58");
    expect(screen.getByLabelText("Hex color")).toHaveValue("#597D58");
    const list = screen.getByRole("list", { name: "Highlight colors" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(within(list).getByText("Botanical Sage")).toBeInTheDocument();
    expect(within(list).getByText("#597d58")).toBeInTheDocument();
    expect(screen.queryByText(/Maximum of 6 highlight colors reached/)).not.toBeInTheDocument();
  });

  it("loads the palette on mount and shows the active count in the collapsed header", async () => {
    const repository = createPaletteRepository();
    render(<HighlightColorsSection repository={repository} lastHighlightColor="botanical-sage" />);

    const toggle = screen.getByRole("button", { name: /^Highlight Colors/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("highlight-colors-panel")).toHaveAttribute("hidden");
    expect(await screen.findByText("5 / 6")).toBeInTheDocument();
    expect(screen.getByTestId("highlight-colors-panel")).toHaveAttribute("hidden");
    expect(repository.listHighlightPalette).toHaveBeenCalledTimes(1);
  });

  it("loads the current palette under StrictMode instead of sticking on Loading highlight colors…", async () => {
    const pending = deferred<HighlightPaletteEntry[]>();
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn(() => pending.promise),
    });
    render(
      <StrictMode>
        <HighlightColorsSection repository={repository} lastHighlightColor="botanical-sage" />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));

    await act(async () => {});
    expect(repository.listHighlightPalette).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Loading highlight colors…")).toBeInTheDocument();

    const entries = createDefaultHighlightPaletteEntries()
      .slice(0, 2)
      .concat([
        {
          id: "hlc-study-blue",
          name: "Study Blue",
          color: "#3A7D44",
          sortOrder: 2,
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      ]);
    await act(async () => {
      pending.resolve(entries);
    });

    expect(screen.queryByText("Loading highlight colors…")).not.toBeInTheDocument();
    expect(screen.getByText("3 / 6")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Highlight colors" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getByText("Study Blue")).toBeInTheDocument();
  });

  it("shows a load error under StrictMode and retries into the current palette", async () => {
    const entries = createDefaultHighlightPaletteEntries().slice(0, 3);
    const listHighlightPalette = vi
      .fn<() => Promise<HighlightPaletteEntry[]>>()
      .mockRejectedValueOnce(new Error("load failed"))
      .mockResolvedValueOnce(entries);
    const repository = createPaletteRepository({ listHighlightPalette });
    render(
      <StrictMode>
        <HighlightColorsSection repository={repository} lastHighlightColor="botanical-sage" />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load highlight colors.");
    expect(screen.queryByText("Loading highlight colors…")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));

    expect(await screen.findByRole("list", { name: "Highlight colors" })).toBeInTheDocument();
    expect(screen.getByText("3 / 6")).toBeInTheDocument();
    expect(screen.queryByText("Couldn’t load highlight colors.")).not.toBeInTheDocument();
    expect(listHighlightPalette).toHaveBeenCalledTimes(2);
  });

  it("renders load error with retry, empty state with available add row, cap helper, and one-active delete guard", async () => {
    const listHighlightPalette = vi
      .fn<() => Promise<HighlightPaletteEntry[]>>()
      .mockRejectedValueOnce(new Error("load failed"))
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(createDefaultHighlightPaletteEntries().slice(0, 1))
      .mockResolvedValueOnce(
        createDefaultHighlightPaletteEntries().concat([
          {
            id: "hlc-six",
            name: "Study Blue",
            color: "#3a7d44",
            sortOrder: 5,
            createdAt: "2026-12-20T00:00:00.000Z",
            updatedAt: "2026-12-20T00:00:00.000Z",
          },
        ]),
      );
    render(
      <HighlightColorsSection repository={createPaletteRepository({ listHighlightPalette })} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t load highlight colors.");
    expect(screen.getByRole("button", { name: "Add color" })).toBeDisabled();
    fireEvent.click(
      within(alert.parentElement as HTMLElement).getByRole("button", { name: "Try Again" }),
    );

    expect(await screen.findByText("No highlight colors available.")).toBeInTheDocument();
    expect(screen.getByText("0 / 6")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add color" })).toBeEnabled();
    expect(screen.getByLabelText("Color name")).toBeEnabled();
    expect(screen.getByLabelText("Hex color")).toHaveValue("#597D58");
    expect(screen.getByLabelText("Choose highlight color")).toHaveValue("#597d58");

    // Re-mount to exercise one-active and cap guards on successive loads.
    cleanup();
    render(
      <HighlightColorsSection repository={createPaletteRepository({ listHighlightPalette })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    const singleDelete = await screen.findByRole("button", { name: "Delete Botanical Sage" });
    expect(singleDelete).toBeDisabled();
    expect(screen.getByText("You need at least one highlight color.")).toBeInTheDocument();

    cleanup();
    render(
      <HighlightColorsSection repository={createPaletteRepository({ listHighlightPalette })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    expect(await screen.findByText("6 / 6")).toBeInTheDocument();
    expect(screen.getByText("Maximum of 6 highlight colors reached.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add color" })).toBeDisabled();
    expect(screen.getByLabelText("Color name")).toBeDisabled();
    expect(screen.getByLabelText("Hex color")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete Study Blue" })).toBeEnabled();
  });

  it("orders rows by sortOrder and id with swatches, lowercase hex, edit/delete tools, and accessible low-contrast warnings", async () => {
    const entries: HighlightPaletteEntry[] = [
      {
        id: "hlc-b",
        name: "Second B",
        color: "#123456",
        sortOrder: 1,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      {
        id: "hlc-near-white",
        name: "Near White",
        color: "#FEFEFC",
        sortOrder: 0,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      {
        id: "hlc-a",
        name: "Second A",
        color: "#ABCDEF",
        sortOrder: 1,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
    ];
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn().mockResolvedValue(entries),
    });
    render(<HighlightColorsSection repository={repository} />);
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));

    const list = await screen.findByRole("list", { name: "Highlight colors" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Near White"),
      expect.stringContaining("Second A"),
      expect.stringContaining("Second B"),
    ]);
    expect(within(rows[0] as HTMLElement).getByText("#fefefc")).toBeInTheDocument();
    const swatch = (rows[0] as HTMLElement).querySelector('[aria-hidden="true"]');
    expect(swatch).toHaveStyle({ backgroundColor: "#FEFEFC" });

    const edit = within(rows[0] as HTMLElement).getByRole("button", { name: "Edit Near White" });
    expect(edit).toHaveAttribute("title", "Edit color");
    const del = within(rows[0] as HTMLElement).getByRole("button", { name: "Delete Near White" });
    expect(del).toHaveAttribute("title", "Delete color");

    const assessment = evaluateHighlightPaletteContrast("#FEFEFC");
    const paperFailure = assessment.failingSurfaces.find((surface) => surface.surface === "paper");
    const expectedRatio = (
      paperFailure?.textPasses ? paperFailure.tintContrastRatio : paperFailure?.textContrastRatio
    )?.toFixed(1);
    const warning = within(rows[0] as HTMLElement).getByTestId(
      "highlight-color-warning-hlc-near-white",
    );
    expect(warning.tagName).toBe("OUTPUT");
    expect(warning).toHaveTextContent(
      `Low contrast on Paper (${expectedRatio}:1). Warnings don’t block changes.`,
    );
    expect(warning).toHaveAttribute(
      "title",
      expect.stringContaining(
        `Low contrast on Paper (${expectedRatio}:1). Warnings don’t block changes.`,
      ),
    );
  });

  it("validates add color drafts inline, shows non-blocking contrast warnings, and preserves drafts on failure", async () => {
    const entries = createDefaultHighlightPaletteEntries().slice(0, 2);
    const createHighlightPaletteEntry = vi.fn();
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn().mockResolvedValue(entries),
    });
    repository.createHighlightPaletteEntry = createHighlightPaletteEntry;
    render(<HighlightColorsSection repository={repository} lastHighlightColor="botanical-sage" />);
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    await screen.findByRole("list", { name: "Highlight colors" });

    const name = screen.getByLabelText("Color name");
    const hex = screen.getByLabelText("Hex color");
    const picker = screen.getByLabelText("Choose highlight color");
    const addButton = screen.getByRole("button", { name: "Add color" });

    fireEvent.change(hex, { target: { value: "#GGGGGG" } });
    fireEvent.click(addButton);
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a color name.");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAttribute("aria-describedby");

    fireEvent.change(name, { target: { value: "x".repeat(41) } });
    fireEvent.click(addButton);
    expect(screen.getByRole("alert")).toHaveTextContent("Color names can be up to 40 characters.");

    fireEvent.change(name, { target: { value: "  seafoam teal " } });
    fireEvent.click(addButton);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A highlight color with this name already exists.",
    );

    fireEvent.change(name, { target: { value: "Study Blue" } });
    fireEvent.click(addButton);
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a 6-digit hex color like #3A7D44.");
    expect(hex).toHaveAttribute("aria-invalid", "true");
    expect(createHighlightPaletteEntry).not.toHaveBeenCalled();

    fireEvent.change(hex, { target: { value: "#fefefc" } });
    expect(name).not.toHaveAttribute("aria-invalid");
    expect(hex).not.toHaveAttribute("aria-invalid");
    const warningStatus = screen.getByTestId("add-color-contrast-warnings");
    expect(warningStatus.tagName).toBe("OUTPUT");
    expect(warningStatus).toHaveAttribute("aria-live", "polite");
    expect(warningStatus).toHaveTextContent(
      /Low contrast on Paper \(\d\.\d:1\)\. Warnings don’t block changes\./,
    );

    fireEvent.change(picker, { target: { value: "#123456" } });
    expect(hex).toHaveValue("#123456");
    fireEvent.change(hex, { target: { value: "#3A7D44" } });
    expect(picker).toHaveValue("#3a7d44");
    expect(screen.queryByTestId("add-color-contrast-warnings")).not.toBeInTheDocument();

    createHighlightPaletteEntry.mockRejectedValueOnce(new Error("add failed"));
    fireEvent.change(name, { target: { value: "  Study Blue  " } });
    fireEvent.click(addButton);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t add this color. Try again.",
    );
    expect(name).toHaveValue("  Study Blue  ");
    expect(hex).toHaveValue("#3A7D44");
    expect(createHighlightPaletteEntry).toHaveBeenCalledWith({
      name: "Study Blue",
      color: "#3a7d44",
    });
  });

  it("adds a color with busy state, appends the row, clears name, resets color, announces success, and returns focus", async () => {
    const entries = createDefaultHighlightPaletteEntries().slice(0, 2);
    const created: HighlightPaletteEntry = {
      id: "hlc-study-blue",
      name: "Study Blue",
      color: "#3a7d44",
      sortOrder: 2,
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:00:00.000Z",
    };
    const pendingCreate = deferred<HighlightPaletteEntry>();
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn().mockResolvedValue(entries),
    });
    repository.createHighlightPaletteEntry = vi.fn(() => pendingCreate.promise);
    render(<HighlightColorsSection repository={repository} lastHighlightColor="seafoam-teal" />);
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    await screen.findByRole("list", { name: "Highlight colors" });

    const name = screen.getByLabelText("Color name");
    const hex = screen.getByLabelText("Hex color");
    const addPicker = screen.getByLabelText("Choose highlight color");
    expect(hex).toHaveValue("#4A9592");
    expect(addPicker).toHaveValue("#4a9592");
    expect(addPicker.closest("label")).toHaveClass(
      "focus-within:outline-2",
      "focus-within:outline-offset-2",
      "focus-within:outline-primary",
    );
    fireEvent.change(name, { target: { value: "  Study Blue  " } });
    fireEvent.change(hex, { target: { value: "#3A7D44" } });
    fireEvent.click(screen.getByRole("button", { name: "Add color" }));

    const busyButton = await screen.findByRole("button", { name: "Adding…" });
    expect(busyButton).toBeDisabled();
    expect(repository.createHighlightPaletteEntry).toHaveBeenCalledWith({
      name: "Study Blue",
      color: "#3a7d44",
    });

    await act(async () => {
      pendingCreate.resolve(created);
    });

    expect(await screen.findByText("Highlight color added.")).toHaveAttribute(
      "aria-live",
      "polite",
    );
    expect(screen.getByText("3 / 6")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Highlight colors" });
    expect(within(list).getByText("Study Blue")).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: "Delete Study Blue" })).toBeInTheDocument();
    expect(name).toHaveValue("");
    expect(hex).toHaveValue("#4A9592");
    expect(screen.getByLabelText("Choose highlight color")).toHaveValue("#4a9592");
    expect(screen.getByRole("button", { name: "Add color" })).toBeEnabled();
    expect(name).toHaveFocus();
  });
  it("edits a row inline with validation, contrast warnings, Cancel focus return, and immediate Save payload", async () => {
    const entries = createDefaultHighlightPaletteEntries().slice(0, 3);
    const updatedEntry: HighlightPaletteEntry = {
      ...(entries[2] as HighlightPaletteEntry),
      name: "Ocean Blue",
      color: "#3a7d44",
      updatedAt: "2026-12-20T01:00:00.000Z",
    };
    const pendingUpdate = deferred<HighlightPaletteEntry>();
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn().mockResolvedValue(entries),
    });
    repository.updateHighlightPaletteEntry = vi.fn(() => pendingUpdate.promise);
    render(<HighlightColorsSection repository={repository} lastHighlightColor="botanical-sage" />);
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    await screen.findByRole("list", { name: "Highlight colors" });

    fireEvent.click(screen.getByRole("button", { name: "Edit Cerulean" }));
    const row = screen.getByTestId("highlight-color-row-cerulean");
    const form = within(row).getByTestId("highlight-color-edit-form-cerulean");
    expect(within(form).getByRole("group", { name: "Edit Cerulean" })).toContainElement(
      within(form).getByLabelText("Color name"),
    );
    const name = within(form).getByLabelText("Color name");
    const hex = within(form).getByLabelText("Hex color");
    const picker = within(form).getByLabelText("Choose highlight color");
    expect(picker.closest("label")).toHaveClass(
      "focus-within:outline-2",
      "focus-within:outline-offset-2",
      "focus-within:outline-primary",
    );
    expect(name).toHaveValue("Cerulean");
    expect(name).toHaveFocus();
    expect(hex).toHaveValue("#4A86C4");
    expect(picker).toHaveValue("#4a86c4");
    const saveButton = within(form).getByRole("button", { name: "Save" });
    const cancelButton = within(form).getByRole("button", { name: "Cancel" });

    fireEvent.change(name, { target: { value: "   " } });
    fireEvent.click(saveButton);
    expect(await within(form).findByRole("alert")).toHaveTextContent("Enter a color name.");
    expect(name).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(name, { target: { value: "x".repeat(41) } });
    fireEvent.click(saveButton);
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "Color names can be up to 40 characters.",
    );

    fireEvent.change(name, { target: { value: "botanical sage" } });
    fireEvent.click(saveButton);
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "A highlight color with this name already exists.",
    );

    fireEvent.change(name, { target: { value: "Ocean Blue" } });
    fireEvent.change(hex, { target: { value: "#GGGGGG" } });
    fireEvent.click(saveButton);
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "Enter a 6-digit hex color like #3A7D44.",
    );
    expect(hex).toHaveAttribute("aria-invalid", "true");
    expect(hex).toHaveFocus();
    expect(repository.updateHighlightPaletteEntry).not.toHaveBeenCalled();

    fireEvent.change(hex, { target: { value: "#fefefc" } });
    const editWarnings = within(form).getByTestId("edit-color-contrast-warnings-cerulean");
    expect(editWarnings.tagName).toBe("OUTPUT");
    expect(editWarnings).toHaveAttribute("aria-live", "polite");
    expect(editWarnings).toHaveTextContent(
      /Low contrast on Paper \(\d\.\d:1\)\. Warnings don’t block changes\./,
    );

    fireEvent.change(picker, { target: { value: "#3a7d44" } });
    expect(hex).toHaveValue("#3A7D44");
    expect(
      within(form).queryByTestId("edit-color-contrast-warnings-cerulean"),
    ).not.toBeInTheDocument();

    fireEvent.click(cancelButton);
    expect(screen.queryByTestId("highlight-color-edit-form-cerulean")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Cerulean" })).toHaveFocus();
    expect(repository.updateHighlightPaletteEntry).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Edit Cerulean" }));
    const againForm = within(screen.getByTestId("highlight-color-row-cerulean")).getByTestId(
      "highlight-color-edit-form-cerulean",
    );
    fireEvent.change(within(againForm).getByLabelText("Color name"), {
      target: { value: "  Ocean Blue  " },
    });
    fireEvent.change(within(againForm).getByLabelText("Hex color"), {
      target: { value: "#3A7D44" },
    });
    fireEvent.click(within(againForm).getByRole("button", { name: "Save" }));

    expect(await within(againForm).findByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(within(againForm).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(againForm).toHaveAttribute("aria-busy", "true");
    expect(repository.updateHighlightPaletteEntry).toHaveBeenCalledWith("cerulean", {
      name: "Ocean Blue",
      color: "#3a7d44",
    });

    await act(async () => {
      pendingUpdate.resolve(updatedEntry);
    });

    expect(await screen.findByText("Highlight color saved.")).toHaveAttribute(
      "aria-live",
      "polite",
    );
    const updatedRow = screen.getByTestId("highlight-color-row-cerulean");
    expect(within(updatedRow).getByText("Ocean Blue")).toBeInTheDocument();
    expect(within(updatedRow).getByText("#3a7d44")).toBeInTheDocument();
    expect(screen.queryByTestId("highlight-color-edit-form-cerulean")).not.toBeInTheDocument();
    expect(within(updatedRow).getByRole("button", { name: "Edit Ocean Blue" })).toHaveFocus();
  });

  it("keeps edit drafts and shows inline failure when saving fails", async () => {
    const entries = createDefaultHighlightPaletteEntries().slice(0, 2);
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn().mockResolvedValue(entries),
    });
    repository.updateHighlightPaletteEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("save failed"));
    render(<HighlightColorsSection repository={repository} lastHighlightColor="botanical-sage" />);
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    await screen.findByRole("list", { name: "Highlight colors" });

    fireEvent.click(screen.getByRole("button", { name: "Edit Seafoam Teal" }));
    const form = within(screen.getByTestId("highlight-color-row-seafoam-teal")).getByTestId(
      "highlight-color-edit-form-seafoam-teal",
    );
    fireEvent.change(within(form).getByLabelText("Color name"), {
      target: { value: "Lagoon" },
    });
    fireEvent.change(within(form).getByLabelText("Hex color"), {
      target: { value: "#112233" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "Couldn’t save this color. Try again.",
    );
    expect(within(form).getByLabelText("Color name")).toHaveValue("Lagoon");
    expect(within(form).getByLabelText("Hex color")).toHaveValue("#112233");
    expect(within(form).getByRole("button", { name: "Save" })).toBeEnabled();
    expect(screen.getByTestId("highlight-color-edit-form-seafoam-teal")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Botanical Sage" })).toBeInTheDocument();
  });
  it("deletes an unused color immediately, announces success, updates lastHighlightColor, and focuses the next row", async () => {
    const entries = createDefaultHighlightPaletteEntries();
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn().mockResolvedValue(entries),
    });
    repository.deleteHighlightPaletteEntry = vi.fn().mockResolvedValue({ status: "deleted" });
    const onUpdateLastHighlightColor = vi.fn().mockResolvedValue(undefined);
    render(
      <HighlightColorsSection
        repository={repository}
        lastHighlightColor="cerulean"
        onUpdateLastHighlightColor={onUpdateLastHighlightColor}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    await screen.findByRole("list", { name: "Highlight colors" });

    fireEvent.click(screen.getByRole("button", { name: "Delete Cerulean" }));

    await vi.waitFor(() => {
      expect(screen.queryByTestId("highlight-color-row-cerulean")).not.toBeInTheDocument();
    });
    expect(repository.deleteHighlightPaletteEntry).toHaveBeenCalledWith("cerulean");
    expect(screen.getByText("Highlight color deleted.")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByText("4 / 6")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Iris Plum" })).toHaveFocus();
    expect(onUpdateLastHighlightColor).toHaveBeenCalledWith("botanical-sage");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("falls back to Add color focus when deleting the first of two rows leaves the remaining Delete disabled", async () => {
    const entries = createDefaultHighlightPaletteEntries().slice(0, 2);
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn().mockResolvedValue(entries),
    });
    repository.deleteHighlightPaletteEntry = vi.fn().mockResolvedValue({ status: "deleted" });
    render(<HighlightColorsSection repository={repository} lastHighlightColor="botanical-sage" />);
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    await screen.findByRole("list", { name: "Highlight colors" });

    fireEvent.click(screen.getByRole("button", { name: "Delete Botanical Sage" }));

    await vi.waitFor(() => {
      expect(screen.queryByTestId("highlight-color-row-botanical-sage")).not.toBeInTheDocument();
    });
    expect(screen.getByText("1 / 6")).toBeInTheDocument();
    const remainingDelete = screen.getByRole("button", { name: "Delete Seafoam Teal" });
    expect(remainingDelete).toBeDisabled();
    expect(screen.getByText("You need at least one highlight color.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add color" })).toHaveFocus();
  });

  it("shows an inline alert and keeps the row when an unused delete fails", async () => {
    const entries = createDefaultHighlightPaletteEntries().slice(0, 3);
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn().mockResolvedValue(entries),
    });
    repository.deleteHighlightPaletteEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("delete failed"));
    render(<HighlightColorsSection repository={repository} lastHighlightColor="botanical-sage" />);
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    await screen.findByRole("list", { name: "Highlight colors" });

    fireEvent.click(screen.getByRole("button", { name: "Delete Cerulean" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t delete this color. Try again.",
    );
    expect(screen.getByTestId("highlight-color-row-cerulean")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Cerulean" })).toBeEnabled();
  });

  it("opens the in-use reassignment modal with plural copy and next destination, supports cancel/Escape/backdrop, and reassigns with busy/error/focus handling", async () => {
    const entries = createDefaultHighlightPaletteEntries();
    const pendingConfirm = deferred<{ status: "reassigned"; reassignedHighlightCount: number }>();
    let confirmCall = 0;
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn().mockResolvedValue(entries),
    });
    repository.deleteHighlightPaletteEntry = vi.fn(
      async (id: string, options?: { reassignTo?: string }) => {
        if (!options?.reassignTo) {
          return { status: "in-use", highlightCount: 3 };
        }
        confirmCall += 1;
        if (confirmCall === 1) {
          throw new Error("reassign failed");
        }
        return pendingConfirm.promise;
      },
    );
    const onUpdateLastHighlightColor = vi.fn();
    render(
      <HighlightColorsSection
        repository={repository}
        lastHighlightColor="seafoam-teal"
        onUpdateLastHighlightColor={onUpdateLastHighlightColor}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    await screen.findByRole("list", { name: "Highlight colors" });

    fireEvent.click(screen.getByRole("button", { name: "Delete Seafoam Teal" }));
    let dialog = await screen.findByRole("alertdialog", { name: "Delete “Seafoam Teal”?" });
    expect(dialog).toHaveTextContent(
      "3 Highlights use this color across your Library. Choose a color to reassign them to before deleting it.",
    );
    expect(dialog).toHaveAccessibleDescription(
      "3 Highlights use this color across your Library. Choose a color to reassign them to before deleting it.",
    );
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();

    const group = within(dialog).getByRole("radiogroup", { name: "Reassign Highlights to" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("value"))).toEqual([
      "botanical-sage",
      "cerulean",
      "iris-plum",
      "coral-rose",
    ]);
    expect(within(group).getByRole("radio", { name: "Cerulean" })).toBeChecked();
    expect(within(group).queryByRole("radio", { name: "Seafoam Teal" })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Seafoam Teal" })).toHaveFocus();
    expect(repository.deleteHighlightPaletteEntry).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Delete Seafoam Teal" }));
    dialog = await screen.findByRole("alertdialog", { name: "Delete “Seafoam Teal”?" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Seafoam Teal" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Delete Seafoam Teal" }));
    dialog = await screen.findByRole("alertdialog", { name: "Delete “Seafoam Teal”?" });
    const backdrop = dialog.parentElement as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete Seafoam Teal" }));
    dialog = await screen.findByRole("alertdialog", { name: "Delete “Seafoam Teal”?" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Iris Plum" }));
    expect(within(dialog).getByRole("radio", { name: "Iris Plum" })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reassign and Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Couldn’t delete this color. Try again.",
    );
    expect(screen.getByRole("alertdialog", { name: "Delete “Seafoam Teal”?" })).toBe(dialog);
    expect(within(dialog).getByRole("radio", { name: "Iris Plum" })).toBeChecked();
    expect(repository.deleteHighlightPaletteEntry).toHaveBeenLastCalledWith("seafoam-teal", {
      reassignTo: "iris-plum",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Reassign and Delete" }));
    const busyButton = await within(dialog).findByRole("button", { name: "Reassigning…" });
    expect(busyButton).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("alertdialog", { name: "Delete “Seafoam Teal”?" })).toBe(dialog);
    const busyBackdrop = dialog.parentElement as HTMLElement;
    fireEvent.mouseDown(busyBackdrop);
    fireEvent.click(busyBackdrop);
    expect(screen.getByRole("alertdialog", { name: "Delete “Seafoam Teal”?" })).toBe(dialog);

    await act(async () => {
      pendingConfirm.resolve({ status: "reassigned", reassignedHighlightCount: 3 });
    });

    expect(
      await screen.findByText("Highlight color deleted and its Highlights moved to “Iris Plum”."),
    ).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("highlight-color-row-seafoam-teal")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Cerulean" })).toHaveFocus();
    expect(onUpdateLastHighlightColor).toHaveBeenCalledWith("iris-plum");
  });

  it("uses singular reassignment copy, wraps the default destination, and treats a deleted race as an unused delete", async () => {
    const entries = createDefaultHighlightPaletteEntries();
    const repository = createPaletteRepository({
      listHighlightPalette: vi.fn().mockResolvedValue(entries),
    });
    let confirm = false;
    repository.deleteHighlightPaletteEntry = vi.fn(
      async (_id: string, options?: { reassignTo?: string }) => {
        if (!options?.reassignTo) {
          return { status: "in-use", highlightCount: 1 };
        }
        confirm = true;
        return { status: "deleted" };
      },
    );
    render(<HighlightColorsSection repository={repository} lastHighlightColor="coral-rose" />);
    fireEvent.click(screen.getByRole("button", { name: /^Highlight Colors/i }));
    await screen.findByRole("list", { name: "Highlight colors" });

    fireEvent.click(screen.getByRole("button", { name: "Delete Coral Rose" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete “Coral Rose”?" });
    expect(dialog).toHaveTextContent(
      "1 Highlight uses this color across your Library. Choose a color to reassign it to before deleting it.",
    );
    const group = within(dialog).getByRole("radiogroup", { name: "Reassign Highlights to" });
    expect(within(group).getByRole("radio", { name: "Botanical Sage" })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reassign and Delete" }));
    expect(confirm).toBe(true);

    expect(await screen.findByText("Highlight color deleted.")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("highlight-color-row-coral-rose")).not.toBeInTheDocument();
  });
  it("renders Highlight Colors inside the top-level Appearance card and wires settings search, fake bridge IPC, and lastHighlightColor updates", async () => {
    const backendRepo = createTestLibraryRepository({ highlights: [] });
    const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
      switch (request.method) {
        case "listHighlightPalette":
          return backendRepo.listHighlightPalette();
        case "updateHighlightPaletteEntry":
          return backendRepo.updateHighlightPaletteEntry(request.id, request.patch);
        case "deleteHighlightPaletteEntry":
          return backendRepo.deleteHighlightPaletteEntry(request.id, request.options);
        default:
          throw new Error(`Unexpected RPC ${request.method}`);
      }
    });
    const bridge = {
      getSettings: vi.fn(),
      updateSettings: vi.fn(),
      getState: vi.fn().mockResolvedValue(undefined),
      refreshWorker: vi.fn(),
      listProviders: vi.fn(),
      loadModel: vi.fn(),
      unloadModel: vi.fn(),
      speak: vi.fn(),
      controlSpeech: vi.fn(),
      toggleOverlay: vi.fn(),
      onSettingsChanged: vi.fn().mockReturnValue(() => {}),
      onStateChanged: vi.fn().mockReturnValue(() => {}),
      onNavigate: vi.fn().mockReturnValue(() => {}),
      libraryCall,
    } as unknown as TranquilityBridge;
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.general.lastHighlightColor = "cerulean";
    const onUpdateSettings = vi.fn();
    render(
      <SettingsView bridge={bridge} settings={settings} onUpdateSettings={onUpdateSettings} />,
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
        name: "Appearance",
      }),
    );
    const appDisclosure = screen.getByRole("button", { name: "App Appearance" });
    if (appDisclosure.getAttribute("aria-expanded") !== "true") {
      fireEvent.click(appDisclosure);
    }

    const appearance = screen.getByTestId("appearance-section");
    expect(screen.getAllByTestId("appearance-section")).toHaveLength(1);
    const appRow = within(appearance).getByTestId("app-appearance-row");
    const readerSubsection = within(appearance).getByTestId("reader-appearance-subsection");
    const subsection = within(appearance).getByTestId("highlight-colors-subsection");
    expect(appRow.compareDocumentPosition(readerSubsection)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(readerSubsection.compareDocumentPosition(subsection)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    const toggle = within(subsection).getByRole("button", { name: /^Highlight Colors/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    const list = await within(subsection).findByRole("list", { name: "Highlight colors" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(within(subsection).getByText("5 / 6")).toBeInTheDocument();
    expect(libraryCall).toHaveBeenCalledWith({ method: "listHighlightPalette" });

    fireEvent.click(within(subsection).getByRole("button", { name: "Edit Cerulean" }));
    const form = within(subsection).getByTestId("highlight-color-edit-form-cerulean");
    fireEvent.change(within(form).getByLabelText("Color name"), { target: { value: "Ocean" } });
    fireEvent.change(within(form).getByLabelText("Hex color"), { target: { value: "#3A7D44" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(subsection).findByText("Highlight color saved.")).toBeInTheDocument();
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateHighlightPaletteEntry",
      id: "cerulean",
      patch: { name: "Ocean", color: "#3a7d44" },
    });
    // Recolor updates without rewriting any Highlight records.
    expect(
      (await backendRepo.listAnnotations("book-sample-1")).filter(
        (annotation) => annotation.type === "highlight",
      ),
    ).toEqual([]);

    fireEvent.click(within(subsection).getByRole("button", { name: "Delete Ocean" }));
    expect(await within(subsection).findByText("Highlight color deleted.")).toBeInTheDocument();
    expect(libraryCall).toHaveBeenCalledWith(
      expect.objectContaining({ method: "deleteHighlightPaletteEntry", id: "cerulean" }),
    );
    expect(onUpdateSettings).toHaveBeenCalledWith({
      general: { lastHighlightColor: "botanical-sage" },
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("shows the current persisted palette from the IPC bridge in the Settings modal under StrictMode", async () => {
    const backendRepo = createTestLibraryRepository({ highlights: [] });
    await backendRepo.createHighlightPaletteEntry({ name: "Study Blue", color: "#3a7d44" });
    const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
      if (request.method === "listHighlightPalette") {
        return backendRepo.listHighlightPalette();
      }
      throw new Error(`Unexpected RPC ${request.method}`);
    });
    const bridge = {
      getSettings: vi.fn(),
      updateSettings: vi.fn(),
      getState: vi.fn().mockResolvedValue(undefined),
      refreshWorker: vi.fn(),
      listProviders: vi.fn(),
      loadModel: vi.fn(),
      unloadModel: vi.fn(),
      speak: vi.fn(),
      controlSpeech: vi.fn(),
      toggleOverlay: vi.fn(),
      onSettingsChanged: vi.fn().mockReturnValue(() => {}),
      onStateChanged: vi.fn().mockReturnValue(() => {}),
      onNavigate: vi.fn().mockReturnValue(() => {}),
      libraryCall,
    } as unknown as TranquilityBridge;
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.general.lastHighlightColor = "cerulean";
    render(
      <StrictMode>
        <SettingsView bridge={bridge} settings={settings} onUpdateSettings={vi.fn()} />
      </StrictMode>,
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
        name: "Appearance",
      }),
    );
    const appearance = screen.getByTestId("appearance-section");
    const subsection = within(appearance).getByTestId("highlight-colors-subsection");
    fireEvent.click(within(subsection).getByRole("button", { name: /^Highlight Colors/i }));

    const list = await within(subsection).findByRole("list", { name: "Highlight colors" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(6);
    expect(within(list).getByText("Study Blue")).toBeInTheDocument();
    expect(within(subsection).getByText("6 / 6")).toBeInTheDocument();
    expect(screen.queryByText("Loading highlight colors…")).not.toBeInTheDocument();
    expect(libraryCall).toHaveBeenCalledWith({ method: "listHighlightPalette" });
  });

  it("matches Highlight palette search terms and auto-expands the matching subsection", async () => {
    const repository = createTestLibraryRepository({ highlights: [] });
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    render(<SettingsView repository={repository} settings={settings} onUpdateSettings={vi.fn()} />);
    const search = screen.getByLabelText("Search settings");

    for (const query of [
      "Highlight Colors",
      "Highlight Palette",
      "swatches",
      "Recolor",
      "Reassign",
      "Delete color",
      "Add color",
      "EPUB Reader",
    ]) {
      fireEvent.change(search, { target: { value: query } });
      expect(screen.getByTestId("appearance-section")).toBeVisible();
      const subsection = screen.getByTestId("highlight-colors-subsection");
      expect(
        within(subsection).getByRole("button", { name: /^Highlight Colors/i }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(within(subsection).getByLabelText("Color name")).toBeVisible();
      expect(screen.queryByTestId("general-section")).not.toBeInTheDocument();
    }

    fireEvent.change(search, { target: { value: "dictation" } });
    expect(screen.queryByTestId("appearance-section")).not.toBeInTheDocument();
  });
});
