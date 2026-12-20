// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import type { FoliateTocItem } from "../src/renderer/src/views/reading-room/foliate-helpers.js";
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

let nextToc: FoliateTocItem[] = [];
let nextSections: NonNullable<FoliatePageBookLike["sections"]> = [
  { linear: "yes" },
  { linear: "yes" },
];
let nextResolveHref: NonNullable<FoliatePageBookLike["resolveHref"]> = () => null;

class FakeFoliateView extends HTMLElement {
  box = { width: 800, height: 600 };
  book: FoliatePageBookLike & { toc?: FoliateTocItem[]; metadata?: { language?: string } } = {
    toc: nextToc,
    metadata: { language: "en" },
    sections: nextSections,
    resolveHref: (href: string) => nextResolveHref(href),
    resolveCFI: () => null,
  };
  currentIndex = 0;
  screenPage = 1;
  screenTotal = 2;
  atStart = false;
  atEnd = false;
  lastLocation?: { range?: Range };
  styles: string[] = [];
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
      setStyles: (css: string) => {
        self.styles.push(css);
      },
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
    nextToc = [];
    nextSections = [{ linear: "yes" }, { linear: "yes" }];
    nextResolveHref = () => null;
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
    expect(screen.getAllByRole("status")).toContain(counter);
    expect(counter).toHaveAttribute("aria-live", "polite");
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

  it("updates iframe reader colors live without re-paginating when only Reader Theme colors change", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const { measurer, calls } = createFakeMeasurer();
    const baseAppearance = {
      appTheme: { activeCustomThemeId: null, customThemes: [] },
      readerTheme: {
        activeCustomThemeId: "reader-theme",
        customThemes: [
          {
            id: "reader-theme",
            name: "Fog",
            baseMode: "standard" as const,
            colors: {
              pageBackground: "#f6efe0",
              pageText: "#2a2620",
              mutedText: "#827a6e",
              selection: "#e2d9c5",
            },
          },
        ],
      },
    };

    const { rerender } = render(
      <ReadingRoomView
        repository={repository}
        bookId={epubBook.id}
        appearance={baseAppearance}
        pageMeasurer={measurer}
      />,
    );

    const foliateHost = await screen.findByTestId("foliate-host");
    const foliateView = await waitFor(() => {
      const el = foliateHost.querySelector("foliate-view");
      expect(el).not.toBeNull();
      return el as FakeFoliateView;
    });
    await waitForMeasureCall(calls, 1);
    await waitFor(() => {
      expect(foliateView.styles.some((css) => css.includes("color: #2a2620 !important;"))).toBe(
        true,
      );
    });
    expect(foliateView.styles.some((css) => css.includes("background: #f6efe0 !important;"))).toBe(
      true,
    );
    expect(calls[0]?.layout.readerColors).toEqual({
      pageBackground: "#f6efe0",
      pageText: "#2a2620",
      mutedText: "#827a6e",
      selection: "#e2d9c5",
    });

    const nextAppearance = structuredClone(baseAppearance);
    const nextReaderTheme = nextAppearance.readerTheme.customThemes[0];
    if (!nextReaderTheme) {
      throw new Error("Expected custom reader theme");
    }
    nextReaderTheme.colors.pageBackground = "#e8dfcf";
    nextReaderTheme.colors.selection = "#d0c5ad";
    rerender(
      <ReadingRoomView
        repository={repository}
        bookId={epubBook.id}
        appearance={nextAppearance}
        pageMeasurer={measurer}
      />,
    );
    await waitFor(() => {
      expect(
        foliateView.styles.some((css) => css.includes("background: #e8dfcf !important;")),
      ).toBe(true);
      expect(
        foliateView.styles.some((css) => css.includes("background-color: #d0c5ad !important;")),
      ).toBe(true);
    });
    // Colors are excluded from the layout signature, so no new hidden pagination measurement runs.
    expect(calls).toHaveLength(1);
  });

  it("updates EPUB iframe reader colors live when a custom Reader Theme light/dark pair follows OS appearance", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const { measurer, calls } = createFakeMeasurer();
    const originalMatchMedia = window.matchMedia;
    let prefersDark = false;
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: prefersDark,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        dispatchEvent: () => true,
      })),
    });

    const appearance = {
      appTheme: { activeCustomThemeId: null, customThemes: [] },
      readerTheme: {
        activeCustomThemeId: null,
        selectionMode: "pair" as const,
        lightCustomThemeId: "reader-day",
        darkCustomThemeId: "reader-night",
        customThemes: [
          {
            id: "reader-day",
            name: "Paper Day",
            baseMode: "light" as const,
            colors: {
              pageBackground: "#fefefc",
              pageText: "#1d1d1f",
              mutedText: "#555555",
              selection: "#d0c5ad",
            },
          },
          {
            id: "reader-night",
            name: "Ink Night",
            baseMode: "dark" as const,
            colors: {
              pageBackground: "#101112",
              pageText: "#eeeeee",
              mutedText: "#aaaaaa",
              selection: "#334455",
            },
          },
        ],
      },
    };

    try {
      const { unmount } = render(
        <ReadingRoomView
          repository={repository}
          bookId={epubBook.id}
          appearance={appearance}
          pageMeasurer={measurer}
        />,
      );
      const foliateHost = await screen.findByTestId("foliate-host");
      const foliateView = await waitFor(() => {
        const el = foliateHost.querySelector("foliate-view");
        expect(el).not.toBeNull();
        return el as FakeFoliateView;
      });
      await waitForMeasureCall(calls, 1);
      await waitFor(() => {
        expect(
          foliateView.styles.some((css) => css.includes("background: #fefefc !important;")),
        ).toBe(true);
      });

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      await waitFor(() => {
        expect(
          foliateView.styles.some((css) => css.includes("background: #101112 !important;")),
        ).toBe(true);
        expect(foliateView.styles.some((css) => css.includes("color: #eeeeee !important;"))).toBe(
          true,
        );
      });
      expect(calls).toHaveLength(1);

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      await waitFor(() => {
        expect(
          foliateView.styles.some((css) => css.includes("background: #fefefc !important;")),
        ).toBe(true);
      });

      unmount();
      expect(changeListeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("updates EPUB iframe reader colors live when default Reader Theme pair slots follow OS appearance", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const { measurer, calls } = createFakeMeasurer();
    const originalMatchMedia = window.matchMedia;
    let prefersDark = false;
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: prefersDark,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        dispatchEvent: () => true,
      })),
    });

    const appearance = {
      appTheme: { activeCustomThemeId: null, customThemes: [] },
      readerTheme: {
        activeCustomThemeId: null,
        selectionMode: "pair" as const,
        lightCustomThemeId: "default",
        darkCustomThemeId: "default",
        customThemes: [
          {
            id: "reader-day",
            name: "Paper Day",
            baseMode: "light" as const,
            colors: {
              pageBackground: "#123456",
              pageText: "#654321",
              mutedText: "#555555",
              selection: "#d0c5ad",
            },
          },
          {
            id: "reader-night",
            name: "Ink Night",
            baseMode: "dark" as const,
            colors: {
              pageBackground: "#101112",
              pageText: "#eeeeee",
              mutedText: "#aaaaaa",
              selection: "#334455",
            },
          },
        ],
      },
    };

    try {
      const { unmount } = render(
        <ReadingRoomView
          repository={repository}
          bookId={epubBook.id}
          appearance={appearance}
          pageMeasurer={measurer}
        />,
      );
      const foliateHost = await screen.findByTestId("foliate-host");
      const foliateView = await waitFor(() => {
        const el = foliateHost.querySelector("foliate-view");
        expect(el).not.toBeNull();
        return el as FakeFoliateView;
      });
      await waitForMeasureCall(calls, 1);
      await waitFor(() => {
        expect(
          foliateView.styles.some((css) => css.includes("background: #FEFEFC !important;")),
        ).toBe(true);
        expect(foliateView.styles.some((css) => css.includes("color: #1D1D1F !important;"))).toBe(
          true,
        );
      });

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      await waitFor(() => {
        expect(
          foliateView.styles.some((css) => css.includes("background: #181918 !important;")),
        ).toBe(true);
        expect(foliateView.styles.some((css) => css.includes("color: #F4F0E6 !important;"))).toBe(
          true,
        );
      });
      expect(calls).toHaveLength(1);

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      await waitFor(() => {
        expect(
          foliateView.styles.some((css) => css.includes("background: #FEFEFC !important;")),
        ).toBe(true);
      });

      unmount();
      expect(changeListeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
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

  it("shows live whole-book TOC start pages in book order and marks unavailable targets with a placeholder", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    nextToc = [
      { label: "Chapter One", href: "ch1.xhtml" },
      { label: "Chapter Two", href: "ch2.xhtml#sec" },
      { label: "Missing Target", href: "missing.xhtml" },
      { label: "No Href" },
      { label: "Nonlinear Aside", href: "aside.xhtml" },
    ];
    nextSections = [{ linear: "yes" }, { linear: "yes" }, { linear: "yes" }, { linear: "no" }];
    nextResolveHref = (href) => {
      if (href === "ch1.xhtml") return { index: 0, anchor: () => 0 };
      if (href === "ch2.xhtml#sec") return { index: 1, anchor: () => ({}) };
      if (href === "aside.xhtml") return { index: 3, anchor: () => ({}) };
      return null;
    };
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
    expect(firstCall.targets).toEqual(
      expect.arrayContaining([
        { key: "foliate-toc-0", kind: "toc", href: "ch1.xhtml" },
        { key: "foliate-toc-1", kind: "toc", href: "ch2.xhtml#sec" },
        { key: "foliate-toc-2", kind: "toc", href: "missing.xhtml" },
        { key: "foliate-toc-4", kind: "toc", href: "aside.xhtml" },
      ]),
    );
    expect(firstCall.targets).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "foliate-toc-3" })]),
    );

    // Before the first exact map arrives, foliate TOC entries show muted unavailable placeholders.
    fireEvent.click(screen.getByRole("button", { name: /TOC/i }));
    const tocDialog = await screen.findByRole("dialog", { name: /Table of Contents/i });
    expect(within(tocDialog).getByText("20%")).toBeInTheDocument();
    const pendingCell = within(tocDialog)
      .getByRole("button", { name: /Chapter One/i })
      .querySelector('[data-toc-page="unavailable"]') as HTMLElement;
    expect(pendingCell).toHaveTextContent("…");
    expect(pendingCell).toHaveClass("opacity-60");
    expect(pendingCell).not.toHaveAttribute("aria-label");
    expect(pendingCell).not.toHaveAttribute("title");
    expect(tocDialog.querySelectorAll('[aria-label="Page unavailable"]')).toHaveLength(0);
    expect(tocDialog.querySelectorAll('[title="Page unavailable"]')).toHaveLength(0);

    firstCall.deferred.resolve(
      buildPageIndex({
        sections: foliateView.book.sections ?? [],
        sectionCounts: [3, 4, 6, 2],
        targets: [
          { key: "foliate-toc-0", sectionIndex: 0, screen: 1 },
          { key: "foliate-toc-1", sectionIndex: 1, screen: 2 },
          { key: "foliate-toc-4", sectionIndex: 3, screen: 1 },
        ],
      }),
    );

    await waitFor(() => expect(counter).toHaveTextContent("1 of 13"));
    const buttons = within(tocDialog).getAllByRole("button");
    expect(buttons).toHaveLength(5);
    expect(buttons[0]).toHaveTextContent(/Chapter One/);
    expect(buttons[1]).toHaveTextContent(/Chapter Two/);
    expect(buttons[2]).toHaveTextContent(/Missing Target/);
    expect(buttons[3]).toHaveTextContent(/No Href/);
    expect(buttons[4]).toHaveTextContent(/Nonlinear Aside/);

    const pageCell = (button: HTMLElement) =>
      button.querySelector("[data-toc-page]") as HTMLElement;
    expect(pageCell(buttons[0] as HTMLElement)).toHaveTextContent("1");
    expect(pageCell(buttons[1] as HTMLElement)).toHaveTextContent("5");
    expect(pageCell(buttons[1] as HTMLElement)).toHaveClass("opacity-100");
    for (const unavailableButton of buttons.slice(2)) {
      const cell = pageCell(unavailableButton);
      expect(cell).toHaveTextContent("…");
      expect(cell).toHaveAttribute("aria-label", "Page unavailable");
      expect(cell).toHaveAttribute("title", "Page unavailable");
    }
  });

  it("keeps the previous TOC map muted during recalculation and swaps TOC and footer pages atomically", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    nextToc = [
      { label: "Chapter One", href: "ch1.xhtml" },
      { label: "Chapter Two", href: "ch2.xhtml" },
    ];
    nextSections = [{ linear: "yes" }, { linear: "yes" }];
    nextResolveHref = (href) => {
      if (href === "ch1.xhtml") return { index: 0, anchor: () => 0 };
      if (href === "ch2.xhtml") return { index: 1, anchor: () => 0 };
      return null;
    };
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
        targets: [
          { key: "foliate-toc-0", sectionIndex: 0, screen: 1 },
          { key: "foliate-toc-1", sectionIndex: 1, screen: 1 },
        ],
      }),
    );

    await waitFor(() => expect(counter).toHaveTextContent("1 of 7"));
    fireEvent.click(screen.getByRole("button", { name: /TOC/i }));
    const tocDialog = await screen.findByRole("dialog", { name: /Table of Contents/i });
    const pageCell = (label: RegExp) =>
      within(tocDialog)
        .getByRole("button", { name: label })
        .querySelector("[data-toc-page]") as HTMLElement;
    expect(within(tocDialog).getByText("20%")).toBeInTheDocument();
    expect(pageCell(/Chapter One/)).toHaveTextContent("1");
    expect(pageCell(/Chapter Two/)).toHaveTextContent("4");
    expect(pageCell(/Chapter Two/)).toHaveClass("opacity-100");

    // Recalculation starts: footer and TOC keep the previous map muted.
    foliateView.box = { width: 900, height: 600 };
    triggerResize();
    await waitFor(() => expect(counter).toHaveAttribute("aria-busy", "true"));
    expect(counter).toHaveTextContent("1 of 7");
    expect(counter).toHaveClass("opacity-60");
    expect(pageCell(/Chapter One/)).toHaveTextContent("1");
    expect(pageCell(/Chapter Two/)).toHaveTextContent("4");
    expect(pageCell(/Chapter Two/)).toHaveClass("opacity-60");
    expect(within(tocDialog).getByRole("list")).toHaveAttribute("aria-busy", "true");

    const secondCall = await waitForMeasureCall(calls, 2);
    expect(secondCall.layout.signature).not.toBe(firstCall.layout.signature);
    secondCall.deferred.resolve(
      buildPageIndex({
        sections: foliateView.book.sections ?? [],
        sectionCounts: [2, 6],
        targets: [
          { key: "foliate-toc-0", sectionIndex: 0, screen: 1 },
          { key: "foliate-toc-1", sectionIndex: 1, screen: 3 },
        ],
      }),
    );

    await waitFor(() => expect(counter).toHaveTextContent("1 of 8"));
    await waitFor(() => expect(pageCell(/Chapter Two/)).toHaveTextContent("5"));
    expect(counter).toHaveAttribute("aria-busy", "false");
    expect(counter).toHaveClass("opacity-100");
    expect(pageCell(/Chapter One/)).toHaveTextContent("1");
    expect(pageCell(/Chapter Two/)).toHaveClass("opacity-100");
    expect(within(tocDialog).getByText("20%")).toBeInTheDocument();

    // Relocate updates keep the live TOC map instead of dropping it.
    fireRelocate(foliateView, 2, 2);
    await waitFor(() => expect(counter).toHaveTextContent("2 of 8"));
    expect(pageCell(/Chapter Two/)).toHaveTextContent("5");
  });
});
