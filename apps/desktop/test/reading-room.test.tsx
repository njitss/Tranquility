// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { applyThemeOverrides, clearThemeOverrides, tokens } from "@tranquility/design-system";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_READER_FORMATTING,
  type LibraryChangeEvent,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView, buildSpreads } from "../src/renderer/src/views/ReadingRoomView.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("ReadingRoomView", () => {
  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute("style");
    delete document.documentElement.dataset.theme;
  });

  it("renders full-bleed Reading Room surface, two-page spread prose, and minimal header/footer without obsolete chrome", async () => {
    const repository = createTestLibraryRepository();

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    expect(await within(region).findByText(/A quiet desk by a north window/i)).toBeInTheDocument();

    expect(region).toHaveClass("h-screen", "w-screen", "overflow-hidden");
    expect(region).not.toHaveClass("max-w-6xl", "rounded-lg", "border");

    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).not.toHaveClass("rounded-lg", "border", "bg-surface-container-low");

    const header = region.querySelector("#reader-header") as HTMLElement;
    const footer = region.querySelector("#reader-footer") as HTMLElement;
    expect(header).toBeInTheDocument();
    expect(footer).toBeInTheDocument();

    const tocButton = within(header).getByRole("button", { name: /TOC/i });
    expect(tocButton).toBeInTheDocument();
    expect(within(tocButton).queryByText("TOC")).not.toBeInTheDocument();
    expect(within(header).getByRole("button", { name: /Aa/i })).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: /Annotations/i })).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: /Bookmark/i })).toBeInTheDocument();

    // Removed obsolete chrome & duplicate mid-canvas page numbers
    expect(within(region).queryByRole("button", { name: /Library/i })).not.toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: /Focus/i })).not.toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: /Show UI/i })).not.toBeInTheDocument();
    expect(within(header).queryByText("Lanterns at Dusk")).not.toBeInTheDocument();
    const titlebar = screen.getByTestId("window-titlebar");
    expect(titlebar).toHaveClass("bg-transparent", "z-10");
    expect(within(titlebar).getByText("Lanterns at Dusk")).toBeInTheDocument();
    expect(within(canvas).queryByText("12")).not.toBeInTheDocument();
    expect(within(canvas).queryByText("13")).not.toBeInTheDocument();

    expect(screen.getByText(/Two steady pages side by side/i)).toBeInTheDocument();
    expect(within(footer).getByText(/12\s*\/\s*13/)).toBeInTheDocument();
    // Quiet per-column page numbers render one cell per open-book column.
    expect(within(footer).getAllByText(/^(12|13)$/)).toHaveLength(2);
  });

  it("hides #reader-header at rest and reveals it on top zone hover, open popover, or descendant keyboard focus", async () => {
    const repository = createTestLibraryRepository();

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    const headerZone = screen.getByTestId("reader-header-zone");
    const header = region.querySelector("#reader-header") as HTMLElement;
    expect(headerZone).toHaveClass(
      "absolute",
      "top-0",
      "right-0",
      "w-64",
      "h-14",
      "z-30",
      "[-webkit-app-region:no-drag]",
    );
    expect(header).toHaveClass("bg-transparent");
    expect(header).toHaveAttribute("data-visible", "false");
    expect(header).toHaveClass("opacity-0", "pointer-events-none");

    // Hover reveal and leave
    fireEvent.mouseEnter(headerZone);
    expect(header).toHaveAttribute("data-visible", "true");
    expect(header).toHaveClass("opacity-100", "pointer-events-auto");
    expect(header).not.toHaveClass("[-webkit-app-region:no-drag]");
    expect(within(header).getByTestId("reader-header-actions")).toHaveClass(
      "[-webkit-app-region:no-drag]",
    );

    fireEvent.mouseLeave(headerZone);
    expect(header).toHaveAttribute("data-visible", "false");

    // Open popover pins header even after mouseLeave, and dismissal unpins it
    const tocButton = within(header).getByRole("button", { name: /TOC/i });
    const aaButton = within(header).getByRole("button", { name: /Aa/i });
    const annotationsButton = within(header).getByRole("button", { name: /Annotations/i });

    for (const [button, dialogName] of [
      [tocButton, /Table of Contents/i],
      [aaButton, /Themes and Settings/i],
      [annotationsButton, /Annotations/i],
    ] as const) {
      fireEvent.mouseEnter(headerZone);
      fireEvent.click(button);
      expect(await screen.findByRole("dialog", { name: dialogName })).toBeInTheDocument();

      fireEvent.mouseLeave(headerZone);
      expect(header).toHaveAttribute("data-visible", "true");

      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: dialogName })).not.toBeInTheDocument();
      expect(header).toHaveAttribute("data-visible", "false");
    }

    // Keyboard focus inside header pins it visible until focus leaves header zone
    fireEvent.focus(tocButton);
    expect(header).toHaveAttribute("data-visible", "true");

    fireEvent.blur(tocButton, { relatedTarget: aaButton });
    fireEvent.focus(aaButton);
    expect(header).toHaveAttribute("data-visible", "true");

    fireEvent.blur(aaButton, { relatedTarget: region });
    expect(header).toHaveAttribute("data-visible", "false");
  });

  it("hides #reader-footer at rest, reveals it independently on bottom zone hover without spread buttons, and gates page numbers by showPageNumbers", async () => {
    const repository = createTestLibraryRepository();

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    const headerZone = screen.getByTestId("reader-header-zone");
    const footerZone = screen.getByTestId("reader-footer-zone");
    const header = region.querySelector("#reader-header") as HTMLElement;
    const footer = region.querySelector("#reader-footer") as HTMLElement;

    expect(footerZone).toHaveClass("absolute", "bottom-0", "inset-x-0", "h-14");
    expect(footer).toHaveClass("bg-transparent", "justify-center");
    expect(footer).not.toHaveClass("justify-between");
    expect(footer).toHaveAttribute("data-visible", "false");
    expect(footer).toHaveClass("opacity-0", "pointer-events-none");

    // Redundant Previous/Next spread buttons are absent from #reader-footer
    expect(
      within(footer).queryByRole("button", { name: /Previous spread/i }),
    ).not.toBeInTheDocument();
    expect(within(footer).queryByRole("button", { name: /Next spread/i })).not.toBeInTheDocument();

    // Hovering header leaves footer hidden
    fireEvent.mouseEnter(headerZone);
    expect(header).toHaveAttribute("data-visible", "true");
    expect(footer).toHaveAttribute("data-visible", "false");
    fireEvent.mouseLeave(headerZone);

    // Hovering footer reveals footer while header remains hidden
    fireEvent.mouseEnter(footerZone);
    expect(footer).toHaveAttribute("data-visible", "true");
    expect(footer).toHaveClass("opacity-100", "pointer-events-auto");
    expect(header).toHaveAttribute("data-visible", "false");

    fireEvent.mouseLeave(footerZone);
    expect(footer).toHaveAttribute("data-visible", "false");

    // Stored seed page numbering stays in #reader-footer; footer progress % is removed.
    expect(within(footer).getByText(/12\s*\/\s*13/)).toBeInTheDocument();
    expect(within(footer).queryByText("20%")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("reader-canvas")).queryByText("12")).not.toBeInTheDocument();
  });

  it("navigates spreads via side-edge buttons and arrow keys, ignores arrows inside inputs, and updates progress", async () => {
    const repository = createTestLibraryRepository();
    const updateProgressSpy = vi.spyOn(repository, "updateReadingProgress");

    render(
      <div>
        <input aria-label="Search note" />
        <ReadingRoomView repository={repository} bookId="book-sample-1" />
      </div>,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    const prevZone = screen.getByTestId("reader-prev-zone");
    const nextZone = screen.getByTestId("reader-next-zone");
    const prevButton = within(prevZone).getByRole("button", { name: /Previous page/i });
    const nextButton = within(nextZone).getByRole("button", { name: /Next page/i });
    expect(prevButton).toBeEnabled();
    expect(nextButton).toBeEnabled();

    // Floating Apple Books-style edge zones stay hidden at rest and reveal on border hover
    expect(prevButton).toHaveAttribute("data-visible", "false");
    expect(nextButton).toHaveAttribute("data-visible", "false");
    fireEvent.mouseEnter(nextZone);
    expect(nextButton).toHaveAttribute("data-visible", "true");
    expect(prevButton).toHaveAttribute("data-visible", "false");
    fireEvent.mouseLeave(nextZone);
    expect(nextButton).toHaveAttribute("data-visible", "false");

    // Next page -> Chapter III (p. 24)
    fireEvent.click(nextButton);
    expect(await within(region).findByText(/Closing a book at dusk/i)).toBeInTheDocument();
    expect(nextButton).toBeDisabled();
    expect(updateProgressSpy).toHaveBeenLastCalledWith("book-sample-1", {
      currentPage: 24,
      currentChapterId: "sample-1-ch-03",
      currentCfi: "epubcfi(/6/6!/4/2/1:0)",
    });

    // Ignored when typing inside an input
    const input = screen.getByLabelText("Search note");
    input.focus();
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    expect(within(region).getByText(/Closing a book at dusk/i)).toBeInTheDocument();

    // ArrowLeft outside input returns to spread 12 / 13
    input.blur();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(await within(region).findByText(/A quiet desk by a north window/i)).toBeInTheDocument();
    expect(updateProgressSpy).toHaveBeenLastCalledWith("book-sample-1", {
      currentPage: 12,
      currentChapterId: "sample-1-ch-02",
      currentCfi: "epubcfi(/6/4!/4/2/1:0)",
    });

    // Previous page button goes back to ch-01-sub (p. 3)
    fireEvent.click(prevButton);
    expect(
      await within(region).findByText(/Indirect daylight avoids harsh glare/i),
    ).toBeInTheDocument();

    // ArrowRight moves forward again
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(await within(region).findByText(/A quiet desk by a north window/i)).toBeInTheDocument();
  });

  it("opens TocPopover with nested chapters, active indicator, jump-and-close, and dismissal behaviors", async () => {
    const repository = createTestLibraryRepository();
    const updateProgressSpy = vi.spyOn(repository, "updateReadingProgress");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    const tocButton = within(region).getByRole("button", { name: /TOC/i });
    fireEvent.click(tocButton);

    const tocDialog = await screen.findByRole("dialog", { name: /Table of Contents/i });
    expect(tocButton).toHaveAttribute("aria-expanded", "true");

    // Active chapter indicator on II. Quiet Corners
    const activeChapterBtn = within(tocDialog).getByRole("button", { name: /II\. Quiet Corners/i });
    expect(activeChapterBtn).toHaveAttribute("aria-current", "location");
    expect(within(activeChapterBtn).getByText("12")).toHaveClass("tabular-nums");

    // Nested level 2 sub-section
    const subSectionBtn = within(tocDialog).getByRole("button", {
      name: /The North Window/i,
    });
    expect(subSectionBtn).toHaveAttribute("data-toc-level", "2");
    expect(within(subSectionBtn).getByText("3")).toHaveClass("tabular-nums");

    // Clicking sub-section jumps immediately and closes popover
    fireEvent.click(subSectionBtn);
    expect(screen.queryByRole("dialog", { name: /Table of Contents/i })).not.toBeInTheDocument();
    expect(
      await within(region).findByText(/Indirect daylight avoids harsh glare/i),
    ).toBeInTheDocument();
    expect(updateProgressSpy).toHaveBeenLastCalledWith("book-sample-1", {
      currentPage: 3,
      currentChapterId: "sample-1-ch-01-sub",
      currentCfi: "epubcfi(/6/3!/4/2/1:0)",
    });

    // Reopen and dismiss via Escape
    fireEvent.click(tocButton);
    expect(await screen.findByRole("dialog", { name: /Table of Contents/i })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: /Table of Contents/i })).not.toBeInTheDocument();

    // Reopen and dismiss via outside click
    fireEvent.click(tocButton);
    expect(await screen.findByRole("dialog", { name: /Table of Contents/i })).toBeInTheDocument();
    fireEvent.mouseDown(region);
    fireEvent.click(region);
    expect(screen.queryByRole("dialog", { name: /Table of Contents/i })).not.toBeInTheDocument();

    // Reopen and dismiss via mutually exclusive header popover trigger (Aa / Annotations)
    fireEvent.click(tocButton);
    expect(await screen.findByRole("dialog", { name: /Table of Contents/i })).toBeInTheDocument();
    const aaButton = within(region).getByRole("button", { name: /Aa/i });
    fireEvent.click(aaButton);
    expect(screen.queryByRole("dialog", { name: /Table of Contents/i })).not.toBeInTheDocument();
    expect(aaButton).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(tocButton);
    expect(await screen.findByRole("dialog", { name: /Table of Contents/i })).toBeInTheDocument();
    const annotationsButton = within(region).getByRole("button", { name: /Annotations/i });
    fireEvent.click(annotationsButton);
    expect(screen.queryByRole("dialog", { name: /Table of Contents/i })).not.toBeInTheDocument();
    expect(annotationsButton).toHaveAttribute("aria-expanded", "true");
  });

  it("shows a quiet single-section fallback in TocPopover for single-chapter books", async () => {
    const repository = createTestLibraryRepository();

    render(<ReadingRoomView repository={repository} bookId="book-sample-2" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/Fog lifts from the timber pier/i);

    fireEvent.click(within(region).getByRole("button", { name: /TOC/i }));
    const tocDialog = await screen.findByRole("dialog", { name: /Table of Contents/i });
    expect(within(tocDialog).getByText(/I\. Low Tide/i)).toBeInTheDocument();
    expect(within(tocDialog).getByText(/Single-section edition/i)).toBeInTheDocument();
  });

  it("toggles Bookmark state and persists creation/deletion via LibraryRepository", async () => {
    const repository = createTestLibraryRepository();
    const createBookmarkSpy = vi.spyOn(repository, "createBookmark");
    const deleteBookmarkSpy = vi.spyOn(repository, "deleteBookmark");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    const bookmarkButton = within(region).getByRole("button", { name: /Bookmark/i });
    expect(bookmarkButton).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(bookmarkButton);
    expect(deleteBookmarkSpy).toHaveBeenCalledWith("bm-sample-1");
    expect(bookmarkButton).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(bookmarkButton);
    expect(createBookmarkSpy).toHaveBeenCalledWith({
      bookId: "book-sample-1",
      anchor: {
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        chapterId: "sample-1-ch-02",
        pageNumber: 12,
      },
      label: "II. Quiet Corners · p. 12",
    });
    expect(await within(region).findByRole("button", { name: /Bookmark/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("applies ReaderFormatting surface, typography, layout, and page number visibility to the canvas", async () => {
    const repository = createTestLibraryRepository();
    await repository.updateReaderFormatting({
      surfaceTheme: "warm",
      brightness: 80,
      fontFamily: "commissioner",
      fontSizePx: 22,
      fontWeight: "medium",
      lineHeight: 1.85,
      paragraphSpacingPx: 24,
      margins: "wide",
      columnGapPx: 72,
      justifyText: false,
      autoHyphenation: false,
      publisherFont: false,
      showPageNumbers: false,
      matchSystemTheme: false,
    });

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    expect(region).toHaveAttribute("data-reader-surface", "warm");
    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveAttribute("data-reader-margins", "wide");
    expect(canvas.style.filter).toBe("brightness(0.8)");
    expect(canvas.style.paddingInline).toBe("var(--tq-layout-reader-margin-wide)");
    expect(canvas).toHaveClass("overflow-hidden");
    expect(canvas).not.toHaveClass("justify-center", "overflow-y-auto");

    const spreadGrid = screen.getByTestId("reader-spread-grid");
    expect(spreadGrid.style.columnGap).toBe("4.5em");
    expect(spreadGrid).toHaveClass("my-auto");

    const paragraph = within(canvas).getByText(/A quiet desk by a north window/i);
    const proseContainer = paragraph.parentElement as HTMLElement;
    expect(proseContainer.style.rowGap).toBe("1.5rem");
    expect(proseContainer.style.fontFamily).toContain("Commissioner");
    expect(proseContainer.style.fontSize).toBe("1.375rem");
    expect(proseContainer.style.fontWeight).toBe("500");
    expect(proseContainer.style.lineHeight).toBe("1.85");
    expect(proseContainer.style.textAlign).toBe("left");
    expect(proseContainer.style.hyphens).toBe("none");

    // Page numbers hidden when showPageNumbers is false
    expect(within(canvas).queryByText("12")).not.toBeInTheDocument();
    expect(within(canvas).queryByText("13")).not.toBeInTheDocument();
    const footer = region.querySelector("#reader-footer") as HTMLElement;
    expect(within(footer).queryByText(/12\s*\/\s*13/)).not.toBeInTheDocument();
  });

  it("overrides font with publisherFont, respects matchSystemTheme, and handles missing books", async () => {
    const repository = createTestLibraryRepository();
    await repository.updateReaderFormatting({
      surfaceTheme: "obsidian",
      fontFamily: "red-hat-mono",
      publisherFont: true,
      matchSystemTheme: true,
    });

    const { unmount } = render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);
    expect(region).toHaveAttribute("data-reader-surface", "system");
    expect(region).toHaveAttribute("data-theme", "light");

    const paragraph = within(region).getByText(/A quiet desk by a north window/i);
    expect((paragraph.parentElement as HTMLElement).style.fontFamily).toContain("Gelasio");

    unmount();

    render(<ReadingRoomView repository={repository} bookId="book-does-not-exist" />);

    expect(await screen.findByText("Book not found.")).toBeInTheDocument();
  });

  it("applies App Theme overrides then Reader Theme page overrides on the section with preset precedence and cleans up", async () => {
    const repository = createTestLibraryRepository();
    const customAppearance = {
      appTheme: {
        activeCustomThemeId: "app-theme",
        customThemes: [
          {
            id: "app-theme",
            name: "Cozy Evening",
            baseMode: "standard" as const,
            colors: {
              accent: "#123456",
              background: "#f0f0f0",
              cardSurface: "#fafafa",
              primaryText: "#111111",
              mutedText: "#555555",
              selection: "#dddddd",
            },
          },
        ],
      },
      readerTheme: { activeCustomThemeId: null, customThemes: [] },
    };

    const { rerender, unmount } = render(
      <ReadingRoomView
        repository={repository}
        bookId="book-sample-1"
        appearance={customAppearance}
      />,
    );
    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);
    expect(region).toHaveAttribute("data-reader-surface", "paper");
    expect(region).toHaveAttribute("data-theme", "light");
    expect(region.style.getPropertyValue("--tq-primary")).toBe("#123456");
    expect(region.style.getPropertyValue("--tq-surface-card")).toBe("#fafafa");
    // Built-in Paper emits baseline page roles that override App page-role overrides in-surface.
    expect(region.style.getPropertyValue("--tq-background")).toBe(tokens.light.background);
    expect(region.style.getPropertyValue("--tq-surface")).toBe(tokens.light.background);
    expect(region.style.getPropertyValue("--tq-on-surface")).toBe(tokens.light["on-surface"]);
    expect(region.style.getPropertyValue("--tq-on-surface-variant")).toBe(
      tokens.light["on-surface-variant"],
    );
    expect(region.style.getPropertyValue("--tq-selection")).toBe(tokens.light.selection);

    const customReaderAppearance = {
      ...customAppearance,
      readerTheme: {
        activeCustomThemeId: "reader-theme",
        customThemes: [
          {
            id: "reader-theme",
            name: "Fog",
            baseMode: "dark" as const,
            colors: {
              pageBackground: "#101112",
              pageText: "#eeeeee",
              mutedText: "#aaaaaa",
              selection: "#334455",
            },
          },
        ],
      },
    };
    rerender(
      <ReadingRoomView
        repository={repository}
        bookId="book-sample-1"
        appearance={customReaderAppearance}
      />,
    );
    expect(region).toHaveAttribute("data-reader-surface", "custom");
    expect(region).toHaveAttribute("data-theme", "dark");
    expect(region.style.getPropertyValue("--tq-primary")).toBe("#123456");
    expect(region.style.getPropertyValue("--tq-background")).toBe("#101112");
    expect(region.style.getPropertyValue("--tq-surface")).toBe("#101112");
    expect(region.style.getPropertyValue("--tq-on-surface")).toBe("#eeeeee");
    expect(region.style.getPropertyValue("--tq-on-surface-variant")).toBe("#aaaaaa");
    expect(region.style.getPropertyValue("--tq-selection")).toBe("#334455");
    expect(region.style.getPropertyValue("--tq-surface-card")).toBe("#fafafa");

    unmount();
    expect(region.style.getPropertyValue("--tq-background")).toBe("");
    expect(region.style.getPropertyValue("--tq-selection")).toBe("");
    expect(region.style.getPropertyValue("--tq-primary")).toBe("");
  });

  it("never leaks section theme overrides onto the document root before the section ref exists", async () => {
    const repository = createTestLibraryRepository();
    applyThemeOverrides(document, {
      "--tq-primary": "#123456",
      "--tq-background": "#f0f0f0",
      "--tq-on-surface": "#111111",
      "--tq-selection": "#dddddd",
    });
    const appearance = {
      appTheme: {
        activeCustomThemeId: "app-theme",
        customThemes: [
          {
            id: "app-theme",
            name: "Cozy Evening",
            baseMode: "standard" as const,
            colors: {
              accent: "#123456",
              background: "#f0f0f0",
              primaryText: "#111111",
              selection: "#dddddd",
            },
          },
        ],
      },
      readerTheme: {
        activeCustomThemeId: "reader-theme",
        customThemes: [
          {
            id: "reader-theme",
            name: "Fog",
            baseMode: "dark" as const,
            colors: {
              pageBackground: "#101112",
              pageText: "#eeeeee",
              mutedText: "#aaaaaa",
              selection: "#334455",
            },
          },
        ],
      },
    };

    try {
      const { unmount } = render(
        <ReadingRoomView repository={repository} bookId="book-sample-1" appearance={appearance} />,
      );
      const region = await screen.findByRole("region", { name: /Reading Room/i });
      await within(region).findByText(/A quiet desk by a north window/i);

      // Root-owned App Theme overrides remain untouched; only the section gets reader overrides.
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("#f0f0f0");
      expect(document.documentElement.style.getPropertyValue("--tq-on-surface")).toBe("#111111");
      expect(document.documentElement.style.getPropertyValue("--tq-selection")).toBe("#dddddd");

      expect(region.style.getPropertyValue("--tq-background")).toBe("#101112");
      expect(region.style.getPropertyValue("--tq-on-surface")).toBe("#eeeeee");
      expect(region.style.getPropertyValue("--tq-selection")).toBe("#334455");

      unmount();
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("#f0f0f0");
      expect(document.documentElement.style.getPropertyValue("--tq-on-surface")).toBe("#111111");
      expect(document.documentElement.style.getPropertyValue("--tq-selection")).toBe("#dddddd");
      expect(region.style.getPropertyValue("--tq-background")).toBe("");
      expect(region.style.getPropertyValue("--tq-selection")).toBe("");
    } finally {
      clearThemeOverrides(document);
      document.documentElement.removeAttribute("style");
    }
  });

  it("tracks live OS color-scheme changes when Match macOS is enabled and applies explicit resolved theme to the Reading Room section", async () => {
    const repository = createTestLibraryRepository();
    await repository.updateReaderFormatting({ matchSystemTheme: true });
    document.documentElement.dataset.theme = "light";

    let prefersDark = false;
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>();
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: prefersDark,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        dispatchEvent: () => true,
      })),
    });

    try {
      const { unmount } = render(
        <ReadingRoomView repository={repository} bookId="book-sample-1" />,
      );
      const region = await screen.findByRole("region", { name: /Reading Room/i });
      await within(region).findByText(/A quiet desk by a north window/i);
      expect(region).toHaveAttribute("data-reader-surface", "system");
      expect(region).toHaveAttribute("data-theme", "light");
      expect(document.documentElement.dataset.theme).toBe("light");

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(region).toHaveAttribute("data-theme", "dark");
      expect(document.documentElement.dataset.theme).toBe("light");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(region).toHaveAttribute("data-theme", "light");
      expect(document.documentElement.dataset.theme).toBe("light");

      unmount();
      expect(changeListeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("paginates dense chapters to fit viewport height and collapses to single-page spreads on small viewports", () => {
    const longParagraph =
      "Marcus Aurelius practiced Stoic philosophy daily to remain calm under pressure. ".repeat(6);
    const chapters = [
      {
        id: "ch-dense",
        title: "Dense Chapter",
        order: 1,
        startPage: 1,
        endPage: 1,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/1/1:0)" as const,
            paragraphs: [longParagraph, longParagraph, longParagraph, longParagraph],
          },
        ],
      },
    ];

    const wideSpreads = buildSpreads(chapters, DEFAULT_READER_FORMATTING, {
      width: 1200,
      height: 620,
    });
    expect(wideSpreads.length).toBeGreaterThan(1);
    for (const spread of wideSpreads) {
      expect(spread.pages.length).toBeLessThanOrEqual(2);
    }

    const narrowSpreads = buildSpreads(chapters, DEFAULT_READER_FORMATTING, {
      width: 800,
      height: 620,
    });
    expect(narrowSpreads.length).toBeGreaterThan(1);
    for (const spread of narrowSpreads) {
      expect(spread.pages).toHaveLength(1);
    }

    // Stitches mid-sentence print-page breaks and flows paragraphs continuously across chapter pages
    const splitChapter = [
      {
        id: "ch-split",
        title: "Split Chapter",
        order: 1,
        startPage: 1,
        endPage: 2,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/1/1:0)" as const,
            paragraphs: ["Another invasion could mean the"],
          },
          {
            pageNumber: 2,
            cfi: "epubcfi(/6/2!/4/2/1:0)" as const,
            paragraphs: ["end of the northern frontier."],
          },
        ],
      },
    ];
    const flowedSpreads = buildSpreads(splitChapter, DEFAULT_READER_FORMATTING, {
      width: 1200,
      height: 700,
    });
    expect(flowedSpreads).toHaveLength(1);
    expect(flowedSpreads[0]?.pages[0]?.paragraphs).toEqual([
      "Another invasion could mean the end of the northern frontier.",
    ]);
  });

  it("enters Zen Mode from persisted formatting, hides chrome and idle Read-Aloud FAB, and restores via Show UI", async () => {
    const repository = createTestLibraryRepository();
    await repository.updateReaderFormatting({ zenMode: true });

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    expect(region).toHaveAttribute("data-zen-mode", "true");
    expect(region.querySelector("#reader-header")).not.toBeInTheDocument();
    expect(region.querySelector("#reader-footer")).not.toBeInTheDocument();

    const showUiButton = within(region).getByRole("button", { name: /Show UI/i });
    const updateFormattingSpy = vi.spyOn(repository, "updateReaderFormatting");
    fireEvent.click(showUiButton);

    expect(updateFormattingSpy).toHaveBeenCalledWith({ zenMode: false });
    expect(region).not.toHaveAttribute("data-zen-mode");
    const restoredHeader = region.querySelector("#reader-header") as HTMLElement;
    expect(restoredHeader).toBeInTheDocument();
    expect(restoredHeader).toHaveAttribute("data-visible", "false");
    expect(region.querySelector("#reader-footer")).toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: /Show UI/i })).not.toBeInTheDocument();
  });

  it("hides the idle Read-Aloud FAB in Zen Mode for EPUB books while keeping Show UI restoration", async () => {
    const repo = createTestLibraryRepository();
    const seedBooks = await repo.listBooks();
    const seedBook = seedBooks[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const epubBook = {
      ...seedBook,
      id: "book-zen-epub",
      title: "Zen Mode EPUB",
      epubSha256: "d".repeat(64),
    };
    const origGetBook = repo.getBook.bind(repo);
    repo.getBook = async (id: string) => (id === epubBook.id ? epubBook : origGetBook(id));

    render(<ReadingRoomView repository={repo} bookId={epubBook.id} />);
    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await screen.findByTestId("foliate-host");
    expect(screen.getByTestId("read-aloud-fab")).toBeInTheDocument();

    fireEvent.click(within(region).getByRole("button", { name: /Aa/i }));
    const dialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
    fireEvent.click(within(dialog).getByRole("switch", { name: /Zen Mode/i }));

    expect(region).toHaveAttribute("data-zen-mode", "true");
    expect(screen.queryByTestId("read-aloud-fab")).not.toBeInTheDocument();
    fireEvent.click(within(region).getByRole("button", { name: /Show UI/i }));
    expect(screen.getByTestId("read-aloud-fab")).toBeInTheDocument();
  });

  it("mounts FoliateReaderCanvas instead of seed spread grid when book.epubSha256 is set", async () => {
    const repo = createTestLibraryRepository();
    const seedBooks = await repo.listBooks();
    const seedBook = seedBooks[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const epubBook = {
      ...seedBook,
      id: "book-imported-epub",
      title: "Dopamine Nation",
      epubSha256: "b".repeat(64),
    };
    const origGetBook = repo.getBook.bind(repo);
    repo.getBook = async (id: string) => (id === epubBook.id ? epubBook : origGetBook(id));

    render(<ReadingRoomView repository={repo} bookId={epubBook.id} />);

    const foliateHost = await screen.findByTestId("foliate-host");
    expect(foliateHost).toBeInTheDocument();
    expect(screen.queryByTestId("reader-spread-grid")).not.toBeInTheDocument();

    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveClass("overflow-hidden");
    expect(screen.getByTestId("reader-prev-zone")).toBeInTheDocument();
    expect(screen.getByTestId("reader-next-zone")).toBeInTheDocument();
    expect(screen.getByTestId("read-aloud-fab")).toBeInTheDocument();
  });

  it("shows a calm centered pending state with busy Try Again and opens the reader when the EPUB arrives", async () => {
    const repo = createTestLibraryRepository();
    const seedBooks = await repo.listBooks();
    const seedBook = seedBooks[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const pendingBook = {
      ...seedBook,
      id: "book-pending-epub",
      title: "The Rings of Saturn",
      epubSha256: "c".repeat(64),
      pendingBlobs: ["epub" as const],
    };
    const origGetBook = repo.getBook.bind(repo);
    let currentBook = pendingBook;
    repo.getBook = async (id: string) => (id === pendingBook.id ? currentBook : origGetBook(id));
    let resolveRetry: (() => void) | undefined;
    const onRetryPendingBook = vi.fn().mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveRetry = resolve;
        }),
    );
    onRetryPendingBook.mockResolvedValue(undefined);

    render(
      <ReadingRoomView
        repository={repo}
        bookId={pendingBook.id}
        onRetryPendingBook={onRetryPendingBook}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const pendingStatus = await within(region).findByRole("status", {
      name: "Book downloading",
    });
    expect(pendingStatus).toHaveAttribute("aria-busy", "true");
    expect(pendingStatus).toHaveTextContent("Downloading…");
    expect(pendingStatus).toHaveTextContent("The Rings of Saturn");
    expect(pendingStatus).toHaveTextContent(
      "This book hasn’t finished downloading to this Mac yet. Tranquility will open it when it’s ready.",
    );

    const spinner = pendingStatus.querySelector("svg.animate-spin");
    expect(spinner).not.toBeNull();
    expect(spinner).toHaveAttribute("aria-hidden", "true");
    expect(
      within(pendingStatus).queryByRole("button", { name: /Show Loaded Spread/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("foliate-host")).not.toBeInTheDocument();
    expect(screen.queryByTestId("reader-canvas")).not.toBeInTheDocument();

    const tryAgain = within(pendingStatus).getByRole("button", { name: "Try Again" });
    expect(tryAgain).toBeEnabled();
    fireEvent.click(tryAgain);
    expect(onRetryPendingBook).toHaveBeenCalledTimes(1);

    const busyButton = await within(pendingStatus).findByRole("button", { name: "Trying…" });
    expect(busyButton).toBeDisabled();
    expect(busyButton).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      resolveRetry?.();
    });
    await vi.waitFor(() => {
      expect(within(pendingStatus).getByRole("button", { name: "Try Again" })).toBeEnabled();
    });
    expect(screen.queryByTestId("foliate-host")).not.toBeInTheDocument();

    currentBook = { ...pendingBook, pendingBlobs: [] };
    fireEvent.click(within(pendingStatus).getByRole("button", { name: "Try Again" }));
    expect(await screen.findByTestId("foliate-host")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Book downloading" })).not.toBeInTheDocument();
  });

  it("transitions from pending EPUB state to the normal reader on LIBRARY_CHANGED refresh", async () => {
    const repo = createTestLibraryRepository();
    const seedBooks = await repo.listBooks();
    const seedBook = seedBooks[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const pendingBook = {
      ...seedBook,
      id: "book-pending-refresh",
      title: "The Rings of Saturn",
      epubSha256: "d".repeat(64),
      pendingBlobs: ["epub" as const],
    };
    const origGetBook = repo.getBook.bind(repo);
    let currentBook = pendingBook;
    repo.getBook = async (id: string) => (id === pendingBook.id ? currentBook : origGetBook(id));

    const original = window.tranquility;
    let libraryListener: ((event: LibraryChangeEvent) => void) | null = null;
    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
        onSettingsChanged: vi.fn(() => () => {}),
        onLibraryChanged: vi.fn((listener: (event: LibraryChangeEvent) => void) => {
          libraryListener = listener;
          return () => {};
        }),
      },
    });

    try {
      render(<ReadingRoomView repository={repo} bookId={pendingBook.id} />);
      expect(await screen.findByRole("status", { name: "Book downloading" })).toBeInTheDocument();
      expect(screen.queryByTestId("foliate-host")).not.toBeInTheDocument();

      currentBook = { ...pendingBook, pendingBlobs: [] };
      await act(async () => {
        libraryListener?.({ kind: "library" });
      });

      expect(await screen.findByTestId("foliate-host")).toBeInTheDocument();
      expect(screen.queryByRole("status", { name: "Book downloading" })).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: original,
      });
    }
  });

  it("opens the normal reader for a cover-only pending book", async () => {
    const repo = createTestLibraryRepository();
    const seedBooks = await repo.listBooks();
    const seedBook = seedBooks[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const coverPendingBook = {
      ...seedBook,
      id: "book-cover-pending",
      title: "Harbor Sketches",
      epubSha256: "e".repeat(64),
      pendingBlobs: ["cover" as const],
    };
    const origGetBook = repo.getBook.bind(repo);
    repo.getBook = async (id: string) =>
      id === coverPendingBook.id ? coverPendingBook : origGetBook(id);

    render(<ReadingRoomView repository={repo} bookId={coverPendingBook.id} />);

    expect(await screen.findByTestId("foliate-host")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Book downloading" })).not.toBeInTheDocument();
    expect(screen.queryByText("Downloading…")).not.toBeInTheDocument();
  });

  it("hides Read-Aloud FAB on non-EPUB legacy fixtures and reserves Space for next-page navigation", async () => {
    const repo = createTestLibraryRepository();
    render(<ReadingRoomView repository={repo} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    expect(screen.queryByTestId("read-aloud-fab")).not.toBeInTheDocument();

    const footer = region.querySelector("#reader-footer") as HTMLElement;
    expect(within(footer).getByText(/12\s*\/\s*13/)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: " " });
    const singlePageNumber = within(footer).getByText("24");
    expect(singlePageNumber).toBeInTheDocument();
    expect(singlePageNumber.closest('[aria-hidden="true"]')).toBeNull();
  });
});
