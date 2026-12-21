// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Highlight } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TRANSIENT_READ_ALOUD_KEY,
  TRANSIENT_SEARCH_MATCH_KEY,
} from "../src/renderer/src/views/reading-room/FoliateReaderCanvas.js";

import { controllerMocks } from "./helpers/read-aloud-controller-mock.js";
import {
  configureSections,
  findCfiForText,
  headerSearchButton,
  makeDoc,
  makeEpubRepository,
  rangeFromOffsets,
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

describe("Reading Room in-book search match navigation", () => {
  beforeEach(resetReadingRoomSearchTestEnvironment);

  afterEach(restoreReadingRoomSearchTestEnvironment);

  it("jumps by CFI with latest-wins navigation, notifies Read-Aloud manual navigation, applies/reapplies/clears the dedicated transient key, and never mutates stored Highlights or extra pagination", async () => {
    const doc0 = makeDoc("<p>alpha quiet room</p>");
    const doc1 = makeDoc("<p>alpha beta quiet room</p>");
    const section0AlphaCfi = findCfiForText(doc0, 0, "alpha");
    configureSections({
      docs: [doc0, doc1],
      hrefs: ["OEBPS/ch1.xhtml", "OEBPS/ch2.xhtml"],
      toc: [
        { label: "Chapter One", href: "OEBPS/ch1.xhtml" },
        { label: "Chapter Two", href: "OEBPS/ch2.xhtml" },
      ],
    });
    const highlight: Highlight = {
      id: "hl-stored",
      type: "highlight",
      bookId: "book-search-epub",
      color: "cerulean",
      anchor: {
        cfi: section0AlphaCfi,
        chapterId: "sample-1-ch-01",
        pageNumber: 1,
        textOffset: 0,
        quote: "alpha",
      },
      createdAt: "2026-12-10T10:00:00.000Z",
      updatedAt: "2026-12-10T10:00:00.000Z",
    };
    const { repository, epubBook } = await makeEpubRepository([highlight]);
    const updateHighlightSpy = vi.spyOn(repository, "updateHighlight");
    const createHighlightSpy = vi.spyOn(repository, "createHighlight");
    const deleteHighlightSpy = vi.spyOn(repository, "deleteHighlight");
    const createBookmarkSpy = vi.spyOn(repository, "createBookmark");
    const createNoteSpy = vi.spyOn(repository, "createNote");
    const initialAnnotations = await repository.listAnnotations(epubBook.id);

    const { region, foliateView, measurer } = await renderReadingRoom(repository, epubBook.id);
    await waitFor(() => expect(measurer.calls.length).toBeGreaterThan(0));
    const measureCallsBefore = measurer.calls.length;
    const renderCallsBefore = foliateView.renderCalls;
    const controller = controllerMocks.instances.at(-1);
    if (!controller) {
      throw new Error("Expected Read-Aloud controller");
    }

    // Seed a Read-Aloud overlay entry to prove the search key is independent.
    foliateView.overlayerAt(0).entries.set(TRANSIENT_READ_ALOUD_KEY, {
      range: rangeFromOffsets(doc0, 0, 5),
      options: {},
    });

    fireEvent.click(headerSearchButton(region));
    const dialog = await screen.findByRole("dialog", { name: "Search in book" });
    const input = within(dialog).getByRole("searchbox", { name: "Search in book" });
    fireEvent.change(input, { target: { value: "alpha" } });
    await waitFor(() => expect(within(dialog).getByText("2 matches")).toBeInTheDocument(), {
      timeout: 4000,
    });
    const rows = within(dialog).getAllByRole("button", { name: /alpha/i });
    expect(rows).toHaveLength(2);

    // First jump applies the dedicated transient key without touching Read-Aloud or stored Highlights.
    fireEvent.click(rows[0] as HTMLElement);
    await waitFor(() =>
      expect(foliateView.overlayerAt(0).entries.has(TRANSIENT_SEARCH_MATCH_KEY)).toBe(true),
    );
    expect(foliateView.goToCalls).toEqual([section0AlphaCfi]);
    expect(controller.notifyManualNavigation).toHaveBeenCalled();
    expect(rows[0]).toHaveAttribute("aria-current", "true");
    expect(within(dialog).getByText("1/2")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Search in book" })).toBeInTheDocument();
    expect(foliateView.overlayerAt(0).entries.has(TRANSIENT_READ_ALOUD_KEY)).toBe(true);
    expect(foliateView.overlayerAt(0).removedKeys).not.toContain(TRANSIENT_READ_ALOUD_KEY);
    const firstRange = foliateView.overlayerAt(0).entries.get(TRANSIENT_SEARCH_MATCH_KEY)?.range;
    expect(firstRange?.toString()).toBe("alpha");
    expect(within(dialog).getByText("p. 2")).toBeInTheDocument();

    // Remount/create-overlay re-resolves a fresh live Range from the CFI.
    const anchorsBefore = foliateView.anchorCalls;
    const addCallsBefore = foliateView.overlayerAt(0).addCalls.length;
    fireEvent(foliateView, new CustomEvent("create-overlay", { detail: { index: 0 } }));
    await waitFor(() => expect(foliateView.anchorCalls).toBeGreaterThan(anchorsBefore));
    expect(foliateView.overlayerAt(0).addCalls.length).toBeGreaterThan(addCallsBefore);
    const reappliedRange = foliateView
      .overlayerAt(0)
      .entries.get(TRANSIENT_SEARCH_MATCH_KEY)?.range;
    expect(reappliedRange?.toString()).toBe("alpha");
    expect(reappliedRange).not.toBe(firstRange);

    // Second click navigates to the second result while keeping Search open.
    fireEvent.click(rows[1] as HTMLElement);
    await waitFor(() =>
      expect(foliateView.overlayerAt(1).entries.has(TRANSIENT_SEARCH_MATCH_KEY)).toBe(true),
    );
    expect(rows[1]).toHaveAttribute("aria-current", "true");
    expect(rows[0]).not.toHaveAttribute("aria-current");
    expect(within(dialog).getByText("2/2")).toBeInTheDocument();

    // Latest-wins navigation: an older pending goTo must not apply its overlay over the newer one.
    const goToOriginal = foliateView.goTo.bind(foliateView);
    const pendingGoTos: Array<() => void> = [];
    foliateView.goToImpl = (target) =>
      new Promise((resolve, reject) => {
        pendingGoTos.push(() => {
          goToOriginal(target).then(resolve, reject);
        });
      });
    fireEvent.click(rows[0] as HTMLElement);
    fireEvent.click(rows[1] as HTMLElement);
    expect(pendingGoTos).toHaveLength(2);
    pendingGoTos[1]?.();
    await waitFor(() =>
      expect(foliateView.overlayerAt(1).entries.has(TRANSIENT_SEARCH_MATCH_KEY)).toBe(true),
    );
    const latestRange = foliateView.overlayerAt(1).entries.get(TRANSIENT_SEARCH_MATCH_KEY)?.range;
    pendingGoTos[0]?.();
    await act(async () => {
      await Promise.resolve();
    });
    expect(foliateView.overlayerAt(1).entries.get(TRANSIENT_SEARCH_MATCH_KEY)?.range).toBe(
      latestRange,
    );
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();

    // Return to the second match's section for the remaining clear/jump-failure checks.
    foliateView.goToImpl = null;
    fireEvent.click(within(dialog).getAllByRole("button", { name: /alpha/i })[1] as HTMLElement);
    await waitFor(() => expect(foliateView.currentIndex).toBe(1));

    // Jump failure shows quiet inline copy without crashing.
    foliateView.goToImpl = async () => {
      throw new Error("cannot jump");
    };
    fireEvent.click(within(dialog).getAllByRole("button", { name: /alpha/i })[0] as HTMLElement);
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Couldn’t jump to this match."),
    );

    // Clear / new query / close clear the transient search highlight.
    fireEvent.change(input, { target: { value: "quiet" } });
    await waitFor(() =>
      expect(foliateView.overlayerAt(1).entries.has(TRANSIENT_SEARCH_MATCH_KEY)).toBe(false),
    );
    await waitFor(() => expect(within(dialog).getByText("2 matches")).toBeInTheDocument(), {
      timeout: 4000,
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear search" }));
    expect(
      within(dialog).getByText("Search the whole book for words or phrases."),
    ).toBeInTheDocument();
    expect(foliateView.overlayerAt(1).entries.has(TRANSIENT_SEARCH_MATCH_KEY)).toBe(false);

    // Search never creates/mutates stored Highlights, triggers extra pagination, or adds Companion chrome.
    expect(updateHighlightSpy).not.toHaveBeenCalled();
    expect(createHighlightSpy).not.toHaveBeenCalled();
    expect(deleteHighlightSpy).not.toHaveBeenCalled();
    expect(createBookmarkSpy).not.toHaveBeenCalled();
    expect(createNoteSpy).not.toHaveBeenCalled();
    expect(await repository.listAnnotations(epubBook.id)).toEqual(initialAnnotations);
    expect(measurer.calls).toHaveLength(measureCallsBefore);
    expect(foliateView.renderCalls).toBe(renderCallsBefore);
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(within(region).queryByText(/Companion/i)).not.toBeInTheDocument();
    expect(within(region).queryByText(/Dictionary/i)).not.toBeInTheDocument();
  });
});
