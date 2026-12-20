// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS, type EpubCfi, type Highlight } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import {
  TRANSIENT_READ_ALOUD_KEY,
  TRANSIENT_SEARCH_MATCH_KEY,
} from "../src/renderer/src/views/reading-room/FoliateReaderCanvas.js";
import {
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

const controllerMocks = vi.hoisted(() => {
  const instances: Array<{
    notifyManualNavigation: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    handleOverlayState: ReturnType<typeof vi.fn>;
    handleReadAloudCommand: ReturnType<typeof vi.fn>;
  }> = [];
  class MockReadingRoomReadAloudController {
    notifyManualNavigation = vi.fn();
    dispose = vi.fn();
    handleOverlayState = vi.fn();
    handleReadAloudCommand = vi.fn(async () => {});
    constructor() {
      instances.push(this);
    }
  }
  return { instances, MockReadingRoomReadAloudController };
});

vi.mock("../src/renderer/src/views/reading-room/read-aloud-controller.js", () => ({
  ReadingRoomReadAloudController: controllerMocks.MockReadingRoomReadAloudController,
  UNSUPPORTED_LANGUAGE_MESSAGE: "unsupported",
}));

function makeDoc(html: string, lang = "en"): Document {
  const doc = document.implementation.createHTMLDocument("Section");
  doc.documentElement.lang = lang;
  doc.body.innerHTML = html;
  return doc;
}

function collectTextNodes(root: Node): Text[] {
  const nodes: Text[] = [];
  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      if ((node.nodeValue ?? "").length > 0) {
        nodes.push(node as Text);
      }
      return;
    }
    for (const child of Array.from(node.childNodes)) {
      visit(child);
    }
  };
  visit(root);
  return nodes;
}

function absoluteOffset(doc: Document, targetNode: Node, targetOffset: number): number {
  const root = doc.body ?? doc.documentElement;
  const nodes = collectTextNodes(root);
  let total = 0;
  for (const node of nodes) {
    if (node === targetNode) {
      return total + targetOffset;
    }
    total += node.nodeValue?.length ?? 0;
  }
  return total + targetOffset;
}

function parseFakeCfi(cfi: string): { index: number; start: number; end: number } | null {
  const match = /^epubcfi\(\/6\/(\d+)!\/4\/2,\/1:(\d+),\/1:(\d+)\)$/.exec(cfi);
  if (!match) {
    return null;
  }
  const spineStep = Number(match[1]);
  if (!Number.isFinite(spineStep) || spineStep < 2 || spineStep % 2 !== 0) {
    return null;
  }
  return {
    index: spineStep / 2 - 1,
    start: Number(match[2]),
    end: Number(match[3]),
  };
}

function makeFakeCfi(index: number, start: number, end: number): EpubCfi {
  return `epubcfi(/6/${(index + 1) * 2}!/4/2,/1:${start},/1:${end})` as EpubCfi;
}

function rangeFromOffsets(doc: Document, start: number, end: number): Range {
  const root = doc.body ?? doc.documentElement;
  const nodes = collectTextNodes(root);
  const locate = (position: number, preferEnd: boolean): { node: Text; offset: number } => {
    let total = 0;
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i] as Text;
      const length = node.nodeValue?.length ?? 0;
      const next = total + length;
      if (preferEnd ? position <= next : position < next) {
        return { node, offset: Math.max(0, position - total) };
      }
      total = next;
    }
    const last = nodes[nodes.length - 1];
    if (!last) {
      throw new Error("No text nodes");
    }
    return { node: last, offset: last.nodeValue?.length ?? 0 };
  };
  const startPos = locate(start, false);
  const endPos = locate(end, true);
  const range = doc.createRange();
  range.setStart(startPos.node, startPos.offset);
  range.setEnd(endPos.node, endPos.offset);
  return range;
}

function findCfiForText(doc: Document, sectionIndex: number, text: string): EpubCfi {
  const content = collectTextNodes(doc.body ?? doc.documentElement)
    .map((node) => node.nodeValue ?? "")
    .join("");
  const start = content.indexOf(text);
  if (start === -1) {
    throw new Error(`Text not found: ${text}`);
  }
  return makeFakeCfi(sectionIndex, start, start + text.length);
}

interface FakeOverlayerEntry {
  range: Range;
  options: unknown;
}

class FakeOverlayer {
  entries = new Map<string, FakeOverlayerEntry>();
  addCalls: Array<{ key: string; range: Range; options: unknown }> = [];
  removedKeys: string[] = [];

  add(key: string, range: Range, _draw: unknown, options?: unknown): void {
    this.addCalls.push({ key, range, options });
    this.entries.set(key, { range, options });
  }

  remove(key: string): void {
    this.removedKeys.push(key);
    this.entries.delete(key);
  }

  redraw(): void {}
}

interface FakeSectionConfig {
  docs: Document[];
  hrefs: string[];
  linear: Array<"yes" | "no">;
  toc: Array<{ label?: string; href?: string }>;
  loadHandler?: (sectionIndex: number) => Promise<Document | null> | undefined;
}

let fakeConfig: FakeSectionConfig = {
  docs: [],
  hrefs: [],
  linear: [],
  toc: [],
};

class FakeFoliateView extends HTMLElement {
  box = { width: 800, height: 600 };
  currentIndex = 0;
  loadCalls: number[] = [];
  goToCalls: Array<string | number> = [];
  renderCalls = 0;
  resolveCalls = 0;
  anchorCalls = 0;
  addAnnotationCalls: Array<{ value: string; color?: string; id?: string }> = [];
  overlayers = new Map<number, FakeOverlayer>();
  goToImpl: ((target: string | number) => Promise<unknown>) | null = null;
  book: FoliatePageBookLike & {
    toc: Array<{ label?: string; href?: string }>;
    metadata: { language: string };
    resolveCFI: (cfi: string) => { index: number; anchor: (doc: Document) => Range } | null;
  };
  renderer: unknown;

  constructor() {
    super();
    const sections = fakeConfig.docs.map((doc, index) => ({
      id: fakeConfig.hrefs[index],
      linear: fakeConfig.linear[index] ?? "yes",
      createDocument: async () => {
        this.loadCalls.push(index);
        const custom = fakeConfig.loadHandler?.(index);
        if (custom) {
          return custom;
        }
        return doc;
      },
    }));
    this.book = {
      toc: fakeConfig.toc,
      metadata: { language: "en" },
      sections,
      resolveHref: () => null,
      resolveCFI: (cfi: string) => this.resolveCFI(cfi),
    };
    this.renderer = {
      get atStart() {
        return false;
      },
      get atEnd() {
        return false;
      },
      get page() {
        return 1;
      },
      get pages() {
        return 3;
      },
      get visibleScreen() {
        return 1;
      },
      get visibleScreenCount() {
        return 2;
      },
      setStyles: () => {},
      setAttribute: () => {},
      getContents: () => {
        const overlayer = this.overlayerAt(this.currentIndex);
        return [
          {
            index: this.currentIndex,
            doc: fakeConfig.docs[this.currentIndex],
            overlayer,
          },
        ];
      },
      scrollToAnchor: async () => {},
      render: () => {
        this.renderCalls += 1;
      },
    };
  }

  overlayerAt(index: number): FakeOverlayer {
    let overlayer = this.overlayers.get(index);
    if (!overlayer) {
      overlayer = new FakeOverlayer();
      this.overlayers.set(index, overlayer);
    }
    return overlayer;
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
      new CustomEvent("load", {
        detail: { doc: fakeConfig.docs[this.currentIndex], index: this.currentIndex },
      }),
    );
  }

  async prev() {}
  async next() {}

  async goTo(target: string | number) {
    this.goToCalls.push(target);
    if (this.goToImpl) {
      return this.goToImpl(target);
    }
    const parsed = typeof target === "string" ? parseFakeCfi(target) : null;
    if (parsed) {
      this.currentIndex = parsed.index;
    } else if (typeof target === "number") {
      this.currentIndex = target;
    }
    if (typeof target === "string") {
      const resolved = this.resolveCFI(target);
      if (resolved) {
        return { index: resolved.index, anchor: resolved.anchor };
      }
    }
    return undefined;
  }

  close() {}

  getCFI(sectionIndex: number, range: Range) {
    const doc = fakeConfig.docs[sectionIndex];
    if (!doc) {
      throw new Error("Missing section document");
    }
    const start = absoluteOffset(doc, range.startContainer, range.startOffset);
    const end = absoluteOffset(doc, range.endContainer, range.endOffset);
    return makeFakeCfi(sectionIndex, start, end);
  }

  resolveCFI(cfi: string) {
    this.resolveCalls += 1;
    const parsed = parseFakeCfi(cfi);
    if (!parsed) {
      return null;
    }
    return {
      index: parsed.index,
      anchor: (doc: Document) => {
        this.anchorCalls += 1;
        return rangeFromOffsets(doc, parsed.start, parsed.end);
      },
    };
  }

  async addAnnotation(annotation: { value: string; color?: string; id?: string }) {
    this.addAnnotationCalls.push(annotation);
  }

  async deleteAnnotation() {}
}

if (!customElements.get("foliate-view")) {
  customElements.define("foliate-view", FakeFoliateView);
}

class FakeResizeObserver implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function createAutoPageMeasurer() {
  const calls: Array<{ targets: readonly PaginationTarget[]; layout: FoliatePageLayout }> = [];
  const measure = vi.fn(
    (
      layout: FoliatePageLayout,
      book: FoliatePageBookLike,
      targets: readonly PaginationTarget[],
      _options: FoliatePageMeasureOptions,
    ) => {
      calls.push({ targets, layout });
      const sections = book.sections ?? [];
      const resolvedTargets: Array<{ key: string; sectionIndex: number; screen: number }> = [];
      for (const target of targets) {
        if (target.cfi) {
          const parsed = parseFakeCfi(target.cfi);
          if (parsed) {
            resolvedTargets.push({ key: target.key, sectionIndex: parsed.index, screen: 2 });
          }
        }
      }
      return Promise.resolve(
        buildPageIndex({
          sections,
          sectionCounts: sections.map(() => 2),
          targets: resolvedTargets,
        }),
      );
    },
  );
  const measurer: FoliatePageMeasurer = {
    measure,
    dispose: vi.fn(),
  };
  return { measurer, calls };
}

function configureSections(overrides: Partial<FakeSectionConfig>) {
  fakeConfig = {
    docs: overrides.docs ?? [],
    hrefs:
      overrides.hrefs ?? (overrides.docs ?? []).map((_, index) => `OEBPS/ch${index + 1}.xhtml`),
    linear: overrides.linear ?? (overrides.docs ?? []).map(() => "yes" as const),
    toc:
      overrides.toc ??
      (
        overrides.hrefs ?? (overrides.docs ?? []).map((_, index) => `OEBPS/ch${index + 1}.xhtml`)
      ).map((href, index) => ({ label: `Chapter ${index + 1}`, href })),
    loadHandler: overrides.loadHandler,
  };
}

async function makeEpubRepository(highlights: Highlight[] = []) {
  const seedBook = TEST_BOOKS.find((book) => book.id === "book-sample-1");
  if (!seedBook) {
    throw new Error("Expected sample book");
  }
  const epubBook = {
    ...seedBook,
    id: "book-search-epub",
    title: "Searchable EPUB",
    epubSha256: "c".repeat(64),
  };
  const repository = createTestLibraryRepository({
    books: [epubBook],
    collections: [...TEST_COLLECTIONS],
    highlights,
    notes: [],
    bookmarks: [],
  });
  return { repository, epubBook };
}

async function renderReadingRoom(
  repository: ReturnType<typeof createTestLibraryRepository>,
  bookId: string,
) {
  const autoMeasurer = createAutoPageMeasurer();
  const view = render(
    <ReadingRoomView
      repository={repository}
      bookId={bookId}
      pageMeasurer={autoMeasurer.measurer}
    />,
  );
  const region = await screen.findByRole("region", { name: /Reading Room/i });
  const foliateHost = await screen.findByTestId("foliate-host");
  const foliateView = await waitFor(() => {
    const element = foliateHost.querySelector("foliate-view");
    expect(element).not.toBeNull();
    return element as FakeFoliateView;
  });
  await waitFor(() => {
    expect(controllerMocks.instances.length).toBeGreaterThan(0);
  });
  return { ...view, region, foliateView, measurer: autoMeasurer };
}

function headerSearchButton(region: HTMLElement): HTMLElement {
  return within(region).getByRole("button", { name: "Search in book" });
}

describe("Reading Room in-book search", () => {
  const originalBridge = window.tranquility;

  beforeEach(() => {
    controllerMocks.instances.length = 0;
    configureSections({ docs: [] });
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      writable: true,
      value: FakeResizeObserver,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: originalBridge,
    });
  });

  it("places the Search trigger after Formatting and before Annotations, opens via ⌘F, manages mutual exclusion/outside/Escape/focus, and ignores shortcuts during IME/Zen", async () => {
    configureSections({
      docs: [makeDoc("<p>alpha quiet room</p>")],
      hrefs: ["OEBPS/ch1.xhtml"],
      toc: [{ label: "Chapter One", href: "OEBPS/ch1.xhtml" }],
    });
    const { repository, epubBook } = await makeEpubRepository();
    let libraryListener: ((event: { kind: string; bookId?: string }) => void) | null = null;
    const unsubLibrary = vi.fn();
    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
        onSettingsChanged: vi.fn(() => () => {}),
        onLibraryChanged: vi.fn((listener: (event: { kind: string; bookId?: string }) => void) => {
          libraryListener = listener;
          return unsubLibrary;
        }),
      },
    });
    const { region } = await renderReadingRoom(repository, epubBook.id);

    const headerActions = within(region).getByTestId("reader-header-actions");
    const labels = within(headerActions)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(labels).toEqual(["TOC", "Formatting (Aa)", "Search in book", "Annotations", "Bookmark"]);

    const searchButton = headerSearchButton(region);
    expect(searchButton).toHaveAttribute("title", "Search in book (⌘F)");
    expect(searchButton).toHaveAttribute("aria-haspopup", "dialog");
    expect(searchButton).toHaveAttribute("aria-expanded", "false");
    expect(searchButton).toHaveAttribute("aria-controls", "search-popover");
    expect(searchButton).toHaveAttribute("aria-keyshortcuts", "Meta+F");
    expect(searchButton).toHaveClass(
      "rounded-full",
      "bg-surface-container-high",
      "border-outline-variant",
    );
    expect(searchButton.querySelector("svg")).toHaveClass("lucide-search");

    // ⌘F opens Search, prevents default, and focuses the input.
    const shortcut = new KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });
    act(() => {
      window.dispatchEvent(shortcut);
    });
    expect(shortcut.defaultPrevented).toBe(true);
    let dialog = await screen.findByRole("dialog", { name: "Search in book" });
    let input = within(dialog).getByRole("searchbox", { name: "Search in book" });
    await waitFor(() => expect(input).toHaveFocus());
    expect(searchButton).toHaveAttribute("aria-expanded", "true");
    expect(within(dialog).getByTestId("reader-search-results-card")).toHaveClass(
      "rounded-lg",
      "border",
      "border-outline-variant/80",
      "bg-surface-card",
      "shadow-card",
    );

    // Opening another header popover closes Search, and opening Search closes it.
    const anchorButton = within(headerActions).getByRole("button", { name: "TOC" });
    fireEvent.click(anchorButton);
    await screen.findByRole("dialog", { name: "Table of Contents" });
    expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();
    expect(searchButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(searchButton);
    await screen.findByRole("dialog", { name: "Search in book" });
    expect(screen.queryByRole("dialog", { name: "Table of Contents" })).not.toBeInTheDocument();

    for (const [buttonName, dialogName] of [
      ["Formatting (Aa)", "Themes and Settings"],
      ["Annotations", "Annotations"],
    ] as const) {
      fireEvent.click(within(headerActions).getByRole("button", { name: buttonName }));
      await screen.findByRole("dialog", { name: dialogName });
      expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();
      fireEvent.click(searchButton);
      await screen.findByRole("dialog", { name: "Search in book" });
      expect(screen.queryByRole("dialog", { name: dialogName })).not.toBeInTheDocument();
    }

    // Escape closes and returns focus to the Search trigger.
    dialog = screen.getByRole("dialog", { name: "Search in book" });
    input = within(dialog).getByRole("searchbox", { name: "Search in book" });
    input.focus();
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(searchButton).toHaveFocus());

    // Outside click also closes and returns focus.
    fireEvent.click(searchButton);
    dialog = await screen.findByRole("dialog", { name: "Search in book" });
    expect(dialog).toBeInTheDocument();
    const outside = document.createElement("div");
    document.body.appendChild(outside);
    fireEvent.mouseDown(outside);
    fireEvent.click(outside);
    outside.remove();
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(searchButton).toHaveFocus());

    // Composition-time ⌘F is ignored.
    const composingShortcut = new KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });
    Object.defineProperty(composingShortcut, "isComposing", { value: true });
    act(() => {
      window.dispatchEvent(composingShortcut);
    });
    expect(composingShortcut.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();

    // Zen Mode closes Search, hides the trigger, and ignores ⌘F.
    fireEvent.click(searchButton);
    await screen.findByRole("dialog", { name: "Search in book" });
    await repository.updateReaderFormatting({ zenMode: true });
    act(() => {
      libraryListener?.({ kind: "formatting", bookId: epubBook.id });
    });
    await waitFor(() => expect(region).toHaveAttribute("data-zen-mode", "true"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument(),
    );
    expect(
      within(region).queryByRole("button", { name: "Search in book" }),
    ).not.toBeInTheDocument();
    const zenShortcut = new KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });
    act(() => {
      window.dispatchEvent(zenShortcut);
    });
    expect(zenShortcut.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();
  });

  it("keeps each Reading Room window's search state independent", async () => {
    configureSections({
      docs: [makeDoc("<p>alpha</p><p>beta</p>")],
      hrefs: ["OEBPS/ch1.xhtml"],
      toc: [{ label: "Chapter One", href: "OEBPS/ch1.xhtml" }],
    });
    const { repository, epubBook } = await makeEpubRepository();
    const firstMeasurer = createAutoPageMeasurer();
    const firstWindow = render(
      <ReadingRoomView
        repository={repository}
        bookId={epubBook.id}
        pageMeasurer={firstMeasurer.measurer}
      />,
    );
    const firstRegion = await screen.findByRole("region", { name: /Reading Room/i });
    await waitFor(() => expect(firstMeasurer.calls.length).toBeGreaterThan(0));
    fireEvent.click(headerSearchButton(firstRegion));
    const firstDialog = await within(firstRegion).findByRole("dialog", {
      name: "Search in book",
    });
    const firstInput = within(firstDialog).getByRole("searchbox", { name: "Search in book" });
    fireEvent.change(firstInput, { target: { value: "alpha" } });
    expect(firstInput).toHaveValue("alpha");
    firstWindow.unmount();

    const secondMeasurer = createAutoPageMeasurer();
    render(
      <ReadingRoomView
        repository={repository}
        bookId={epubBook.id}
        pageMeasurer={secondMeasurer.measurer}
      />,
    );
    const secondRegion = await screen.findByRole("region", { name: /Reading Room/i });
    await waitFor(() => expect(secondMeasurer.calls.length).toBeGreaterThan(0));
    fireEvent.click(headerSearchButton(secondRegion));
    const secondDialog = await within(secondRegion).findByRole("dialog", {
      name: "Search in book",
    });
    const secondInput = within(secondDialog).getByRole("searchbox", { name: "Search in book" });
    expect(secondInput).toHaveValue("");
    expect(secondInput).toHaveFocus();
    expect(
      within(secondDialog).getByText("Search the whole book for words or phrases."),
    ).toBeInTheDocument();
    fireEvent.change(secondInput, { target: { value: "beta" } });
    expect(secondInput).toHaveValue("beta");
  });

  it("hides Search for non-EPUB seed books and ignores the shortcut", async () => {
    const repository = createTestLibraryRepository();
    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);
    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    expect(
      within(region).queryByRole("button", { name: "Search in book" }),
    ).not.toBeInTheDocument();
    const shortcut = new KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });
    act(() => {
      window.dispatchEvent(shortcut);
    });
    expect(shortcut.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();
  });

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
    expect(screen.getByTestId("reader-canvas")).toHaveClass("flex-1", "min-h-0", "overflow-hidden");

    const resultsCard = within(dialog).getByTestId("reader-search-results-card");
    expect(resultsCard).toHaveClass(
      "rounded-lg",
      "border",
      "border-outline-variant/80",
      "bg-surface-card",
      "shadow-card",
    );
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
    expect(within(dialog).getByText("0/0")).toHaveClass("hidden");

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
