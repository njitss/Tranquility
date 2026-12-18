// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Bookmark, Chapter, Highlight, Note } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnnotationOverviewPopover } from "../src/renderer/src/components/AnnotationOverviewPopover.js";

const chapters: Chapter[] = [
  {
    id: "ch-1",
    title: "I. Morning Light",
    order: 1,
    startPage: 1,
    endPage: 5,
    parentChapterId: null,
    pages: [
      {
        pageNumber: 1,
        cfi: "epubcfi(/6/2!/4/2/1:0)",
        paragraphs: ["Opening page"],
      },
    ],
  },
  {
    id: "ch-2",
    title: "II. Quiet Corners",
    order: 2,
    startPage: 10,
    endPage: 20,
    parentChapterId: null,
    pages: [
      {
        pageNumber: 10,
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        paragraphs: ["Second chapter"],
      },
    ],
  },
];

function cfi(index: number): Highlight["anchor"]["cfi"] {
  return `epubcfi(/6/4!/4/2,/1:${index},/1:${index + 2})` as Highlight["anchor"]["cfi"];
}

function makeHighlight(
  id: string,
  chapterId: string,
  anchorIndex: number,
  storedPage: number,
  quote: string,
  createdAt: string,
): Highlight {
  return {
    id,
    type: "highlight",
    bookId: "book-live",
    color: "botanical-sage",
    anchor: {
      cfi: cfi(anchorIndex),
      chapterId,
      pageNumber: storedPage,
      quote,
    },
    createdAt,
    updatedAt: createdAt,
  };
}

function makeBookmark(
  id: string,
  chapterId: string,
  anchorIndex: number,
  storedPage: number,
  createdAt: string,
  label?: string,
): Bookmark {
  return {
    id,
    type: "bookmark",
    bookId: "book-live",
    anchor: {
      cfi: cfi(anchorIndex),
      chapterId,
      pageNumber: storedPage,
    },
    ...(label ? { label } : {}),
    createdAt,
  };
}

function renderPopover({
  highlights = [],
  notes = [],
  bookmarks = [],
  livePageNumbersByCfi,
  onSelectLocation = vi.fn(),
}: {
  highlights?: Highlight[];
  notes?: Note[];
  bookmarks?: Bookmark[];
  livePageNumbersByCfi?: Readonly<Record<string, number>>;
  onSelectLocation?: (location: { chapterId: string; pageNumber: number; cfi?: string }) => void;
}) {
  return render(
    <AnnotationOverviewPopover
      open
      onOpenChange={vi.fn()}
      anchorRef={{ current: null }}
      bookTitle="Live Pages Book"
      chapters={chapters}
      highlights={highlights}
      notes={notes}
      bookmarks={bookmarks}
      livePageNumbersByCfi={livePageNumbersByCfi}
      onSelectLocation={onSelectLocation}
    />,
  );
}

function cardLabels(dialog: HTMLElement): string[] {
  return within(dialog)
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

describe("AnnotationOverviewPopover live page numbers", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows live Highlight and Bookmark page labels, preserves chapter order, and sorts resolved by live page then creation with unresolved last", () => {
    const highlights = [
      makeHighlight("h-late", "ch-1", 1, 1, "Late same page", "2026-01-03T12:00:00.000Z"),
      makeHighlight("h-early", "ch-1", 2, 1, "Early same page", "2026-01-02T12:00:00.000Z"),
      makeHighlight("h-page-1", "ch-1", 3, 4, "Page one live", "2026-01-09T12:00:00.000Z"),
      makeHighlight(
        "h-unresolved-newer",
        "ch-1",
        4,
        1,
        "Unresolved newer",
        "2026-01-06T12:00:00.000Z",
      ),
      makeHighlight(
        "h-unresolved-older",
        "ch-1",
        5,
        1,
        "Unresolved older",
        "2026-01-01T12:00:00.000Z",
      ),
    ];
    const bookmarks = [
      makeBookmark("bm-ch2", "ch-2", 6, 2, "2026-01-04T12:00:00.000Z", "Second chapter bookmark"),
    ];
    const livePageNumbersByCfi = {
      [cfi(1)]: 2,
      [cfi(2)]: 2,
      [cfi(3)]: 1,
      [cfi(6)]: 14,
    };

    renderPopover({ highlights, bookmarks, livePageNumbersByCfi });
    const dialog = screen.getByRole("dialog", { name: "Annotations" });

    const headings = within(dialog)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["I. Morning Light", "II. Quiet Corners"]);

    const labels = cardLabels(dialog);
    expect(labels).toHaveLength(6);
    expect(labels[0]).toContain("Page one live");
    expect(labels[1]).toContain("Early same page");
    expect(labels[2]).toContain("Late same page");
    expect(labels[3]).toContain("Unresolved older");
    expect(labels[4]).toContain("Unresolved newer");
    expect(labels[5]).toContain("Second chapter bookmark");

    expect(within(dialog).getByText(/p\. 1 ·/)).toBeInTheDocument();
    expect(within(dialog).getAllByText(/p\. 2 ·/)).toHaveLength(2);
    expect(within(dialog).getByText(/p\. 14 ·/)).toBeInTheDocument();
  });

  it("shows ellipsis with accessible Page unavailable and falls back to stored numbering for non-foliate books", () => {
    const highlight = makeHighlight(
      "h-unresolved",
      "ch-1",
      1,
      7,
      "Unresolved quote",
      "2026-01-01T12:00:00.000Z",
    );
    const bookmark = makeBookmark("bm-unresolved", "ch-2", 2, 18, "2026-01-01T12:00:00.000Z");

    const { unmount } = renderPopover({
      highlights: [highlight],
      bookmarks: [bookmark],
      livePageNumbersByCfi: {},
    });
    const dialog = screen.getByRole("dialog", { name: "Annotations" });
    expect(cardLabels(dialog).filter((label) => label.includes("p. … ·"))).toHaveLength(2);
    expect(within(dialog).getAllByText("Page unavailable")).toHaveLength(2);
    expect(within(dialog).getAllByText("p. …")).toHaveLength(2);
    const quoteButton = within(dialog).getByRole("button", { name: /Unresolved quote/i });
    const bookmarkButton = within(dialog).getByRole("button", {
      name: /I\. Morning Light|II\. Quiet Corners/i,
    });
    const expectedTimestamp = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
    }).format(new Date(highlight.createdAt));
    expect(quoteButton).toHaveAccessibleName(new RegExp(`Page unavailable.*${expectedTimestamp}`));
    expect(bookmarkButton).toHaveAccessibleName(
      new RegExp(`Page unavailable.*${expectedTimestamp}`),
    );
    expect(quoteButton).not.toHaveAccessibleName(/p\. …/);

    unmount();

    renderPopover({ highlights: [highlight], bookmarks: [bookmark] });
    const storedDialog = screen.getByRole("dialog", { name: "Annotations" });
    expect(within(storedDialog).getByText(/p\. 7 ·/)).toBeInTheDocument();
    expect(within(storedDialog).getByText(/p\. 18 ·/)).toBeInTheDocument();
    expect(within(storedDialog).queryByText("Page unavailable")).not.toBeInTheDocument();
    expect(within(storedDialog).queryByText(/p\. …/)).not.toBeInTheDocument();
  });

  it("searches resolved live page numbers only while still matching chapter, quote, Note, and Bookmark label text", () => {
    const highlightWithNote = makeHighlight(
      "h-note",
      "ch-1",
      1,
      21,
      "Quiet morning passage",
      "2026-01-01T12:00:00.000Z",
    );
    const unresolvedHighlight = makeHighlight(
      "h-unresolved",
      "ch-1",
      2,
      13,
      "Unresolved stored page",
      "2026-01-02T12:00:00.000Z",
    );
    const bookmark = makeBookmark(
      "bm-label",
      "ch-2",
      3,
      7,
      "2026-01-03T12:00:00.000Z",
      "Harbor bookmark label",
    );
    const notes: Note[] = [
      {
        id: "note-1",
        type: "note",
        bookId: "book-live",
        highlightId: "h-note",
        body: "Lamplight reflection note",
        createdAt: "2026-01-01T12:00:00.000Z",
        updatedAt: "2026-01-01T12:00:00.000Z",
      },
    ];
    const livePageNumbersByCfi = {
      [cfi(1)]: 14,
      [cfi(3)]: 6,
    };

    renderPopover({
      highlights: [highlightWithNote, unresolvedHighlight],
      notes,
      bookmarks: [bookmark],
      livePageNumbersByCfi,
    });
    const dialog = screen.getByRole("dialog", { name: "Annotations" });
    const search = within(dialog).getByPlaceholderText("Search highlights and notes");
    const searchFor = (value: string) => fireEvent.change(search, { target: { value } });

    // Live resolved page matches; stored/unresolved page numbers do not.
    searchFor("14");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
    expect(within(dialog).getByText(/Quiet morning passage/i)).toBeInTheDocument();

    searchFor("21");
    expect(within(dialog).getByText(/No matching annotations/i)).toBeInTheDocument();

    searchFor("13");
    expect(within(dialog).getByText(/No matching annotations/i)).toBeInTheDocument();

    // Chapter, quote, Note, and Bookmark label text still match.
    searchFor("quiet corners");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
    expect(within(dialog).getByText(/Harbor bookmark label/i)).toBeInTheDocument();

    searchFor("morning passage");
    expect(within(dialog).getByText(/Quiet morning passage/i)).toBeInTheDocument();

    searchFor("lamplight reflection");
    expect(within(dialog).getByText(/Quiet morning passage/i)).toBeInTheDocument();

    searchFor("harbor bookmark");
    expect(within(dialog).getByText(/Harbor bookmark label/i)).toBeInTheDocument();
  });

  it("formats Copy All with live p. X pages and p. … placeholders while preserving quote, Note, and Bookmark text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const highlights = [
      makeHighlight("h-live", "ch-1", 1, 30, "Live quote text", "2026-01-01T12:00:00.000Z"),
      makeHighlight("h-missing", "ch-1", 2, 31, "Missing live quote", "2026-01-02T12:00:00.000Z"),
    ];
    const notes: Note[] = [
      {
        id: "note-live",
        type: "note",
        bookId: "book-live",
        highlightId: "h-live",
        body: "Preserved note body",
        createdAt: "2026-01-01T12:00:00.000Z",
        updatedAt: "2026-01-01T12:00:00.000Z",
      },
    ];
    const bookmarks = [
      makeBookmark(
        "bm-live",
        "ch-2",
        3,
        32,
        "2026-01-03T12:00:00.000Z",
        "Preserved bookmark label",
      ),
      makeBookmark("bm-missing", "ch-2", 4, 33, "2026-01-04T12:00:00.000Z"),
    ];

    renderPopover({
      highlights,
      notes,
      bookmarks,
      livePageNumbersByCfi: {
        [cfi(1)]: 4,
        [cfi(3)]: 12,
      },
    });
    const dialog = screen.getByRole("dialog", { name: "Annotations" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Copy All/i }));

    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(copied).toContain('- [p. 4] "Live quote text"');
    expect(copied).toContain("  Note: Preserved note body");
    expect(copied).toContain('- [p. …] "Missing live quote"');
    expect(copied).toContain("- [Bookmark · p. 12] Preserved bookmark label");
    expect(copied).toContain("- [Bookmark · p. …] II. Quiet Corners · p. …");
  });

  it("selects locations using the live displayed page when resolved and falls back safely otherwise", () => {
    const onSelectLocation = vi.fn();
    const highlight = makeHighlight(
      "h-live",
      "ch-1",
      1,
      30,
      "Live quote text",
      "2026-01-01T12:00:00.000Z",
    );
    renderPopover({
      highlights: [highlight],
      livePageNumbersByCfi: { [cfi(1)]: 5 },
      onSelectLocation,
    });
    const dialog = screen.getByRole("dialog", { name: "Annotations" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Live quote text/i }));
    expect(onSelectLocation).toHaveBeenCalledWith({
      chapterId: "ch-1",
      pageNumber: 5,
      cfi: cfi(1),
    });
  });
});
