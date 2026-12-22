// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_READER_FORMATTING, type ReaderFormatting } from "@tranquility/shared";
import { createElement, createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));
vi.mock("../src/renderer/src/vendor/foliate-js/overlayer.js", () => ({
  Overlayer: {
    highlight: () => document.createElementNS("http://www.w3.org/2000/svg", "g"),
  },
}));

import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import {
  FoliateReaderCanvas,
  type FoliateReaderHandle,
  TRANSIENT_READ_ALOUD_KEY,
} from "../src/renderer/src/views/reading-room/FoliateReaderCanvas.js";
import { TEST_BOOKS, createTestLibraryRepository } from "./helpers/library-fixtures.js";

const DARK_IMAGE_DIM_FILTER_RULE = "filter: brightness(0.7) !important;";
const DARK_IMAGE_DIM_FILTER_RULE_HALF = "filter: brightness(0.5) !important;";

const transientAddCalls: Array<{
  key: string;
  options?: {
    color?: string;
    opacity?: string;
    radius?: number;
    paddingX?: number;
    paddingY?: number;
    fillLineGaps?: boolean;
  };
}> = [];

class FakeFoliateView extends HTMLElement {
  initCalled = false;
  styles: string[] = [];
  renderer: unknown;

  constructor() {
    super();
    const overlayer = {
      add: (
        key: string,
        _range: Range,
        _draw: unknown,
        options?: {
          color?: string;
          opacity?: string;
          radius?: number;
          paddingX?: number;
          paddingY?: number;
          fillLineGaps?: boolean;
        },
      ) => {
        transientAddCalls.push({ key, options });
      },
      remove: vi.fn(),
      redraw: vi.fn(),
    };
    this.renderer = {
      setStyles: (css: string) => {
        this.styles.push(css);
      },
      setAttribute: () => {},
      render: () => {},
      getContents: () => [{ index: 0, doc: document, overlayer }],
    };
  }

  async open() {}
  async init() {
    this.initCalled = true;
  }
  async prev() {}
  async next() {}
  async goTo() {}
  close() {}
  getCFI() {
    return "epubcfi(/6/2!/4/2/1:0)";
  }
  async addAnnotation() {}
  async deleteAnnotation() {}
  getBoundingClientRect(): DOMRect {
    return {
      x: 0,
      y: 0,
      width: 800,
      height: 600,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      toJSON: () => ({}),
    } as DOMRect;
  }
}

if (!customElements.get("foliate-view")) {
  customElements.define("foliate-view", FakeFoliateView);
}

describe("FoliateReaderCanvas resolved reader colors", () => {
  afterEach(() => {
    transientAddCalls.length = 0;
  });

  it("injects resolved colors into renderer styles and redraws the transient Read-Aloud highlight when colors change", async () => {
    const ref = createRef<FoliateReaderHandle>();
    const initialColors = {
      pageBackground: "#f6efe0",
      pageText: "#2a2620",
      mutedText: "#827a6e",
      selection: "#111111",
    };
    const { rerender } = render(
      createElement(FoliateReaderCanvas, {
        ref,
        epubSha256: "a".repeat(64),
        bookTitle: "Theme Canvas Book",
        initialCfi: null,
        formatting: DEFAULT_READER_FORMATTING,
        resolvedTheme: "light",
        readerColors: initialColors,
        viewportWidth: 800,
        highlights: [],
        onTocLoaded: () => {},
        onRelocate: () => {},
        onTextSelected: () => {},
        onSelectHighlight: () => {},
      }),
    );

    const view = await waitFor(() => {
      const element = document.querySelector("foliate-view") as FakeFoliateView | null;
      expect(element?.initCalled).toBe(true);
      return element as FakeFoliateView;
    });
    await waitFor(() => {
      expect(view.styles.some((css) => css.includes("background: #f6efe0 !important;"))).toBe(true);
    });

    const range = document.createRange();
    range.selectNodeContents(document.body);
    ref.current?.setTransientHighlight(0, range);
    const addedAfterInitial = transientAddCalls.at(-1);
    expect(addedAfterInitial?.key).toBe(TRANSIENT_READ_ALOUD_KEY);
    expect(addedAfterInitial?.options).toMatchObject({
      color: "#111111",
      radius: 4,
      paddingX: 4,
      paddingY: 3,
      fillLineGaps: true,
    });

    const updatedColors = { ...initialColors, pageBackground: "#e8dfcf", selection: "#222222" };
    rerender(
      createElement(FoliateReaderCanvas, {
        ref,
        epubSha256: "a".repeat(64),
        bookTitle: "Theme Canvas Book",
        initialCfi: null,
        formatting: DEFAULT_READER_FORMATTING,
        resolvedTheme: "light",
        readerColors: updatedColors,
        viewportWidth: 800,
        highlights: [],
        onTocLoaded: () => {},
        onRelocate: () => {},
        onTextSelected: () => {},
        onSelectHighlight: () => {},
      }),
    );

    await waitFor(() => {
      expect(transientAddCalls.at(-1)?.options?.color).toBe("#222222");
    });
    expect(transientAddCalls.at(-1)?.key).toBe(TRANSIENT_READ_ALOUD_KEY);
    expect(view.styles.some((css) => css.includes("background: #e8dfcf !important;"))).toBe(true);
  });

  it("applies the shared image dimming rule to renderer styles only in dark mode above 0%", async () => {
    const ref = createRef<FoliateReaderHandle>();
    const renderCanvas = (formatting: ReaderFormatting, resolvedTheme: "light" | "dark") =>
      createElement(FoliateReaderCanvas, {
        ref,
        epubSha256: "c".repeat(64),
        bookTitle: "Image Dimming Canvas Book",
        initialCfi: null,
        formatting,
        resolvedTheme,
        viewportWidth: 800,
        highlights: [],
        onTocLoaded: () => {},
        onRelocate: () => {},
        onTextSelected: () => {},
        onSelectHighlight: () => {},
      });

    const { rerender } = render(renderCanvas(DEFAULT_READER_FORMATTING, "dark"));
    const view = await waitFor(() => {
      const element = document.querySelector("foliate-view") as FakeFoliateView | null;
      expect(element?.initCalled).toBe(true);
      return element as FakeFoliateView;
    });
    await waitFor(() => {
      const css = view.styles.at(-1) ?? "";
      expect(css).toContain("img, svg image {");
      expect(css).toContain(DARK_IMAGE_DIM_FILTER_RULE);
    });

    rerender(renderCanvas({ ...DEFAULT_READER_FORMATTING, dimImagesInDarkMode: 50 }, "dark"));
    await waitFor(() => {
      expect(view.styles.at(-1) ?? "").toContain(DARK_IMAGE_DIM_FILTER_RULE_HALF);
    });

    rerender(renderCanvas({ ...DEFAULT_READER_FORMATTING, dimImagesInDarkMode: 100 }, "dark"));
    await waitFor(() => {
      expect(view.styles.at(-1) ?? "").toContain("filter: brightness(0) !important;");
    });

    rerender(renderCanvas({ ...DEFAULT_READER_FORMATTING, dimImagesInDarkMode: 0 }, "dark"));
    await waitFor(() => {
      expect(view.styles.at(-1) ?? "").not.toContain("filter: brightness");
    });

    rerender(renderCanvas(DEFAULT_READER_FORMATTING, "light"));
    await waitFor(() => {
      expect(view.styles.at(-1) ?? "").not.toContain("filter: brightness");
    });
  });

  it("composes the Page Brightness canvas filter with dark-mode EPUB image dimming", async () => {
    const seedBook = TEST_BOOKS[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const epubBook = {
      ...structuredClone(seedBook),
      id: "book-image-dimming-epub",
      title: "Image Dimming EPUB",
      epubSha256: "d".repeat(64),
    };
    const repository = createTestLibraryRepository({ books: [epubBook] });
    await repository.updateReaderFormatting({
      surfaceTheme: "obsidian",
      matchSystemTheme: false,
      brightness: 80,
      dimImagesInDarkMode: 50,
    });

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);

    const canvas = await screen.findByTestId("reader-canvas");
    expect(canvas.style.filter).toBe("brightness(0.8)");

    const view = await waitFor(() => {
      const element = document.querySelector("foliate-view") as FakeFoliateView | null;
      expect(element?.initCalled).toBe(true);
      return element as FakeFoliateView;
    });
    await waitFor(() => {
      expect(view.styles.at(-1) ?? "").toContain(DARK_IMAGE_DIM_FILTER_RULE_HALF);
    });
  });

  it("routes imperative navigation, search reveal, transient highlights, selection callbacks, and annotations through the canvas seam", async () => {
    const ref = createRef<FoliateReaderHandle>();
    const onRelocate = vi.fn();
    const onTextSelected = vi.fn();
    const onSelectHighlight = vi.fn();
    const onManualNavigation = vi.fn();
    const onOutsideInteraction = vi.fn();
    const highlights = [
      {
        id: "hl-canvas-1",
        type: "highlight" as const,
        bookId: "book-canvas",
        color: "cerulean",
        anchor: {
          cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
          chapterId: "ch-1",
          pageNumber: 1,
          textOffset: 0,
          quote: "Alpha",
        },
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
    ];
    const { unmount } = render(
      createElement(FoliateReaderCanvas, {
        ref,
        epubSha256: "b".repeat(64),
        bookTitle: "Canvas Wiring Book",
        initialCfi: null,
        formatting: DEFAULT_READER_FORMATTING,
        resolvedTheme: "dark",
        readerColors: undefined,
        viewportWidth: 800,
        highlights,
        onTocLoaded: () => {},
        onRelocate,
        onTextSelected,
        onSelectHighlight,
        onManualNavigation,
        onOutsideInteraction,
      }),
    );

    const view = await waitFor(() => {
      const element = document.querySelector("foliate-view") as FakeFoliateView | null;
      expect(element?.initCalled).toBe(true);
      return element as FakeFoliateView;
    });
    const handle = ref.current;
    if (!handle) {
      throw new Error("Expected FoliateReaderCanvas handle");
    }

    const doc = document.implementation.createHTMLDocument("Section");
    doc.documentElement.lang = "fr";
    doc.body.innerHTML = "<p>Alpha beta</p>";
    const range = doc.createRange();
    range.selectNodeContents(doc.body);
    const overlayer = {
      add: vi.fn(),
      remove: vi.fn(),
      redraw: vi.fn(),
    };
    const calls: string[] = [];
    const renderer = {
      visibleScreen: 1,
      visibleScreenCount: 2,
      setStyles: () => {},
      setAttribute: () => {},
      render: () => {},
      getContents: () => [{ index: 0, doc, overlayer }],
      scrollToAnchor: vi.fn(async () => {
        calls.push("scrollToAnchor");
      }),
    };
    Object.assign(view, {
      book: {
        sections: [
          {
            id: "ch-1",
            linear: "yes",
            createDocument: async () => doc,
          },
          {
            id: "ch-2",
            linear: "yes",
            createDocument: async () => null,
          },
        ],
        metadata: { language: "fr" },
        toc: [{ label: "Chapter One", href: "ch-1" }],
        resolveCFI: (cfi: string) =>
          cfi === "epubcfi(/6/2!/4/2,/1:0,/1:5)" ? { index: 0, anchor: () => range } : null,
      },
      renderer,
      prev: async () => {
        calls.push("prev");
      },
      next: async () => {
        calls.push("next");
      },
      goTo: vi.fn(async (target: string | number) => {
        calls.push(`goTo:${String(target)}`);
        return undefined;
      }),
      getCFI: vi.fn(() => "epubcfi(/6/2!/4/2,/1:0,/1:5)"),
      addAnnotation: vi.fn(async () => undefined),
      lastLocation: { range },
      resolveCFI: undefined,
    });

    await ref.current?.prev();
    await ref.current?.next();
    await ref.current?.goTo("target");
    expect(calls).toEqual(["prev", "next", "goTo:target"]);
    expect(ref.current?.getSectionCount()).toBe(2);
    expect(ref.current?.getSectionHref(0)).toBe("ch-1");
    expect(ref.current?.getSectionHref(9)).toBeNull();
    expect(ref.current?.getBookLanguage()).toBe("fr");
    expect(ref.current?.getCurrentSection()).toMatchObject({
      index: 0,
      language: "fr",
      totalSections: 2,
      visibleRange: range,
    });

    expect(ref.current?.getCfiForRange(0, range)).toBe("epubcfi(/6/2!/4/2,/1:0,/1:5)");
    view.getCFI = () => "not-a-cfi";
    expect(ref.current?.getCfiForRange(0, range)).toBeNull();
    view.getCFI = () => {
      throw new Error("cfi failed");
    };
    expect(ref.current?.getCfiForRange(0, range)).toBeNull();

    ref.current?.setTransientHighlight(0, range);
    expect(overlayer.add).toHaveBeenCalledWith(
      TRANSIENT_READ_ALOUD_KEY,
      range,
      expect.any(Function),
      expect.objectContaining({ color: expect.any(String) }),
    );
    ref.current?.clearTransientHighlight();
    expect(overlayer.remove).toHaveBeenCalledWith(TRANSIENT_READ_ALOUD_KEY);

    await expect(handle.revealSearchMatch("epubcfi(/6/2!/4/2,/1:0,/1:5)")).resolves.toBe(true);
    expect(overlayer.add).toHaveBeenCalledWith(
      "tranquility-search-match",
      range,
      expect.any(Function),
      expect.objectContaining({ color: expect.any(String), opacity: expect.any(String) }),
    );
    ref.current?.clearSearchHighlight();
    expect(overlayer.remove).toHaveBeenCalledWith("tranquility-search-match");

    (view as unknown as { resolveCFI?: unknown }).resolveCFI = () => null;
    await expect(handle.revealSearchMatch("epubcfi(/6/2!/4/2,/1:0,/1:5)")).resolves.toBe(false);
    (view as unknown as { resolveCFI?: unknown }).resolveCFI = () => ({
      index: 0,
      anchor: () => null,
    });
    await expect(handle.revealSearchMatch("epubcfi(/6/2!/4/2,/1:0,/1:5)")).resolves.toBe(false);
    (view as unknown as { resolveCFI?: unknown }).resolveCFI = () => ({
      index: 0,
      anchor: () => range,
    });
    view.goTo = vi.fn(async () => {
      throw new Error("jump failed");
    });
    await expect(handle.revealSearchMatch("epubcfi(/6/2!/4/2,/1:0,/1:5)")).resolves.toBe(false);
    view.goTo = vi.fn(async () => undefined);

    await handle.scrollToRange(0, range);
    await handle.scrollToRange(0, range, "epubcfi(/6/2!/4/2,/1:0,/1:5)");
    await handle.scrollToRange(1, range, "epubcfi(/6/2!/4/2,/1:0,/1:5)");
    expect(renderer.scrollToAnchor).toHaveBeenCalled();

    (renderer as unknown as { getContents: () => unknown }).getContents = () => [
      { index: 0, doc, overlayer },
    ];
    await expect(handle.goToSection(0)).resolves.toMatchObject({
      index: 0,
      language: "fr",
    });
    (renderer as unknown as { getContents: () => unknown }).getContents = () => [];
    await expect(handle.goToSection(0)).resolves.toBeNull();
    view.goTo = vi.fn(async () => {
      throw new Error("navigation failed");
    });
    await expect(handle.goToSection(0)).resolves.toBeNull();
    view.goTo = vi.fn(async () => undefined);
    (renderer as unknown as { getContents: () => unknown }).getContents = () => [
      { index: 0, doc, overlayer },
    ];

    await expect(handle.loadSectionDocument(0)).resolves.toMatchObject({ doc });
    await expect(handle.loadSectionDocument(1)).resolves.toBeNull();
    await expect(handle.loadSectionDocument(5)).resolves.toBeNull();

    view.dispatchEvent(new CustomEvent("relocate", { detail: { cfi: "bad" } }));
    expect(onRelocate).not.toHaveBeenCalled();
    view.dispatchEvent(
      new CustomEvent("relocate", {
        detail: {
          cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
          fraction: 0.5,
          visibleScreen: 1,
          visibleScreenCount: 2,
          tocItem: { label: "Chapter One", href: "ch-1" },
        },
      }),
    );
    expect(onRelocate).toHaveBeenCalledWith(
      expect.objectContaining({
        cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
        chapterTitle: "Chapter One",
        progressPercent: 0,
      }),
    );

    const selection = {
      rangeCount: 1,
      toString: () => "Alpha",
      getRangeAt: () => range,
    };
    (doc as unknown as { getSelection: () => unknown }).getSelection = () => selection;
    view.getCFI = vi.fn(() => "epubcfi(/6/2!/4/2,/1:0,/1:5)");
    view.dispatchEvent(new CustomEvent("load", { detail: { index: 0, doc } }));
    doc.dispatchEvent(new MouseEvent("mouseup"));
    expect(onTextSelected).toHaveBeenCalledWith(
      expect.objectContaining({ quote: "Alpha", range: expect.any(Range) }),
    );
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", metaKey: true }));
    doc.dispatchEvent(new MouseEvent("mousedown"));
    expect(onManualNavigation).toHaveBeenCalledTimes(3);
    expect(onOutsideInteraction).toHaveBeenCalledTimes(1);

    view.dispatchEvent(new CustomEvent("create-overlay", { detail: { index: 0 } }));
    expect(
      (view as unknown as { addAnnotation: ReturnType<typeof vi.fn> }).addAnnotation,
    ).toHaveBeenCalled();
    const draw = vi.fn();
    view.dispatchEvent(
      new CustomEvent("draw-annotation", {
        detail: { draw, annotation: { color: undefined } },
      }),
    );
    expect(draw).toHaveBeenCalledWith(expect.any(Function), {
      color: "#597D58",
      radius: 4,
      paddingX: 4,
      paddingY: 3,
      fillLineGaps: true,
    });
    view.dispatchEvent(new CustomEvent("draw-annotation", {}));
    view.dispatchEvent(new CustomEvent("show-annotation", { detail: {} }));
    view.dispatchEvent(
      new CustomEvent("show-annotation", {
        detail: { value: highlights[0]?.anchor.cfi, range },
      }),
    );
    expect(onSelectHighlight).toHaveBeenCalledWith(highlights[0], range);
    view.dispatchEvent(new CustomEvent("load", { detail: {} }));

    unmount();
  });
});
