import type { ResolvedReaderRoleColors } from "@tranquility/design-system";
import type { ReaderFormatting } from "@tranquility/shared";
import { buildFoliateStyles } from "./foliate-helpers.js";
import type { FoliatePaginatorAttributes } from "./foliate-helpers.js";
import {
  type BuildPageIndexInput,
  type FoliateTargetBookLike,
  type PageIndex,
  type PageIndexSectionLike,
  type PageViewportBox,
  type PaginationTarget,
  type ResolvedPageTarget,
  buildPageIndex,
  groupPaginationTargets,
} from "./page-index.js";

export interface FoliatePageLayout {
  signature: string;
  formatting: ReaderFormatting;
  resolvedTheme: "light" | "dark";
  readerColors?: ResolvedReaderRoleColors;
  box: PageViewportBox;
  attributes: FoliatePaginatorAttributes;
}

export interface FoliatePageMeasureOptions {
  generation: number;
  isStale?: () => boolean;
}

export interface FoliateSpineSectionLike extends PageIndexSectionLike {
  id?: string;
  load?: () => Promise<unknown>;
  unload?: () => void;
  createDocument?: () => Promise<Document>;
  size?: number;
}

export interface FoliatePageBookLike extends FoliateTargetBookLike {
  dir?: string;
  sections?: readonly FoliateSpineSectionLike[];
  transformTarget?: EventTarget;
  toc?: unknown;
}

export interface FoliatePaginatorContentEntry {
  index?: number;
  doc?: Document;
}

export interface FoliatePaginatorLike {
  visibleScreen?: number;
  visibleScreenCount?: number;
  pages?: number;
  setAttribute?: (name: string, value: string) => void;
  setStyles?: (styles: string) => void;
  open?: (book: FoliatePageBookLike) => void;
  goTo?: (target: { index: number }) => Promise<unknown> | unknown;
  render?: () => void;
  scrollToAnchor?: (anchor: unknown, select?: boolean) => Promise<void> | void;
  getContents?: () => readonly FoliatePaginatorContentEntry[];
  destroy?: () => void;
}

export interface FoliatePageMeasurer {
  measure(
    layout: FoliatePageLayout,
    book: FoliatePageBookLike,
    targets: readonly PaginationTarget[],
    options: FoliatePageMeasureOptions,
  ): Promise<PageIndex>;
  dispose: () => void;
}

function nextFrame(): Promise<void> {
  if (typeof requestAnimationFrame === "function") {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function isLinearSpineSection(section: FoliateSpineSectionLike | undefined): boolean {
  return section?.linear !== "no" && section?.linear !== false;
}

function readVisibleScreenCount(renderer: FoliatePaginatorLike): number | null {
  try {
    const value = renderer.visibleScreenCount;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return null;
    }
    const count = Math.floor(value);
    return count >= 1 ? count : null;
  } catch {
    return null;
  }
}

function normalizeScreen(value: number | undefined, count: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 1;
  }
  return Math.min(count, Math.max(1, Math.floor(value)));
}

class StaleMeasurementError extends Error {
  constructor() {
    super("Pagination measurement is stale.");
    this.name = "StaleMeasurementError";
  }
}

function throwIfStale(isStale: () => boolean): void {
  if (isStale()) {
    throw new StaleMeasurementError();
  }
}

function applyLayoutToPaginator(renderer: FoliatePaginatorLike, layout: FoliatePageLayout): void {
  renderer.setStyles?.(
    buildFoliateStyles(layout.formatting, layout.resolvedTheme, layout.readerColors),
  );
  renderer.setAttribute?.("gap", layout.attributes.gap);
  renderer.setAttribute?.("margin", layout.attributes.margin);
  renderer.setAttribute?.("max-inline-size", layout.attributes.maxInlineSize);
  renderer.setAttribute?.("max-column-count", layout.attributes.maxColumnCount);
  renderer.render?.();
}

async function waitForSectionLayout(
  renderer: FoliatePaginatorLike,
  doc: Document,
  isStale: () => boolean,
): Promise<void> {
  try {
    await doc.fonts?.ready;
  } catch {
    // Font readiness is best-effort; the frame waits below still allow layout to settle.
  }
  if (isStale()) {
    return;
  }
  await nextFrame();
  let previous = readVisibleScreenCount(renderer);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (isStale()) {
      return;
    }
    await nextFrame();
    if (isStale()) {
      return;
    }
    const next = readVisibleScreenCount(renderer);
    if (previous !== null && next === previous) {
      return;
    }
    previous = next;
  }
}

/**
 * Sequential hidden-paginator measurement shared by production and tests. Callers own the
 * paginator element and are responsible for its offscreen host box and lifecycle.
 */
export async function measureBookWithPaginator(
  renderer: FoliatePaginatorLike,
  layout: FoliatePageLayout,
  book: FoliatePageBookLike,
  targets: readonly PaginationTarget[],
  options: FoliatePageMeasureOptions,
): Promise<PageIndex> {
  const isStale = (): boolean => options.isStale?.() ?? false;
  const sections = book.sections ?? [];
  const sectionCounts: Array<number | undefined> = [];
  const groupedTargets = groupPaginationTargets(targets, book);
  const resolvedTargets: ResolvedPageTarget[] = [];

  applyLayoutToPaginator(renderer, layout);

  for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex += 1) {
    throwIfStale(isStale);
    if (!isLinearSpineSection(sections[sectionIndex])) {
      continue;
    }

    let loaded = false;
    try {
      await renderer.goTo?.({ index: sectionIndex });
      loaded = true;
    } catch {
      loaded = false;
    }
    throwIfStale(isStale);

    const contents = renderer.getContents?.() ?? [];
    const entry = contents.find((item) => item.index === sectionIndex);
    if (!loaded || !entry?.doc) {
      // Failed section still contributes one safe screen; its targets fall back to persisted pages.
      sectionCounts[sectionIndex] = 1;
      continue;
    }

    await waitForSectionLayout(renderer, entry.doc, isStale);
    throwIfStale(isStale);

    const screenCount = readVisibleScreenCount(renderer) ?? 1;
    sectionCounts[sectionIndex] = screenCount;

    for (const target of groupedTargets.bySection.get(sectionIndex) ?? []) {
      throwIfStale(isStale);
      let screen = 1;
      try {
        const anchor = target.anchor(entry.doc);
        if (anchor === null || anchor === undefined || anchor === false) {
          continue;
        }
        if (typeof renderer.scrollToAnchor === "function" && anchor !== 0) {
          const scrollToAnchor = renderer.scrollToAnchor.bind(renderer);
          // Reset to the section start first so a no-op target scroll cannot inherit the
          // previous target's visibleScreen.
          await scrollToAnchor(0, false);
          throwIfStale(isStale);
          await scrollToAnchor(anchor, false);
          throwIfStale(isStale);
          screen = normalizeScreen(renderer.visibleScreen, screenCount);
        }
      } catch (error) {
        if (error instanceof StaleMeasurementError) {
          throw error;
        }
        screen = 1;
      }
      resolvedTargets.push({ key: target.key, sectionIndex, screen });
    }
  }

  const indexInput: BuildPageIndexInput = {
    sections,
    sectionCounts,
    targets: resolvedTargets,
  };
  return buildPageIndex(indexInput);
}

type HiddenPaginatorElement = HTMLElement & FoliatePaginatorLike;

interface HiddenPaginatorState {
  paginator: HiddenPaginatorElement | null;
  openedBook: FoliatePageBookLike | null;
}

function destroyHiddenPaginator(state: HiddenPaginatorState): void {
  const element = state.paginator;
  state.paginator = null;
  state.openedBook = null;
  if (!element) {
    return;
  }
  try {
    element.destroy?.();
  } catch {
    // Best-effort cleanup; the element is still removed from the DOM below.
  }
  element.remove();
}

async function createHiddenPaginator(): Promise<HiddenPaginatorElement> {
  if (!customElements.get("foliate-paginator")) {
    await import("../../vendor/foliate-js/paginator.js");
  }
  const element = document.createElement("foliate-paginator") as HiddenPaginatorElement;
  element.setAttribute("aria-hidden", "true");
  element.setAttribute("inert", "");
  Object.assign(element.style, {
    position: "fixed",
    top: "0",
    left: "-100000px",
    opacity: "0",
    pointerEvents: "none",
    zIndex: "-1",
    boxSizing: "border-box",
  });
  document.body.append(element);
  return element;
}

/**
 * Production measurer owning one hidden offscreen `<foliate-paginator>` cloned to the exact
 * mounted reader box/styles/attributes. Reused across layout recalculations for the same book.
 */
export function createFoliatePageMeasurer(): FoliatePageMeasurer {
  let disposed = false;
  const state: HiddenPaginatorState = {
    paginator: null,
    openedBook: null,
  };

  return {
    async measure(layout, book, targets, options) {
      const isStale = (): boolean => disposed || (options.isStale?.() ?? false);
      throwIfStale(isStale);
      if (!(layout.box.width > 0 && layout.box.height > 0)) {
        throw new Error("Pagination measurement requires a positive reader box.");
      }

      try {
        if (state.openedBook && state.openedBook !== book) {
          destroyHiddenPaginator(state);
        }
        let renderer = state.paginator;
        if (!renderer) {
          renderer = await createHiddenPaginator();
          state.paginator = renderer;
        }
        throwIfStale(isStale);
        renderer.style.width = `${layout.box.width}px`;
        renderer.style.height = `${layout.box.height}px`;
        if (state.openedBook !== book) {
          renderer.open?.(book);
          state.openedBook = book;
        }
        return await measureBookWithPaginator(renderer, layout, book, targets, {
          generation: options.generation,
          isStale,
        });
      } catch (error) {
        destroyHiddenPaginator(state);
        throw error;
      }
    },
    dispose() {
      disposed = true;
      destroyHiddenPaginator(state);
    },
  };
}
