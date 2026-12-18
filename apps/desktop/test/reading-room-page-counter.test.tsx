// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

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

  constructor() {
    super();
    const self = this;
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
      x: 0,
      y: 0,
      width: this.box.width,
      height: this.box.height,
      top: 0,
      left: 0,
      right: this.box.width,
      bottom: this.box.height,
      toJSON: () => ({}),
    } as DOMRect;
  }

  async open() {}
  async init() {}
  async prev() {}
  async next() {}
  async goTo() {}
  close() {}
  getCFI() {
    return "epubcfi(/6/2!/4/2/1:0)";
  }
  async addAnnotation() {}
  async deleteAnnotation() {}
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

async function makeEpubRepository() {
  const repository = createTestLibraryRepository();
  const books = await repository.listBooks();
  const seedBook = books[0];
  if (!seedBook) {
    throw new Error("Expected seed book");
  }
  const epubBook = {
    ...seedBook,
    id: "book-imported-counter",
    title: "Counter EPUB",
    epubSha256: "e".repeat(64),
  };
  const origGetBook = repository.getBook.bind(repository);
  repository.getBook = async (id: string) => (id === epubBook.id ? epubBook : origGetBook(id));
  return { repository, epubBook };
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

describe("Reading Room viewport-adaptive footer page counter", () => {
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
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      writable: true,
      value: originalResizeObserver,
    });
  });

  it("shows one whole-book X of Y counter that swaps atomically on formatting/resize recalculation and ignores stale results", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const updateProgressSpy = vi.spyOn(repository, "updateReadingProgress");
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
    expect(screen.getByRole("status")).toBe(counter);
    expect(counter).toHaveTextContent("… of …");
    expect(counter).toHaveAttribute("aria-busy", "true");
    expect(counter).toHaveClass("opacity-60");

    const firstCall = await waitForMeasureCall(calls, 1);
    expect(firstCall.layout.box).toEqual({ width: 800, height: 600 });
    expect(firstCall.targets).toEqual([]);

    firstCall.deferred.resolve(
      buildPageIndex({
        sections: foliateView.book.sections ?? [],
        sectionCounts: [3, 4],
      }),
    );

    await waitFor(() => expect(counter).toHaveTextContent("1 of 7"));
    expect(counter).toHaveAttribute("aria-busy", "false");
    expect(counter).toHaveClass("opacity-100");

    // Live navigation updates current page while keeping the exact map's total.
    fireRelocate(foliateView, 2, 3);
    await waitFor(() => expect(counter).toHaveTextContent("2 of 7"));
    await waitFor(() =>
      expect(updateProgressSpy).toHaveBeenCalledWith(
        epubBook.id,
        expect.objectContaining({
          currentPage: 2,
          totalPages: 7,
          currentCfi: "epubcfi(/6/2!/4/2/1:0)",
        }),
      ),
    );

    // Formatting change immediately marks the counter busy/muted while keeping the previous exact pair.
    fireEvent.click(screen.getByRole("button", { name: /Aa/i }));
    const formattingDialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
    fireEvent.click(within(formattingDialog).getByRole("button", { name: /A\+/ }));
    expect(counter).toHaveTextContent("2 of 7");
    expect(counter).toHaveAttribute("aria-busy", "true");
    expect(counter).toHaveClass("opacity-60");

    const secondCall = await waitForMeasureCall(calls, 2);
    expect(secondCall.layout.signature).not.toBe(firstCall.layout.signature);

    // A resize while the second measurement is in flight supersedes it.
    foliateView.box = { width: 900, height: 600 };
    triggerResize();
    expect(counter).toHaveTextContent("2 of 7");
    expect(counter).toHaveAttribute("aria-busy", "true");

    // Resolving the stale second measurement must not publish its total or current page.
    secondCall.deferred.resolve(
      buildPageIndex({
        sections: foliateView.book.sections ?? [],
        sectionCounts: [9, 9],
      }),
    );
    const thirdCall = await waitForMeasureCall(calls, 3);
    expect(thirdCall.layout.signature).not.toBe(secondCall.layout.signature);
    expect(counter).toHaveTextContent("2 of 7");
    expect(counter).toHaveAttribute("aria-busy", "true");

    // The newest measurement swaps both current page and total together.
    foliateView.screenPage = 3;
    foliateView.screenTotal = 6;
    thirdCall.deferred.resolve(
      buildPageIndex({
        sections: foliateView.book.sections ?? [],
        sectionCounts: [4, 5],
      }),
    );
    await waitFor(() => expect(counter).toHaveTextContent("3 of 9"));
    expect(counter).toHaveAttribute("aria-busy", "false");
    expect(counter).toHaveClass("opacity-100");

    // Footer percent and chapter pages-left chrome are gone; TOC header percent remains.
    const footer = screen.getByRole("contentinfo");
    expect(within(footer).queryByText(/%/)).not.toBeInTheDocument();
    expect(within(footer).queryByText(/pages? left/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /TOC/i }));
    const tocDialog = await screen.findByRole("dialog", { name: /Table of Contents/i });
    expect(within(tocDialog).getByText(/%$/)).toBeInTheDocument();

    unmount();
    expect(dispose).toHaveBeenCalled();
  });

  it("falls back to finite page totals when measurement rejects and persists exact relocate metrics", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const updateProgressSpy = vi.spyOn(repository, "updateReadingProgress");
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
    firstCall.deferred.reject(new Error("measurement failed"));

    await waitFor(() => {
      expect(counter).toHaveAttribute("aria-busy", "false");
      expect(counter.textContent).toMatch(/^\d+ of \d+$/);
    });
    expect(counter.textContent).not.toContain("NaN");
    expect(counter.textContent).not.toContain("undefined");

    fireRelocate(foliateView, 2, 4);

    await waitFor(() => expect(counter).toHaveTextContent("2 of 4"));
    expect(counter).toHaveAttribute("aria-busy", "false");
    await waitFor(() =>
      expect(updateProgressSpy).toHaveBeenCalledWith(
        epubBook.id,
        expect.objectContaining({
          currentPage: 2,
          totalPages: 4,
          currentCfi: "epubcfi(/6/2!/4/2/1:0)",
        }),
      ),
    );
  });

  it("publishes live fallback metrics rather than the previous layout's exact pair when recalculation rejects", async () => {
    const { repository, epubBook } = await makeEpubRepository();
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
      buildPageIndex({
        sections: foliateView.book.sections ?? [],
        sectionCounts: [3, 4],
      }),
    );
    await waitFor(() => expect(counter).toHaveTextContent("1 of 7"));

    fireRelocate(foliateView, 2, 3);
    await waitFor(() => expect(counter).toHaveTextContent("2 of 7"));

    fireEvent.click(screen.getByRole("button", { name: /Aa/i }));
    const formattingDialog = await screen.findByRole("dialog", { name: "Themes and Settings" });
    fireEvent.click(within(formattingDialog).getByRole("button", { name: /A\+/ }));
    expect(counter).toHaveTextContent("2 of 7");
    expect(counter).toHaveAttribute("aria-busy", "true");

    const secondCall = await waitForMeasureCall(calls, 2);
    secondCall.deferred.reject(new Error("recalculation failed"));

    await waitFor(() => {
      expect(counter).toHaveAttribute("aria-busy", "false");
      expect(counter).toHaveTextContent("2 of 3");
    });
    expect(counter).not.toHaveTextContent("2 of 7");
  });
});
