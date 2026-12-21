// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Highlight } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  configureSections,
  findCfiForText,
  headerSearchButton,
  makeDoc,
  makeEpubRepository,
  renderReadingRoom,
  resetReadingRoomSearchTestEnvironment,
  restoreReadingRoomSearchTestEnvironment,
} from "./helpers/reading-room-search-fixtures.js";

vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));

vi.mock("../src/renderer/src/views/reading-room/read-aloud-controller.js", async () => {
  const { MockReadingRoomReadAloudController } = await import(
    "./helpers/read-aloud-controller-mock.js"
  );
  return {
    ReadingRoomReadAloudController: MockReadingRoomReadAloudController,
    UNSUPPORTED_LANGUAGE_MESSAGE: "unsupported",
  };
});

describe("Reading Room in-book search scanning and failures", () => {
  beforeEach(resetReadingRoomSearchTestEnvironment);

  afterEach(restoreReadingRoomSearchTestEnvironment);

  it("scans all spine sections including non-linear sections progressively, announces only coarse live events, and resolves live page badges", async () => {
    const doc0 = makeDoc("<p>alpha quiet room</p>");
    const doc1 = makeDoc("<p>alpha beta quiet room</p>");
    const doc2 = makeDoc("<p>alpha third</p>");
    const section0Cfi = findCfiForText(doc0, 0, "alpha");
    configureSections({
      docs: [doc0, doc1, doc2],
      hrefs: ["OEBPS/ch1.xhtml", "OEBPS/ch2.xhtml", "OEBPS/ch3.xhtml"],
      linear: ["yes", "no", "yes"],
      toc: [
        { label: "Chapter One", href: "OEBPS/ch1.xhtml" },
        { label: "Chapter Two", href: "OEBPS/ch2.xhtml" },
      ],
    });
    const highlight: Highlight = {
      id: "hl-search-page",
      type: "highlight",
      bookId: "book-search-epub",
      color: "botanical-sage",
      anchor: {
        cfi: section0Cfi,
        chapterId: "sample-1-ch-01",
        pageNumber: 1,
        textOffset: 0,
        quote: "alpha",
      },
      createdAt: "2026-12-10T10:00:00.000Z",
      updatedAt: "2026-12-10T10:00:00.000Z",
    };
    const { repository, epubBook } = await makeEpubRepository([highlight]);
    const { region, foliateView, measurer, unmount } = await renderReadingRoom(
      repository,
      epubBook.id,
    );
    await waitFor(() => expect(measurer.calls.length).toBeGreaterThan(0));
    const initialMeasureCalls = measurer.calls.length;
    const initialRenderCalls = foliateView.renderCalls;

    fireEvent.click(headerSearchButton(region));
    const dialog = await screen.findByRole("dialog", { name: "Search in book" });
    const input = within(dialog).getByRole("searchbox", { name: "Search in book" });
    fireEvent.change(input, { target: { value: "alpha" } });

    await waitFor(() => expect(within(dialog).getByText("3 matches")).toBeInTheDocument(), {
      timeout: 4000,
    });
    expect(foliateView.loadCalls).toEqual([0, 1, 2]);
    expect(foliateView.goToCalls).toEqual([]);
    expect(measurer.calls).toHaveLength(initialMeasureCalls);
    expect(foliateView.renderCalls).toBe(initialRenderCalls);

    const resultsCard = within(dialog).getByTestId("reader-search-results-card");
    expect(within(resultsCard).getByText("Chapter One")).toBeInTheDocument();
    expect(within(resultsCard).getByText("Chapter Two")).toBeInTheDocument();
    expect(within(resultsCard).getByText("Section 3")).toBeInTheDocument();
    const rows = within(dialog).getAllByRole("button", { name: /alpha/i });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("p. 2");
    expect(rows[1]).not.toHaveTextContent(/p\./);
    expect(rows[2]).not.toHaveTextContent(/p\./);

    const liveRegion = within(dialog).getByRole("status");
    expect(liveRegion).toHaveTextContent("3 matches");

    // Live region stays quiet during progress ticks.
    const slowDoc = makeDoc("<p>alpha slow</p>");
    let resolveSlow: ((value: Document | null) => void) | null = null;
    configureSections({
      docs: [slowDoc],
      hrefs: ["OEBPS/ch1.xhtml"],
      toc: [{ label: "Chapter One", href: "OEBPS/ch1.xhtml" }],
      loadHandler: () =>
        new Promise((resolve) => {
          resolveSlow = resolve;
        }),
    });
    // Existing mounted view retains its original section config; use a fresh window for the deferred scan.
    unmount();
    const second = await renderReadingRoom(repository, epubBook.id);
    fireEvent.click(headerSearchButton(second.region));
    const secondDialog = await screen.findByRole("dialog", { name: "Search in book" });
    const secondInput = within(secondDialog).getByRole("searchbox", { name: "Search in book" });
    fireEvent.change(secondInput, { target: { value: "alpha" } });
    const secondLive = within(secondDialog).getByRole("status");
    await waitFor(() => expect(second.foliateView.loadCalls).toContain(0), { timeout: 4000 });
    expect(within(secondDialog).getByText(/Searching 0 of 1 sections…/)).toBeInTheDocument();
    expect(secondLive).toHaveTextContent("Searching in book…");
    resolveSlow?.(slowDoc);
    await waitFor(() => expect(within(secondDialog).getByText("1 match")).toBeInTheDocument());
    expect(secondLive).toHaveTextContent("1 match");
  });

  it("cancels stale queries latest-wins, clears state on clear/close, and shows honest partial failures", async () => {
    const doc0 = makeDoc("<p>alpha</p><p>beta</p>");
    let firstLoadDeferred: Promise<Document | null> | null = null;
    let resolveFirstLoad: ((value: Document | null) => void) | null = null;
    let callCount = 0;
    configureSections({
      docs: [doc0],
      hrefs: ["OEBPS/ch1.xhtml"],
      toc: [{ label: "Chapter One", href: "OEBPS/ch1.xhtml" }],
      loadHandler: () => {
        callCount += 1;
        if (callCount === 1) {
          firstLoadDeferred = new Promise((resolve) => {
            resolveFirstLoad = resolve;
          });
          return firstLoadDeferred;
        }
        return undefined;
      },
    });
    const { repository, epubBook } = await makeEpubRepository();
    const { region, foliateView } = await renderReadingRoom(repository, epubBook.id);
    fireEvent.click(headerSearchButton(region));
    const dialog = await screen.findByRole("dialog", { name: "Search in book" });
    const input = within(dialog).getByRole("searchbox", { name: "Search in book" });

    fireEvent.change(input, { target: { value: "alpha" } });
    await waitFor(() => expect(foliateView.loadCalls).toEqual([0]), { timeout: 4000 });
    fireEvent.change(input, { target: { value: "beta" } });
    await waitFor(() => expect(within(dialog).getByText("1 match")).toBeInTheDocument(), {
      timeout: 4000,
    });
    expect(within(dialog).getByRole("button", { name: /beta/i })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /alpha/i })).not.toBeInTheDocument();
    expect(foliateView.loadCalls).toEqual([0, 0]);
    // Resolving the stale alpha load late must not overwrite beta results.
    resolveFirstLoad?.(doc0);
    await act(async () => {
      await Promise.resolve();
    });
    expect(within(dialog).getByRole("button", { name: /beta/i })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /alpha/i })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Clear search" }));
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
    expect(
      within(dialog).getByText("Search the whole book for words or phrases."),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("0/0")).toHaveAttribute("aria-hidden", "true");

    // Close resets query/results when reopened.
    fireEvent.change(input, { target: { value: "beta" } });
    await waitFor(() => expect(within(dialog).getByText("1 match")).toBeInTheDocument(), {
      timeout: 4000,
    });
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument(),
    );
    fireEvent.click(headerSearchButton(region));
    const reopened = await screen.findByRole("dialog", { name: "Search in book" });
    expect(within(reopened).getByRole("searchbox", { name: "Search in book" })).toHaveValue("");
    expect(
      within(reopened).getByText("Search the whole book for words or phrases."),
    ).toBeInTheDocument();
    expect(within(reopened).queryByRole("button", { name: /beta/i })).not.toBeInTheDocument();

    // Partial failure message is honest.
    configureSections({
      docs: [makeDoc("<p>alpha</p>"), makeDoc("<p>alpha</p>")],
      hrefs: ["OEBPS/ch1.xhtml", "OEBPS/ch2.xhtml"],
      toc: [
        { label: "Chapter One", href: "OEBPS/ch1.xhtml" },
        { label: "Chapter Two", href: "OEBPS/ch2.xhtml" },
      ],
      loadHandler: (index) =>
        index === 1 ? Promise.reject(new Error("corrupt section")) : undefined,
    });
    cleanup();
    const failed = await renderReadingRoom(repository, epubBook.id);
    fireEvent.click(headerSearchButton(failed.region));
    const failedDialog = await screen.findByRole("dialog", { name: "Search in book" });
    fireEvent.change(within(failedDialog).getByRole("searchbox", { name: "Search in book" }), {
      target: { value: "alpha" },
    });
    await waitFor(
      () =>
        expect(within(failedDialog).getByText("1 match")).toBeInTheDocument() &&
        expect(
          within(failedDialog).getByText("Couldn’t search 1 sections. Results may be incomplete."),
        ).toBeInTheDocument(),
      { timeout: 4000 },
    );
  });
});
