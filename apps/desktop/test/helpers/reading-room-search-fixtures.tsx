import { render, screen, waitFor, within } from "@testing-library/react";
import type { EpubCfi, Highlight } from "@tranquility/shared";
import { expect, vi } from "vitest";
import { ReadingRoomView } from "../../src/renderer/src/views/ReadingRoomView.js";
import {
  type PaginationTarget,
  buildPageIndex,
} from "../../src/renderer/src/views/reading-room/page-index.js";
import type {
  FoliatePageBookLike,
  FoliatePageLayout,
  FoliatePageMeasureOptions,
  FoliatePageMeasurer,
} from "../../src/renderer/src/views/reading-room/page-measurer.js";
import { TEST_BOOKS, TEST_COLLECTIONS, createTestLibraryRepository } from "./library-fixtures.js";
import { controllerMocks } from "./read-aloud-controller-mock.js";

export function makeDoc(html: string, lang = "en"): Document {
  const doc = document.implementation.createHTMLDocument("Section");
  doc.documentElement.lang = lang;
  doc.body.innerHTML = html;
  return doc;
}

export function collectTextNodes(root: Node): Text[] {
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

export function absoluteOffset(doc: Document, targetNode: Node, targetOffset: number): number {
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

export function parseFakeCfi(cfi: string): { index: number; start: number; end: number } | null {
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

export function makeFakeCfi(index: number, start: number, end: number): EpubCfi {
  return `epubcfi(/6/${(index + 1) * 2}!/4/2,/1:${start},/1:${end})` as EpubCfi;
}

export function rangeFromOffsets(doc: Document, start: number, end: number): Range {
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

export function findCfiForText(doc: Document, sectionIndex: number, text: string): EpubCfi {
  const content = collectTextNodes(doc.body ?? doc.documentElement)
    .map((node) => node.nodeValue ?? "")
    .join("");
  const start = content.indexOf(text);
  if (start === -1) {
    throw new Error(`Text not found: ${text}`);
  }
  return makeFakeCfi(sectionIndex, start, start + text.length);
}

export interface FakeOverlayerEntry {
  range: Range;
  options: unknown;
}

export class FakeOverlayer {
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

export interface FakeSectionConfig {
  docs: Document[];
  hrefs: string[];
  linear: Array<"yes" | "no">;
  toc: Array<{ label?: string; href?: string }>;
  loadHandler?: (sectionIndex: number) => Promise<Document | null> | undefined;
}

export let fakeConfig: FakeSectionConfig = {
  docs: [],
  hrefs: [],
  linear: [],
  toc: [],
};

export class FakeFoliateView extends HTMLElement {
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

export class FakeResizeObserver implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

export function createAutoPageMeasurer() {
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

export function configureSections(overrides: Partial<FakeSectionConfig>) {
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

export async function makeEpubRepository(highlights: Highlight[] = []) {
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

export async function renderReadingRoom(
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

export function headerSearchButton(region: HTMLElement): HTMLElement {
  return within(region).getByRole("button", { name: "Search in book" });
}

const originalResizeObserver = globalThis.ResizeObserver;

export function resetReadingRoomSearchTestEnvironment(): void {
  controllerMocks.instances.length = 0;
  configureSections({ docs: [] });
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    writable: true,
    value: FakeResizeObserver,
  });
}

export function restoreReadingRoomSearchTestEnvironment(): void {
  if (originalResizeObserver === undefined) {
    Reflect.deleteProperty(globalThis, "ResizeObserver");
    return;
  }
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    writable: true,
    value: originalResizeObserver,
  });
}
