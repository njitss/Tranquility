// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DefinitionLookupResult } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("Reading Room annotations popovers", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders existing Highlights interactively and recolors an existing Highlight from TextSelectionPopover", async () => {
    const repository = createTestLibraryRepository();
    const updateHighlightSpy = vi.spyOn(repository, "updateHighlight");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const highlightedPassage = await within(region).findByText(/A quiet desk by a north window/i);
    expect(highlightedPassage).toHaveAttribute("data-highlight-id", "hl-sample-1");
    expect(highlightedPassage).toHaveAttribute("data-highlight-color", "botanical-sage");

    fireEvent.click(highlightedPassage);

    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    expect(region.querySelector("#reader-footer")).toHaveAttribute("data-visible", "false");
    expect(within(popover).getByRole("group", { name: "Highlight colors" })).toHaveClass(
      "justify-center",
      "gap-gutter-md",
    );
    const noteAction = within(popover).getByRole("button", { name: /^Note$/i });
    expect(noteAction.parentElement).toHaveClass("justify-between", "pt-gutter-sm");
    expect(noteAction).toHaveClass("px-1");
    const sageSwatch = within(popover).getByRole("button", { name: /Botanical Sage/i });
    expect(sageSwatch).toHaveAttribute("aria-pressed", "true");

    for (const label of ["Botanical Sage", "Seafoam Teal", "Cerulean", "Iris Plum", "Coral Rose"]) {
      expect(
        within(popover).getByRole("button", { name: new RegExp(label, "i") }),
      ).toBeInTheDocument();
    }

    const coralSwatch = within(popover).getByRole("button", { name: /Coral Rose/i });
    fireEvent.click(coralSwatch);

    expect(updateHighlightSpy).toHaveBeenCalledWith("hl-sample-1", { color: "coral-rose" });
    expect(await within(popover).findByRole("button", { name: /Coral Rose/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(region).getByText(/A quiet desk by a north window/i)).toHaveAttribute(
      "data-highlight-color",
      "coral-rose",
    );
  });

  it("opens TextSelectionPopover on Passage selection and creates a new Highlight via LibraryRepository", async () => {
    const repository = createTestLibraryRepository();
    const createHighlightSpy = vi.spyOn(repository, "createHighlight");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const unhighlightedParagraph = await within(region).findByText(
      /Warm lamplight across cedar shelves/i,
    );

    const textNode = unhighlightedParagraph.firstChild as Text;
    const selectedText = "Warm lamplight across";
    const start = textNode.textContent?.indexOf(selectedText) ?? 0;
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + selectedText.length);

    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    fireEvent.mouseUp(unhighlightedParagraph);

    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    expect(within(popover).queryByText(/Quiet Corners|p\. 12/i)).not.toBeInTheDocument();
    expect(
      within(popover).queryByRole("button", { name: /Read from here/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(popover).getByRole("button", { name: /Seafoam Teal/i }));

    expect(createHighlightSpy).toHaveBeenCalledWith({
      bookId: "book-sample-1",
      color: "seafoam-teal",
      anchor: {
        cfi: "epubcfi(/6/4!/4/2,/1:0,/1:21)",
        chapterId: "sample-1-ch-02",
        pageNumber: 12,
        textOffset: 0,
        quote: "Warm lamplight across",
      },
    });

    const createdMark = await within(region).findByText("Warm lamplight across");
    expect(createdMark.tagName).toBe("MARK");
    expect(createdMark).toHaveAttribute("data-highlight-color", "seafoam-teal");
    expect(within(popover).getByRole("button", { name: /Seafoam Teal/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("re-anchors the synthetic selection popup after creating a Highlight", async () => {
    const repository = createTestLibraryRepository();
    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const unhighlightedParagraph = await within(region).findByText(
      /Warm lamplight across cedar shelves/i,
    );
    const canvas = screen.getByTestId("reader-canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1000,
      bottom: 800,
      width: 1000,
      height: 800,
      toJSON: () => ({}),
    } as DOMRect);

    const makeRect = (top: number, left: number, width: number, height: number): DOMRect => ({
      x: left,
      y: top,
      top,
      left,
      right: left + width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    });
    let anchorRect = makeRect(300, 300, 100, 20);
    const originalClientRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
    const originalBoundingRect = Object.getOwnPropertyDescriptor(
      Range.prototype,
      "getBoundingClientRect",
    );
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value(this: Range) {
        return this.startContainer?.isConnected ? [anchorRect] : [];
      },
    });
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value(this: Range) {
        return this.startContainer?.isConnected ? anchorRect : makeRect(0, 0, 0, 0);
      },
    });

    try {
      const textNode = unhighlightedParagraph.firstChild as Text;
      const selectedText = "Warm lamplight across";
      const start = textNode.textContent?.indexOf(selectedText) ?? 0;
      const range = document.createRange();
      range.setStart(textNode, start);
      range.setEnd(textNode, start + selectedText.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      fireEvent.mouseUp(unhighlightedParagraph);

      const popover = await screen.findByRole("dialog", { name: /Text selection/i });
      const wrapper = popover.parentElement as HTMLElement;
      expect(wrapper.style.left).toBe("110px");
      expect(wrapper.style.top).toBe("292px");

      fireEvent.click(within(popover).getByRole("button", { name: /Seafoam Teal/i }));
      const createdMark = await within(region).findByText(selectedText);
      expect(createdMark.tagName).toBe("MARK");
      await act(async () => {
        await Promise.resolve();
      });

      anchorRect = makeRect(100, 300, 100, 20);
      await act(async () => {
        window.dispatchEvent(new Event("resize"));
        await Promise.resolve();
      });
      expect(wrapper.style.top).toBe("92px");

      fireEvent.click(within(popover).getByRole("button", { name: /^Note$/i }));
      expect(wrapper.style.top).toBe("92px");
    } finally {
      if (originalClientRects) {
        Object.defineProperty(Range.prototype, "getClientRects", originalClientRects);
      } else {
        Reflect.deleteProperty(Range.prototype, "getClientRects");
      }
      if (originalBoundingRect) {
        Object.defineProperty(Range.prototype, "getBoundingClientRect", originalBoundingRect);
      } else {
        Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
      }
    }
  });

  it("toggles inline Note composer, previews passage quote, and attaches a Note via LibraryRepository", async () => {
    const repository = createTestLibraryRepository();
    const createHighlightSpy = vi.spyOn(repository, "createHighlight");
    const createNoteSpy = vi.spyOn(repository, "createNote");
    const updateNoteSpy = vi.spyOn(repository, "updateNote");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const unhighlightedParagraph = await within(region).findByText(
      /Warm lamplight across cedar shelves/i,
    );

    const textNode = unhighlightedParagraph.firstChild as Text;
    const selectedText = "reflection";
    const start = textNode.textContent?.indexOf(selectedText) ?? 0;
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + selectedText.length);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent.mouseUp(unhighlightedParagraph);

    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    const noteToggle = within(popover).getByRole("button", { name: /^Note$/i });
    expect(noteToggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(noteToggle);
    expect(noteToggle).toHaveAttribute("aria-expanded", "true");

    // Unified Note nested card with "Add a note..." placeholder and icon-only Cancel/Save
    const noteCard = popover.querySelector(".tq-nested-card") as HTMLElement;
    expect(noteCard).toBeInTheDocument();
    expect(within(noteCard).queryByText(/“reflection”/)).not.toBeInTheDocument();
    expect(within(popover).queryByText(/Quiet Corners|p\. 12/i)).not.toBeInTheDocument();
    const textarea = within(popover).getByRole("textbox", { name: /Note/i });
    expect(textarea).toHaveAttribute("placeholder", "Add a note...");
    const saveButton = within(popover).getByRole("button", { name: /Save Note/i });
    expect(saveButton).toBeDisabled();

    fireEvent.change(textarea, { target: { value: "Solitude invites stillness." } });
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    await screen.findByText(/Note saved/i);
    expect(createHighlightSpy).toHaveBeenCalledTimes(1);
    expect(createNoteSpy).toHaveBeenCalledWith({
      bookId: "book-sample-1",
      highlightId: expect.any(String),
      body: "Solitude invites stillness.",
    });

    // Clicking an existing highlight with a note pre-fills and updates via updateNote
    fireEvent.keyDown(document, { key: "Escape" });
    const existingHighlighted = within(region).getByText(/A quiet desk by a north window/i);
    fireEvent.click(existingHighlighted);

    const existingPopover = await screen.findByRole("dialog", { name: /Text selection/i });
    fireEvent.click(within(existingPopover).getByRole("button", { name: /^Note$/i }));
    const existingTextarea = within(existingPopover).getByRole("textbox", { name: /Note/i });
    expect(existingTextarea).toHaveValue(
      "Natural daylight reduces visual strain during morning study.",
    );

    fireEvent.change(existingTextarea, { target: { value: "Updated margin note." } });
    fireEvent.click(within(existingPopover).getByRole("button", { name: /Save Note/i }));
    await screen.findByText(/Note saved/i);
    expect(updateNoteSpy).toHaveBeenCalledWith("note-sample-1", {
      body: "Updated margin note.",
    });

    // Cancel closes the inline composer without persisting further edits
    fireEvent.click(within(existingPopover).getByRole("button", { name: /^Note$/i }));
    const cancelInput = within(existingPopover).getByRole("textbox", { name: /Note/i });
    fireEvent.change(cancelInput, { target: { value: "Discarded draft" } });
    fireEvent.click(within(existingPopover).getByRole("button", { name: /Cancel/i }));
    expect(
      within(existingPopover).queryByRole("textbox", { name: /Note/i }),
    ).not.toBeInTheDocument();
  });

  it("looks up a definition for the selected word with loading, found, not-found, and error feedback", async () => {
    let resolveLookup: ((result: DefinitionLookupResult) => void) | null = null;
    const lookup = vi.fn();
    lookup.mockImplementationOnce(
      () =>
        new Promise<DefinitionLookupResult>((resolve) => {
          resolveLookup = resolve;
        }),
    );
    lookup.mockResolvedValueOnce({
      status: "not-found",
      term: "reflection",
      definition: null,
    });
    lookup.mockRejectedValueOnce(new Error("Dictionary unavailable"));
    const repository = createTestLibraryRepository(undefined, {
      dictionary: { lookup },
    });

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const paragraph = await within(region).findByText(/Warm lamplight across cedar shelves/i);
    const textNode = paragraph.firstChild as Text;
    const selectedText = "reflection";
    const start = textNode.textContent?.indexOf(selectedText) ?? 0;
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + selectedText.length);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent.mouseUp(paragraph);

    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    const defineButton = within(popover).getByRole("button", { name: /^Define$/i });
    fireEvent.click(defineButton);

    expect(lookup).toHaveBeenCalledWith("reflection");
    expect(await within(popover).findByText(/Looking up definition/i)).toBeInTheDocument();
    expect(defineButton).toBeDisabled();

    resolveLookup?.({
      status: "found",
      term: "reflection",
      definition: "a calm, lengthy, intent consideration",
    });
    expect(
      await within(popover).findByText("a calm, lengthy, intent consideration"),
    ).toBeInTheDocument();
    expect(within(popover).getByText("reflection")).toBeInTheDocument();
    expect(defineButton).toBeEnabled();

    fireEvent.click(defineButton);
    const notFound = await within(popover).findByText(/No definition found/i);
    expect(notFound).toHaveTextContent("reflection");

    fireEvent.click(defineButton);
    expect(await within(popover).findByText(/Unable to look up definition/i)).toBeInTheDocument();
  });

  it("handles Copy passage (including missing clipboard fallback) and Remove highlight with visible labels", async () => {
    const repository = createTestLibraryRepository();
    const deleteHighlightSpy = vi.spyOn(repository, "deleteHighlight");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const highlighted = await within(region).findByText(/A quiet desk by a north window/i);
    fireEvent.click(highlighted);

    const popover = await screen.findByRole("dialog", { name: /Text selection/i });

    // Copy passage with visible label
    const copyButton = within(popover).getByRole("button", { name: /Copy passage/i });
    expect(copyButton).toHaveTextContent("Copy");
    fireEvent.click(copyButton);
    expect(writeText).toHaveBeenCalledWith(
      "A quiet desk by a north window keeps morning thoughts steady and unhurried throughout the day.",
    );
    expect(await within(popover).findByText(/Passage copied/i)).toBeInTheDocument();

    // Missing navigator.clipboard fallback does not throw and gives clear feedback
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    fireEvent.click(within(popover).getByRole("button", { name: /Copy passage/i }));
    expect(
      await within(popover).findByText(/Clipboard unavailable|Passage copied/i),
    ).toBeInTheDocument();

    // Dictionary action is available from the selection popover
    expect(within(popover).getByRole("button", { name: /^Define$/i })).toBeInTheDocument();

    // Labeled destructive action
    const removeButton = within(popover).getByRole("button", { name: /Remove highlight/i });
    expect(removeButton).toHaveTextContent("Remove");
    expect(removeButton).toHaveClass("text-error");
    fireEvent.click(removeButton);
    expect(deleteHighlightSpy).toHaveBeenCalledWith("hl-sample-1");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /Text selection/i })).not.toBeInTheDocument();
    });
    expect(await within(region).findByText(/A quiet desk by a north window/i)).not.toHaveAttribute(
      "data-highlight-id",
    );
  });

  it("opens AnnotationOverviewPopover with summary counts, chapter-grouped cards, and jumps to page on click", async () => {
    const repository = createTestLibraryRepository();
    const updateProgressSpy = vi.spyOn(repository, "updateReadingProgress");

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    fireEvent.click(within(region).getByRole("button", { name: /Annotations/i }));

    const dialog = await screen.findByRole("dialog", { name: /Annotations/i });
    expect(within(dialog).getByText(/3 highlights · 1 bookmark/i)).toBeInTheDocument();

    // Icon-only tabs All, Highlights & Notes, Bookmarks
    const tablist = within(dialog).getByRole("tablist");
    const allTab = within(tablist).getByRole("tab", { name: /^All$/i });
    const highlightsTab = within(tablist).getByRole("tab", { name: /^Highlights & Notes$/i });
    const bookmarksTab = within(tablist).getByRole("tab", { name: /^Bookmarks$/i });
    expect(allTab).toHaveAttribute("aria-selected", "true");
    expect(highlightsTab).toBeInTheDocument();
    expect(bookmarksTab).toBeInTheDocument();
    expect(allTab.textContent).toBe("");
    expect(highlightsTab.textContent).toBe("");
    expect(bookmarksTab.textContent).toBe("");

    // Color filters are unlabeled swatches placed beneath the icon tabs
    const colorFilter = within(dialog).getByRole("group", { name: /Filter by highlight color/i });
    expect(tablist.compareDocumentPosition(colorFilter) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    for (const label of ["Botanical Sage", "Seafoam Teal", "Cerulean", "Iris Plum", "Coral Rose"]) {
      const swatch = within(colorFilter).getByRole("button", { name: new RegExp(label, "i") });
      expect(swatch).toHaveAttribute("aria-pressed", "false");
      expect(swatch).toHaveAttribute("title", label);
      expect(swatch.textContent).toBe("");
      expect(within(dialog).queryByText(label)).not.toBeInTheDocument();
    }

    // Chapter grouping + attached Note + Bookmark
    expect(within(dialog).getByText("I. Morning Light")).toBeInTheDocument();
    expect(within(dialog).getAllByText("II. Quiet Corners").length).toBeGreaterThanOrEqual(1);
    const noteText = within(dialog).getByText(
      /Natural daylight reduces visual strain during morning study\./i,
    );
    expect(noteText).toHaveClass("line-clamp-2");
    expect(within(dialog).getByText(/A quiet desk by a north window/i)).toHaveClass("line-clamp-3");
    expect(within(dialog).getByText(/II\. Quiet Corners · p\. 12/i)).toBeInTheDocument();

    // Clicking an annotation in Chapter I (p. 1) jumps Reading Room and closes popover
    const chapter1HighlightButton = within(dialog).getByRole("button", {
      name: /Early light enters the room/i,
    });
    fireEvent.click(chapter1HighlightButton);

    expect(screen.queryByRole("dialog", { name: /Annotations/i })).not.toBeInTheDocument();
    expect(
      await within(region).findByText(/Early light enters the room before the street wakes/i),
    ).toBeInTheDocument();
    expect(updateProgressSpy).toHaveBeenLastCalledWith("book-sample-1", {
      currentPage: 1,
      currentChapterId: "sample-1-ch-01",
      currentCfi: "epubcfi(/6/2!/4/2/1:0)",
    });
  });

  it("filters AnnotationOverviewPopover by tab, search query, and color chips, shows empty state, and runs Copy All", async () => {
    const repository = createTestLibraryRepository();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    fireEvent.click(within(region).getByRole("button", { name: /Annotations/i }));
    const dialog = await screen.findByRole("dialog", { name: /Annotations/i });

    // Filter by Bookmarks tab
    fireEvent.click(within(dialog).getByRole("tab", { name: /^Bookmarks$/i }));
    expect(within(dialog).getByText(/II\. Quiet Corners · p\. 12/i)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Two steady pages side by side/i)).not.toBeInTheDocument();

    // Switch to Highlights & Notes tab and filter by Cerulean color chip
    fireEvent.click(within(dialog).getByRole("tab", { name: /^Highlights & Notes$/i }));
    const ceruleanChip = within(dialog).getByRole("button", { name: /Cerulean/i });
    fireEvent.click(ceruleanChip);
    expect(ceruleanChip).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByText(/Two steady pages side by side/i)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Early light enters the room/i)).not.toBeInTheDocument();

    // Highlight color filter does not hide Bookmarks
    fireEvent.click(within(dialog).getByRole("tab", { name: /^Bookmarks$/i }));
    expect(within(dialog).getByText(/II\. Quiet Corners · p\. 12/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("tab", { name: /^Highlights & Notes$/i }));

    // Clear color chip and search by note text & page number
    const selectedCeruleanChip = within(dialog).getByRole("button", { name: /Cerulean/i });
    expect(selectedCeruleanChip).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(selectedCeruleanChip);
    expect(selectedCeruleanChip).toHaveAttribute("aria-pressed", "false");

    const searchInput = within(dialog).getByPlaceholderText("Search highlights and notes");
    fireEvent.change(searchInput, { target: { value: "daylight" } });
    expect(within(dialog).getByText(/A quiet desk by a north window/i)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Two steady pages side by side/i)).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "13" } });
    expect(within(dialog).getByText(/Two steady pages side by side/i)).toBeInTheDocument();
    expect(within(dialog).queryByText(/A quiet desk by a north window/i)).not.toBeInTheDocument();

    // Combined filter producing empty state
    fireEvent.change(searchInput, { target: { value: "nonexistent query" } });
    expect(within(dialog).getByText(/No matching annotations/i)).toBeInTheDocument();

    // Clear search, switch to All tab, and Copy All
    fireEvent.change(searchInput, { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("tab", { name: /^All$/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Copy All/i }));

    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedText = writeText.mock.calls[0]?.[0] as string;
    expect(copiedText).toContain("Lanterns at Dusk");
    expect(copiedText).toContain("A quiet desk by a north window");
    expect(copiedText).toContain("Natural daylight reduces visual strain during morning study.");
    expect(copiedText).toContain("II. Quiet Corners · p. 12");
    expect(await within(dialog).findByText(/All annotations copied/i)).toBeInTheDocument();
  });
});
