// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type {
  AppSettings,
  Highlight,
  HighlightPaletteEntry,
  LibraryChangeEvent,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

const makeEntry = (
  id: string,
  name: string,
  color: string,
  sortOrder: number,
): HighlightPaletteEntry => ({
  id,
  name,
  color,
  sortOrder,
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
});

const PALETTE: readonly HighlightPaletteEntry[] = [
  makeEntry("study-blue", "Study Blue", "#3a7d44", 1),
  makeEntry("warm-amber", "Warm Amber", "#a15c2e", 2),
  makeEntry("soft-violet", "Soft Violet", "#6b4fa0", 3),
];

const ORPHAN_HIGHLIGHT: Highlight = {
  id: "hl-orphan",
  type: "highlight",
  bookId: "book-sample-1",
  color: "tombstoned-color",
  anchor: {
    cfi: "epubcfi(/6/4!/4/2,/1:0,/1:95)",
    chapterId: "sample-1-ch-02",
    pageNumber: 12,
    textOffset: 0,
    quote:
      "A quiet desk by a north window keeps morning thoughts steady and unhurried throughout the day.",
  },
  createdAt: "2026-12-09T19:10:00.000Z",
  updatedAt: "2026-12-09T19:10:00.000Z",
};

interface FakeBridge {
  updateSettings: ReturnType<typeof vi.fn>;
  emitLibrary: (event: LibraryChangeEvent) => void;
  emitSettings: (settings: AppSettings) => void;
}

let originalTranquility: typeof window.tranquility;
let bridgeInstalled = false;

function installBridge(initialLastColor: string | null): FakeBridge {
  originalTranquility = window.tranquility;
  bridgeInstalled = true;
  let libraryListener: ((event: LibraryChangeEvent) => void) | null = null;
  let settingsListener: ((settings: AppSettings) => void) | null = null;
  const updateSettings = vi.fn().mockResolvedValue(undefined);
  const settings = {
    general: { lastHighlightColor: initialLastColor },
    tts: { speed: 1.0 },
  } as unknown as AppSettings;
  Object.defineProperty(window, "tranquility", {
    configurable: true,
    value: {
      getSettings: vi.fn().mockResolvedValue(settings),
      updateSettings,
      onSettingsChanged: vi.fn((listener: (next: AppSettings) => void) => {
        settingsListener = listener;
        return () => {};
      }),
      onLibraryChanged: vi.fn((listener: (event: LibraryChangeEvent) => void) => {
        libraryListener = listener;
        return () => {};
      }),
    },
  });
  return {
    updateSettings,
    emitLibrary: (event) => libraryListener?.(event),
    emitSettings: (next) => settingsListener?.(next),
  };
}

function selectPassage(paragraph: HTMLElement, selectedText: string) {
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  let textNode: Text | null = null;
  while (walker.nextNode()) {
    const candidate = walker.currentNode as Text;
    if (candidate.textContent?.includes(selectedText)) {
      textNode = candidate;
      break;
    }
  }
  if (!textNode) {
    throw new Error(`Expected text node containing ${selectedText}`);
  }
  const start = textNode.textContent?.indexOf(selectedText) ?? 0;
  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, start + selectedText.length);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  fireEvent.mouseUp(paragraph);
}

function openSwatches(popover: HTMLElement) {
  const annotate = within(popover).getByRole("button", {
    name: /^Annotate with .+ highlight$/i,
  });
  fireEvent.mouseEnter(annotate);
  return screen.getByRole("group", { name: "Highlight colors" });
}

describe("Reading Room dynamic Highlight palette integration", () => {
  afterEach(() => {
    cleanup();
    if (bridgeInstalled) {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: originalTranquility,
      });
      originalTranquility = undefined;
      bridgeInstalled = false;
    }
    vi.restoreAllMocks();
  });

  it("loads active palette order with lastHighlightColor promoted, appends new colors, prunes removed IDs, and refreshes annotations on palette events", async () => {
    const bridge = installBridge("soft-violet");
    const repository = createTestLibraryRepository({
      highlightPalette: PALETTE,
      highlights: [
        {
          ...ORPHAN_HIGHLIGHT,
          id: "hl-sample-1",
          color: "soft-violet",
        },
      ],
      notes: [],
    });
    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);
    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const paragraph = await within(region).findByText(/Warm lamplight across cedar shelves/i);
    await waitFor(() => {
      expect(within(region).getByText(/A quiet desk by a north window/i)).toHaveAttribute(
        "data-highlight-color",
        "soft-violet",
      );
    });

    selectPassage(paragraph, "Warm lamplight across");
    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    await waitFor(() => {
      expect(
        within(popover).getByRole("button", { name: "Annotate with Soft Violet highlight" }),
      ).toBeInTheDocument();
    });
    const swatches = openSwatches(popover);
    expect(
      within(swatches)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Warm Amber highlight", "Study Blue highlight"]);

    // Add a new palette entry and broadcast palette: new entry appends in palette order.
    const created = await repository.createHighlightPaletteEntry({
      name: "Forest Night",
      color: "#1f4d3a",
    });
    await act(async () => {
      bridge.emitLibrary({ kind: "palette" });
    });
    await waitFor(() => {
      expect(
        within(screen.getByRole("group", { name: "Highlight colors" }))
          .getAllByRole("button")
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual(["Warm Amber highlight", "Study Blue highlight", "Forest Night highlight"]);
    });

    // Recolor/rename existing entry and validate annotations refresh live.
    await repository.updateHighlightPaletteEntry(created.id, {
      name: "Midnight Forest",
      color: "#223344",
    });
    await repository.updateHighlightPaletteEntry("study-blue", {
      name: "Renamed Blue",
      color: "#010203",
    });
    await act(async () => {
      bridge.emitLibrary({ kind: "palette" });
    });
    await waitFor(() => {
      expect(
        within(screen.getByRole("group", { name: "Highlight colors" })).getByRole("button", {
          name: "Renamed Blue highlight",
        }),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole("group", { name: "Highlight colors" })).getByRole("button", {
          name: "Midnight Forest highlight",
        }),
      ).toBeInTheDocument();
    });

    // Delete in-use active color by reassigning Highlight; palette event refreshes palette + annotations.
    const deleteResult = await repository.deleteHighlightPaletteEntry("soft-violet", {
      reassignTo: "study-blue",
    });
    expect(deleteResult).toEqual({ status: "reassigned", reassignedHighlightCount: 1 });
    await act(async () => {
      bridge.emitLibrary({ kind: "palette" });
    });
    await waitFor(() => {
      expect(within(region).getByText(/A quiet desk by a north window/i)).toHaveAttribute(
        "data-highlight-color",
        "study-blue",
      );
    });
    await waitFor(() => {
      expect(
        within(popover).getByRole("button", { name: "Annotate with Renamed Blue highlight" }),
      ).toBeInTheDocument();
    });
  });

  it("uses the first valid active palette color for Notes without a Highlight and never create/update with unavailable IDs", async () => {
    const bridge = installBridge("removed-color");
    const repository = createTestLibraryRepository({
      highlightPalette: PALETTE,
      highlights: [],
      notes: [],
    });
    const createHighlightSpy = vi.spyOn(repository, "createHighlight");
    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);
    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const paragraph = await within(region).findByText(/Warm lamplight across cedar shelves/i);

    selectPassage(paragraph, "Warm lamplight across");
    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    await waitFor(() => {
      expect(
        within(popover).getByRole("button", { name: "Annotate with Study Blue highlight" }),
      ).toBeInTheDocument();
    });
    fireEvent.click(within(popover).getByRole("button", { name: /^Note$/i }));
    fireEvent.change(within(popover).getByRole("textbox", { name: /Note/i }), {
      target: { value: "Created from a plain Passage." },
    });
    fireEvent.click(within(popover).getByRole("button", { name: /Save note/i }));
    await waitFor(() => {
      expect(createHighlightSpy).toHaveBeenCalledWith(
        expect.objectContaining({ color: "study-blue" }),
      );
    });
    expect(bridge.updateSettings).not.toHaveBeenCalledWith(
      expect.objectContaining({ general: { lastHighlightColor: "removed-color" } }),
    );
  });

  it("renders orphan Highlights with neutral fallback, exposes Unavailable color in Overview, and repairs them from the popup", async () => {
    installBridge("study-blue");
    const repository = createTestLibraryRepository({
      highlightPalette: PALETTE,
      highlights: [ORPHAN_HIGHLIGHT],
      notes: [],
    });
    const updateHighlightSpy = vi.spyOn(repository, "updateHighlight");
    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);
    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const mark = await within(region).findByText(/A quiet desk by a north window/i);
    expect(mark).toHaveAttribute("data-highlight-id", "hl-orphan");
    expect(mark).toHaveAttribute("data-highlight-color", "tombstoned-color");
    expect(mark.style.backgroundColor).toBe("rgba(140, 132, 121, 0.25)");
    expect(mark.style.borderColor).toBe("rgba(140, 132, 121, 0.65)");
    expect(mark).toHaveClass("border-b-2", "border-solid");
    expect(mark).toHaveAttribute("title", "Unavailable color");

    fireEvent.click(within(region).getByRole("button", { name: /Annotations/i }));
    const dialog = await screen.findByRole("dialog", { name: /Annotations/i });
    expect(
      within(dialog).getByRole("button", {
        name: /Unavailable color Highlight A quiet desk/,
      }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText("Unavailable color")).not.toBeInTheDocument();
    expect(
      within(dialog)
        .getByRole("group", { name: "Filter by highlight color" })
        .querySelector('button[aria-label="Unavailable color color filter"]'),
    ).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });

    fireEvent.click(mark);
    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    const annotate = within(popover).getByRole("button", {
      name: "Annotate with Study Blue highlight",
    });
    fireEvent.click(annotate);
    await waitFor(() => {
      expect(updateHighlightSpy).toHaveBeenCalledWith("hl-orphan", { color: "study-blue" });
    });
    await waitFor(() => {
      expect(within(region).getByText(/A quiet desk by a north window/i)).toHaveAttribute(
        "data-highlight-color",
        "study-blue",
      );
    });
  });

  it("recolors synthetic marks live on palette recolor without hiding Highlight rows or Notes", async () => {
    const bridge = installBridge("warm-amber");
    const repository = createTestLibraryRepository({
      highlightPalette: PALETTE,
      highlights: [
        {
          ...ORPHAN_HIGHLIGHT,
          id: "hl-sample-1",
          color: "warm-amber",
        },
      ],
    });
    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);
    const region = await screen.findByRole("region", { name: /Reading Room/i });
    const mark = await within(region).findByText(/A quiet desk by a north window/i);
    expect(mark.style.backgroundColor).toBe("rgba(161, 92, 46, 0.25)");

    await repository.updateHighlightPaletteEntry("warm-amber", {
      name: "Renamed Amber",
      color: "#123456",
    });
    await act(async () => {
      bridge.emitLibrary({ kind: "palette" });
    });
    await waitFor(() => {
      expect(within(region).getByText(/A quiet desk by a north window/i)).toHaveStyle({
        backgroundColor: "rgba(18, 52, 86, 0.25)",
      });
    });
    fireEvent.click(within(region).getByRole("button", { name: /Annotations/i }));
    const dialog = await screen.findByRole("dialog", { name: /Annotations/i });
    expect(within(dialog).getByText(/Natural daylight reduces visual strain/i)).toBeInTheDocument();
  });
});
