// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReaderSearchPopover } from "../src/renderer/src/components/ReaderSearchPopover.js";
import type {
  BookSearchMatch,
  BookSearchState,
} from "../src/renderer/src/views/reading-room/book-search.js";

function makeMatch(overrides: Partial<BookSearchMatch> = {}): BookSearchMatch {
  return {
    id: "0:0:5",
    sectionIndex: 0,
    sectionHref: "ch1.xhtml",
    chapterId: "ch-1",
    chapterTitle: "Chapter One",
    cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)" as BookSearchMatch["cfi"],
    text: "quiet",
    context: {
      before: "A ",
      match: "quiet",
      after: " room",
      clippedBefore: false,
      clippedAfter: false,
    },
    offsets: { start: 0, end: 5 },
    ...overrides,
  };
}

function makeState(overrides: Partial<BookSearchState> = {}): BookSearchState {
  return {
    query: "quiet",
    status: "complete",
    matches: [],
    totalSections: 2,
    searchedSections: 2,
    failedSections: [],
    truncated: false,
    ...overrides,
  };
}

interface HarnessProps {
  open?: boolean;
  query?: string;
  searchState?: BookSearchState;
  activeMatchId?: string | null;
  pageNumbersByCfi?: Readonly<Record<string, number>> | undefined;
  jumpErrorMessage?: string | null;
  focusRequest?: number;
  onOpenChange?: (open: boolean) => void;
  onQueryChange?: (query: string) => void;
  onComposingChange?: (composing: boolean) => void;
  onSelectMatch?: (match: BookSearchMatch) => void;
  onStepMatch?: (delta: -1 | 1) => void;
  onClearSearch?: () => void;
}

function renderHarness(initial: HarnessProps = {}) {
  const anchorRef = createRef<HTMLButtonElement>();
  const callbacks = {
    onOpenChange: initial.onOpenChange ?? vi.fn(),
    onQueryChange: initial.onQueryChange ?? vi.fn(),
    onComposingChange: initial.onComposingChange ?? vi.fn(),
    onSelectMatch: initial.onSelectMatch ?? vi.fn(),
    onStepMatch: initial.onStepMatch ?? vi.fn(),
    onClearSearch: initial.onClearSearch ?? vi.fn(),
  };
  const buildProps = (props: HarnessProps) => ({
    open: props.open ?? true,
    onOpenChange: props.onOpenChange ?? callbacks.onOpenChange,
    anchorRef,
    query: props.query ?? "",
    onQueryChange: props.onQueryChange ?? callbacks.onQueryChange,
    onComposingChange: props.onComposingChange ?? callbacks.onComposingChange,
    focusRequest: props.focusRequest ?? 0,
    searchState:
      props.searchState ??
      makeState({ status: "idle", matches: [], totalSections: 0, searchedSections: 0 }),
    activeMatchId: props.activeMatchId ?? null,
    pageNumbersByCfi: props.pageNumbersByCfi,
    jumpErrorMessage: props.jumpErrorMessage ?? null,
    onSelectMatch: props.onSelectMatch ?? callbacks.onSelectMatch,
    onStepMatch: props.onStepMatch ?? callbacks.onStepMatch,
    onClearSearch: props.onClearSearch ?? callbacks.onClearSearch,
  });
  const view = render(
    <div>
      <button type="button" ref={anchorRef}>
        Search trigger
      </button>
      <ReaderSearchPopover {...buildProps(initial)} />
    </div>,
  );
  return {
    ...view,
    anchorRef,
    callbacks,
    rerenderWith: (props: HarnessProps) =>
      view.rerender(
        <div>
          <button type="button" ref={anchorRef}>
            Search trigger
          </button>
          <ReaderSearchPopover {...buildProps(props)} />
        </div>,
      ),
  };
}

describe("ReaderSearchPopover", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the Stitch glass pill shell, labelled input, idle copy, focus entry, and focus return", () => {
    const { anchorRef, rerenderWith } = renderHarness();

    const dialog = screen.getByRole("dialog", { name: "Search in book" });
    expect(dialog).toHaveClass(
      "reader-search-popdown",
      "fixed",
      "top-16",
      "right-8",
      "z-30",
      "w-80",
      "max-w-(--tq-layout-popover-max-width-viewport)",
    );
    expect(dialog).not.toHaveClass("tq-glass", "p-panel-padding");
    const pill = dialog.querySelector(".tq-glass");
    expect(pill).toBeInTheDocument();
    const resultsCard = within(dialog).getByTestId("reader-search-results-card");
    expect(resultsCard).toHaveClass(
      "rounded-lg",
      "border",
      "border-outline-variant/80",
      "bg-surface-card",
      "shadow-card",
      "text-on-surface",
      "overflow-hidden",
      "flex",
      "flex-col",
    );
    expect(resultsCard).not.toHaveClass("tq-glass", "tq-popover", "bg-transparent");
    expect(resultsCard.previousElementSibling).toBe(pill);
    expect(dialog).not.toHaveTextContent(/Companion/);
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();

    const input = within(dialog).getByRole("searchbox", { name: "Search in book" });
    expect(input).toHaveAttribute("type", "search");
    expect(input).toHaveAttribute("placeholder", "Search in book…");
    expect(input).toHaveFocus();

    expect(
      within(dialog).getByText("Search the whole book for words or phrases."),
    ).toBeInTheDocument();

    const counter = within(dialog).getByText("0/0");
    expect(counter).toHaveClass("hidden", "font-mono", "tabular-nums");
    expect(within(dialog).queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Previous match" }),
    ).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Next match" })).not.toBeInTheDocument();

    rerenderWith({ open: false });
    expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();
    expect(anchorRef.current).toHaveFocus();
  });

  it("renders idle, searching, result, empty, partial, truncated, jump-error, and failure states inside one opaque results card below the search pill", () => {
    const { rerenderWith } = renderHarness();
    const cases: Array<{ name: string; props: HarnessProps; content: string }> = [
      {
        name: "idle",
        props: {},
        content: "Search the whole book for words or phrases.",
      },
      {
        name: "searching",
        props: {
          query: "quiet",
          searchState: makeState({ status: "searching", matches: [], searchedSections: 1 }),
        },
        content: "Searching 1 of 2 sections…",
      },
      {
        name: "results",
        props: {
          query: "quiet",
          searchState: makeState({ matches: [makeMatch()] }),
        },
        content: "Chapter One",
      },
      {
        name: "no matches",
        props: {
          query: "quiet",
          searchState: makeState({ matches: [] }),
        },
        content: "No matches found.",
      },
      {
        name: "partial failure",
        props: {
          query: "quiet",
          searchState: makeState({
            matches: [makeMatch()],
            failedSections: [{ sectionIndex: 1, reason: "failed" }],
          }),
        },
        content: "Couldn’t search 1 sections. Results may be incomplete.",
      },
      {
        name: "truncated",
        props: {
          query: "quiet",
          searchState: makeState({ matches: [makeMatch()], truncated: true }),
        },
        content: "Showing the first 200 matches. Refine your search to see more.",
      },
      {
        name: "jump error",
        props: {
          query: "quiet",
          searchState: makeState({ matches: [makeMatch()] }),
          jumpErrorMessage: "Couldn’t jump to this match.",
        },
        content: "Couldn’t jump to this match.",
      },
      {
        name: "catastrophic failure",
        props: {
          query: "quiet",
          searchState: makeState({
            matches: [],
            failedSections: [
              { sectionIndex: 0, reason: "failed" },
              { sectionIndex: 1, reason: "failed" },
            ],
          }),
        },
        content: "Couldn’t search this book. Try again.",
      },
    ];

    for (const { name, props, content } of cases) {
      rerenderWith(props);
      const dialog = screen.getByRole("dialog", { name: "Search in book" });
      const pill = dialog.querySelector(".tq-glass");
      const resultsCard = within(dialog).getByTestId("reader-search-results-card");
      expect(resultsCard, name).toHaveClass(
        "rounded-lg",
        "border",
        "border-outline-variant/80",
        "bg-surface-card",
        "shadow-card",
      );
      expect(resultsCard, name).not.toHaveClass("tq-glass", "tq-popover", "bg-transparent");
      expect(resultsCard.previousElementSibling, name).toBe(pill);
      expect(within(resultsCard).getByText(content), name).toBeInTheDocument();
    }
  });

  it("wires input, clear, enter/shift-enter, prev/next, escape, IME composition, and page badge props", () => {
    const matches = [
      makeMatch(),
      makeMatch({
        id: "1:2:7",
        sectionIndex: 1,
        cfi: "epubcfi(/6/4!/4/2,/1:2,/1:7)" as BookSearchMatch["cfi"],
      }),
    ];
    const props: HarnessProps = {
      query: "quiet",
      searchState: makeState({ matches }),
      activeMatchId: matches[0]?.id ?? null,
      pageNumbersByCfi: { "epubcfi(/6/2!/4/2,/1:0,/1:5)": 4 },
    };
    const { callbacks } = renderHarness(props);
    const dialog = screen.getByRole("dialog", { name: "Search in book" });
    const input = within(dialog).getByRole("searchbox", { name: "Search in book" });

    fireEvent.change(input, { target: { value: "quiet " } });
    expect(callbacks.onQueryChange).toHaveBeenCalledWith("quiet ");

    expect(within(dialog).getByRole("button", { name: "Clear search" })).toBeInTheDocument();
    const counter = within(dialog).getByText("1/2");
    expect(counter).not.toHaveClass("hidden");
    expect(counter).toHaveClass("font-mono", "text-mono-sm", "tabular-nums");

    fireEvent.click(within(dialog).getByRole("button", { name: "Next match" }));
    expect(callbacks.onStepMatch).toHaveBeenLastCalledWith(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Previous match" }));
    expect(callbacks.onStepMatch).toHaveBeenLastCalledWith(-1);

    fireEvent.keyDown(input, { key: "Enter" });
    expect(callbacks.onStepMatch).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(callbacks.onStepMatch).toHaveBeenLastCalledWith(-1);

    fireEvent.compositionStart(input);
    expect(callbacks.onComposingChange).toHaveBeenLastCalledWith(true);
    const stepCallsBefore = callbacks.onStepMatch.mock.calls.length;
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(callbacks.onStepMatch).toHaveBeenCalledTimes(stepCallsBefore);
    expect(callbacks.onOpenChange).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input, { target: { value: "quiet" } });
    expect(callbacks.onComposingChange).toHaveBeenLastCalledWith(false);

    fireEvent.keyDown(input, { key: "Escape" });
    expect(callbacks.onOpenChange).toHaveBeenLastCalledWith(false);

    fireEvent.click(within(dialog).getByRole("button", { name: "Clear search" }));
    expect(callbacks.onClearSearch).toHaveBeenCalledTimes(1);
    expect(input).toHaveFocus();

    // Active row and resolved page badge.
    const rows = within(dialog).getAllByRole("button", { name: /quiet/i });
    expect(rows[0]).toHaveAttribute("aria-current", "true");
    expect(rows[1]).not.toHaveAttribute("aria-current");
    expect(rows[0]).toHaveTextContent("p. 4");
    expect(rows[1]).not.toHaveTextContent(/p\./);
    fireEvent.click(rows[1] as HTMLElement);
    expect(callbacks.onSelectMatch).toHaveBeenCalledWith(matches[1]);
  });

  it("renders exact searching, completion, partial, zero, catastrophic, cap, and jump states with polite live region limited to coarse events", () => {
    const firstMatch = makeMatch();
    const secondMatch = makeMatch({
      id: "2:0:5",
      sectionIndex: 2,
      sectionHref: "ch3.xhtml",
      chapterId: null,
      chapterTitle: null,
      cfi: "epubcfi(/6/6!/4/2,/1:0,/1:5)" as BookSearchMatch["cfi"],
    });

    const { rerenderWith } = renderHarness({
      query: "quiet",
      searchState: makeState({
        status: "searching",
        matches: [],
        totalSections: 3,
        searchedSections: 0,
      }),
    });
    const dialog = screen.getByRole("dialog", { name: "Search in book" });
    const progress = within(dialog).getByText("Searching 0 of 3 sections…");
    expect(progress).toBeInTheDocument();
    expect(progress.closest("[aria-busy='true']")).not.toBeNull();
    const liveRegion = within(dialog).getByRole("status");
    expect(liveRegion).toHaveClass("sr-only");
    expect(liveRegion).toHaveTextContent("Searching in book…");
    expect(liveRegion.closest("[aria-busy='true']")).toBeNull();

    rerenderWith({
      query: "quiet",
      searchState: makeState({
        status: "searching",
        matches: [],
        totalSections: 3,
        searchedSections: 2,
      }),
    });
    expect(within(dialog).getByText("Searching 2 of 3 sections…")).toBeInTheDocument();
    expect(liveRegion).toHaveTextContent("Searching in book…");

    rerenderWith({
      query: "quiet",
      searchState: makeState({
        status: "complete",
        matches: [firstMatch, secondMatch],
        totalSections: 3,
        searchedSections: 3,
      }),
      activeMatchId: firstMatch.id,
      pageNumbersByCfi: { [firstMatch.cfi]: 7 },
    });
    expect(within(dialog).getByText("2 matches")).toBeInTheDocument();
    expect(within(dialog).getByText("Chapter One")).toBeInTheDocument();
    expect(within(dialog).getByText("Section 3")).toBeInTheDocument();
    expect(liveRegion).toHaveTextContent("2 matches");
    expect(dialog.querySelector("[aria-busy='true']")).toBeNull();
    expect(within(dialog).getByText("p. 7")).toBeInTheDocument();
    const emphasized = within(dialog)
      .getAllByText("quiet")
      .find((el) => el.tagName === "SPAN");
    expect(emphasized).toHaveClass("underline", "decoration-primary/60", "font-medium");

    rerenderWith({
      query: "quiet",
      searchState: makeState({
        status: "complete",
        matches: [firstMatch],
        totalSections: 3,
        searchedSections: 3,
      }),
    });
    expect(within(dialog).getByText("1 match")).toBeInTheDocument();
    expect(liveRegion).toHaveTextContent("1 match");

    rerenderWith({
      query: "quiet",
      searchState: makeState({
        status: "complete",
        matches: [firstMatch],
        totalSections: 3,
        searchedSections: 3,
        failedSections: [{ sectionIndex: 1, reason: "failed" }],
      }),
    });
    expect(
      within(dialog).getByText("Couldn’t search 1 sections. Results may be incomplete."),
    ).toBeInTheDocument();
    expect(liveRegion).toHaveTextContent("Couldn’t search 1 sections. Results may be incomplete.");

    rerenderWith({
      query: "quiet",
      searchState: makeState({
        status: "complete",
        matches: [],
        totalSections: 2,
        searchedSections: 2,
      }),
    });
    expect(within(dialog).getByText("No matches found.")).toBeInTheDocument();
    expect(liveRegion).toHaveTextContent("No matches found.");

    rerenderWith({
      query: "quiet",
      searchState: makeState({
        status: "complete",
        matches: [],
        totalSections: 2,
        searchedSections: 2,
        failedSections: [{ sectionIndex: 1, reason: "failed" }],
      }),
    });
    expect(
      within(dialog).getByText("No matches found in the sections that could be searched."),
    ).toBeInTheDocument();

    rerenderWith({
      query: "quiet",
      searchState: makeState({
        status: "complete",
        matches: [firstMatch],
        totalSections: 2,
        searchedSections: 2,
        truncated: true,
      }),
    });
    expect(
      within(dialog).getByText("Showing the first 200 matches. Refine your search to see more."),
    ).toBeInTheDocument();

    rerenderWith({
      query: "quiet",
      searchState: makeState({
        status: "complete",
        matches: [firstMatch],
        totalSections: 2,
        searchedSections: 2,
      }),
      jumpErrorMessage: "Couldn’t jump to this match.",
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Couldn’t jump to this match.");

    rerenderWith({
      query: "quiet",
      searchState: makeState({
        status: "complete",
        matches: [],
        totalSections: 2,
        searchedSections: 2,
        failedSections: [
          { sectionIndex: 0, reason: "failed" },
          { sectionIndex: 1, reason: "failed" },
        ],
      }),
    });
    const alert = within(dialog).getByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t search this book. Try again.");
    expect(within(dialog).queryByText("No matches found.")).not.toBeInTheDocument();
  });

  it("dismisses on outside click and document Escape while keeping inside clicks open", () => {
    const { callbacks, rerenderWith } = renderHarness({ query: "quiet" });
    const dialog = screen.getByRole("dialog", { name: "Search in book" });
    const input = within(dialog).getByRole("searchbox", { name: "Search in book" });

    fireEvent.mouseDown(input);
    fireEvent.click(input);
    expect(callbacks.onOpenChange).not.toHaveBeenCalled();

    const outside = document.createElement("div");
    document.body.appendChild(outside);
    fireEvent.mouseDown(outside);
    fireEvent.click(outside);
    expect(callbacks.onOpenChange).toHaveBeenLastCalledWith(false);
    outside.remove();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(callbacks.onOpenChange).toHaveBeenLastCalledWith(false);

    // Focus request while already open refocuses the input.
    const elsewhere = document.createElement("button");
    document.body.appendChild(elsewhere);
    elsewhere.focus();
    expect(elsewhere).toHaveFocus();
    rerenderWith({ query: "quiet", focusRequest: 1 });
    expect(input).toHaveFocus();
    elsewhere.remove();
  });
});
