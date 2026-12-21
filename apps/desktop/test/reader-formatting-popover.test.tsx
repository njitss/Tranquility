// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("ReaderFormattingPopover", () => {
  afterEach(() => {
    cleanup();
  });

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
    expect(dialog).toHaveClass("tq-glass");
    expect(dialog).toHaveClass("overflow-y-auto");
    expect(dialog).toHaveClass("overscroll-contain");
    expect(dialog).toHaveClass("max-h-(--tq-layout-popover-max-height-md)");
    const nestedCard = dialog.querySelector(".tq-nested-card");
    expect(nestedCard).toBeInTheDocument();
    expect(nestedCard).toHaveClass("shrink-0");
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

  it("switches the Reader themes radiogroup (Paper, Warm, Obsidian, Match macOS) with built-in clears", async () => {
    const repository = createTestLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    const themeGroup = within(dialog).getByRole("radiogroup", { name: "Reader themes" });
    const paperRadio = within(themeGroup).getByRole("radio", { name: /Paper/i });
    const warmRadio = within(themeGroup).getByRole("radio", { name: /Warm/i });
    const obsidianRadio = within(themeGroup).getByRole("radio", { name: /Obsidian/i });
    const matchRadio = within(themeGroup).getByRole("radio", { name: /Match macOS/i });

    expect(paperRadio).toBeChecked();
    expect(paperRadio).toHaveAttribute("aria-checked", "true");
    expect(warmRadio).not.toBeChecked();
    expect(obsidianRadio).not.toBeChecked();
    expect(matchRadio).not.toBeChecked();
    expect(region).toHaveAttribute("data-reader-surface", "paper");
    expect(region).toHaveAttribute("data-theme", "light");
    expect(paperRadio).toHaveStyle({ backgroundColor: "var(--tq-swatch-bg)" });
    expect(paperRadio.style.getPropertyValue("--tq-swatch-bg")).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(warmRadio.style.getPropertyValue("--tq-swatch-bg")).toBe("#EFEAD6");
    expect(obsidianRadio.style.getPropertyValue("--tq-swatch-bg")).toBe("#181918");

    fireEvent.click(warmRadio);
    expect(warmRadio).toBeChecked();
    expect(paperRadio).not.toBeChecked();
    expect(region).toHaveAttribute("data-reader-surface", "warm");
    expect(region).not.toHaveAttribute("data-theme");
    expect(updateFormattingSpy).toHaveBeenCalledWith({
      surfaceTheme: "warm",
      matchSystemTheme: false,
    });

    fireEvent.click(obsidianRadio);
    expect(obsidianRadio).toBeChecked();
    expect(region).toHaveAttribute("data-reader-surface", "obsidian");
    expect(region).toHaveAttribute("data-theme", "dark");
    expect(updateFormattingSpy).toHaveBeenCalledWith({
      surfaceTheme: "obsidian",
      matchSystemTheme: false,
    });

    fireEvent.click(matchRadio);
    expect(matchRadio).toBeChecked();
    expect(obsidianRadio).not.toBeChecked();
    expect(region).toHaveAttribute("data-reader-surface", "system");
    expect(region).toHaveAttribute("data-theme", "light");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ matchSystemTheme: true });

    fireEvent.click(paperRadio);
    expect(paperRadio).toBeChecked();
    expect(matchRadio).not.toBeChecked();
    expect(region).toHaveAttribute("data-reader-surface", "paper");
    expect(region).toHaveAttribute("data-theme", "light");
    expect(updateFormattingSpy).toHaveBeenLastCalledWith({
      surfaceTheme: "paper",
      matchSystemTheme: false,
    });
  });

  it("shows the active Custom Reader Theme banner, leaves presets unpressed, and clears custom on Clear, preset selection, Match macOS, and Reset", async () => {
    const repository = createTestLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");
    const resetFormattingSpy = vi.spyOn(repository, "resetReaderFormatting");
    const updateSettings = vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS));
    const originalTranquility = window.tranquility;
    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
        onSettingsChanged: vi.fn(() => () => {}),
        updateSettings,
      },
    });

    const appearance = structuredClone(DEFAULT_APP_SETTINGS.appearance);
    const customTheme = {
      id: "theme-reader-1",
      name: "Cozy Evening",
      baseMode: "standard" as const,
      colors: { pageBackground: "#f6efe0", pageText: "#2a2620" },
    };
    appearance.readerTheme = { activeCustomThemeId: customTheme.id, customThemes: [customTheme] };

    try {
      const { unmount } = render(
        <ReadingRoomView repository={repository} bookId="book-sample-1" appearance={appearance} />,
      );

      const region = await screen.findByRole("region", { name: /Reading Room/i });
      await within(region).findByText(/A quiet desk by a north window/i);
      expect(region).toHaveAttribute("data-reader-surface", "custom");

      fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
      let dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
      expect(await within(dialog).findByTestId("custom-reader-theme-banner")).toHaveTextContent(
        "Custom Reader Theme: Cozy Evening",
      );
      const themeGroup = within(dialog).getByRole("radiogroup", { name: "Reader themes" });
      expect(within(themeGroup).getByRole("radio", { name: /Paper/i })).not.toBeChecked();
      expect(within(themeGroup).getByRole("radio", { name: /Warm/i })).not.toBeChecked();
      expect(within(themeGroup).getByRole("radio", { name: /Obsidian/i })).not.toBeChecked();
      expect(within(themeGroup).getByRole("radio", { name: /Match macOS/i })).not.toBeChecked();

      fireEvent.click(within(dialog).getByRole("button", { name: "Clear" }));
      expect(screen.queryByTestId("custom-reader-theme-banner")).not.toBeInTheDocument();
      expect(region).toHaveAttribute("data-reader-surface", "paper");
      expect(updateFormattingSpy).toHaveBeenLastCalledWith({
        surfaceTheme: "paper",
        matchSystemTheme: false,
      });
      expect(updateSettings).toHaveBeenLastCalledWith({
        appearance: {
          readerTheme: { activeCustomThemeId: null, customThemes: [customTheme] },
        },
      });
      await act(async () => {
        await Promise.resolve();
      });

      unmount();

      // Preset selection clears custom and applies the preset.
      const { unmount: unmountPreset } = render(
        <ReadingRoomView repository={repository} bookId="book-sample-1" appearance={appearance} />,
      );
      const presetRegion = await screen.findByRole("region", { name: /Reading Room/i });
      await within(presetRegion).findByText(/A quiet desk by a north window/i);
      fireEvent.click(within(presetRegion).getByRole("button", { name: /Aa/i }));
      dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
      fireEvent.click(within(dialog).getByRole("radio", { name: /Warm/i }));
      expect(screen.queryByTestId("custom-reader-theme-banner")).not.toBeInTheDocument();
      expect(presetRegion).toHaveAttribute("data-reader-surface", "warm");
      expect(updateFormattingSpy).toHaveBeenLastCalledWith({
        surfaceTheme: "warm",
        matchSystemTheme: false,
      });
      updateSettings.mockClear();
      unmountPreset();

      // Match macOS clears custom.
      const { unmount: unmountMatch } = render(
        <ReadingRoomView repository={repository} bookId="book-sample-1" appearance={appearance} />,
      );
      const matchRegion = await screen.findByRole("region", { name: /Reading Room/i });
      await within(matchRegion).findByText(/A quiet desk by a north window/i);
      fireEvent.click(within(matchRegion).getByRole("button", { name: /Aa/i }));
      dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
      fireEvent.click(within(dialog).getByRole("radio", { name: /Match macOS/i }));
      expect(screen.queryByTestId("custom-reader-theme-banner")).not.toBeInTheDocument();
      expect(matchRegion).toHaveAttribute("data-reader-surface", "system");
      expect(updateSettings).toHaveBeenCalledWith({
        appearance: {
          readerTheme: { activeCustomThemeId: null, customThemes: [customTheme] },
        },
      });
      unmountMatch();

      // Reset to Defaults resets formatting and custom to Paper.
      const { unmount: unmountReset } = render(
        <ReadingRoomView repository={repository} bookId="book-sample-1" appearance={appearance} />,
      );
      const resetRegion = await screen.findByRole("region", { name: /Reading Room/i });
      await within(resetRegion).findByText(/A quiet desk by a north window/i);
      fireEvent.click(within(resetRegion).getByRole("button", { name: /Aa/i }));
      dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
      fireEvent.click(within(dialog).getByRole("button", { name: /Reset to Defaults/i }));
      expect(resetFormattingSpy).toHaveBeenCalled();
      expect(screen.queryByTestId("custom-reader-theme-banner")).not.toBeInTheDocument();
      expect(resetRegion).toHaveAttribute("data-reader-surface", "paper");
      unmountReset();
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: originalTranquility,
      });
    }
  });

  it("clears both pair selections from the custom Reader Theme banner", async () => {
    const repository = createTestLibraryRepository();
    const updateSettings = vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS));
    const originalTranquility = window.tranquility;
    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
        onSettingsChanged: vi.fn(() => () => {}),
        updateSettings,
      },
    });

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

    try {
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

      fireEvent.click(within(dialog).getByRole("button", { name: "Clear" }));
      expect(screen.queryByTestId("custom-reader-theme-banner")).not.toBeInTheDocument();
      expect(region).toHaveAttribute("data-reader-surface", "paper");
      expect(updateSettings).toHaveBeenLastCalledWith({
        appearance: {
          readerTheme: {
            ...appearance.readerTheme,
            activeCustomThemeId: null,
            lightCustomThemeId: null,
            darkCustomThemeId: null,
          },
        },
      });
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: originalTranquility,
      });
    }
  });

  it("shows the default pair slot in the custom Reader Theme banner and clears both slots", async () => {
    const repository = createTestLibraryRepository();
    const updateSettings = vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS));
    const originalTranquility = window.tranquility;
    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
        onSettingsChanged: vi.fn(() => () => {}),
        updateSettings,
      },
    });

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

    try {
      render(
        <ReadingRoomView repository={repository} bookId="book-sample-1" appearance={appearance} />,
      );
      const region = await screen.findByRole("region", { name: /Reading Room/i });
      await within(region).findByText(/A quiet desk by a north window/i);
      expect(region).toHaveAttribute("data-reader-surface", "paper");

      fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
      const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
      expect(await within(dialog).findByTestId("custom-reader-theme-banner")).toHaveTextContent(
        "Custom Reader Theme: Default Light",
      );
      const themeGroup = within(dialog).getByRole("radiogroup", { name: "Reader themes" });
      expect(within(themeGroup).getByRole("radio", { name: /Paper/i })).not.toBeChecked();
      expect(within(themeGroup).getByRole("radio", { name: /Warm/i })).not.toBeChecked();
      expect(within(themeGroup).getByRole("radio", { name: /Obsidian/i })).not.toBeChecked();
      expect(within(themeGroup).getByRole("radio", { name: /Match macOS/i })).not.toBeChecked();

      fireEvent.click(within(dialog).getByRole("button", { name: "Clear" }));
      expect(screen.queryByTestId("custom-reader-theme-banner")).not.toBeInTheDocument();
      expect(region).toHaveAttribute("data-reader-surface", "paper");
      expect(updateSettings).toHaveBeenLastCalledWith({
        appearance: {
          readerTheme: {
            ...appearance.readerTheme,
            activeCustomThemeId: null,
            lightCustomThemeId: null,
            darkCustomThemeId: null,
          },
        },
      });
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: originalTranquility,
      });
    }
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

  it("updates line spacing within its contained slider, icon-only margins, and icon-only alignment", async () => {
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
    expect(lineSpacingSlider.closest('[data-testid="line-spacing-slider-row"]')).not.toBeNull();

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

  it("toggles Page Numbers and Zen Mode switches, and resets to defaults with borderless utility Reset button", async () => {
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
    fireEvent.click(within(reopenedDialog).getByRole("radio", { name: /Obsidian/i }));
    fireEvent.change(within(reopenedDialog).getByRole("slider", { name: /Page Brightness/i }), {
      target: { value: "60" },
    });
    expect(region).toHaveAttribute("data-reader-surface", "obsidian");
    expect(screen.getByTestId("reader-canvas").style.filter).toBe("brightness(0.6)");

    const resetButton = within(reopenedDialog).getByRole("button", {
      name: /Reset to Defaults/i,
    });
    expect(resetButton).toHaveClass("bg-transparent");
    fireEvent.click(resetButton);

    expect(resetFormattingSpy).toHaveBeenCalledTimes(1);
    expect(region).toHaveAttribute("data-reader-surface", "paper");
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
