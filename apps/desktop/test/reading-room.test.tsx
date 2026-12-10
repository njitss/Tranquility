// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { InMemoryLibraryRepository } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";

describe("ReadingRoomView", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders reader header, two-page spread prose, and triggers onBackToLibrary", async () => {
    const repository = new InMemoryLibraryRepository();
    const onBackToLibrary = vi.fn();

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={onBackToLibrary}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    expect(await within(region).findByText("The Poetics of Space")).toBeInTheDocument();

    const header = region.querySelector("#reader-header");
    const footer = region.querySelector("#reader-footer");
    expect(header).toBeInTheDocument();
    expect(footer).toBeInTheDocument();

    expect(within(header as HTMLElement).getByRole("button", { name: /TOC/i })).toBeInTheDocument();
    expect(within(header as HTMLElement).getByRole("button", { name: /Aa/i })).toBeInTheDocument();
    expect(
      within(header as HTMLElement).getByRole("button", { name: /Annotations/i }),
    ).toBeInTheDocument();
    expect(
      within(header as HTMLElement).getByRole("button", { name: /Bookmark/i }),
    ).toBeInTheDocument();
    expect(
      within(header as HTMLElement).getByRole("button", { name: /Focus/i }),
    ).toBeInTheDocument();

    expect(screen.getByText(/Every corner in a house, every angle in a room/i)).toBeInTheDocument();
    expect(screen.getByText(/First of all, a corner is a negation/i)).toBeInTheDocument();
    expect(within(footer as HTMLElement).getByText(/142\s*\/\s*143/)).toBeInTheDocument();

    fireEvent.click(within(header as HTMLElement).getByRole("button", { name: /Library/i }));
    expect(onBackToLibrary).toHaveBeenCalledTimes(1);
  });

  it("navigates spreads via buttons and arrow keys, ignores arrows inside inputs, and updates progress", async () => {
    const repository = new InMemoryLibraryRepository();
    const updateProgressSpy = vi.spyOn(repository, "updateReadingProgress");

    render(
      <div>
        <input aria-label="Search note" />
        <ReadingRoomView
          repository={repository}
          bookId="book-poetics-of-space"
          onBackToLibrary={vi.fn()}
        />
      </div>,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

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

    // ArrowRight moves forward again
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(
      await within(region).findByText(/Every corner in a house, every angle in a room/i),
    ).toBeInTheDocument();
  });

  it("opens TocPopover with nested chapters, active indicator, jump-and-close, and dismissal behaviors", async () => {
    const repository = new InMemoryLibraryRepository();
    const updateProgressSpy = vi.spyOn(repository, "updateReadingProgress");

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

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

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-in-praise-of-shadows"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("In Praise of Shadows");

    fireEvent.click(within(region).getByRole("button", { name: /TOC/i }));
    const tocDialog = await screen.findByRole("dialog", { name: /Table of Contents/i });
    expect(within(tocDialog).getByText(/I\. Light, Paper, and Lacquer/i)).toBeInTheDocument();
    expect(within(tocDialog).getByText(/Single-section edition/i)).toBeInTheDocument();
  });

  it("toggles Bookmark state and persists creation/deletion via LibraryRepository", async () => {
    const repository = new InMemoryLibraryRepository();
    const createBookmarkSpy = vi.spyOn(repository, "createBookmark");
    const deleteBookmarkSpy = vi.spyOn(repository, "deleteBookmark");

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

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

  it("toggles Focus Zen mode, dismisses open popovers, hides chrome, and restores via Show UI pill", async () => {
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

    fireEvent.click(within(region).getByRole("button", { name: /TOC/i }));
    expect(await screen.findByRole("dialog", { name: /Table of Contents/i })).toBeInTheDocument();

    fireEvent.click(within(region).getByRole("button", { name: /Focus/i }));

    expect(screen.queryByRole("dialog", { name: /Table of Contents/i })).not.toBeInTheDocument();
    expect(region.querySelector("#reader-header")).not.toBeInTheDocument();
    expect(region.querySelector("#reader-footer")).not.toBeInTheDocument();
    expect(updateFormattingSpy).toHaveBeenLastCalledWith({ zenMode: true });

    const showUiButton = within(region).getByRole("button", { name: /Show UI/i });
    expect(showUiButton).toBeInTheDocument();

    fireEvent.click(showUiButton);

    expect(region.querySelector("#reader-header")).toBeInTheDocument();
    expect(region.querySelector("#reader-footer")).toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: /Show UI/i })).not.toBeInTheDocument();
    expect(updateFormattingSpy).toHaveBeenLastCalledWith({ zenMode: false });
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

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

    expect(region).toHaveAttribute("data-reader-surface", "warm");
    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveAttribute("data-reader-margins", "wide");
    expect(canvas.style.filter).toBe("brightness(0.8)");

    const spreadGrid = screen.getByTestId("reader-spread-grid");
    expect(spreadGrid.style.columnGap).toBe("72px");

    const paragraph = within(canvas).getByText(/Every corner in a house/i);
    const proseContainer = paragraph.parentElement as HTMLElement;
    expect(proseContainer.style.rowGap).toBe("24px");
    expect(proseContainer.style.fontFamily).toContain("Commissioner");
    expect(proseContainer.style.fontSize).toBe("22px");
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
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");
    expect(region).toHaveAttribute("data-reader-surface", "system");
    expect(region).not.toHaveAttribute("data-theme");

    const paragraph = within(region).getByText(/Every corner in a house/i);
    expect((paragraph.parentElement as HTMLElement).style.fontFamily).toContain("Gelasio");

    unmount();

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-does-not-exist"
        onBackToLibrary={vi.fn()}
      />,
    );

    expect(await screen.findByText("Book not found.")).toBeInTheDocument();
  });
});
