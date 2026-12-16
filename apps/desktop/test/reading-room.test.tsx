// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DEFAULT_READER_FORMATTING, InMemoryLibraryRepository } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView, buildSpreads } from "../src/renderer/src/views/ReadingRoomView.js";

describe("ReadingRoomView", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders full-bleed Reading Room surface, two-page spread prose, and minimal header/footer without obsolete chrome", async () => {
    const repository = new InMemoryLibraryRepository();

    render(<ReadingRoomView repository={repository} bookId="book-poetics-of-space" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    expect(
      await within(region).findByText(/Every corner in a house, every angle in a room/i),
    ).toBeInTheDocument();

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
    expect(within(header).queryByText("The Poetics of Space")).not.toBeInTheDocument();
    const titlebar = screen.getByTestId("window-titlebar");
    expect(titlebar).toHaveClass("bg-transparent", "z-10");
    expect(within(titlebar).getByText("The Poetics of Space")).toBeInTheDocument();
    expect(within(canvas).queryByText("142")).not.toBeInTheDocument();
    expect(within(canvas).queryByText("143")).not.toBeInTheDocument();

    expect(screen.getByText(/First of all, a corner is a negation/i)).toBeInTheDocument();
    expect(within(footer).getByText(/142\s*\/\s*143/)).toBeInTheDocument();
  });

  it("hides #reader-header at rest and reveals it on top zone hover, open popover, or descendant keyboard focus", async () => {
    const repository = new InMemoryLibraryRepository();

    render(<ReadingRoomView repository={repository} bookId="book-poetics-of-space" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/Every corner in a house/i);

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

  it("hides #reader-footer at rest, reveals it independently on bottom zone hover or focus, and gates page numbers by showPageNumbers", async () => {
    const repository = new InMemoryLibraryRepository();

    render(<ReadingRoomView repository={repository} bookId="book-poetics-of-space" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/Every corner in a house/i);

    const headerZone = screen.getByTestId("reader-header-zone");
    const footerZone = screen.getByTestId("reader-footer-zone");
    const header = region.querySelector("#reader-header") as HTMLElement;
    const footer = region.querySelector("#reader-footer") as HTMLElement;

    expect(footerZone).toHaveClass("absolute", "bottom-0", "inset-x-0", "h-14");
    expect(footer).toHaveClass("bg-transparent");
    expect(footer).toHaveAttribute("data-visible", "false");
    expect(footer).toHaveClass("opacity-0", "pointer-events-none");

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

    // Keyboard focus inside footer pins it visible until focus leaves footer zone
    const prevButton = within(footer).getByRole("button", { name: /Previous spread/i });
    const nextButton = within(footer).getByRole("button", { name: /Next spread/i });
    fireEvent.focus(prevButton);
    expect(footer).toHaveAttribute("data-visible", "true");

    fireEvent.blur(prevButton, { relatedTarget: nextButton });
    fireEvent.focus(nextButton);
    expect(footer).toHaveAttribute("data-visible", "true");

    fireEvent.blur(nextButton, { relatedTarget: region });
    expect(footer).toHaveAttribute("data-visible", "false");

    // Page numbers and progress % live exclusively inside #reader-footer
    expect(within(footer).getByText(/142\s*\/\s*143/)).toBeInTheDocument();
    expect(within(footer).getByText("68%")).toBeInTheDocument();
    expect(within(screen.getByTestId("reader-canvas")).queryByText("142")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("reader-canvas")).queryByText("68%")).not.toBeInTheDocument();
  });

  it("navigates spreads via buttons and arrow keys, ignores arrows inside inputs, and updates progress", async () => {
    const repository = new InMemoryLibraryRepository();
    const updateProgressSpy = vi.spyOn(repository, "updateReadingProgress");

    render(
      <div>
        <input aria-label="Search note" />
        <ReadingRoomView repository={repository} bookId="book-poetics-of-space" />
      </div>,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/Every corner in a house/i);

    const prevButton = within(region).getByRole("button", { name: /Previous spread/i });
    const nextButton = within(region).getByRole("button", { name: /Next spread/i });
    expect(prevButton).toBeEnabled();
    expect(nextButton).toBeEnabled();

    // Next spread -> Chapter VIII (p. 183)
    fireEvent.click(nextButton);
    expect(await within(region).findByText(/Immensity is within ourselves/i)).toBeInTheDocument();
    expect(nextButton).toBeDisabled();
    expect(updateProgressSpy).toHaveBeenLastCalledWith("book-poetics-of-space", {
      currentPage: 183,
      currentChapterId: "poetics-ch-08",
      currentCfi: "epubcfi(/6/12!/4/2/1:0)",
    });

    // Ignored when typing inside an input
    const input = screen.getByLabelText("Search note");
    input.focus();
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    expect(within(region).getByText(/Immensity is within ourselves/i)).toBeInTheDocument();

    // ArrowLeft outside input returns to spread 142 / 143
    input.blur();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(
      await within(region).findByText(/Every corner in a house, every angle in a room/i),
    ).toBeInTheDocument();
    expect(updateProgressSpy).toHaveBeenLastCalledWith("book-poetics-of-space", {
      currentPage: 142,
      currentChapterId: "poetics-ch-04",
      currentCfi: "epubcfi(/6/8!/4/2/1:0)",
    });

    // Previous button goes back to ch-01-sub (p. 17)
    fireEvent.click(prevButton);
    expect(
      await within(region).findByText(/Verticality is ensured by the polarity/i),
    ).toBeInTheDocument();

    // Floating Apple Books-style edge zones stay hidden at rest and reveal on border hover
    const prevZone = screen.getByTestId("reader-prev-zone");
    const nextZone = screen.getByTestId("reader-next-zone");
    const floatingNext = within(nextZone).getByRole("button", { name: /Next page/i });
    const floatingPrev = within(prevZone).getByRole("button", { name: /Previous page/i });
    expect(floatingPrev).toHaveAttribute("data-visible", "false");
    expect(floatingNext).toHaveAttribute("data-visible", "false");

    fireEvent.mouseEnter(nextZone);
    expect(floatingNext).toHaveAttribute("data-visible", "true");
    expect(floatingPrev).toHaveAttribute("data-visible", "false");
    fireEvent.mouseLeave(nextZone);
    expect(floatingNext).toHaveAttribute("data-visible", "false");

    fireEvent.click(floatingNext);
    expect(
      await within(region).findByText(/Every corner in a house, every angle in a room/i),
    ).toBeInTheDocument();
    fireEvent.click(floatingPrev);
    expect(
      await within(region).findByText(/Verticality is ensured by the polarity/i),
    ).toBeInTheDocument();

    // ArrowRight moves forward again
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(
      await within(region).findByText(/Every corner in a house, every angle in a room/i),
    ).toBeInTheDocument();
  });

  it("opens TocPopover with nested chapters, active indicator, jump-and-close, and dismissal behaviors", async () => {
    const repository = new InMemoryLibraryRepository();
    const updateProgressSpy = vi.spyOn(repository, "updateReadingProgress");

    render(<ReadingRoomView repository={repository} bookId="book-poetics-of-space" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/Every corner in a house/i);

    const tocButton = within(region).getByRole("button", { name: /TOC/i });
    fireEvent.click(tocButton);

    const tocDialog = await screen.findByRole("dialog", { name: /Table of Contents/i });
    expect(tocButton).toHaveAttribute("aria-expanded", "true");

    // Active chapter indicator on IV. Corners
    const activeChapterBtn = within(tocDialog).getByRole("button", { name: /IV\. Corners/i });
    expect(activeChapterBtn).toHaveAttribute("aria-current", "location");
    expect(within(activeChapterBtn).getByText("136")).toHaveClass("tabular-nums");

    // Nested level 2 sub-section
    const subSectionBtn = within(tocDialog).getByRole("button", {
      name: /The Verticality of Dwelling/i,
    });
    expect(subSectionBtn).toHaveAttribute("data-toc-level", "2");
    expect(within(subSectionBtn).getByText("17")).toHaveClass("tabular-nums");

    // Clicking sub-section jumps immediately and closes popover
    fireEvent.click(subSectionBtn);
    expect(screen.queryByRole("dialog", { name: /Table of Contents/i })).not.toBeInTheDocument();
    expect(
      await within(region).findByText(/Verticality is ensured by the polarity/i),
    ).toBeInTheDocument();
    expect(updateProgressSpy).toHaveBeenLastCalledWith("book-poetics-of-space", {
      currentPage: 17,
      currentChapterId: "poetics-ch-01-sub",
      currentCfi: "epubcfi(/6/4!/4/2/1:0)",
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
    const repository = new InMemoryLibraryRepository();

    render(<ReadingRoomView repository={repository} bookId="book-in-praise-of-shadows" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/We find beauty not in the thing itself/i);

    fireEvent.click(within(region).getByRole("button", { name: /TOC/i }));
    const tocDialog = await screen.findByRole("dialog", { name: /Table of Contents/i });
    expect(within(tocDialog).getByText(/I\. Light, Paper, and Lacquer/i)).toBeInTheDocument();
    expect(within(tocDialog).getByText(/Single-section edition/i)).toBeInTheDocument();
  });

  it("toggles Bookmark state and persists creation/deletion via LibraryRepository", async () => {
    const repository = new InMemoryLibraryRepository();
    const createBookmarkSpy = vi.spyOn(repository, "createBookmark");
    const deleteBookmarkSpy = vi.spyOn(repository, "deleteBookmark");

    render(<ReadingRoomView repository={repository} bookId="book-poetics-of-space" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/Every corner in a house/i);

    const bookmarkButton = within(region).getByRole("button", { name: /Bookmark/i });
    expect(bookmarkButton).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(bookmarkButton);
    expect(deleteBookmarkSpy).toHaveBeenCalledWith("bm-poetics-1");
    expect(bookmarkButton).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(bookmarkButton);
    expect(createBookmarkSpy).toHaveBeenCalledWith({
      bookId: "book-poetics-of-space",
      anchor: {
        cfi: "epubcfi(/6/8!/4/2/1:0)",
        chapterId: "poetics-ch-04",
        pageNumber: 142,
      },
      label: "IV. Corners · p. 142",
    });
    expect(await within(region).findByRole("button", { name: /Bookmark/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("applies ReaderFormatting surface, typography, layout, and page number visibility to the canvas", async () => {
    const repository = new InMemoryLibraryRepository();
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

    render(<ReadingRoomView repository={repository} bookId="book-poetics-of-space" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/Every corner in a house/i);

    expect(region).toHaveAttribute("data-reader-surface", "warm");
    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveAttribute("data-reader-margins", "wide");
    expect(canvas.style.filter).toBe("brightness(0.8)");
    expect(canvas.style.paddingInline).toBe("max(3.5rem, 16vw)");
    expect(canvas).toHaveClass("overflow-hidden");
    expect(canvas).not.toHaveClass("justify-center", "overflow-y-auto");

    const spreadGrid = screen.getByTestId("reader-spread-grid");
    expect(spreadGrid.style.columnGap).toBe("4.5em");
    expect(spreadGrid).toHaveClass("my-auto");

    const paragraph = within(canvas).getByText(/Every corner in a house/i);
    const proseContainer = paragraph.parentElement as HTMLElement;
    expect(proseContainer.style.rowGap).toBe("1.5rem");
    expect(proseContainer.style.fontFamily).toContain("Commissioner");
    expect(proseContainer.style.fontSize).toBe("1.375rem");
    expect(proseContainer.style.fontWeight).toBe("500");
    expect(proseContainer.style.lineHeight).toBe("1.85");
    expect(proseContainer.style.textAlign).toBe("left");
    expect(proseContainer.style.hyphens).toBe("none");

    // Page numbers hidden when showPageNumbers is false
    expect(within(canvas).queryByText("142")).not.toBeInTheDocument();
    expect(within(canvas).queryByText("143")).not.toBeInTheDocument();
    const footer = region.querySelector("#reader-footer") as HTMLElement;
    expect(within(footer).queryByText(/142\s*\/\s*143/)).not.toBeInTheDocument();
  });

  it("overrides font with publisherFont, respects matchSystemTheme, and handles missing books", async () => {
    const repository = new InMemoryLibraryRepository();
    await repository.updateReaderFormatting({
      surfaceTheme: "obsidian",
      fontFamily: "red-hat-mono",
      publisherFont: true,
      matchSystemTheme: true,
    });

    const { unmount } = render(
      <ReadingRoomView repository={repository} bookId="book-poetics-of-space" />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/Every corner in a house/i);
    expect(region).toHaveAttribute("data-reader-surface", "system");
    expect(region).not.toHaveAttribute("data-theme");

    const paragraph = within(region).getByText(/Every corner in a house/i);
    expect((paragraph.parentElement as HTMLElement).style.fontFamily).toContain("Gelasio");

    unmount();

    render(<ReadingRoomView repository={repository} bookId="book-does-not-exist" />);

    expect(await screen.findByText("Book not found.")).toBeInTheDocument();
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

  it("mounts FoliateReaderCanvas instead of seed spread grid when book.epubSha256 is set", async () => {
    const repo = new InMemoryLibraryRepository();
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

  it("hides Read-Aloud FAB on non-EPUB legacy fixtures and reserves Space for next-page navigation", async () => {
    const repo = new InMemoryLibraryRepository();
    render(<ReadingRoomView repository={repo} bookId="book-poetics-of-space" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/Every corner in a house/i);

    expect(screen.queryByTestId("read-aloud-fab")).not.toBeInTheDocument();

    const footer = region.querySelector("#reader-footer") as HTMLElement;
    expect(within(footer).getByText(/142\s*\/\s*143/)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: " " });
    expect(within(footer).getByText("183")).toBeInTheDocument();
  });
});
