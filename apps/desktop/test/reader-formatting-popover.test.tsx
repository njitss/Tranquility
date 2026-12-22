// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { createTestBridge, installTestBridge } from "./helpers/bridge-factory.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("ReaderFormattingPopover", () => {
  it("opens Themes and Settings dialog from Aa button and dismisses via toggle, Escape, outside click, and other header popovers", async () => {
    const repository = createTestLibraryRepository();

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    const aaButton = within(region).getByRole("button", { name: /Aa/i });
    expect(aaButton).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog", { name: "Themes and Settings" })).not.toBeInTheDocument();

    // Open popover
    fireEvent.click(aaButton);
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
    expect(dialog).toBeInTheDocument();
    expect(aaButton).toHaveAttribute("aria-expanded", "true");

    // Toggle closed via Aa button
    fireEvent.click(aaButton);
    expect(screen.queryByRole("dialog", { name: "Themes and Settings" })).not.toBeInTheDocument();
    expect(aaButton).toHaveAttribute("aria-expanded", "false");

    // Reopen and dismiss via Escape
    fireEvent.click(aaButton);
    expect(await screen.findByRole("dialog", { name: "Themes and Settings" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Themes and Settings" })).not.toBeInTheDocument();

    // Reopen and dismiss via outside click
    fireEvent.click(aaButton);
    expect(await screen.findByRole("dialog", { name: "Themes and Settings" })).toBeInTheDocument();
    fireEvent.mouseDown(region);
    fireEvent.click(region);
    expect(screen.queryByRole("dialog", { name: "Themes and Settings" })).not.toBeInTheDocument();

    // Reopen and dismiss when switching to TOC popover
    fireEvent.click(aaButton);
    expect(await screen.findByRole("dialog", { name: "Themes and Settings" })).toBeInTheDocument();
    fireEvent.click(within(region).getByRole("button", { name: /TOC/i }));
    expect(screen.queryByRole("dialog", { name: "Themes and Settings" })).not.toBeInTheDocument();
    expect(await screen.findByRole("dialog", { name: /Table of Contents/i })).toBeInTheDocument();
  });

  it("omits a duplicate Dim images in Dark mode slider from the popover and restores 30% on Reset to Defaults", async () => {
    const repository = createTestLibraryRepository();
    await repository.updateReaderFormatting({ dimImagesInDarkMode: 0 });

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
    expect(
      within(dialog).queryByRole("slider", { name: "Dim images in Dark mode" }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("checkbox", { name: "Dim images in Dark mode" }),
    ).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Dim images in Dark mode")).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: /Reset to Defaults/i }));
    await vi.waitFor(async () => {
      expect((await repository.getReaderFormatting()).dimImagesInDarkMode).toBe(30);
    });
  });

  it("updates page brightness slider and text size A-/A+ controls live on Reading Room canvas and repository", async () => {
    const repository = createTestLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    // Brightness slider: 40-100, step 5
    const brightnessSlider = within(dialog).getByRole("slider", { name: /Page Brightness/i });
    expect(brightnessSlider).toHaveAttribute("min", "40");
    expect(brightnessSlider).toHaveAttribute("max", "100");
    expect(brightnessSlider).toHaveAttribute("step", "5");
    expect(brightnessSlider).toHaveValue("100");

    fireEvent.change(brightnessSlider, { target: { value: "75" } });
    expect(screen.getByTestId("reader-canvas").style.filter).toBe("brightness(0.75)");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ brightness: 75 });

    // Text Size A- / A+ with inline px readout
    expect(within(dialog).getByText("18 px")).toBeInTheDocument();
    const increaseFont = within(dialog).getByRole("button", { name: /A\+/i });
    const decreaseFont = within(dialog).getByRole("button", { name: /A-/i });

    fireEvent.click(increaseFont);
    expect(within(dialog).getByText("19 px")).toBeInTheDocument();
    expect(updateFormattingSpy).toHaveBeenCalledWith({ fontSizePx: 19 });

    const paragraph = within(screen.getByTestId("reader-canvas")).getByText(
      /A quiet desk by a north window/i,
    );
    expect((paragraph.parentElement as HTMLElement).style.fontSize).toBe("1.188rem");

    fireEvent.click(decreaseFont);
    expect(within(dialog).getByText("18 px")).toBeInTheDocument();
    expect(updateFormattingSpy).toHaveBeenCalledWith({ fontSizePx: 18 });
  });

  it("switches the Reader theme cards (Light, Warm, Dark, System) by mode without clearing selections", async () => {
    const repository = createTestLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    const themeGroup = within(dialog).getByRole("radiogroup", { name: "Reader themes" });
    const lightRadio = within(themeGroup).getByRole("radio", { name: /^Light$/ });
    const warmRadio = within(themeGroup).getByRole("radio", { name: /^Warm$/ });
    const darkRadio = within(themeGroup).getByRole("radio", { name: /^Dark$/ });
    const systemRadio = within(themeGroup).getByRole("radio", { name: /^System$/ });

    expect(systemRadio).toBeChecked();
    expect(systemRadio).toHaveAttribute("aria-checked", "true");
    expect(lightRadio).not.toBeChecked();
    expect(warmRadio).not.toBeChecked();
    expect(darkRadio).not.toBeChecked();
    expect(region).toHaveAttribute("data-reader-surface", "system");
    expect(region).toHaveAttribute("data-theme", "light");
    expect(lightRadio).toHaveStyle({ backgroundColor: "var(--tq-swatch-bg)" });
    expect(lightRadio.style.getPropertyValue("--tq-swatch-bg")).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(warmRadio.style.getPropertyValue("--tq-swatch-bg")).toBe("#EFEAD6");
    expect(darkRadio.style.getPropertyValue("--tq-swatch-bg")).toBe("#181918");

    fireEvent.click(lightRadio);
    expect(lightRadio).toBeChecked();
    expect(systemRadio).not.toBeChecked();
    expect(region).toHaveAttribute("data-reader-surface", "paper");
    expect(region).toHaveAttribute("data-theme", "light");
    expect(updateFormattingSpy).toHaveBeenCalledWith({
      surfaceTheme: "paper",
      matchSystemTheme: false,
    });

    fireEvent.click(warmRadio);
    expect(warmRadio).toBeChecked();
    expect(lightRadio).not.toBeChecked();
    expect(region).toHaveAttribute("data-reader-surface", "warm");
    expect(region).not.toHaveAttribute("data-theme");
    expect(updateFormattingSpy).toHaveBeenCalledWith({
      surfaceTheme: "warm",
      matchSystemTheme: false,
    });

    fireEvent.click(darkRadio);
    expect(darkRadio).toBeChecked();
    expect(region).toHaveAttribute("data-reader-surface", "obsidian");
    expect(region).toHaveAttribute("data-theme", "dark");
    expect(updateFormattingSpy).toHaveBeenCalledWith({
      surfaceTheme: "obsidian",
      matchSystemTheme: false,
    });

    fireEvent.click(systemRadio);
    expect(systemRadio).toBeChecked();
    expect(darkRadio).not.toBeChecked();
    expect(region).toHaveAttribute("data-reader-surface", "system");
    expect(region).toHaveAttribute("data-theme", "light");
    expect(updateFormattingSpy).toHaveBeenLastCalledWith({ matchSystemTheme: true });
  });

  it("keeps a Single Reader Theme active across cards, lets Warm temporarily override it, and never calls Clear", async () => {
    const repository = createTestLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");
    const updateSettings = vi.fn(async () => structuredClone(DEFAULT_APP_SETTINGS));
    installTestBridge(createTestBridge({ updateSettings }));

    const appearance = structuredClone(DEFAULT_APP_SETTINGS.appearance);
    const customTheme = {
      id: "theme-reader-1",
      name: "Cozy Evening",
      baseMode: "standard" as const,
      colors: { pageBackground: "#f6efe0", pageText: "#2a2620" },
    };
    appearance.readerTheme = { activeCustomThemeId: customTheme.id, customThemes: [customTheme] };

    render(
      <ReadingRoomView repository={repository} bookId="book-sample-1" appearance={appearance} />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);
    expect(region).toHaveAttribute("data-reader-surface", "custom");

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
    expect(await within(dialog).findByTestId("custom-reader-theme-banner")).toHaveTextContent(
      "Custom Reader Theme: Cozy Evening",
    );
    expect(within(dialog).queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
    const themeGroup = within(dialog).getByRole("radiogroup", { name: "Reader themes" });
    expect(within(themeGroup).getByRole("radio", { name: /^Light Cozy Evening$/ })).toHaveStyle({
      "--tq-swatch-bg": "#f6efe0",
    });
    expect(
      within(themeGroup).getByRole("radio", { name: /^Dark Cozy Evening$/ }),
    ).toBeInTheDocument();
    expect(within(themeGroup).getByRole("radio", { name: /^System Cozy Evening$/ })).toBeChecked();

    fireEvent.click(within(themeGroup).getByRole("radio", { name: /^Warm$/ }));
    expect(region).toHaveAttribute("data-reader-surface", "warm");
    expect(within(dialog).queryByTestId("custom-reader-theme-banner")).not.toBeInTheDocument();
    expect(within(themeGroup).getByRole("radio", { name: /^Warm$/ })).toBeChecked();
    expect(updateFormattingSpy).toHaveBeenCalledWith({
      surfaceTheme: "warm",
      matchSystemTheme: false,
    });
    expect(updateSettings).not.toHaveBeenCalled();

    fireEvent.click(within(themeGroup).getByRole("radio", { name: /^System Cozy Evening$/ }));
    expect(region).toHaveAttribute("data-reader-surface", "custom");
    expect(within(dialog).getByTestId("custom-reader-theme-banner")).toHaveTextContent(
      "Custom Reader Theme: Cozy Evening",
    );
    expect(updateFormattingSpy).toHaveBeenLastCalledWith({ matchSystemTheme: true });
    expect(updateSettings).not.toHaveBeenCalled();

    fireEvent.click(within(themeGroup).getByRole("radio", { name: /^Light Cozy Evening$/ }));
    expect(region).toHaveAttribute("data-reader-surface", "custom");
    expect(updateFormattingSpy).toHaveBeenLastCalledWith({
      surfaceTheme: "paper",
      matchSystemTheme: false,
    });
    expect(updateSettings).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: /Reset to Defaults/i }));
    expect(region).toHaveAttribute("data-reader-surface", "custom");
    expect(within(dialog).getByTestId("custom-reader-theme-banner")).toHaveTextContent(
      "Custom Reader Theme: Cozy Evening",
    );
    const resetPatch = updateFormattingSpy.mock.calls.at(-1)?.[0];
    expect(resetPatch).toMatchObject({ brightness: 100, fontSizePx: 18 });
    expect(resetPatch).not.toHaveProperty("surfaceTheme");
    expect(resetPatch).not.toHaveProperty("matchSystemTheme");
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("previews pair slot themes on mode cards, resolves Light/Dark slots, and preserves pair selections on card clicks", async () => {
    const repository = createTestLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");
    const updateSettings = vi.fn(async () => structuredClone(DEFAULT_APP_SETTINGS));
    installTestBridge(createTestBridge({ updateSettings }));

    const appearance = structuredClone(DEFAULT_APP_SETTINGS.appearance);
    appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "reader-day",
      darkCustomThemeId: "reader-night",
      customThemes: [
        {
          id: "reader-day",
          name: "Cozy Day",
          baseMode: "light",
          colors: { pageBackground: "#f6efe0", pageText: "#2a2620" },
        },
        {
          id: "reader-night",
          name: "Cozy Night",
          baseMode: "dark",
          colors: { pageBackground: "#101112", pageText: "#eeeeee" },
        },
      ],
    };

    render(
      <ReadingRoomView repository={repository} bookId="book-sample-1" appearance={appearance} />,
    );
    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);
    expect(region).toHaveAttribute("data-reader-surface", "custom");

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
    expect(await within(dialog).findByTestId("custom-reader-theme-banner")).toHaveTextContent(
      "Custom Reader Theme: Cozy Day",
    );
    const themeGroup = within(dialog).getByRole("radiogroup", { name: "Reader themes" });
    expect(within(themeGroup).getByRole("radio", { name: /^System Cozy Day$/ })).toBeChecked();
    const darkCard = within(themeGroup).getByRole("radio", { name: /^Dark Cozy Night$/ });
    expect(darkCard).toHaveStyle({ "--tq-swatch-bg": "#101112" });

    fireEvent.click(darkCard);
    expect(region).toHaveAttribute("data-reader-surface", "custom");
    expect(region).toHaveAttribute("data-theme", "dark");
    expect(within(dialog).getByTestId("custom-reader-theme-banner")).toHaveTextContent(
      "Custom Reader Theme: Cozy Night",
    );
    expect(updateFormattingSpy).toHaveBeenLastCalledWith({
      surfaceTheme: "obsidian",
      matchSystemTheme: false,
    });
    expect(updateSettings).not.toHaveBeenCalled();

    fireEvent.click(within(themeGroup).getByRole("radio", { name: /^Warm$/ }));
    expect(region).toHaveAttribute("data-reader-surface", "warm");
    expect(within(dialog).queryByTestId("custom-reader-theme-banner")).not.toBeInTheDocument();
    expect(updateSettings).not.toHaveBeenCalled();

    fireEvent.click(within(themeGroup).getByRole("radio", { name: /^System Cozy Day$/ }));
    expect(region).toHaveAttribute("data-reader-surface", "custom");
    expect(within(dialog).getByTestId("custom-reader-theme-banner")).toHaveTextContent(
      "Custom Reader Theme: Cozy Day",
    );
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("shows no custom banner for a default pair slot and resolves the custom dark slot on Dark", async () => {
    const repository = createTestLibraryRepository();
    const updateSettings = vi.fn(async () => structuredClone(DEFAULT_APP_SETTINGS));
    installTestBridge(createTestBridge({ updateSettings }));

    const appearance = structuredClone(DEFAULT_APP_SETTINGS.appearance);
    appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "reader-night",
      customThemes: [
        {
          id: "reader-day",
          name: "Cozy Day",
          baseMode: "light",
          colors: { pageBackground: "#f6efe0", pageText: "#2a2620" },
        },
        {
          id: "reader-night",
          name: "Cozy Night",
          baseMode: "dark",
          colors: { pageBackground: "#101112", pageText: "#eeeeee" },
        },
      ],
    };

    render(
      <ReadingRoomView repository={repository} bookId="book-sample-1" appearance={appearance} />,
    );
    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);
    expect(region).toHaveAttribute("data-reader-surface", "paper");

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
    expect(within(dialog).queryByTestId("custom-reader-theme-banner")).not.toBeInTheDocument();
    const themeGroup = within(dialog).getByRole("radiogroup", { name: "Reader themes" });
    expect(within(themeGroup).getByRole("radio", { name: /^System$/ })).toBeChecked();
    expect(within(themeGroup).getByRole("radio", { name: /^Light$/ })).toBeInTheDocument();
    const darkCard = within(themeGroup).getByRole("radio", { name: /^Dark Cozy Night$/ });

    fireEvent.click(darkCard);
    expect(region).toHaveAttribute("data-reader-surface", "custom");
    expect(region).toHaveAttribute("data-theme", "dark");
    expect(within(dialog).getByTestId("custom-reader-theme-banner")).toHaveTextContent(
      "Custom Reader Theme: Cozy Night",
    );
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("cycles Font through Gelasio, Commissioner, and Red Hat Mono and updates Reading Room typography", async () => {
    const repository = createTestLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    const getProseContainer = () =>
      within(screen.getByTestId("reader-canvas")).getByText(/A quiet desk by a north window/i)
        .parentElement as HTMLElement;

    const fontButton = within(dialog).getByRole("button", { name: /Font: Gelasio/i });
    expect(fontButton).toHaveTextContent("Gelasio");
    expect(getProseContainer().style.fontFamily).toContain("Gelasio");

    fireEvent.click(fontButton);
    const commissionerButton = within(dialog).getByRole("button", {
      name: /Font: Commissioner/i,
    });
    expect(commissionerButton).toHaveTextContent("Commissioner");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ fontFamily: "commissioner" });
    expect(getProseContainer().style.fontFamily).toContain("Commissioner");

    fireEvent.click(commissionerButton);
    const monoButton = within(dialog).getByRole("button", { name: /Font: Red Hat Mono/i });
    expect(monoButton).toHaveTextContent("Red Hat Mono");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ fontFamily: "red-hat-mono" });
    expect(getProseContainer().style.fontFamily).toContain("Red Hat Mono");

    fireEvent.click(monoButton);
    expect(within(dialog).getByRole("button", { name: /Font: Gelasio/i })).toHaveTextContent(
      "Gelasio",
    );
    expect(getProseContainer().style.fontFamily).toContain("Gelasio");
  });

  it("updates line spacing, icon-only margins, and icon-only alignment", async () => {
    const repository = createTestLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    const getProseContainer = () =>
      within(screen.getByTestId("reader-canvas")).getByText(/A quiet desk by a north window/i)
        .parentElement as HTMLElement;

    // Line Spacing slider (1.35 - 2.10, step 0.05) contained to max-w-[144px]
    const lineSpacingSlider = within(dialog).getByRole("slider", { name: /Line Spacing/i });
    expect(lineSpacingSlider).toHaveAttribute("min", "1.35");
    expect(lineSpacingSlider).toHaveAttribute("max", "2.1");
    expect(lineSpacingSlider).toHaveAttribute("step", "0.05");
    expect(within(dialog).getByText("1.65")).toBeInTheDocument();

    fireEvent.change(lineSpacingSlider, { target: { value: "1.9" } });
    expect(within(dialog).getByText("1.90")).toBeInTheDocument();
    expect(getProseContainer().style.lineHeight).toBe("1.9");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ lineHeight: 1.9 });

    // Icon-only 3-way Margins selector (tight / standard / wide)
    const marginsGroup = within(dialog).getByRole("radiogroup", { name: /Margins/i });
    const tightRadio = within(marginsGroup).getByRole("radio", { name: "Tight" });
    const standardRadio = within(marginsGroup).getByRole("radio", { name: "Standard" });
    const wideRadio = within(marginsGroup).getByRole("radio", { name: "Wide" });
    expect(standardRadio).toHaveAttribute("aria-checked", "true");
    expect(within(marginsGroup).queryByText("Tight")).not.toBeInTheDocument();

    fireEvent.click(tightRadio);
    expect(tightRadio).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("reader-canvas")).toHaveAttribute("data-reader-margins", "tight");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ margins: "tight" });

    fireEvent.click(wideRadio);
    expect(wideRadio).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("reader-canvas")).toHaveAttribute("data-reader-margins", "wide");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ margins: "wide" });

    // Icon-only 3-way Alignment selector (Left / Center / Right)
    const alignmentGroup = within(dialog).getByRole("radiogroup", { name: /Alignment/i });
    const leftRadio = within(alignmentGroup).getByRole("radio", { name: "Left" });
    const centerRadio = within(alignmentGroup).getByRole("radio", { name: "Center" });
    const rightRadio = within(alignmentGroup).getByRole("radio", { name: "Right" });
    expect(leftRadio).toHaveAttribute("aria-checked", "true");
    expect(within(alignmentGroup).queryByText("Center")).not.toBeInTheDocument();

    fireEvent.click(centerRadio);
    expect(centerRadio).toHaveAttribute("aria-checked", "true");
    expect(getProseContainer().style.textAlign).toBe("center");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ alignment: "center" });

    fireEvent.click(rightRadio);
    expect(rightRadio).toHaveAttribute("aria-checked", "true");
    expect(getProseContainer().style.textAlign).toBe("right");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ alignment: "right" });

    fireEvent.click(leftRadio);
    expect(leftRadio).toHaveAttribute("aria-checked", "true");
    expect(getProseContainer().style.textAlign).toBe("left");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ alignment: "left" });
  });

  it("toggles Page Numbers and Zen Mode switches, and resets to defaults", async () => {
    const repository = createTestLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");
    const resetFormattingSpy = vi.spyOn(repository, "resetReaderFormatting");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    // Page Numbers (rendered exclusively in #reader-footer)
    const footer = region.querySelector("#reader-footer") as HTMLElement;
    const pageNumbersSwitch = within(dialog).getByRole("switch", { name: /Page Numbers/i });
    expect(pageNumbersSwitch).toHaveAttribute("aria-checked", "true");
    expect(within(footer).getByText(/12\s*\/\s*13/)).toBeInTheDocument();
    expect(within(screen.getByTestId("reader-canvas")).queryByText("12")).not.toBeInTheDocument();

    fireEvent.click(pageNumbersSwitch);
    expect(pageNumbersSwitch).toHaveAttribute("aria-checked", "false");
    expect(within(footer).queryByText(/12\s*\/\s*13/)).not.toBeInTheDocument();
    expect(updateFormattingSpy).toHaveBeenCalledWith({ showPageNumbers: false });

    // Zen Mode switch hides header/popover/footer and exposes Show UI restore control
    const zenModeSwitch = within(dialog).getByRole("switch", { name: /Zen Mode/i });
    expect(zenModeSwitch).toHaveAttribute("aria-checked", "false");
    expect(region).not.toHaveAttribute("data-zen-mode");
    fireEvent.click(zenModeSwitch);
    expect(region).toHaveAttribute("data-zen-mode", "true");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ zenMode: true });
    expect(region.querySelector("#reader-header")).not.toBeInTheDocument();
    expect(region.querySelector("#reader-footer")).not.toBeInTheDocument();
    // Exit Zen Mode via Escape so reset test can interact with Aa again
    fireEvent.keyDown(window, { key: "Escape" });
    expect(region).not.toHaveAttribute("data-zen-mode");
    expect(region.querySelector("#reader-header")).toBeInTheDocument();

    // Change surface & brightness too, then Reset to Defaults
    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const reopenedDialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
    fireEvent.click(within(reopenedDialog).getByRole("radio", { name: /^Dark$/ }));
    fireEvent.change(within(reopenedDialog).getByRole("slider", { name: /Page Brightness/i }), {
      target: { value: "60" },
    });
    expect(region).toHaveAttribute("data-reader-surface", "obsidian");
    expect(screen.getByTestId("reader-canvas").style.filter).toBe("brightness(0.6)");

    const resetButton = within(reopenedDialog).getByRole("button", {
      name: /Reset to Defaults/i,
    });
    fireEvent.click(resetButton);

    expect(resetFormattingSpy).not.toHaveBeenCalled();
    expect(region).toHaveAttribute("data-reader-surface", "obsidian");
    expect(screen.getByTestId("reader-canvas").style.filter).toBe("brightness(1)");
    const footerAfterReset = region.querySelector("#reader-footer") as HTMLElement;
    expect(within(footerAfterReset).getByText(/12\s*\/\s*13/)).toBeInTheDocument();
    expect(within(reopenedDialog).getByRole("switch", { name: /Page Numbers/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(reopenedDialog).getByRole("switch", { name: /Zen Mode/i })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });
});
