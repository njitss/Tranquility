// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Bookmark, Highlight } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Overlayer } from "../src/renderer/src/vendor/foliate-js/overlayer.js";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import {
  type PageIndex,
  type PaginationTarget,
  buildPageIndex,
} from "../src/renderer/src/views/reading-room/page-index.js";
import type {
  FoliatePageBookLike,
  FoliatePageLayout,
  FoliatePageMeasureOptions,
  FoliatePageMeasurer,
} from "../src/renderer/src/views/reading-room/page-measurer.js";
import {
  TEST_BOOKS,
  TEST_COLLECTIONS,
  createTestLibraryRepository,
} from "./helpers/library-fixtures.js";

vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));

class FakeFoliateView extends HTMLElement {
  box = { width: 800, height: 600 };
  book: FoliatePageBookLike & { toc?: []; metadata?: { language?: string } } = {
    toc: [],
    metadata: { language: "en" },
    sections: [{ linear: "yes" }, { linear: "yes" }],
    resolveHref: () => null,
    resolveCFI: () => null,
  };
  currentIndex = 0;
  screenPage = 1;
  screenTotal = 2;
  atStart = false;
  atEnd = false;
  lastLocation?: { range?: Range };
  renderer: unknown;
  selectionQuote = "";
  selectionCfi = "epubcfi(/6/2!/4/2,/1:0,/1:10)";
  addedAnnotations: Array<{ value: string; color?: string; id?: string }> = [];
  deletedAnnotations: Array<{ value: string }> = [];
  selectionRange: Range;
  docTarget: EventTarget;
  fakeDoc: Document;

  constructor() {
    super();
    const self = this;
    this.selectionRange = document.createRange();
    const docTarget = new EventTarget();
    this.docTarget = docTarget;
    this.fakeDoc = {
      documentElement: { lang: "en" },
      addEventListener: docTarget.addEventListener.bind(docTarget),
      removeEventListener: docTarget.removeEventListener.bind(docTarget),
      defaultView: { addEventListener: () => {}, removeEventListener: () => {} },
      getSelection: () =>
        this.selectionQuote
          ? ({
              toString: () => this.selectionQuote,
              rangeCount: 1,
              getRangeAt: () => this.selectionRange,
            } as unknown as Selection)
          : null,
    } as unknown as Document;
    this.renderer = {
      get atStart() {
        return self.atStart;
      },
      get atEnd() {
        return self.atEnd;
      },
      get page() {
        return self.screenPage;
      },
      get pages() {
        return self.screenTotal + 2;
      },
      get visibleScreen() {
        return self.screenPage;
      },
      get visibleScreenCount() {
        return self.screenTotal;
      },
      setStyles: () => {},
      setAttribute: () => {},
      getContents: () => [{ index: self.currentIndex }],
      scrollToAnchor: async () => {},
      render: () => {},
    };
  }

  getBoundingClientRect(): DOMRect {
    return {
      x: 224,
      y: 0,
      width: this.box.width,
      height: this.box.height,
      top: 0,
      left: 224,
      right: 224 + this.box.width,
      bottom: this.box.height,
      toJSON: () => ({}),
    } as DOMRect;
  }

  async open() {}
  async init() {
    this.dispatchEvent(
      new CustomEvent("load", { detail: { doc: this.fakeDoc, index: this.currentIndex } }),
    );
  }
  async prev() {}
  async next() {}
  async goTo() {}
  close() {}
  getCFI() {
    return this.selectionCfi;
  }
  async addAnnotation(annotation: { value: string; color?: string; id?: string }) {
    this.addedAnnotations.push(annotation);
  }
  async deleteAnnotation(annotation: { value: string }) {
    this.deletedAnnotations.push(annotation);
  }
}

if (!customElements.get("foliate-view")) {
  customElements.define("foliate-view", FakeFoliateView);
}

const resizeObservers: Array<{ callback: ResizeObserverCallback; targets: Set<Element> }> = [];
let originalResizeObserver: typeof ResizeObserver | undefined;

class FakeResizeObserver implements ResizeObserver {
  private entry: { callback: ResizeObserverCallback; targets: Set<Element> };
  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, targets: new Set() };
    resizeObservers.push(this.entry);
  }
  observe(target: Element) {
    this.entry.targets.add(target);
  }
  unobserve(target: Element) {
    this.entry.targets.delete(target);
  }
  disconnect() {
    this.entry.targets.clear();
  }
}

function triggerResize() {
  for (const observer of resizeObservers) {
    if (observer.targets.size > 0) {
      observer.callback([], {} as ResizeObserver);
    }
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface MeasureCall {
  layout: FoliatePageLayout;
  book: FoliatePageBookLike;
  targets: readonly PaginationTarget[];
  options: FoliatePageMeasureOptions;
  deferred: ReturnType<typeof deferred<PageIndex>>;
}

function createFakeMeasurer() {
  const calls: MeasureCall[] = [];
  const dispose = vi.fn();
  const measurer: FoliatePageMeasurer = {
    measure(layout, book, targets, options) {
      const pending = deferred<PageIndex>();
      calls.push({ layout, book, targets, options, deferred: pending });
      return pending.promise;
    },
    dispose,
  };
  return { measurer, calls, dispose };
}

async function waitForMeasureCall(calls: MeasureCall[], count: number) {
  await waitFor(() => expect(calls).toHaveLength(count), { timeout: 1500 });
  return calls[count - 1] as MeasureCall;
}

function fireRelocate(
  view: FakeFoliateView,
  screenPage: number,
  screenTotal: number,
  cfi = "epubcfi(/6/2!/4/2/1:0)",
) {
  view.screenPage = screenPage;
  view.screenTotal = screenTotal;
  fireEvent(
    view,
    new CustomEvent("relocate", {
      detail: {
        cfi,
        visibleScreen: screenPage,
        visibleScreenCount: screenTotal,
        fraction: (screenPage - 1) / screenTotal,
        tocItem: { label: "Chapter I", href: "ch1.xhtml" },
        location: { current: 0, total: 10 },
      },
    }),
  );
}

const HL_CH1_CFI = "epubcfi(/6/2!/4/2,/1:0,/1:5)";
const HL_CH2_CFI = "epubcfi(/6/4!/4/2,/1:0,/1:5)";
const BM_CH2_CFI = "epubcfi(/6/4!/4/2/1:0)";

async function makeLiveEpubRepository() {
  const seedBook = TEST_BOOKS.find((book) => book.id === "book-sample-1");
  if (!seedBook) {
    throw new Error("Expected sample book");
  }
  const epubBook = {
    ...seedBook,
    id: "book-live-annotations",
    title: "Live Annotations EPUB",
    epubSha256: "f".repeat(64),
  };
  const highlights: Highlight[] = [
    {
      id: "hl-live-ch1",
      type: "highlight",
      bookId: epubBook.id,
      color: "botanical-sage",
      anchor: {
        cfi: HL_CH1_CFI,
        chapterId: "sample-1-ch-01",
        pageNumber: 1,
        textOffset: 0,
        quote: "Early passage marker",
      },
      createdAt: "2026-12-09T19:10:00.000Z",
      updatedAt: "2026-12-09T19:10:00.000Z",
    },
    {
      id: "hl-live-ch2",
      type: "highlight",
      bookId: epubBook.id,
      color: "cerulean",
      anchor: {
        cfi: HL_CH2_CFI,
        chapterId: "sample-1-ch-02",
        pageNumber: 12,
        textOffset: 0,
        quote: "Desk passage marker",
      },
      createdAt: "2026-12-09T19:18:00.000Z",
      updatedAt: "2026-12-09T19:18:00.000Z",
    },
  ];
  const bookmarks: Bookmark[] = [
    {
      id: "bm-live-ch2",
      type: "bookmark",
      bookId: epubBook.id,
      anchor: {
        cfi: BM_CH2_CFI,
        chapterId: "sample-1-ch-02",
        pageNumber: 12,
      },
      label: "Quiet nook bookmark",
      createdAt: "2026-12-10T09:30:00.000Z",
    },
  ];
  const repository = createTestLibraryRepository({
    books: [epubBook],
    collections: [...TEST_COLLECTIONS],
    highlights,
    notes: [],
    bookmarks,
  });
  return { repository, epubBook, highlights, bookmarks };
}

function buildIndex(
  sections: FoliatePageBookLike["sections"],
  sectionCounts: number[],
  targets: Array<{ key: string; sectionIndex: number; screen: number }>,
) {
  return buildPageIndex({ sections: sections ?? [], sectionCounts, targets });
}

describe("Reading Room live annotation page numbers", () => {
  beforeEach(() => {
    resizeObservers.length = 0;
    originalResizeObserver = globalThis.ResizeObserver;
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      writable: true,
      value: FakeResizeObserver,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      writable: true,
      value: originalResizeObserver,
    });
  });

  it("measures Highlight and Bookmark CFIs, shows live labels, swaps atomically with the footer after recalculation, and never rewrites persisted anchors", async () => {
    const { repository, epubBook } = await makeLiveEpubRepository();
    const updateHighlightSpy = vi.spyOn(repository, "updateHighlight");
    const updateBookmarkSpy = vi.spyOn(repository, "updateBookmark");
    const { measurer, calls, dispose } = createFakeMeasurer();

    const { unmount } = render(
      <ReadingRoomView repository={repository} bookId={epubBook.id} pageMeasurer={measurer} />,
    );
    const foliateHost = await screen.findByTestId("foliate-host");
    const foliateView = await waitFor(() => {
      const el = foliateHost.querySelector("foliate-view");
      expect(el).not.toBeNull();
      return el as FakeFoliateView;
    });
    const counter = await screen.findByTestId("reader-page-counter");

    const firstCall = await waitForMeasureCall(calls, 1);
    expect(firstCall.targets).toEqual(
      expect.arrayContaining([
        { key: HL_CH1_CFI, kind: "annotation", cfi: HL_CH1_CFI },
        { key: HL_CH2_CFI, kind: "annotation", cfi: HL_CH2_CFI },
        { key: BM_CH2_CFI, kind: "annotation", cfi: BM_CH2_CFI },
      ]),
    );

    firstCall.deferred.resolve(
      buildIndex(
        foliateView.book.sections,
        [3, 4],
        [
          { key: HL_CH1_CFI, sectionIndex: 0, screen: 2 },
          { key: HL_CH2_CFI, sectionIndex: 1, screen: 1 },
          { key: BM_CH2_CFI, sectionIndex: 1, screen: 3 },
        ],
      ),
    );
    await waitFor(() => expect(counter).toHaveTextContent("1 of 7"));

    fireEvent.click(screen.getByRole("button", { name: /Annotations/i }));
    const dialog = await screen.findByRole("dialog", { name: "Annotations" });
    expect(within(dialog).getByRole("button", { name: /Early passage marker/i })).toHaveTextContent(
      "p. 2",
    );
    expect(within(dialog).getByRole("button", { name: /Desk passage marker/i })).toHaveTextContent(
      "p. 4",
    );
    expect(within(dialog).getByRole("button", { name: /Quiet nook bookmark/i })).toHaveTextContent(
      "p. 6",
    );

    const initialAnnotations = await repository.listAnnotations(epubBook.id);

    // Resize starts a new measurement while keeping the last exact pair until it resolves.
    foliateView.box = { width: 900, height: 600 };
    triggerResize();
    const secondCall = await waitForMeasureCall(calls, 2);
    expect(counter).toHaveTextContent("1 of 7");
    expect(counter).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("button", { name: /Early passage marker/i })).toHaveTextContent(
      "p. 2",
    );

    // A newer resize supersedes the second measurement; resolving it late must not update labels.
    foliateView.box = { width: 1000, height: 600 };
    triggerResize();
    await act(async () => {
      secondCall.deferred.resolve(
        buildIndex(
          foliateView.book.sections,
          [9, 9],
          [
            { key: HL_CH1_CFI, sectionIndex: 0, screen: 8 },
            { key: HL_CH2_CFI, sectionIndex: 1, screen: 2 },
            { key: BM_CH2_CFI, sectionIndex: 1, screen: 7 },
          ],
        ),
      );
      await Promise.resolve();
    });
    const thirdCall = await waitForMeasureCall(calls, 3);
    expect(counter).toHaveTextContent("1 of 7");
    expect(counter).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("button", { name: /Early passage marker/i })).toHaveTextContent(
      "p. 2",
    );

    // The newest measurement swaps both the footer counter and every annotation label together.
    thirdCall.deferred.resolve(
      buildIndex(
        foliateView.book.sections,
        [5, 4],
        [
          { key: HL_CH1_CFI, sectionIndex: 0, screen: 4 },
          { key: HL_CH2_CFI, sectionIndex: 1, screen: 3 },
          { key: BM_CH2_CFI, sectionIndex: 1, screen: 4 },
        ],
      ),
    );
    await waitFor(() => expect(counter).toHaveTextContent("1 of 9"));
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: /Early passage marker/i }),
      ).toHaveTextContent("p. 4"),
    );
    expect(within(dialog).getByRole("button", { name: /Desk passage marker/i })).toHaveTextContent(
      "p. 8",
    );
    expect(within(dialog).getByRole("button", { name: /Quiet nook bookmark/i })).toHaveTextContent(
      "p. 9",
    );
    expect(counter).toHaveAttribute("aria-busy", "false");

    // Persisted anchors stay at their creation-time snapshots.
    expect(updateHighlightSpy).not.toHaveBeenCalled();
    expect(updateBookmarkSpy).not.toHaveBeenCalled();
    const persistedAnnotations = await repository.listAnnotations(epubBook.id);
    expect(persistedAnnotations).toEqual(initialAnnotations);

    // Selecting an existing Highlight in the reader opens the action popup without a metadata strip.
    fireEvent(foliateView, new CustomEvent("show-annotation", { detail: { value: HL_CH2_CFI } }));
    const selectionDialog = await screen.findByRole("dialog", { name: /Text selection/i });
    expect(
      within(selectionDialog).queryByText(/II\. Quiet Corners · p\. 8/i),
    ).not.toBeInTheDocument();

    // Clicking the book content inside the foliate document dismisses the action popup.
    await act(async () => {
      foliateView.docTarget.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /Text selection/i })).not.toBeInTheDocument(),
    );

    unmount();
    expect(dispose).toHaveBeenCalled();
  });

  it("omits the metadata strip for unresolved foliate annotation targets while preserving overview accessible naming", async () => {
    const { repository, epubBook } = await makeLiveEpubRepository();
    const { measurer, calls } = createFakeMeasurer();

    render(
      <ReadingRoomView repository={repository} bookId={epubBook.id} pageMeasurer={measurer} />,
    );
    const foliateHost = await screen.findByTestId("foliate-host");
    const foliateView = await waitFor(() => {
      const el = foliateHost.querySelector("foliate-view");
      expect(el).not.toBeNull();
      return el as FakeFoliateView;
    });
    const counter = await screen.findByTestId("reader-page-counter");

    const firstCall = await waitForMeasureCall(calls, 1);
    firstCall.deferred.resolve(
      buildIndex(
        foliateView.book.sections,
        [3, 4],
        [{ key: HL_CH1_CFI, sectionIndex: 0, screen: 1 }],
      ),
    );
    await waitFor(() => expect(counter).toHaveTextContent("1 of 7"));

    fireEvent.click(screen.getByRole("button", { name: /Annotations/i }));
    const dialog = await screen.findByRole("dialog", { name: "Annotations" });
    expect(within(dialog).getByRole("button", { name: /Early passage marker/i })).toHaveTextContent(
      "p. 1",
    );
    const unresolvedHighlight = within(dialog).getByRole("button", {
      name: /Desk passage marker/i,
    });
    const unresolvedBookmark = within(dialog).getByRole("button", {
      name: /Quiet nook bookmark/i,
    });
    expect(unresolvedHighlight).toHaveTextContent("p. …");
    expect(unresolvedHighlight).toHaveAccessibleName(/Page unavailable/i);
    expect(unresolvedBookmark).toHaveTextContent("p. …");
    expect(unresolvedBookmark).toHaveAccessibleName(/Page unavailable/i);
    expect(within(dialog).queryByText(/p\. 12 ·/)).not.toBeInTheDocument();

    fireEvent(foliateView, new CustomEvent("show-annotation", { detail: { value: HL_CH2_CFI } }));
    const selectionDialog = await screen.findByRole("dialog", { name: /Text selection/i });
    expect(
      within(selectionDialog).queryByText(/II\. Quiet Corners · p\. …/i),
    ).not.toBeInTheDocument();
    expect(within(selectionDialog).queryByText("Page unavailable")).not.toBeInTheDocument();
  });

  it("omits the metadata strip for non-linear foliate annotation targets", async () => {
    const { repository, epubBook } = await makeLiveEpubRepository();
    const { measurer, calls } = createFakeMeasurer();

    render(
      <ReadingRoomView repository={repository} bookId={epubBook.id} pageMeasurer={measurer} />,
    );
    const foliateHost = await screen.findByTestId("foliate-host");
    const foliateView = await waitFor(() => {
      const el = foliateHost.querySelector("foliate-view");
      expect(el).not.toBeNull();
      return el as FakeFoliateView;
    });
    const counter = await screen.findByTestId("reader-page-counter");
    foliateView.book.sections = [{ linear: "yes" }, { linear: "no" }];

    const firstCall = await waitForMeasureCall(calls, 1);
    firstCall.deferred.resolve(
      buildIndex(
        foliateView.book.sections,
        [3, 2],
        [
          { key: HL_CH1_CFI, sectionIndex: 0, screen: 1 },
          { key: HL_CH2_CFI, sectionIndex: 1, screen: 1 },
          { key: BM_CH2_CFI, sectionIndex: 1, screen: 1 },
        ],
      ),
    );
    await waitFor(() => expect(counter).toHaveTextContent("1 of 3"));

    fireEvent.click(screen.getByRole("button", { name: /Annotations/i }));
    const dialog = await screen.findByRole("dialog", { name: "Annotations" });
    expect(within(dialog).getByRole("button", { name: /Early passage marker/i })).toHaveTextContent(
      "p. 1",
    );
    const nonLinearHighlight = within(dialog).getByRole("button", {
      name: /Desk passage marker/i,
    });
    const nonLinearBookmark = within(dialog).getByRole("button", {
      name: /Quiet nook bookmark/i,
    });
    expect(nonLinearHighlight).toHaveTextContent("p. …");
    expect(nonLinearHighlight).toHaveAccessibleName(/Page unavailable/i);
    expect(nonLinearBookmark).toHaveTextContent("p. …");
    expect(nonLinearBookmark).toHaveAccessibleName(/Page unavailable/i);
    expect(within(dialog).queryByText(/p\. 12 ·/)).not.toBeInTheDocument();
  });

  it("snapshots the live current page when creating a Bookmark and leaves stored anchor snapshots untouched", async () => {
    const { repository, epubBook } = await makeLiveEpubRepository();
    const createBookmarkSpy = vi.spyOn(repository, "createBookmark");
    const { measurer, calls } = createFakeMeasurer();

    render(
      <ReadingRoomView repository={repository} bookId={epubBook.id} pageMeasurer={measurer} />,
    );
    const foliateHost = await screen.findByTestId("foliate-host");
    const foliateView = await waitFor(() => {
      const el = foliateHost.querySelector("foliate-view");
      expect(el).not.toBeNull();
      return el as FakeFoliateView;
    });
    const counter = await screen.findByTestId("reader-page-counter");

    const firstCall = await waitForMeasureCall(calls, 1);
    firstCall.deferred.resolve(
      buildIndex(
        foliateView.book.sections,
        [3, 4],
        [
          { key: HL_CH1_CFI, sectionIndex: 0, screen: 2 },
          { key: HL_CH2_CFI, sectionIndex: 1, screen: 1 },
          { key: BM_CH2_CFI, sectionIndex: 1, screen: 3 },
        ],
      ),
    );
    await waitFor(() => expect(counter).toHaveTextContent("1 of 7"));

    fireRelocate(foliateView, 2, 3);
    await waitFor(() => expect(counter).toHaveTextContent("2 of 7"));

    const bookmarkButton = screen.getByRole("button", { name: /Bookmark/i });
    fireEvent.click(bookmarkButton);

    expect(createBookmarkSpy).toHaveBeenCalledWith({
      bookId: epubBook.id,
      anchor: {
        cfi: "epubcfi(/6/2!/4/2/1:0)",
        chapterId: "ch-1",
        pageNumber: 2,
      },
      label: "Chapter I · p. 2",
    });

    fireEvent.click(screen.getByRole("button", { name: /Annotations/i }));
    const dialog = await screen.findByRole("dialog", { name: "Annotations" });
    const bookmarkItem = within(dialog).getByRole("button", { name: /Chapter I · p\. 2/ });
    expect(bookmarkItem).toHaveTextContent("p. 2 ·");
    expect(bookmarkItem).not.toHaveTextContent("p. …");
    expect(within(dialog).queryByText("Page unavailable")).not.toBeInTheDocument();
  });

  it("snapshots the live current page when creating a Highlight from a foliate Passage selection", async () => {
    const { repository, epubBook } = await makeLiveEpubRepository();
    const createHighlightSpy = vi.spyOn(repository, "createHighlight");
    const { measurer, calls } = createFakeMeasurer();

    render(
      <ReadingRoomView repository={repository} bookId={epubBook.id} pageMeasurer={measurer} />,
    );
    const foliateHost = await screen.findByTestId("foliate-host");
    const foliateView = await waitFor(() => {
      const el = foliateHost.querySelector("foliate-view");
      expect(el).not.toBeNull();
      return el as FakeFoliateView;
    });
    const counter = await screen.findByTestId("reader-page-counter");

    const firstCall = await waitForMeasureCall(calls, 1);
    firstCall.deferred.resolve(
      buildIndex(
        foliateView.book.sections,
        [3, 4],
        [
          { key: HL_CH1_CFI, sectionIndex: 0, screen: 2 },
          { key: HL_CH2_CFI, sectionIndex: 1, screen: 1 },
          { key: BM_CH2_CFI, sectionIndex: 1, screen: 3 },
        ],
      ),
    );
    await waitFor(() => expect(counter).toHaveTextContent("1 of 7"));

    fireRelocate(foliateView, 2, 3);
    await waitFor(() => expect(counter).toHaveTextContent("2 of 7"));

    foliateView.selectionQuote = "Selected live passage";
    foliateView.selectionCfi = "epubcfi(/6/2!/4/2,/1:0,/1:21)";
    await act(async () => {
      foliateView.docTarget.dispatchEvent(new Event("mouseup"));
      await Promise.resolve();
    });

    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    expect(within(popover).queryByText(/Chapter I · p\. 2/i)).not.toBeInTheDocument();
    fireEvent.mouseEnter(within(popover).getByRole("button", { name: /^Annotate with/i }));
    const colorPalette = await screen.findByRole("group", { name: "Highlight colors" });
    fireEvent.click(within(colorPalette).getByRole("button", { name: /Seafoam Teal/i }));
    await waitFor(() =>
      expect(createHighlightSpy).toHaveBeenCalledWith({
        bookId: epubBook.id,
        color: "seafoam-teal",
        anchor: {
          cfi: "epubcfi(/6/2!/4/2,/1:0,/1:21)",
          chapterId: "ch-1",
          pageNumber: 2,
          textOffset: 0,
          quote: "Selected live passage",
        },
      }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /Text selection/i })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Annotations/i }));
    const overview = await screen.findByRole("dialog", { name: "Annotations" });
    const highlightItem = within(overview).getByRole("button", { name: /Selected live passage/i });
    expect(highlightItem).toHaveTextContent("p. 2 ·");
    expect(highlightItem).not.toHaveTextContent("p. …");
  });

  it("keeps the action popover metadata-free when creating a Note before follow-up measurement resolves", async () => {
    const { repository, epubBook } = await makeLiveEpubRepository();
    const createHighlightSpy = vi.spyOn(repository, "createHighlight");
    const createNoteSpy = vi.spyOn(repository, "createNote");
    const { measurer, calls } = createFakeMeasurer();

    render(
      <ReadingRoomView repository={repository} bookId={epubBook.id} pageMeasurer={measurer} />,
    );
    const foliateHost = await screen.findByTestId("foliate-host");
    const foliateView = await waitFor(() => {
      const el = foliateHost.querySelector("foliate-view");
      expect(el).not.toBeNull();
      return el as FakeFoliateView;
    });
    const counter = await screen.findByTestId("reader-page-counter");

    const firstCall = await waitForMeasureCall(calls, 1);
    firstCall.deferred.resolve(
      buildIndex(
        foliateView.book.sections,
        [3, 4],
        [
          { key: HL_CH1_CFI, sectionIndex: 0, screen: 2 },
          { key: HL_CH2_CFI, sectionIndex: 1, screen: 1 },
          { key: BM_CH2_CFI, sectionIndex: 1, screen: 3 },
        ],
      ),
    );
    await waitFor(() => expect(counter).toHaveTextContent("1 of 7"));

    fireRelocate(foliateView, 2, 3);
    await waitFor(() => expect(counter).toHaveTextContent("2 of 7"));

    foliateView.selectionQuote = "Passage to annotate";
    foliateView.selectionCfi = "epubcfi(/6/2!/4/2,/1:0,/1:18)";
    await act(async () => {
      foliateView.docTarget.dispatchEvent(new Event("mouseup"));
      await Promise.resolve();
    });

    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    fireEvent.click(within(popover).getByRole("button", { name: /^Note$/i }));
    fireEvent.change(within(popover).getByRole("textbox", { name: /Note/i }), {
      target: { value: "Fresh margin note" },
    });
    fireEvent.click(within(popover).getByRole("button", { name: /Save note/i }));

    await waitFor(() => expect(createNoteSpy).toHaveBeenCalledTimes(1));
    expect(createHighlightSpy).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(within(popover).getByRole("button", { name: /^Annotate with/i })).toHaveAttribute(
        "aria-label",
        "Annotate with Botanical Sage highlight",
      ),
    );
    expect(within(popover).queryByText(/Chapter I · p\. 2/i)).not.toBeInTheDocument();
  });

  it("redraws Foliate annotations on same-ID palette recolor without re-pagination", async () => {
    const { repository, epubBook } = await makeLiveEpubRepository();
    const { measurer, calls } = createFakeMeasurer();
    const original = window.tranquility;
    let libraryListener: ((event: { kind: string; bookId?: string }) => void) | null = null;
    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue({
          general: { lastHighlightColor: "botanical-sage" },
          tts: { speed: 1 },
        }),
        updateSettings: vi.fn().mockResolvedValue(undefined),
        onSettingsChanged: vi.fn(() => () => {}),
        onLibraryChanged: vi.fn((listener: (event: { kind: string; bookId?: string }) => void) => {
          libraryListener = listener;
          return () => {};
        }),
      },
    });
    try {
      render(
        <ReadingRoomView repository={repository} bookId={epubBook.id} pageMeasurer={measurer} />,
      );
      const foliateHost = await screen.findByTestId("foliate-host");
      const foliateView = await waitFor(() => {
        const el = foliateHost.querySelector("foliate-view");
        expect(el).not.toBeNull();
        return el as FakeFoliateView;
      });
      const counter = await screen.findByTestId("reader-page-counter");
      const firstCall = await waitForMeasureCall(calls, 1);
      firstCall.deferred.resolve(
        buildIndex(
          foliateView.book.sections,
          [3, 4],
          [
            { key: HL_CH1_CFI, sectionIndex: 0, screen: 2 },
            { key: HL_CH2_CFI, sectionIndex: 1, screen: 1 },
            { key: BM_CH2_CFI, sectionIndex: 1, screen: 3 },
          ],
        ),
      );
      await waitFor(() => expect(counter).toHaveTextContent("1 of 7"));
      await waitFor(() => {
        expect(foliateView.addedAnnotations).toEqual(
          expect.arrayContaining([
            { value: HL_CH1_CFI, color: "botanical-sage", id: "hl-live-ch1" },
            { value: HL_CH2_CFI, color: "cerulean", id: "hl-live-ch2" },
          ]),
        );
      });
      foliateView.addedAnnotations.length = 0;

      await repository.updateHighlightPaletteEntry("botanical-sage", {
        name: "Renamed Sage",
        color: "#112233",
      });
      await act(async () => {
        libraryListener?.({ kind: "palette" });
      });
      await waitFor(() => {
        expect(foliateView.addedAnnotations).toContainEqual({
          value: HL_CH1_CFI,
          color: "botanical-sage",
          id: "hl-live-ch1",
        });
      });
      expect(
        foliateView.addedAnnotations.some((annotation) => annotation.color === "cerulean"),
      ).toBe(false);
      expect(calls).toHaveLength(1);

      let drawnOptions: Record<string, unknown> | undefined;
      foliateView.dispatchEvent(
        new CustomEvent("draw-annotation", {
          detail: {
            annotation: { color: "botanical-sage" },
            draw: (_fn: unknown, options?: Record<string, unknown>) => {
              drawnOptions = options;
              return document.createElementNS("http://www.w3.org/2000/svg", "g");
            },
          },
        }),
      );
      expect(drawnOptions).toEqual({
        color: "#112233",
        radius: 4,
        paddingX: 4,
        paddingY: 3,
        fillLineGaps: true,
      });
      expect(foliateView.style.getPropertyValue("--overlayer-highlight-opacity")).toBe("0.38");
    } finally {
      Object.defineProperty(window, "tranquility", { configurable: true, value: original });
    }
  });

  it("draws saved Highlights with shared rounded, padded, gap-filled shape options and keeps palette color and overlayer opacity", async () => {
    const { repository, epubBook } = await makeLiveEpubRepository();
    const { measurer } = createFakeMeasurer();

    const { unmount } = render(
      <ReadingRoomView repository={repository} bookId={epubBook.id} pageMeasurer={measurer} />,
    );
    const foliateHost = await screen.findByTestId("foliate-host");
    const foliateView = await waitFor(() => {
      const el = foliateHost.querySelector("foliate-view");
      expect(el).not.toBeNull();
      return el as FakeFoliateView;
    });
    await waitFor(() => {
      expect(foliateView.addedAnnotations).toEqual(
        expect.arrayContaining([
          { value: HL_CH1_CFI, color: "botanical-sage", id: "hl-live-ch1" },
          { value: HL_CH2_CFI, color: "cerulean", id: "hl-live-ch2" },
        ]),
      );
    });

    expect(foliateView.style.getPropertyValue("--overlayer-highlight-opacity")).toBe("0.38");

    let drawnFn: unknown;
    let drawnOptions: Record<string, unknown> | undefined;
    foliateView.dispatchEvent(
      new CustomEvent("draw-annotation", {
        detail: {
          annotation: { color: "botanical-sage" },
          draw: (fn: unknown, options?: Record<string, unknown>) => {
            drawnFn = fn;
            drawnOptions = options;
            return document.createElementNS("http://www.w3.org/2000/svg", "g");
          },
        },
      }),
    );

    expect(drawnFn).toBe(Overlayer.highlight);
    expect(drawnOptions).toEqual({
      color: "#597D58",
      radius: 4,
      paddingX: 4,
      paddingY: 3,
      fillLineGaps: true,
    });

    unmount();
  });

  it("keeps saved Highlight shape options through overlayer redraw and overlay recreation after pagination", async () => {
    const { repository, epubBook } = await makeLiveEpubRepository();
    const { measurer } = createFakeMeasurer();

    const { unmount } = render(
      <ReadingRoomView repository={repository} bookId={epubBook.id} pageMeasurer={measurer} />,
    );
    const foliateHost = await screen.findByTestId("foliate-host");
    const foliateView = await waitFor(() => {
      const el = foliateHost.querySelector("foliate-view");
      expect(el).not.toBeNull();
      return el as FakeFoliateView;
    });
    await waitFor(() => expect(foliateView.addedAnnotations).toHaveLength(2));

    const multiLineRange = {
      getClientRects: () =>
        [
          { left: 10, top: 10, width: 80, height: 18, right: 90, bottom: 28 },
          { left: 10, top: 42, width: 60, height: 18, right: 70, bottom: 60 },
        ] as unknown as DOMRectList,
    } as unknown as Range;
    const drawSavedHighlight = (overlayer: Overlayer) => {
      let options: Record<string, unknown> | undefined;
      foliateView.dispatchEvent(
        new CustomEvent("draw-annotation", {
          detail: {
            annotation: { color: "botanical-sage" },
            draw: (fn: (rects: DOMRect[], opts?: Record<string, unknown>) => SVGElement, opts) => {
              options = opts;
              overlayer.add(HL_CH1_CFI, multiLineRange, fn, opts);
              return overlayer.element;
            },
          },
        }),
      );
      return options;
    };
    const readRects = (overlayer: Overlayer) =>
      Array.from(overlayer.element.querySelectorAll("rect")).map((rect) => ({
        x: Number(rect.getAttribute("x")),
        y: Number(rect.getAttribute("y")),
        width: Number(rect.getAttribute("width")),
        height: Number(rect.getAttribute("height")),
        rx: Number(rect.getAttribute("rx")),
      }));
    const expectedOptions = {
      color: "#597D58",
      radius: 4,
      paddingX: 4,
      paddingY: 3,
      fillLineGaps: true,
    };
    const expectedRects = [
      { x: 6, y: 7, width: 88, height: 30, rx: 4 },
      { x: 6, y: 33, width: 68, height: 30, rx: 4 },
    ];

    const initialOverlayer = new Overlayer();
    expect(drawSavedHighlight(initialOverlayer)).toEqual(expectedOptions);
    expect(readRects(initialOverlayer)).toEqual(expectedRects);
    expect(initialOverlayer.element.children[0]?.getAttribute("fill")).toBe("#597D58");

    initialOverlayer.redraw();
    expect(readRects(initialOverlayer)).toEqual(expectedRects);

    // Pagination recreates the overlayer and re-adds saved Highlight annotations.
    foliateView.addedAnnotations.length = 0;
    fireEvent(foliateView, new CustomEvent("create-overlay", { detail: { index: 0 } }));
    await waitFor(() => {
      expect(foliateView.addedAnnotations).toEqual(
        expect.arrayContaining([
          { value: HL_CH1_CFI, color: "botanical-sage", id: "hl-live-ch1" },
          { value: HL_CH2_CFI, color: "cerulean", id: "hl-live-ch2" },
        ]),
      );
    });
    const recreatedOverlayer = new Overlayer();
    expect(drawSavedHighlight(recreatedOverlayer)).toEqual(expectedOptions);
    expect(readRects(recreatedOverlayer)).toEqual(expectedRects);

    unmount();
  });

  it("deletes the Foliate annotation for a removed saved Highlight while keeping remaining Highlight drawing options", async () => {
    const { repository, epubBook } = await makeLiveEpubRepository();
    const { measurer } = createFakeMeasurer();

    const { unmount } = render(
      <ReadingRoomView repository={repository} bookId={epubBook.id} pageMeasurer={measurer} />,
    );
    const foliateHost = await screen.findByTestId("foliate-host");
    const foliateView = await waitFor(() => {
      const el = foliateHost.querySelector("foliate-view");
      expect(el).not.toBeNull();
      return el as FakeFoliateView;
    });
    await waitFor(() => expect(foliateView.addedAnnotations).toHaveLength(2));

    fireEvent(foliateView, new CustomEvent("show-annotation", { detail: { value: HL_CH1_CFI } }));
    const popover = await screen.findByRole("dialog", { name: /Text selection/i });
    fireEvent.click(within(popover).getByRole("button", { name: /Remove highlight/i }));

    await waitFor(() => {
      expect(foliateView.deletedAnnotations).toEqual([{ value: HL_CH1_CFI }]);
    });
    expect(
      (await repository.listAnnotations(epubBook.id)).some(
        (annotation) => annotation.id === "hl-live-ch1",
      ),
    ).toBe(false);

    let remainingOptions: Record<string, unknown> | undefined;
    foliateView.dispatchEvent(
      new CustomEvent("draw-annotation", {
        detail: {
          annotation: { color: "cerulean" },
          draw: (_fn: unknown, options?: Record<string, unknown>) => {
            remainingOptions = options;
            return document.createElementNS("http://www.w3.org/2000/svg", "g");
          },
        },
      }),
    );
    expect(remainingOptions).toEqual({
      color: "#4A86C4",
      radius: 4,
      paddingX: 4,
      paddingY: 3,
      fillLineGaps: true,
    });

    unmount();
  });
});
