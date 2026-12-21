// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { tokens } from "@tranquility/design-system";
import { DEFAULT_APP_SETTINGS, contrastRatio } from "@tranquility/shared";

import { describe, expect, it } from "vitest";

import {
  createReaderTheme,
  openReaderThemeModal,
  renderSettingsWithFormatting,
} from "./helpers/reader-theme-settings-fixtures.js";

describe("reader theme settings preview create", () => {
  it("creates, activates, selects, and clears the new Reader Theme form with no auto-generated names", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "New Theme" }));
    const input = within(dialog).getByLabelText("New Reader Theme name");
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
    const baseGroup = within(dialog).getByRole("radiogroup", { name: "New Reader Theme base" });
    expect(within(baseGroup).getByRole("radio", { name: "Standard" })).toBeChecked();
    expect(within(baseGroup).getByRole("radio", { name: "Light" })).not.toBeChecked();
    expect(within(baseGroup).getByRole("radio", { name: "Dark" })).not.toBeChecked();

    fireEvent.change(input, { target: { value: "  Night Garden  " } });
    fireEvent.click(within(baseGroup).getByRole("radio", { name: "Dark" }));
    const creationForm = input.closest("form") as HTMLFormElement;
    await act(async () => {
      fireEvent.click(within(creationForm).getByRole("button", { name: "Create" }));
    });

    const createCall = onUpdateSettings.mock.calls.find(
      ([patch]) => patch?.appearance?.readerTheme?.customThemes?.length === 1,
    );
    expect(createCall).toBeTruthy();
    const nextLibrary = createCall?.[0].appearance?.readerTheme;
    expect(nextLibrary?.customThemes).toHaveLength(1);
    const created = nextLibrary?.customThemes[0];
    expect(created.id).toMatch(/^theme-reader-/);
    expect(created).toMatchObject({ name: "Night Garden", baseMode: "dark", colors: {} });
    expect(nextLibrary?.activeCustomThemeId).toBe(created.id);
    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: { readerTheme: nextLibrary },
    });

    expect(within(dialog).queryByLabelText("New Reader Theme name")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Night Garden" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Night Garden");
    expect(within(dialog).getByLabelText("Theme name")).toHaveFocus();
    expect(screen.getByLabelText("Mode")).toHaveValue("system");
    expect(screen.getByTestId("reader-single-theme-override-note")).toBeVisible();
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      backgroundColor: tokens.dark.background,
    });
  });

  it("selects and activates saved custom Reader Theme pills with page-background color dots", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#123456" },
    });
    const second = createReaderTheme("theme-reader-2", "Warm Sepia", {
      baseMode: "light",
      colors: { pageBackground: "#abcdef" },
    });
    settings.appearance.readerTheme = {
      activeCustomThemeId: first.id,
      customThemes: [first, second],
    };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    const firstPill = within(dialog).getByRole("button", { name: "Cozy Evening" });
    const secondPill = within(dialog).getByRole("button", { name: "Warm Sepia" });
    expect(firstPill).toHaveAttribute("aria-pressed", "true");
    expect(secondPill).toHaveAttribute("aria-pressed", "false");
    expect(firstPill.querySelector('span[aria-hidden="true"]')).toHaveStyle({
      backgroundColor: "#123456",
    });
    expect(secondPill.querySelector('span[aria-hidden="true"]')).toHaveStyle({
      backgroundColor: "#abcdef",
    });

    await act(async () => {
      fireEvent.click(secondPill);
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: second.id,
          customThemes: [first, second],
        },
      },
    });
    expect(secondPill).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Warm Sepia");
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      backgroundColor: "#abcdef",
    });
  });

  it("does not mark any Reader Theme pill pressed when no custom Reader Theme is active", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createReaderTheme("theme-reader-1", "Cozy Evening");
    const second = createReaderTheme("theme-reader-2", "Warm Sepia", { baseMode: "light" });
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      customThemes: [first, second],
    };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    const firstPill = within(dialog).getByRole("button", { name: "Cozy Evening" });
    const secondPill = within(dialog).getByRole("button", { name: "Warm Sepia" });
    expect(firstPill).toHaveAttribute("aria-pressed", "false");
    expect(secondPill).toHaveAttribute("aria-pressed", "false");
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Cozy Evening");

    await act(async () => {
      fireEvent.click(secondPill);
    });
    expect(secondPill).toHaveAttribute("aria-pressed", "true");
    expect(firstPill).toHaveAttribute("aria-pressed", "false");
    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: second.id,
          customThemes: [first, second],
        },
      },
    });
  });

  it("renders the decorative sample-page preview with active colors and current global Reader typography", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: {
        pageBackground: "#f6efe0",
        pageText: "#2a2620",
        mutedText: "#827a6e",
        selection: "#e2d9c5",
      },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { libraryCall } = renderSettingsWithFormatting(settings, {
      initialFormatting: {
        fontFamily: "commissioner",
        fontSizePx: 24,
        lineHeight: 2,
        alignment: "center",
      },
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    const preview = within(dialog).getByTestId("reader-theme-preview");
    expect(preview).toHaveAttribute("aria-hidden", "true");
    expect(preview).toHaveStyle({ backgroundColor: "#f6efe0", color: "#2a2620" });
    expect(preview.style.fontFamily).toBe(tokens.fontFamily.sans);
    const heading = within(dialog).getByTestId("reader-preview-heading");
    expect(heading).toHaveTextContent("Chapter IV · Quiet Rooms");
    expect(heading.style.fontFamily).toBe(tokens.fontFamily.sans);
    expect(within(dialog).getByTestId("reader-preview-page")).toHaveTextContent("Page 142");
    expect(within(dialog).getByTestId("reader-preview-page")).toHaveStyle({ color: "#827a6e" });
    const paragraph = within(dialog).getByTestId("reader-preview-paragraph");
    expect(paragraph).toHaveTextContent("Inhabited space transcends geometrical space.");
    expect(paragraph.style.fontFamily).toBe(tokens.fontFamily.sans);
    expect(paragraph).toHaveStyle({
      fontFamily: tokens.fontFamily.sans,
      fontSize: "24px",
      lineHeight: "2",
      textAlign: "center",
    });
    expect(paragraph.textContent).toContain("Silence is the true threshold of daydreaming");
    expect(within(dialog).getByTestId("reader-preview-selection")).toHaveStyle({
      backgroundColor: "#e2d9c5",
      color: "#2a2620",
    });
    expect(within(dialog).queryByTestId("reader-preview-supporting")).not.toBeInTheDocument();
  });

  it("uses the serif preview font when Reader Formatting publisherFont is enabled", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#f6efe0", pageText: "#2a2620" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { libraryCall } = renderSettingsWithFormatting(settings, {
      initialFormatting: { fontFamily: "red-hat-mono", publisherFont: true },
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    const paragraph = within(dialog).getByTestId("reader-preview-paragraph");
    const heading = within(dialog).getByTestId("reader-preview-heading");
    expect(paragraph.style.fontFamily).toBe(tokens.fontFamily.serif);
    expect(heading.style.fontFamily).toBe(tokens.fontFamily.serif);
    expect(within(dialog).getByTestId("reader-theme-preview").style.fontFamily).toBe(
      tokens.fontFamily.serif,
    );
  });

  it("falls back to safe default preview typography when Reader Formatting is unavailable", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#f6efe0", pageText: "#2a2620" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { libraryCall } = renderSettingsWithFormatting(settings, {
      rejectGetFormatting: true,
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    const preview = within(dialog).getByTestId("reader-theme-preview");
    expect(preview.style.fontFamily).toBe(tokens.fontFamily.serif);
    expect(within(dialog).getByTestId("reader-preview-paragraph")).toHaveStyle({
      fontSize: "18px",
      lineHeight: "1.65",
      textAlign: "left",
    });
  });

  it("edits role colors immediately with native picker and hex payloads, validates hex inline, and has no per-role clear", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: {
        pageBackground: "#f6efe0",
        pageText: "#2a2620",
        mutedText: "#827a6e",
        selection: "#e2d9c5",
      },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    expect(within(dialog).getByTestId("reader-role-pageBackground")).toHaveAttribute(
      "title",
      "Paper canvas behind EPUB chapters.",
    );
    expect(within(dialog).getByTestId("reader-role-pageText")).toHaveAttribute(
      "title",
      "Primary serif prose and chapter headings.",
    );
    expect(within(dialog).getByTestId("reader-role-mutedText")).toHaveAttribute(
      "title",
      "Page numbers, running headers, and footnotes.",
    );
    expect(within(dialog).getByTestId("reader-role-selection")).toHaveAttribute(
      "title",
      "Selected passage tint before creating a Highlight.",
    );
    expect(within(dialog).queryAllByRole("button", { name: /clear/i })).toHaveLength(0);

    const pageTextHex = within(dialog).getByLabelText("Page text hex color");
    expect(pageTextHex).toHaveValue("#2A2620");
    fireEvent.change(pageTextHex, { target: { value: "#ABCDEF" } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, colors: { ...theme.colors, pageText: "#abcdef" } }],
        },
      },
    });
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      color: "#abcdef",
    });
    expect(within(dialog).getByLabelText("Page text color picker")).toHaveValue("#abcdef");

    const callCountBeforeInvalid = onUpdateSettings.mock.calls.length;
    fireEvent.change(pageTextHex, { target: { value: "#GGGGGG" } });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Enter a 6-digit hex color like #3A7D44.",
    );
    expect(pageTextHex).toHaveAttribute("aria-invalid", "true");
    expect(onUpdateSettings).toHaveBeenCalledTimes(callCountBeforeInvalid);
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      color: "#abcdef",
    });

    fireEvent.change(pageTextHex, { target: { value: "#2A2620" } });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    const backgroundPicker = within(dialog).getByLabelText("Page background color picker");
    fireEvent.change(backgroundPicker, { target: { value: "#101112" } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [
            {
              ...theme,
              colors: {
                ...theme.colors,
                pageText: "#2a2620",
                pageBackground: "#101112",
              },
            },
          ],
        },
      },
    });
    expect(within(dialog).getByLabelText("Page background hex color")).toHaveValue("#101112");
    expect(backgroundPicker).toHaveValue("#101112");
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      backgroundColor: "#101112",
    });
  });

  it("shows compact accessible contrast warnings for failing Reader pairs and hides them when resolved", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Low Contrast", {
      colors: {
        pageBackground: "#ffffff",
        pageText: "#ffffff",
        mutedText: "#dddddd",
        selection: "#ffffff",
      },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    const pageWarning = within(dialog).getByTestId("reader-theme-warning-pageText");
    expect(pageWarning.tagName).toBe("OUTPUT");
    expect(pageWarning).toHaveAttribute("aria-live", "polite");
    expect(pageWarning).toHaveTextContent(
      "Low contrast: Page text/Page background (1.0:1). Warnings don’t block changes.",
    );
    expect(pageWarning).toHaveAttribute(
      "title",
      expect.stringContaining(
        "Low contrast: Page text/Page background (1.0:1). Warnings don’t block changes.",
      ),
    );

    const mutedRatio = contrastRatio("#dddddd", "#ffffff").toFixed(1);
    const mutedWarning = within(dialog).getByTestId("reader-theme-warning-mutedText");
    expect(mutedWarning).toHaveTextContent(
      `Low contrast: Muted text/Page background (${mutedRatio}:1). Warnings don’t block changes.`,
    );

    const selectionWarning = within(dialog).getByTestId("reader-theme-warning-selection");
    expect(selectionWarning).toHaveTextContent(
      "Low contrast: Text selection/Page background (1.0:1). Warnings don’t block changes.",
    );

    fireEvent.change(within(dialog).getByLabelText("Page text hex color"), {
      target: { value: "#000000" },
    });
    fireEvent.change(within(dialog).getByLabelText("Muted text hex color"), {
      target: { value: "#444444" },
    });
    fireEvent.change(within(dialog).getByLabelText("Text selection hex color"), {
      target: { value: "#888888" },
    });

    expect(within(dialog).queryByTestId("reader-theme-warning-pageText")).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId("reader-theme-warning-mutedText")).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId("reader-theme-warning-selection")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Done" })).toBeEnabled();
  });
});
