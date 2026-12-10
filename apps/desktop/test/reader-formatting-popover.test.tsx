// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { InMemoryLibraryRepository } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";

describe("ReaderFormattingPopover", () => {
  afterEach(() => {
    cleanup();
  });

  it("opens Themes and Settings dialog from Aa button and dismisses via toggle, Escape, outside click, and other header popovers", async () => {
    const repository = new InMemoryLibraryRepository();

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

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

  it("updates page brightness slider and font size A-/A+ stepper live on Reading Room canvas and repository", async () => {
    const repository = new InMemoryLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    // Brightness slider: 40-100, step 5
    const brightnessSlider = within(dialog).getByRole("slider", { name: /Page Brightness/i });
    expect(brightnessSlider).toHaveAttribute("min", "40");
    expect(brightnessSlider).toHaveAttribute("max", "100");
    expect(brightnessSlider).toHaveAttribute("step", "5");
    expect(brightnessSlider).toHaveValue("100");
    expect(within(dialog).getByText("100%")).toBeInTheDocument();

    fireEvent.change(brightnessSlider, { target: { value: "75" } });
    expect(within(dialog).getByText("75%")).toBeInTheDocument();
    expect(screen.getByTestId("reader-canvas").style.filter).toBe("brightness(0.75)");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ brightness: 75 });

    // Font size Stepper: A- / A+ with px readout
    expect(within(dialog).getByText("18 px")).toBeInTheDocument();
    const increaseFont = within(dialog).getByRole("button", { name: /A\+/i });
    const decreaseFont = within(dialog).getByRole("button", { name: /A-/i });

    fireEvent.click(increaseFont);
    expect(within(dialog).getByText("19 px")).toBeInTheDocument();
    expect(updateFormattingSpy).toHaveBeenCalledWith({ fontSizePx: 19 });

    const paragraph = within(screen.getByTestId("reader-canvas")).getByText(
      /Every corner in a house/i,
    );
    expect((paragraph.parentElement as HTMLElement).style.fontSize).toBe("19px");

    fireEvent.click(decreaseFont);
    expect(within(dialog).getByText("18 px")).toBeInTheDocument();
    expect(updateFormattingSpy).toHaveBeenCalledWith({ fontSizePx: 18 });
  });

  it("switches surface theme swatches (Paper, Warm, Obsidian) independently unless Match macOS is enabled", async () => {
    const repository = new InMemoryLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    const paperSwatch = within(dialog).getByRole("button", { name: /Paper/i });
    const warmSwatch = within(dialog).getByRole("button", { name: /Warm/i });
    const obsidianSwatch = within(dialog).getByRole("button", { name: /Obsidian/i });

    expect(paperSwatch).toHaveAttribute("aria-pressed", "true");
    expect(region).toHaveAttribute("data-reader-surface", "paper");
    expect(region).toHaveAttribute("data-theme", "light");

    fireEvent.click(warmSwatch);
    expect(warmSwatch).toHaveAttribute("aria-pressed", "true");
    expect(paperSwatch).toHaveAttribute("aria-pressed", "false");
    expect(region).toHaveAttribute("data-reader-surface", "warm");
    expect(region).not.toHaveAttribute("data-theme");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ surfaceTheme: "warm" });

    fireEvent.click(obsidianSwatch);
    expect(obsidianSwatch).toHaveAttribute("aria-pressed", "true");
    expect(region).toHaveAttribute("data-reader-surface", "obsidian");
    expect(region).toHaveAttribute("data-theme", "dark");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ surfaceTheme: "obsidian" });

    const matchMacSwitch = within(dialog).getByRole("switch", { name: /Match macOS/i });
    expect(matchMacSwitch).toHaveAttribute("aria-checked", "false");

    fireEvent.click(matchMacSwitch);
    expect(matchMacSwitch).toHaveAttribute("aria-checked", "true");
    expect(region).toHaveAttribute("data-reader-surface", "system");
    expect(region).not.toHaveAttribute("data-theme");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ matchSystemTheme: true });

    // Changing surface swatch while Match macOS is enabled updates repo preference without overriding system canvas
    fireEvent.click(paperSwatch);
    expect(updateFormattingSpy).toHaveBeenCalledWith({ surfaceTheme: "paper" });
    expect(region).toHaveAttribute("data-reader-surface", "system");

    // Disabling Match macOS applies the chosen surface theme
    fireEvent.click(matchMacSwitch);
    expect(matchMacSwitch).toHaveAttribute("aria-checked", "false");
    expect(region).toHaveAttribute("data-reader-surface", "paper");
    expect(region).toHaveAttribute("data-theme", "light");
  });

  it("changes font family selector, font weight toggle, and Publisher Font override live", async () => {
    const repository = new InMemoryLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    const fontSelect = within(dialog).getByLabelText(/Font Family/i);
    expect(fontSelect).toHaveValue("gelasio");

    fireEvent.change(fontSelect, { target: { value: "commissioner" } });
    expect(updateFormattingSpy).toHaveBeenCalledWith({ fontFamily: "commissioner" });
    const getProseContainer = () =>
      within(screen.getByTestId("reader-canvas")).getByText(/Every corner in a house/i)
        .parentElement as HTMLElement;
    expect(getProseContainer().style.fontFamily).toContain("Commissioner");

    fireEvent.change(fontSelect, { target: { value: "open-dyslexic" } });
    expect(getProseContainer().style.fontFamily).toContain("OpenDyslexic");

    fireEvent.change(fontSelect, { target: { value: "red-hat-mono" } });
    expect(getProseContainer().style.fontFamily).toContain("Red Hat Mono");

    // Font Weight toggle (Regular, Medium)
    const regularWeight = within(dialog).getByRole("radio", { name: "Regular" });
    const mediumWeight = within(dialog).getByRole("radio", { name: "Medium" });
    expect(regularWeight).toHaveAttribute("aria-checked", "true");
    expect(getProseContainer().style.fontWeight).toBe("400");

    fireEvent.click(mediumWeight);
    expect(mediumWeight).toHaveAttribute("aria-checked", "true");
    expect(getProseContainer().style.fontWeight).toBe("500");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ fontWeight: "medium" });

    // Publisher Font overrides selected font family to publisher serif (Gelasio)
    const publisherSwitch = within(dialog).getByRole("switch", { name: /Publisher Font/i });
    expect(publisherSwitch).toHaveAttribute("aria-checked", "false");

    fireEvent.click(publisherSwitch);
    expect(publisherSwitch).toHaveAttribute("aria-checked", "true");
    expect(getProseContainer().style.fontFamily).toContain("Gelasio");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ publisherFont: true });
  });

  it("updates line spacing, paragraph spacing, margins segmented control, and column gap live", async () => {
    const repository = new InMemoryLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    // Line Spacing slider (1.35 - 2.10, step 0.05)
    const lineSpacingSlider = within(dialog).getByRole("slider", { name: /Line Spacing/i });
    expect(lineSpacingSlider).toHaveAttribute("min", "1.35");
    expect(lineSpacingSlider).toHaveAttribute("max", "2.1");
    expect(lineSpacingSlider).toHaveAttribute("step", "0.05");
    expect(within(dialog).getByText("1.65")).toBeInTheDocument();

    fireEvent.change(lineSpacingSlider, { target: { value: "1.9" } });
    expect(within(dialog).getByText("1.90")).toBeInTheDocument();
    const getProseContainer = () =>
      within(screen.getByTestId("reader-canvas")).getByText(/Every corner in a house/i)
        .parentElement as HTMLElement;
    expect(getProseContainer().style.lineHeight).toBe("1.9");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ lineHeight: 1.9 });

    // Paragraph Spacing slider (8 - 36 px)
    const paragraphSpacingSlider = within(dialog).getByRole("slider", {
      name: /Paragraph Spacing/i,
    });
    expect(paragraphSpacingSlider).toHaveAttribute("min", "8");
    expect(paragraphSpacingSlider).toHaveAttribute("max", "36");
    expect(within(dialog).getByText("16 px")).toBeInTheDocument();

    fireEvent.change(paragraphSpacingSlider, { target: { value: "28" } });
    expect(within(dialog).getByText("28 px")).toBeInTheDocument();
    expect(getProseContainer().style.rowGap).toBe("28px");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ paragraphSpacingPx: 28 });

    // Margins SegmentedControl (Tight, Std, Wide)
    const marginsGroup = within(dialog).getByRole("radiogroup", { name: /Margins/i });
    const tightRadio = within(marginsGroup).getByRole("radio", { name: "Tight" });
    const stdRadio = within(marginsGroup).getByRole("radio", { name: "Std" });
    const wideRadio = within(marginsGroup).getByRole("radio", { name: "Wide" });
    expect(stdRadio).toHaveAttribute("aria-checked", "true");

    fireEvent.click(tightRadio);
    expect(tightRadio).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("reader-canvas")).toHaveAttribute("data-reader-margins", "tight");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ margins: "tight" });

    fireEvent.click(wideRadio);
    expect(wideRadio).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("reader-canvas")).toHaveAttribute("data-reader-margins", "wide");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ margins: "wide" });

    // Column Gap slider (32 - 96 px, step 8)
    const columnGapSlider = within(dialog).getByRole("slider", { name: /Column Gap/i });
    expect(columnGapSlider).toHaveAttribute("min", "32");
    expect(columnGapSlider).toHaveAttribute("max", "96");
    expect(columnGapSlider).toHaveAttribute("step", "8");
    expect(within(dialog).getByText("56 px")).toBeInTheDocument();

    fireEvent.change(columnGapSlider, { target: { value: "80" } });
    expect(within(dialog).getByText("80 px")).toBeInTheDocument();
    expect(screen.getByTestId("reader-spread-grid").style.columnGap).toBe("80px");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ columnGapPx: 80 });
  });

  it("toggles Justify Text, Auto-Hyphenation, Page Numbers, Zen Mode (Hide UI), and Reset to Defaults", async () => {
    const repository = new InMemoryLibraryRepository();
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");
    const resetFormattingSpy = vi.spyOn(repository, "resetReaderFormatting");

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    let dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });

    const getProseContainer = () =>
      within(screen.getByTestId("reader-canvas")).getByText(/Every corner in a house/i)
        .parentElement as HTMLElement;

    // Justify Text
    const justifySwitch = within(dialog).getByRole("switch", { name: /Justify Text/i });
    expect(justifySwitch).toHaveAttribute("aria-checked", "true");
    expect(getProseContainer().style.textAlign).toBe("justify");

    fireEvent.click(justifySwitch);
    expect(justifySwitch).toHaveAttribute("aria-checked", "false");
    expect(getProseContainer().style.textAlign).toBe("left");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ justifyText: false });

    // Auto-Hyphenation
    const hyphenSwitch = within(dialog).getByRole("switch", { name: /Auto-Hyphenation/i });
    expect(hyphenSwitch).toHaveAttribute("aria-checked", "true");
    expect(getProseContainer().style.hyphens).toBe("auto");

    fireEvent.click(hyphenSwitch);
    expect(hyphenSwitch).toHaveAttribute("aria-checked", "false");
    expect(getProseContainer().style.hyphens).toBe("none");
    expect(updateFormattingSpy).toHaveBeenCalledWith({ autoHyphenation: false });

    // Page Numbers
    const pageNumbersSwitch = within(dialog).getByRole("switch", { name: /Page Numbers/i });
    expect(pageNumbersSwitch).toHaveAttribute("aria-checked", "true");
    expect(within(screen.getByTestId("reader-canvas")).getByText("142")).toBeInTheDocument();

    fireEvent.click(pageNumbersSwitch);
    expect(pageNumbersSwitch).toHaveAttribute("aria-checked", "false");
    expect(within(screen.getByTestId("reader-canvas")).queryByText("142")).not.toBeInTheDocument();
    expect(updateFormattingSpy).toHaveBeenCalledWith({ showPageNumbers: false });

    // Change surface & brightness too, then Reset to Defaults
    fireEvent.click(within(dialog).getByRole("button", { name: /Obsidian/i }));
    fireEvent.change(within(dialog).getByRole("slider", { name: /Page Brightness/i }), {
      target: { value: "60" },
    });
    expect(region).toHaveAttribute("data-reader-surface", "obsidian");
    expect(screen.getByTestId("reader-canvas").style.filter).toBe("brightness(0.6)");

    const resetButton = within(dialog).getByRole("button", { name: /Reset to Defaults/i });
    fireEvent.click(resetButton);

    expect(resetFormattingSpy).toHaveBeenCalledTimes(1);
    expect(region).toHaveAttribute("data-reader-surface", "paper");
    expect(screen.getByTestId("reader-canvas").style.filter).toBe("brightness(1)");
    expect(getProseContainer().style.textAlign).toBe("justify");
    expect(getProseContainer().style.hyphens).toBe("auto");
    expect(within(screen.getByTestId("reader-canvas")).getByText("142")).toBeInTheDocument();
    expect(justifySwitch).toHaveAttribute("aria-checked", "true");
    expect(hyphenSwitch).toHaveAttribute("aria-checked", "true");
    expect(pageNumbersSwitch).toHaveAttribute("aria-checked", "true");

    // Zen Mode (Hide UI) hides chrome and dismisses popover, then Show UI restores it
    const zenSwitch = within(dialog).getByRole("switch", { name: /Zen Mode \(Hide UI\)/i });
    expect(zenSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.click(zenSwitch);

    expect(updateFormattingSpy).toHaveBeenLastCalledWith({ zenMode: true });
    expect(screen.queryByRole("dialog", { name: "Themes and Settings" })).not.toBeInTheDocument();
    expect(region.querySelector("#reader-header")).not.toBeInTheDocument();
    expect(region.querySelector("#reader-footer")).not.toBeInTheDocument();

    fireEvent.click(within(region).getByRole("button", { name: /Show UI/i }));
    expect(region.querySelector("#reader-header")).toBeInTheDocument();
    expect(region.querySelector("#reader-footer")).toBeInTheDocument();

    // Reopen popover and verify Zen Mode switch reflects false
    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
    expect(within(dialog).getByRole("switch", { name: /Zen Mode \(Hide UI\)/i })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });
});
