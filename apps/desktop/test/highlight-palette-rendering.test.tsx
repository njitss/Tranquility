// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  HIGHLIGHT_PALETTE_FALLBACK_COLOR,
  type Highlight,
  type HighlightPaletteEntry,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnnotationOverviewPopover } from "../src/renderer/src/components/AnnotationOverviewPopover.js";
import { TextSelectionPopover } from "../src/renderer/src/components/TextSelectionPopover.js";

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

const SHORT_PALETTE: readonly HighlightPaletteEntry[] = [
  makeEntry("study-blue", "Study Blue", "#3a7d44", 1),
  makeEntry("warm-amber", "Warm Amber", "#a15c2e", 2),
  makeEntry("soft-violet", "Soft Violet", "#6b4fa0", 3),
];

const LONG_PALETTE: readonly HighlightPaletteEntry[] = Array.from({ length: 20 }, (_, index) =>
  makeEntry(
    `custom-${index + 1}`,
    `Custom ${index + 1}`,
    `#${(index + 1).toString(16).padStart(2, "0")}4a7c`,
    index,
  ),
);

function makeHighlight(id: string, color: string, quote: string): Highlight {
  return {
    id,
    type: "highlight",
    bookId: "book-1",
    color,
    anchor: {
      cfi: `epubcfi(/6/4!/4/2,/1:${id.length},/1:${id.length + quote.length})`,
      chapterId: "ch-1",
      pageNumber: 1,
      textOffset: 0,
      quote,
    },
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
  };
}

function renderPopover(overrides: Partial<React.ComponentProps<typeof TextSelectionPopover>> = {}) {
  const onSelectColor = vi.fn();
  const props: React.ComponentProps<typeof TextSelectionPopover> = {
    open: true,
    onOpenChange: vi.fn(),
    passageQuote: "A selected passage",
    highlight: null,
    note: null,
    palette: SHORT_PALETTE,
    onSelectColor,
    onSaveNote: vi.fn(),
    onRemoveHighlight: vi.fn(),
    ...overrides,
  };
  return { ...render(<TextSelectionPopover {...props} />), onSelectColor, props };
}

describe("TextSelectionPopover dynamic Highlight palette", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("uses the active palette in recency order, accessible swatch names, tooltips, roving focus, and Escape", () => {
    const recencyPalette = [SHORT_PALETTE[2], SHORT_PALETTE[0], SHORT_PALETTE[1]] as const;
    const { onSelectColor } = renderPopover({ palette: recencyPalette });

    const annotate = screen.getByRole("button", {
      name: "Annotate with Soft Violet highlight",
    });
    expect(within(annotate).getByTestId("annotate-latest-color")).toHaveAttribute(
      "data-color",
      "soft-violet",
    );
    fireEvent.mouseEnter(annotate);
    const fieldset = screen.getByRole("group", { name: "Highlight colors" });
    const swatches = within(fieldset).getAllByRole("button");
    expect(swatches.map((swatch) => swatch.getAttribute("aria-label"))).toEqual([
      "Study Blue highlight",
      "Warm Amber highlight",
    ]);
    expect(swatches.every((swatch) => !swatch.hasAttribute("title"))).toBe(true);
    expect(swatches[0]).toHaveAttribute("tabindex", "0");
    expect(swatches[1]).toHaveAttribute("tabindex", "-1");

    fireEvent.mouseEnter(swatches[0] as HTMLElement);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Study Blue");
    fireEvent.mouseLeave(swatches[0] as HTMLElement);

    fireEvent.keyDown(swatches[0] as HTMLElement, { key: "ArrowRight" });
    expect(swatches[1]).toHaveFocus();
    fireEvent.keyDown(swatches[1] as HTMLElement, { key: "ArrowDown" });
    expect(swatches[0]).toHaveFocus();
    fireEvent.keyDown(swatches[0] as HTMLElement, { key: "ArrowLeft" });
    expect(swatches[1]).toHaveFocus();

    fireEvent.keyDown(swatches[1] as HTMLElement, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Highlight colors" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Annotate with Soft Violet highlight/ }),
    ).toHaveFocus();

    fireEvent.mouseEnter(screen.getByRole("button", { name: /Annotate with Soft Violet/ }));
    const reopened = screen.getByRole("group", { name: "Highlight colors" });
    fireEvent.click(within(reopened).getByRole("button", { name: "Warm Amber highlight" }));
    expect(onSelectColor).toHaveBeenCalledWith("warm-amber");
  });

  it("renders up to 20 swatches in a compact wrapping grid capped at five columns with constrained vertical scroll", () => {
    renderPopover({
      palette: LONG_PALETTE,
      highlight: makeHighlight("hl-1", "custom-1", "Quoted passage"),
    });

    fireEvent.mouseEnter(screen.getByRole("button", { name: "Annotate with Custom 1 highlight" }));
    const fieldset = screen.getByRole("group", { name: "Highlight colors" });
    const swatches = within(fieldset).getAllByRole("button");
    expect(swatches).toHaveLength(19);
    expect(swatches[0]).toHaveAttribute("aria-label", "Custom 2 highlight");
    expect(swatches[18]).toHaveAttribute("aria-label", "Custom 20 highlight");
    expect(fieldset).toHaveClass("grid", "overflow-y-auto");
    expect(fieldset.style.gridTemplateColumns).toContain("repeat(5");
    expect(fieldset.style.maxHeight).not.toBe("");
  });

  it("uses the first valid active palette color as annotate target for an unavailable Highlight and disambiguates duplicate names", () => {
    const palette = [
      makeEntry("dup-b", "Study Blue", "#112233", 2),
      makeEntry("dup-a", "Study Blue", "#445566", 1),
      makeEntry("unique", "Unique", "#778899", 3),
    ];
    const { onSelectColor } = renderPopover({
      palette,
      highlight: makeHighlight("hl-orphan", "tombstoned-id", "Orphan quote"),
    });

    const annotate = screen.getByRole("button", {
      name: "Annotate with Study Blue (2) highlight",
    });
    expect(within(annotate).getByTestId("annotate-latest-color")).toHaveAttribute(
      "data-color",
      "dup-b",
    );
    fireEvent.click(annotate);
    expect(onSelectColor).toHaveBeenCalledWith("dup-b");

    fireEvent.mouseEnter(annotate);
    const fieldset = screen.getByRole("group", { name: "Highlight colors" });
    expect(
      within(fieldset)
        .getAllByRole("button")
        .map((swatch) => swatch.getAttribute("aria-label")),
    ).toEqual(["Study Blue (1) highlight", "Unique highlight"]);
    expect(onSelectColor).toHaveBeenCalledTimes(1);
  });
});

function renderOverview(
  overrides: Partial<React.ComponentProps<typeof AnnotationOverviewPopover>> = {},
) {
  const props: React.ComponentProps<typeof AnnotationOverviewPopover> = {
    open: true,
    onOpenChange: vi.fn(),
    anchorRef: { current: null },
    bookTitle: "Palette Book",
    chapters: [
      {
        id: "ch-1",
        title: "I. Palette Chapter",
        order: 1,
        startPage: 1,
        endPage: 5,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: ["Text"],
          },
        ],
      },
    ],
    highlights: [],
    notes: [],
    bookmarks: [],
    palette: SHORT_PALETTE,
    onSelectLocation: vi.fn(),
    ...overrides,
  };
  return render(<AnnotationOverviewPopover {...props} />);
}

describe("AnnotationOverviewPopover dynamic Highlight palette", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("maps palette-ordered filters with wrapping rows, selected ring plus Check, single-select toggle, and row accessible color names", () => {
    const unsortedPalette = [SHORT_PALETTE[2], SHORT_PALETTE[0], SHORT_PALETTE[1]] as const;
    renderOverview({
      palette: unsortedPalette,
      highlights: [
        makeHighlight("hl-1", "study-blue", "Study quote"),
        makeHighlight("hl-2", "warm-amber", "Amber quote"),
        makeHighlight("hl-3", "soft-violet", "Violet quote"),
      ],
    });

    const dialog = screen.getByRole("dialog", { name: "Annotations" });
    const filter = within(dialog).getByRole("group", { name: "Filter by highlight color" });
    expect(filter).toHaveClass("flex-wrap", "justify-center");
    const filters = within(filter).getAllByRole("button");
    expect(filters.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Study Blue color filter",
      "Warm Amber color filter",
      "Soft Violet color filter",
    ]);
    expect(filters.map((button) => button.getAttribute("title"))).toEqual([
      "Study Blue",
      "Warm Amber",
      "Soft Violet",
    ]);
    expect(within(dialog).queryByText("Study Blue")).not.toBeInTheDocument();

    const studyButton = within(dialog).getByRole("button", {
      name: /Study Blue Highlight Study quote/,
    });
    expect(studyButton).toHaveAttribute("title", "Study Blue");

    const studyFilter = filters[0] as HTMLElement;
    fireEvent.click(studyFilter);
    expect(studyFilter).toHaveAttribute("aria-pressed", "true");
    expect(studyFilter).toHaveClass("ring-2");
    expect(studyFilter.querySelector("svg")).toBeInTheDocument();
    expect(within(dialog).getByText(/Study quote/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Amber quote/)).not.toBeInTheDocument();

    fireEvent.click(filters[1] as HTMLElement);
    expect(studyFilter).toHaveAttribute("aria-pressed", "false");
    expect(studyFilter.querySelector("svg")).not.toBeInTheDocument();
    expect(filters[1]).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByText(/Amber quote/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Study quote/)).not.toBeInTheDocument();

    fireEvent.click(filters[1] as HTMLElement);
    expect(filters[1]).toHaveAttribute("aria-pressed", "false");
    expect(within(dialog).getByText(/Study quote/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Amber quote/)).toBeInTheDocument();
  });

  it("keeps all 20 active filters visible in centered rows and clears a disappeared selected filter automatically", () => {
    const highlights = LONG_PALETTE.map((entry, index) =>
      makeHighlight(`hl-${index + 1}`, entry.id, `Quote ${index + 1}`),
    );
    const { rerender } = renderOverview({
      palette: LONG_PALETTE,
      highlights,
    });
    const dialog = screen.getByRole("dialog", { name: "Annotations" });
    const filter = within(dialog).getByRole("group", { name: "Filter by highlight color" });
    expect(within(filter).getAllByRole("button")).toHaveLength(20);
    expect(filter).toHaveClass("flex-wrap", "justify-center", "min-w-0", "max-w-full");

    fireEvent.click(within(filter).getByRole("button", { name: "Custom 1 color filter" }));
    expect(within(dialog).queryByText(/Quote 2/)).not.toBeInTheDocument();

    const props: React.ComponentProps<typeof AnnotationOverviewPopover> = {
      open: true,
      onOpenChange: vi.fn(),
      anchorRef: { current: null },
      bookTitle: "Palette Book",
      chapters: [
        {
          id: "ch-1",
          title: "I. Palette Chapter",
          order: 1,
          startPage: 1,
          endPage: 5,
          parentChapterId: null,
          pages: [{ pageNumber: 1, cfi: "epubcfi(/6/2!/4/2/1:0)", paragraphs: ["Text"] }],
        },
      ],
      highlights,
      notes: [],
      bookmarks: [],
      palette: LONG_PALETTE.slice(1),
      onSelectLocation: vi.fn(),
    };
    rerender(<AnnotationOverviewPopover {...props} />);
    expect(
      within(dialog).queryByRole("button", { name: "Custom 1 color filter" }),
    ).not.toBeInTheDocument();
    expect(within(dialog).getByText("Quote 1")).toBeInTheDocument();
    expect(within(dialog).getByText("Quote 2")).toBeInTheDocument();
  });

  it("shows orphan Highlights with neutral fallback style and accessible Unavailable color label", () => {
    renderOverview({
      highlights: [makeHighlight("hl-orphan", "deleted-color", "Orphan passage")],
    });
    const dialog = screen.getByRole("dialog", { name: "Annotations" });
    const row = within(dialog).getByRole("button", {
      name: /Unavailable color Highlight Orphan passage/,
    });
    expect(within(dialog).queryByText("Unavailable color")).not.toBeInTheDocument();
    const marker = row.querySelector('span[aria-hidden="true"]') as HTMLElement;
    expect(marker).toHaveAttribute("title", "Unavailable color");
    expect(marker).toHaveStyle({ backgroundColor: HIGHLIGHT_PALETTE_FALLBACK_COLOR });
    expect(within(dialog).getByText(/Orphan passage/)).toBeInTheDocument();
  });
});
