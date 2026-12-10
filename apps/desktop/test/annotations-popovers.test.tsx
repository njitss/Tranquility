// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { InMemoryLibraryRepository } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";

describe("Reading Room annotations popovers", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders existing Highlights interactively and recolors an existing Highlight from TextSelectionPopover", async () => {
    const repository = new InMemoryLibraryRepository();
    const updateHighlightSpy = vi.spyOn(repository, "updateHighlight");

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText("The Poetics of Space");

    const highlightedPassage = await within(region).findByText(/Every corner in a house/i);
    expect(highlightedPassage).toHaveAttribute("data-highlight-id", "hl-poetics-1");
    expect(highlightedPassage).toHaveAttribute("data-highlight-color", "botanical-sage");

    fireEvent.click(highlightedPassage);

    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    const sageSwatch = within(popover).getByRole("button", { name: /Botanical Sage/i });
    expect(sageSwatch).toHaveAttribute("aria-pressed", "true");

    for (const label of ["Botanical Sage", "Seafoam Teal", "Cerulean", "Iris Plum", "Coral Rose"]) {
      expect(
        within(popover).getByRole("button", { name: new RegExp(label, "i") }),
      ).toBeInTheDocument();
    }

    const coralSwatch = within(popover).getByRole("button", { name: /Coral Rose/i });
    fireEvent.click(coralSwatch);

    expect(updateHighlightSpy).toHaveBeenCalledWith("hl-poetics-1", { color: "coral-rose" });
    expect(await within(popover).findByRole("button", { name: /Coral Rose/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(region).getByText(/Every corner in a house/i)).toHaveAttribute(
      "data-highlight-color",
      "coral-rose",
    );
  });

  it("opens TextSelectionPopover on Passage selection and creates a new Highlight via LibraryRepository", async () => {
    const repository = new InMemoryLibraryRepository();
    const createHighlightSpy = vi.spyOn(repository, "createHighlight");

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const unhighlightedParagraph = await within(region).findByText(
      /A corner is a haven that ensures us/i,
    );

    const textNode = unhighlightedParagraph.firstChild as Text;
    const selectedText = "A corner is a haven";
    const start = textNode.textContent?.indexOf(selectedText) ?? 0;
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + selectedText.length);

    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    fireEvent.mouseUp(unhighlightedParagraph);

    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    expect(within(popover).getByText(/IV\. Corners · p\. 142/i)).toBeInTheDocument();

    fireEvent.click(within(popover).getByRole("button", { name: /Seafoam Teal/i }));

    expect(createHighlightSpy).toHaveBeenCalledWith({
      bookId: "book-poetics-of-space",
      color: "seafoam-teal",
      anchor: {
        cfi: "epubcfi(/6/8!/4/2,/1:0,/1:19)",
        chapterId: "poetics-ch-04",
        pageNumber: 142,
        textOffset: 0,
        quote: "A corner is a haven",
      },
    });

    const createdMark = await within(region).findByText("A corner is a haven");
    expect(createdMark.tagName).toBe("MARK");
    expect(createdMark).toHaveAttribute("data-highlight-color", "seafoam-teal");
    expect(within(popover).getByRole("button", { name: /Seafoam Teal/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("toggles inline Note composer, previews passage quote, and attaches a Note via LibraryRepository", async () => {
    const repository = new InMemoryLibraryRepository();
    const createHighlightSpy = vi.spyOn(repository, "createHighlight");
    const createNoteSpy = vi.spyOn(repository, "createNote");
    const updateNoteSpy = vi.spyOn(repository, "updateNote");

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const unhighlightedParagraph = await within(region).findByText(
      /A corner is a haven that ensures us/i,
    );

    const textNode = unhighlightedParagraph.firstChild as Text;
    const selectedText = "immobility";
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

    // Inline note composer shows quote preview, page/chapter label, textarea, Cancel, Save Note
    expect(within(popover).getByText(/“immobility”/)).toBeInTheDocument();
    expect(within(popover).getAllByText(/IV\. Corners · p\. 142/i).length).toBeGreaterThanOrEqual(
      1,
    );
    const textarea = within(popover).getByRole("textbox", { name: /Note/i });
    const saveButton = within(popover).getByRole("button", { name: /Save Note/i });
    expect(saveButton).toBeDisabled();

    fireEvent.change(textarea, { target: { value: "Solitude invites stillness." } });
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    await screen.findByText(/Note saved/i);
    expect(createHighlightSpy).toHaveBeenCalledTimes(1);
    expect(createNoteSpy).toHaveBeenCalledWith({
      bookId: "book-poetics-of-space",
      highlightId: expect.any(String),
      body: "Solitude invites stillness.",
    });

    // Clicking an existing highlight with a note pre-fills and updates via updateNote
    fireEvent.keyDown(document, { key: "Escape" });
    const existingHighlighted = within(region).getByText(/Every corner in a house/i);
    fireEvent.click(existingHighlighted);

    const existingPopover = await screen.findByRole("dialog", { name: /Text selection/i });
    fireEvent.click(within(existingPopover).getByRole("button", { name: /^Note$/i }));
    const existingTextarea = within(existingPopover).getByRole("textbox", { name: /Note/i });
    expect(existingTextarea).toHaveValue(
      "Bachelard links architectural enclosure directly with mental quietude.",
    );

    fireEvent.change(existingTextarea, { target: { value: "Updated margin note." } });
    fireEvent.click(within(existingPopover).getByRole("button", { name: /Save Note/i }));
    await screen.findByText(/Note saved/i);
    expect(updateNoteSpy).toHaveBeenCalledWith("note-poetics-1", {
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

  it("handles Copy passage (including missing clipboard fallback), Look up definition, and Remove highlight", async () => {
    const repository = new InMemoryLibraryRepository();
    const lookupSpy = vi.spyOn(repository, "lookupDefinition");
    const deleteHighlightSpy = vi.spyOn(repository, "deleteHighlight");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(
      <ReadingRoomView
        repository={repository}
        bookId="book-poetics-of-space"
        onBackToLibrary={vi.fn()}
      />,
    );

    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const highlighted = await within(region).findByText(/Every corner in a house/i);
    fireEvent.click(highlighted);

    const popover = await screen.findByRole("dialog", { name: /Text selection/i });

    // Copy passage
    fireEvent.click(within(popover).getByRole("button", { name: /Copy passage/i }));
    expect(writeText).toHaveBeenCalledWith(
      "Every corner in a house, every angle in a room, every inch of secluded space in which we like to hide, or withdraw into ourselves, is a symbol of solitude for the imagination.",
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

    // Look up definition
    fireEvent.click(within(popover).getByRole("button", { name: /Look up definition/i }));
    expect(lookupSpy).toHaveBeenCalledWith(
      "Every corner in a house, every angle in a room, every inch of secluded space in which we like to hide, or withdraw into ourselves, is a symbol of solitude for the imagination.",
    );
    expect(
      await within(popover).findByText(/Dictionary lookup is stubbed in Sprint 1/i),
    ).toBeInTheDocument();

    // Remove highlight
    fireEvent.click(within(popover).getByRole("button", { name: /Remove highlight/i }));
    expect(deleteHighlightSpy).toHaveBeenCalledWith("hl-poetics-1");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /Text selection/i })).not.toBeInTheDocument();
    });
    expect(await within(region).findByText(/Every corner in a house/i)).not.toHaveAttribute(
      "data-highlight-id",
    );
  });

  it("opens AnnotationOverviewPopover with summary counts, chapter-grouped cards, and jumps to page on click", async () => {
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

    fireEvent.click(within(region).getByRole("button", { name: /Annotations/i }));

    const dialog = await screen.findByRole("dialog", { name: /Annotations/i });
    expect(within(dialog).getByText(/3 highlights · 1 bookmark/i)).toBeInTheDocument();

    // Tabs All, Highlights, Bookmarks
    const tablist = within(dialog).getByRole("tablist");
    expect(within(tablist).getByRole("tab", { name: /^All$/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(tablist).getByRole("tab", { name: /^Highlights$/i })).toBeInTheDocument();
    expect(within(tablist).getByRole("tab", { name: /^Bookmarks$/i })).toBeInTheDocument();

    // Chapter grouping + attached Note + Bookmark
    expect(within(dialog).getByText("I. The House. From Cellar to Garret")).toBeInTheDocument();
    expect(within(dialog).getAllByText("IV. Corners").length).toBeGreaterThanOrEqual(1);
    expect(
      within(dialog).getByText(
        /Bachelard links architectural enclosure directly with mental quietude\./i,
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/IV\. Corners · p\. 142/i)).toBeInTheDocument();

    // Clicking an annotation in Chapter I (p. 3) jumps Reading Room and closes popover
    const chapter1HighlightButton = within(dialog).getByRole("button", {
      name: /the house shelters daydreaming/i,
    });
    fireEvent.click(chapter1HighlightButton);

    expect(screen.queryByRole("dialog", { name: /Annotations/i })).not.toBeInTheDocument();
    expect(
      await within(region).findByText(/If I were asked to name the chief benefit of the house/i),
    ).toBeInTheDocument();
    expect(updateProgressSpy).toHaveBeenLastCalledWith("book-poetics-of-space", {
      currentPage: 3,
      currentChapterId: "poetics-ch-01",
      currentCfi: "epubcfi(/6/2!/4/2/1:0)",
    });
  });

  it("filters AnnotationOverviewPopover by tab, search query, and color chips, shows empty state, and runs Copy All", async () => {
    const repository = new InMemoryLibraryRepository();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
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

    fireEvent.click(within(region).getByRole("button", { name: /Annotations/i }));
    const dialog = await screen.findByRole("dialog", { name: /Annotations/i });

    // Filter by Bookmarks tab
    fireEvent.click(within(dialog).getByRole("tab", { name: /^Bookmarks$/i }));
    expect(within(dialog).getByText(/IV\. Corners · p\. 142/i)).toBeInTheDocument();
    expect(
      within(dialog).queryByText(/First of all, a corner is a negation/i),
    ).not.toBeInTheDocument();

    // Switch to Highlights tab and filter by Cerulean color chip
    fireEvent.click(within(dialog).getByRole("tab", { name: /^Highlights$/i }));
    const ceruleanChip = within(dialog).getByRole("button", { name: /Cerulean/i });
    fireEvent.click(ceruleanChip);
    expect(ceruleanChip).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByText(/First of all, a corner is a negation/i)).toBeInTheDocument();
    expect(within(dialog).queryByText(/the house shelters daydreaming/i)).not.toBeInTheDocument();

    // Clear color chip and search by note text & page number
    fireEvent.click(ceruleanChip);
    expect(ceruleanChip).toHaveAttribute("aria-pressed", "false");

    const searchInput = within(dialog).getByPlaceholderText("Filter notes or pages…");
    fireEvent.change(searchInput, { target: { value: "quietude" } });
    expect(within(dialog).getByText(/Every corner in a house/i)).toBeInTheDocument();
    expect(
      within(dialog).queryByText(/First of all, a corner is a negation/i),
    ).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "143" } });
    expect(within(dialog).getByText(/First of all, a corner is a negation/i)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Every corner in a house/i)).not.toBeInTheDocument();

    // Combined filter producing empty state
    fireEvent.change(searchInput, { target: { value: "nonexistent query" } });
    expect(within(dialog).getByText(/No matching annotations/i)).toBeInTheDocument();

    // Clear search, switch to All tab, and Copy All
    fireEvent.change(searchInput, { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("tab", { name: /^All$/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Copy All/i }));

    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedText = writeText.mock.calls[0]?.[0] as string;
    expect(copiedText).toContain("The Poetics of Space");
    expect(copiedText).toContain("Every corner in a house");
    expect(copiedText).toContain(
      "Bachelard links architectural enclosure directly with mental quietude.",
    );
    expect(copiedText).toContain("IV. Corners · p. 142");
    expect(await within(dialog).findByText(/All annotations copied/i)).toBeInTheDocument();
  });
});
