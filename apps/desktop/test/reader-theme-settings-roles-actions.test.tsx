// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { tokens } from "@tranquility/design-system";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";

import { describe, expect, it } from "vitest";

import {
  createReaderTheme,
  expandReaderAppearance,
  openReaderThemeModal,
  renderSettingsWithFormatting,
} from "./helpers/reader-theme-settings-fixtures.js";

describe("reader theme settings roles actions", () => {
  it("changes base mode while keeping overrides, and confirms Reset restoring the selected base-mode colors", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      baseMode: "standard",
      colors: { pageBackground: "#101112" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    const baseGroup = within(dialog).getByRole("radiogroup", { name: "Base" });
    fireEvent.click(within(baseGroup).getByRole("radio", { name: "Dark" }));
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, baseMode: "dark" }],
        },
      },
    });
    expect(within(dialog).getByLabelText("Page background hex color")).toHaveValue("#101112");
    expect(within(dialog).getByLabelText("Page text hex color")).toHaveValue(
      tokens.dark["on-surface"].toUpperCase(),
    );
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      backgroundColor: "#101112",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    const cancelConfirm = screen.getByRole("alertdialog", {
      name: "Reset “Cozy Evening” to base colors?",
    });
    fireEvent.click(within(cancelConfirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reset" })).toHaveFocus();
    expect(onUpdateSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    const confirm = screen.getByRole("alertdialog", {
      name: "Reset “Cozy Evening” to base colors?",
    });
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Reset" }));
    });

    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, baseMode: "dark", colors: {} }],
        },
      },
    });
    expect(within(dialog).getByLabelText("Page background hex color")).toHaveValue(
      tokens.dark.background.toUpperCase(),
    );
    expect(within(dialog).getByLabelText("Page text hex color")).toHaveValue(
      tokens.dark["on-surface"].toUpperCase(),
    );
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      backgroundColor: tokens.dark.background,
    });
    expect(tokens.dark.background).not.toBe(tokens.light["reader-warm-surface"]);
    expect(within(dialog).getByRole("button", { name: "Reset" })).toBeDisabled();
    expect(within(dialog).getByLabelText("Theme name")).toHaveFocus();
  });

  it("confirms Delete with the fallback preset copy, keeps remaining custom themes, and returns focus", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#123456" },
    });
    const second = createReaderTheme("theme-reader-2", "Warm Sepia", { baseMode: "light" });
    settings.appearance.readerTheme = {
      activeCustomThemeId: first.id,
      customThemes: [first, second],
    };
    const { onUpdateSettings, libraryCall } = renderSettingsWithFormatting(settings, {
      initialFormatting: { surfaceTheme: "warm" },
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    const fallbackCopy =
      "This removes “Cozy Evening” from your saved Reader Themes and switches the Reading Room back to the Warm Reader Theme.";
    expect(confirmDialog).toHaveTextContent(fallbackCopy);
    expect(confirmDialog).toHaveAccessibleDescription(fallbackCopy);

    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toHaveFocus();
    expect(onUpdateSettings).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const nextConfirm = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    await act(async () => {
      fireEvent.click(within(nextConfirm).getByRole("button", { name: "Delete" }));
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          customThemes: [second],
        },
      },
    });
    expect(
      libraryCall.mock.calls.filter(([request]) => request.method === "updateReaderFormatting"),
    ).toHaveLength(0);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    const remainingPill = within(dialog).getByRole("button", { name: "Warm Sepia" });
    expect(remainingPill).toHaveAttribute("aria-pressed", "false");
    expect(
      within(dialog)
        .getAllByRole("button")
        .filter((button) => button.getAttribute("aria-pressed") === "true"),
    ).toHaveLength(0);
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Warm Sepia");
    expect(within(dialog).getByLabelText("Theme name")).toHaveFocus();

    await act(async () => {
      fireEvent.click(remainingPill);
    });
    expect(remainingPill).toHaveAttribute("aria-pressed", "true");
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: second.id,
          customThemes: [second],
        },
      },
    });
  });

  it("allows deleting the last custom Reader Theme, falling back to built-in Paper and returning focus to the brush on Done", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#123456" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings, libraryCall } = renderSettingsWithFormatting(settings, {
      initialFormatting: { surfaceTheme: "obsidian" },
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    const fallbackCopy =
      "This removes “Cozy Evening” from your saved Reader Themes and switches the Reading Room back to the Paper Reader Theme.";
    expect(confirmDialog).toHaveTextContent(fallbackCopy);

    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: { activeCustomThemeId: null, customThemes: [] },
      },
    });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { surfaceTheme: "paper", matchSystemTheme: false },
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(within(dialog).getByText("No custom Reader Themes yet.")).toBeInTheDocument();
    expect(within(dialog).queryByTestId("reader-theme-editor")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Reset" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "New Theme" })).toHaveFocus();
    expect(screen.getByLabelText("Mode")).toHaveValue("light");

    const brush = screen.getByRole("button", { name: "Manage E-Reader Themes" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "E-Reader Themes" })).not.toBeInTheDocument();
    expect(brush).toHaveFocus();
  });

  it("announces save and delete failures inline without closing the modal or losing the theme", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageText: "#123456" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    renderSettingsWithFormatting(settings, { rejectUpdates: true });
    const dialog = openReaderThemeModal();

    fireEvent.change(within(dialog).getByLabelText("Page text hex color"), {
      target: { value: "#3a7d44" },
    });
    expect(await within(dialog).findByText("Couldn’t save this theme. Try again.")).toHaveAttribute(
      "role",
      "alert",
    );
    expect(screen.getByRole("dialog", { name: "E-Reader Themes" })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    const resetConfirm = screen.getByRole("alertdialog", {
      name: "Reset “Cozy Evening” to base colors?",
    });
    await act(async () => {
      fireEvent.click(within(resetConfirm).getByRole("button", { name: "Reset" }));
    });
    expect(
      await within(resetConfirm).findByText("Couldn’t save this theme. Try again."),
    ).toHaveAttribute("role", "alert");
    expect(
      screen.getByRole("alertdialog", { name: "Reset “Cozy Evening” to base colors?" }),
    ).toBeInTheDocument();
    expect(within(resetConfirm).getByRole("button", { name: "Reset" })).toBeEnabled();
    fireEvent.click(within(resetConfirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const deleteConfirm = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    await act(async () => {
      fireEvent.click(within(deleteConfirm).getByRole("button", { name: "Delete" }));
    });
    expect(
      await within(deleteConfirm).findByText("Couldn’t delete this theme. Try again."),
    ).toHaveAttribute("role", "alert");
    expect(screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" })).toBeInTheDocument();

    fireEvent.click(within(deleteConfirm).getByRole("button", { name: "Cancel" }));
    const restoredDialog = screen.getByRole("dialog", { name: "E-Reader Themes" });
    expect(restoredDialog).toBeInTheDocument();
    expect(
      within(restoredDialog).getByRole("button", { name: "Cozy Evening" }),
    ).toBeInTheDocument();
  });

  it("closes the E-Reader Themes modal from the close icon and Escape while returning focus to the brush button", () => {
    renderSettingsWithFormatting(structuredClone(DEFAULT_APP_SETTINGS));
    expandReaderAppearance();
    const brush = screen.getByRole("button", { name: "Manage E-Reader Themes" });

    fireEvent.click(brush);
    let dialog = screen.getByRole("dialog", { name: "E-Reader Themes" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close E-Reader Themes" }));
    expect(screen.queryByRole("dialog", { name: "E-Reader Themes" })).not.toBeInTheDocument();
    expect(brush).toHaveFocus();

    fireEvent.click(brush);
    dialog = screen.getByRole("dialog", { name: "E-Reader Themes" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "E-Reader Themes" })).not.toBeInTheDocument();
    expect(brush).toHaveFocus();
  });
});
