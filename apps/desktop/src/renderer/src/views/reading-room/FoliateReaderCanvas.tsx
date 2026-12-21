import {
  type ResolvedReaderRoleColors,
  resolveTokenLength,
  tokens,
} from "@tranquility/design-system";
import {
  type Bookmark,
  type Chapter,
  type EpubCfi,
  type Highlight,
  type HighlightPaletteEntry,
  type ReaderFormatting,
  createDefaultHighlightPaletteEntries,
} from "@tranquility/shared";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type FoliateTocItem,
  buildFoliatePaginatorAttributes,
  buildFoliateStyles,
  computeViewportPageMetrics,
  computeViewportProgressFraction,
  getFallbackReaderColors,
  getHighlightColorCss,
  mapFoliateTocToChapters,
  readDocumentRootFontSizePx,
  resolveChapterIdFromHref,
} from "./foliate-helpers.js";
import {
  type PageIndex,
  type PaginationTarget,
  buildLayoutSignature,
  resolveLivePage,
  resolvePageCounter,
} from "./page-index.js";
import {
  type FoliatePageBookLike,
  type FoliatePageLayout,
  type FoliatePageMeasurer,
  createFoliatePageMeasurer,
} from "./page-measurer.js";
import type { CurrentSectionInfo } from "./read-aloud-controller.js";
import { normalizeLanguageCode } from "./read-aloud-sentences.js";

const PAGE_MEASURE_DEBOUNCE_MS = 150;

const DEFAULT_HIGHLIGHT_PALETTE_ENTRIES = createDefaultHighlightPaletteEntries();

export const TRANSIENT_READ_ALOUD_KEY = "tranquility-read-aloud-active";
export const TRANSIENT_SEARCH_MATCH_KEY = "tranquility-search-match";

export function getTransientReadAloudColor(
  theme: "light" | "dark",
  resolvedSelectionColor?: string,
): string {
  return resolvedSelectionColor ?? tokens[theme].selection;
}

export function getTransientSearchMatchColor(theme: "light" | "dark"): string {
  return theme === "dark" ? tokens.dark.primary : tokens.light.primary;
}

export function getTransientSearchMatchOpacity(theme: "light" | "dark"): string {
  return String(
    tokens.layout.reader[
      theme === "dark" ? "transient-search-opacity-dark" : "transient-search-opacity-light"
    ],
  );
}

export function getTransientReadAloudOpacity(theme: "light" | "dark"): string {
  return String(
    tokens.layout.reader[
      theme === "dark" ? "transient-read-aloud-opacity-dark" : "transient-read-aloud-opacity-light"
    ],
  );
}

function getTransientHighlightOptions() {
  const rootFontSize = readDocumentRootFontSizePx();
  const context = { rootFontSize };
  return {
    radius: resolveTokenLength(tokens.layout.reader["transient-highlight-radius"], context),
    paddingX: resolveTokenLength(tokens.layout.reader["transient-highlight-padding-x"], context),
    paddingY: resolveTokenLength(tokens.layout.reader["transient-highlight-padding-y"], context),
    fillLineGaps: true,
  } as const;
}

interface FoliateHighlightOptions {
  color?: string;
  opacity?: string;
  blendMode?: string;
  radius?: number;
  paddingX?: number;
  paddingY?: number;
  fillLineGaps?: boolean;
}

export interface FoliateLocationUpdate {
  cfi: EpubCfi;
  currentPage: number;
  totalPages: number;
  chapterCurrentPage: number;
  chapterTotalPages: number;
  pagesLeftInChapter: number;
  progressPercent: number;
  canGoPrev: boolean;
  canGoNext: boolean;
  chapterId: string | null;
  chapterTitle: string;
}

export interface FoliateTextSelection {
  quote: string;
  cfi: EpubCfi;
  chapterId: string;
  chapterTitle: string;
  pageNumber: number;
  range?: Range;
}

export interface FoliatePageCounterUpdate {
  currentPage: number | null;
  totalPages: number | null;
  targetPages: Readonly<Record<string, number>> | null;
  measuring: boolean;
}

export interface FoliateReaderHandle {
  prev: () => Promise<void>;
  next: () => Promise<void>;
  goTo: (target: string | number) => Promise<void>;
  getCurrentSection: () => CurrentSectionInfo | null;
  getSectionCount: () => number;
  getSectionHref: (sectionIndex: number) => string | null;
  getBookLanguage: () => string | undefined;
  getCfiForRange: (sectionIndex: number, range: Range) => EpubCfi | null;
  setTransientHighlight: (sectionIndex: number, range: Range | null) => void;
  clearTransientHighlight: () => void;
  revealSearchMatch: (cfi: EpubCfi) => Promise<boolean>;
  clearSearchHighlight: () => void;
  scrollToRange: (sectionIndex: number, range: Range, cfi?: EpubCfi) => Promise<void>;
  goToSection: (
    sectionIndex: number,
  ) => Promise<{ index: number; doc: Document; language?: string | null } | null>;
  loadSectionDocument: (
    sectionIndex: number,
  ) => Promise<{ doc: Document; language?: string | null } | null>;
}

export interface FoliateReaderCanvasProps {
  epubSha256: string;
  bookTitle: string;
  initialCfi: EpubCfi | null;
  formatting: ReaderFormatting;
  resolvedTheme: "light" | "dark";
  readerColors?: ResolvedReaderRoleColors;
  viewportWidth: number;
  highlights: readonly Highlight[];
  bookmarks?: readonly Bookmark[];
  palette?: readonly HighlightPaletteEntry[];
  onTocLoaded: (chapters: Chapter[], hrefByChapterId: ReadonlyMap<string, string>) => void;
  onRelocate: (location: FoliateLocationUpdate) => void;
  onTextSelected: (selection: FoliateTextSelection) => void;
  onSelectHighlight: (highlight: Highlight, range?: Range) => void;
  onOutsideInteraction?: () => void;
  onManualNavigation?: () => void;
  pageMeasurer?: FoliatePageMeasurer;
  onPageCounterChange?: (update: FoliatePageCounterUpdate) => void;
}

interface FoliateOverlayerLike {
  add: (
    key: string,
    range: Range,
    draw: (rects: DOMRect[], options?: FoliateHighlightOptions) => SVGElement,
    options?: FoliateHighlightOptions,
  ) => void;
  remove: (key: string) => void;
  redraw?: () => void;
}

interface FoliateContentEntry {
  index: number;
  doc?: Document;
  overlayer?: FoliateOverlayerLike;
}

interface FoliateRendererElement extends HTMLElement {
  atStart?: boolean;
  atEnd?: boolean;
  page?: number;
  pages?: number;
  visibleScreen?: number;
  visibleScreenCount?: number;
  setStyles: (css: string) => void;
  getContents?: () => FoliateContentEntry[];
  scrollToAnchor?: (anchor: Range | Element | number, select?: boolean) => Promise<void>;
  render?: () => void;
}

function applyFoliateRendererSettings(
  renderer: FoliateRendererElement | undefined,
  formatting: ReaderFormatting,
  resolvedTheme: "light" | "dark",
  viewportWidth: number,
  readerColors?: ResolvedReaderRoleColors,
): void {
  if (!renderer) {
    return;
  }
  renderer.setStyles?.(buildFoliateStyles(formatting, resolvedTheme, readerColors));
  const attrs = buildFoliatePaginatorAttributes(formatting, viewportWidth);
  renderer.setAttribute("gap", attrs.gap);
  renderer.setAttribute("margin", attrs.margin);
  renderer.setAttribute("max-inline-size", attrs.maxInlineSize);
  renderer.setAttribute("max-column-count", attrs.maxColumnCount);
  renderer.render?.();
}

interface ResolvedFoliateNavigation {
  index?: number;
  anchor?: unknown;
}

interface FoliateViewElement extends HTMLElement {
  book?: FoliatePageBookLike & {
    toc?: FoliateTocItem[];
    metadata?: { language?: string | string[] };
    resolveCFI?: (cfi: string) => ResolvedFoliateNavigation | null | undefined;
  };
  lastLocation?: { range?: Range };
  renderer?: FoliateRendererElement;
  open: (url: string) => Promise<void>;
  init: (opts: { lastLocation?: string; showTextStart?: boolean }) => Promise<void>;
  prev: () => Promise<void>;
  next: () => Promise<void>;
  goTo: (target: string | number) => Promise<unknown>;
  resolveCFI?: (cfi: string) => ResolvedFoliateNavigation | null | undefined;
  close: () => void;
  getCFI: (index: number, range: Range) => string;
  addAnnotation: (annotation: { value: string; color?: string; id?: string }) => Promise<unknown>;
  deleteAnnotation: (annotation: { value: string }) => Promise<unknown>;
}

function resolveFoliateCfiTarget(
  view: FoliateViewElement,
  cfi: EpubCfi,
): ResolvedFoliateNavigation | null {
  try {
    if (typeof view.resolveCFI === "function") {
      return view.resolveCFI(cfi) ?? null;
    }
    if (typeof view.book?.resolveCFI === "function") {
      return view.book.resolveCFI(cfi) ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

function resolveAnchorRange(anchor: unknown, doc: Document): Range | null {
  try {
    const value =
      typeof anchor === "function" ? (anchor as (document: Document) => unknown)(doc) : anchor;
    if (!value || typeof value !== "object") {
      return null;
    }
    const range = value as Range;
    if (typeof range.toString !== "function" || !range.startContainer || !range.endContainer) {
      return null;
    }
    return range;
  } catch {
    return null;
  }
}

/**
 * Full-bleed foliate-js EPUB viewport host for imported books.
 */
export const FoliateReaderCanvas = forwardRef<FoliateReaderHandle, FoliateReaderCanvasProps>(
  function FoliateReaderCanvas(
    {
      epubSha256,
      bookTitle,
      initialCfi,
      formatting,
      resolvedTheme,
      readerColors,
      viewportWidth,
      highlights,
      bookmarks = [],
      palette,
      onTocLoaded,
      onRelocate,
      onTextSelected,
      onSelectHighlight,
      onOutsideInteraction,
      onManualNavigation,
      pageMeasurer,
      onPageCounterChange,
    },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<FoliateViewElement | null>(null);
    const overlayerDrawRef = useRef<
      ((rects: DOMRect[], options?: FoliateHighlightOptions) => SVGElement) | null
    >(null);
    const activeTransientRef = useRef<{ sectionIndex: number; range: Range } | null>(null);
    const activeSearchRef = useRef<{ cfi: EpubCfi; sectionIndex: number } | null>(null);
    const searchRevealSeqRef = useRef(0);
    const [ready, setReady] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [readerBox, setReaderBox] = useState({ width: 0, height: 0 });

    const pageMeasurerRef = useRef<FoliatePageMeasurer | undefined>(pageMeasurer);
    pageMeasurerRef.current = pageMeasurer;
    const ownedMeasurerRef = useRef<FoliatePageMeasurer | null>(null);
    const usedMeasurerRef = useRef<FoliatePageMeasurer | null>(null);
    const disposedRef = useRef(false);
    const generationRef = useRef(0);
    const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const desiredLayoutRef = useRef<FoliatePageLayout | null>(null);
    const startRequestedRef = useRef(false);
    const loopRunningRef = useRef(false);
    const activeSignatureRef = useRef<string | null>(null);
    const activeTargetSignatureRef = useRef<string | null>(null);
    const currentLayoutRef = useRef<FoliatePageLayout | null>(null);
    const publishedIndexRef = useRef<{ signature: string; index: PageIndex } | null>(null);
    const measuringRef = useRef(false);
    // Exact counters from a settled measurement/relocate only; fallback estimates never stored here.
    const lastExactCounterRef = useRef<{ currentPage: number; totalPages: number } | null>(null);
    const lastExactTargetPagesRef = useRef<Readonly<Record<string, number>> | null>(null);
    const latestLiveRef = useRef<{
      sectionIndex?: number;
      visibleScreen?: number;
      fallback?: { currentPage: number; totalPages: number };
    } | null>(null);

    const hrefMapRef = useRef<ReadonlyMap<string, string>>(new Map());
    const latestLocRef = useRef<{
      chapterId: string;
      chapterTitle: string;
      pageNumber: number;
    }>({
      chapterId: "ch-1",
      chapterTitle: bookTitle,
      pageNumber: 1,
    });
    const activePalette = useMemo(() => palette ?? DEFAULT_HIGHLIGHT_PALETTE_ENTRIES, [palette]);
    const highlightPaletteRef = useRef<readonly HighlightPaletteEntry[]>(activePalette);
    highlightPaletteRef.current = activePalette;
    const highlightsRef = useRef<readonly Highlight[]>(highlights);
    highlightsRef.current = highlights;
    const bookmarksRef = useRef<readonly Bookmark[]>(bookmarks);
    bookmarksRef.current = bookmarks;
    const syncedCfisRef = useRef<
      Map<string, { id: string; colorId: string; resolvedColor: string }>
    >(new Map());

    const callbacksRef = useRef({
      onTocLoaded,
      onRelocate,
      onTextSelected,
      onSelectHighlight,
      onOutsideInteraction,
      onManualNavigation,
      onPageCounterChange,
    });
    callbacksRef.current = {
      onTocLoaded,
      onRelocate,
      onTextSelected,
      onSelectHighlight,
      onOutsideInteraction,
      onManualNavigation,
      onPageCounterChange,
    };

    const effectiveReaderColors = useMemo(
      () => readerColors ?? getFallbackReaderColors(resolvedTheme),
      [readerColors, resolvedTheme],
    );
    const formattingRef = useRef({
      formatting,
      resolvedTheme,
      viewportWidth,
      effectiveReaderColors,
    });
    formattingRef.current = { formatting, resolvedTheme, viewportWidth, effectiveReaderColors };

    const annotationTargetSignature = useMemo(() => {
      const cfis = new Set<string>();
      for (const annotation of [...highlights, ...bookmarks]) {
        const cfi = annotation.anchor?.cfi;
        if (typeof cfi === "string" && cfi) {
          cfis.add(cfi);
        }
      }
      return Array.from(cfis).sort().join("|");
    }, [highlights, bookmarks]);

    const emitPageCounter = useCallback((update: FoliatePageCounterUpdate): void => {
      callbacksRef.current.onPageCounterChange?.(update);
    }, []);

    const readLiveSectionScreen = useCallback(() => {
      const view = viewRef.current;
      const renderer = view?.renderer;
      const entryIndex = renderer?.getContents?.()[0]?.index;
      const latest = latestLiveRef.current;
      const sectionIndex =
        typeof entryIndex === "number" && Number.isInteger(entryIndex)
          ? entryIndex
          : latest?.sectionIndex;
      const rawVisibleScreen = renderer?.visibleScreen;
      const visibleScreen =
        typeof rawVisibleScreen === "number" && Number.isFinite(rawVisibleScreen)
          ? rawVisibleScreen
          : latest?.visibleScreen;
      return { sectionIndex, visibleScreen, fallback: latest?.fallback };
    }, []);

    const publishFallbackCounter = useCallback((): void => {
      measuringRef.current = false;
      const live = readLiveSectionScreen();
      const resolved = resolvePageCounter(null, live.sectionIndex, live.visibleScreen, {
        currentPage: live.fallback?.currentPage,
        totalPages: live.fallback?.totalPages,
      });
      const counter = resolved ?? { currentPage: 1, totalPages: 1 };
      emitPageCounter({
        currentPage: counter.currentPage,
        totalPages: counter.totalPages,
        targetPages: lastExactTargetPagesRef.current,
        measuring: false,
      });
    }, [emitPageCounter, readLiveSectionScreen]);

    const getMeasurer = useCallback((): FoliatePageMeasurer => {
      if (pageMeasurerRef.current) {
        return pageMeasurerRef.current;
      }
      if (!ownedMeasurerRef.current) {
        ownedMeasurerRef.current = createFoliatePageMeasurer();
      }
      return ownedMeasurerRef.current;
    }, []);

    const buildPaginationTargets = useCallback((): PaginationTarget[] => {
      const targets: PaginationTarget[] = [];
      for (const [key, href] of hrefMapRef.current) {
        if (href) {
          targets.push({ key, kind: "toc", href });
        }
      }
      const seenCfis = new Set<string>();
      for (const annotation of [...highlightsRef.current, ...bookmarksRef.current]) {
        const cfi = annotation.anchor?.cfi;
        if (!cfi || seenCfis.has(cfi)) {
          continue;
        }
        seenCfis.add(cfi);
        targets.push({ key: cfi, kind: "annotation", cfi });
      }
      return targets;
    }, []);

    const runMeasureLoopRef = useRef<() => Promise<void>>(async () => {});
    const runMeasureLoop = useCallback(async (): Promise<void> => {
      if (loopRunningRef.current) {
        return;
      }
      loopRunningRef.current = true;
      try {
        while (startRequestedRef.current) {
          startRequestedRef.current = false;
          if (disposedRef.current) {
            break;
          }
          const layout = desiredLayoutRef.current;
          const book = viewRef.current?.book;
          if (!layout || !book) {
            continue;
          }
          const generation = generationRef.current;
          const measurer = getMeasurer();
          usedMeasurerRef.current = measurer;
          try {
            const result = await measurer.measure(layout, book, buildPaginationTargets(), {
              generation,
              isStale: () => disposedRef.current || generation !== generationRef.current,
            });
            if (disposedRef.current || generation !== generationRef.current) {
              continue;
            }
            publishedIndexRef.current = { signature: layout.signature, index: result };
            const live = readLiveSectionScreen();
            const resolved = resolvePageCounter(result, live.sectionIndex, live.visibleScreen, {
              currentPage: live.fallback?.currentPage ?? 1,
              totalPages: result?.totalPages,
            });
            const counter = resolved ?? { currentPage: 1, totalPages: 1 };
            measuringRef.current = false;
            lastExactCounterRef.current = counter;
            lastExactTargetPagesRef.current = result?.targetPages ?? {};
            latestLocRef.current = {
              ...latestLocRef.current,
              pageNumber: counter.currentPage,
            };
            emitPageCounter({
              currentPage: counter.currentPage,
              totalPages: counter.totalPages,
              targetPages: lastExactTargetPagesRef.current,
              measuring: false,
            });
          } catch {
            if (disposedRef.current || generation !== generationRef.current) {
              continue;
            }
            publishFallbackCounter();
          }
        }
      } finally {
        loopRunningRef.current = false;
        if (startRequestedRef.current && !disposedRef.current) {
          void runMeasureLoopRef.current();
        }
      }
    }, [
      buildPaginationTargets,
      emitPageCounter,
      getMeasurer,
      publishFallbackCounter,
      readLiveSectionScreen,
    ]);
    runMeasureLoopRef.current = runMeasureLoop;

    const applyTransientHighlightToOverlayer = useCallback(
      (sectionIndex: number, range: Range | null): void => {
        const view = viewRef.current;
        const drawFn = overlayerDrawRef.current;
        const contents = view?.renderer?.getContents?.() ?? [];
        for (const entry of contents) {
          entry.overlayer?.remove(TRANSIENT_READ_ALOUD_KEY);
        }
        if (!range || !drawFn) {
          activeTransientRef.current = null;
          return;
        }
        activeTransientRef.current = { sectionIndex, range };
        const target = contents.find((entry) => entry.index === sectionIndex);
        if (target?.overlayer) {
          try {
            target.overlayer.add(TRANSIENT_READ_ALOUD_KEY, range, drawFn, {
              color: getTransientReadAloudColor(
                formattingRef.current.resolvedTheme,
                formattingRef.current.effectiveReaderColors.selection,
              ),
              opacity: getTransientReadAloudOpacity(formattingRef.current.resolvedTheme),
              ...getTransientHighlightOptions(),
            });
          } catch {
            // Ignore detached range errors during rapid section transitions.
          }
        }
      },
      [],
    );

    const applySearchHighlightToOverlayer = useCallback(
      (sectionIndex: number, range: Range | null): void => {
        const view = viewRef.current;
        const drawFn = overlayerDrawRef.current;
        const contents = view?.renderer?.getContents?.() ?? [];
        for (const entry of contents) {
          entry.overlayer?.remove(TRANSIENT_SEARCH_MATCH_KEY);
        }
        if (!range || !drawFn) {
          return;
        }
        const target = contents.find((entry) => entry.index === sectionIndex);
        if (target?.overlayer) {
          try {
            target.overlayer.add(TRANSIENT_SEARCH_MATCH_KEY, range, drawFn, {
              color: getTransientSearchMatchColor(formattingRef.current.resolvedTheme),
              opacity: getTransientSearchMatchOpacity(formattingRef.current.resolvedTheme),
              ...getTransientHighlightOptions(),
            });
          } catch {
            // Ignore detached range errors during rapid section transitions.
          }
        }
      },
      [],
    );

    const resolveLiveSearchRange = useCallback(
      (cfi: EpubCfi): { sectionIndex: number; range: Range } | null => {
        const view = viewRef.current;
        if (!view) {
          return null;
        }
        const resolved = resolveFoliateCfiTarget(view, cfi);
        if (!resolved || typeof resolved.index !== "number") {
          return null;
        }
        const entry = view.renderer
          ?.getContents?.()
          .find((item) => item.index === resolved.index && item.doc);
        if (!entry?.doc) {
          return null;
        }
        const range = resolveAnchorRange(resolved.anchor, entry.doc);
        if (!range) {
          return null;
        }
        return { sectionIndex: resolved.index, range };
      },
      [],
    );

    const reapplySearchHighlight = useCallback((): boolean => {
      const active = activeSearchRef.current;
      if (!active) {
        applySearchHighlightToOverlayer(-1, null);
        return false;
      }
      const live = resolveLiveSearchRange(active.cfi);
      if (!live) {
        applySearchHighlightToOverlayer(-1, null);
        return false;
      }
      applySearchHighlightToOverlayer(live.sectionIndex, live.range);
      return true;
    }, [applySearchHighlightToOverlayer, resolveLiveSearchRange]);

    useImperativeHandle(
      ref,
      () => ({
        prev: async () => {
          await viewRef.current?.prev();
        },
        next: async () => {
          await viewRef.current?.next();
        },
        goTo: async (target: string | number) => {
          await viewRef.current?.goTo(target);
        },
        getCurrentSection: () => {
          const view = viewRef.current;
          const entry = view?.renderer?.getContents?.()[0];
          if (!view || !entry?.doc) {
            return null;
          }
          const totalSections = view.book?.sections?.length ?? 1;
          const lang =
            entry.doc.documentElement?.lang || normalizeLanguageCode(view.book?.metadata?.language);
          return {
            index: entry.index,
            doc: entry.doc,
            language: lang,
            totalSections,
            visibleRange: view.lastLocation?.range ?? null,
          };
        },
        getSectionCount: () => viewRef.current?.book?.sections?.length ?? 0,
        getSectionHref: (sectionIndex: number) =>
          viewRef.current?.book?.sections?.[sectionIndex]?.id ?? null,
        getBookLanguage: () => normalizeLanguageCode(viewRef.current?.book?.metadata?.language),
        getCfiForRange: (sectionIndex: number, range: Range) => {
          const view = viewRef.current;
          if (!view) {
            return null;
          }
          try {
            const cfi = view.getCFI(sectionIndex, range);
            return /^epubcfi\(.+\)$/.test(cfi) ? (cfi as EpubCfi) : null;
          } catch {
            return null;
          }
        },
        setTransientHighlight: (sectionIndex: number, range: Range | null) => {
          applyTransientHighlightToOverlayer(sectionIndex, range);
        },
        clearTransientHighlight: () => {
          applyTransientHighlightToOverlayer(-1, null);
        },
        revealSearchMatch: async (cfi: EpubCfi) => {
          const token = ++searchRevealSeqRef.current;
          const view = viewRef.current;
          if (!view) {
            return false;
          }
          const preResolved = resolveFoliateCfiTarget(view, cfi);
          if (!preResolved || typeof preResolved.index !== "number") {
            return false;
          }
          let goResult: unknown;
          try {
            goResult = await view.goTo(cfi);
          } catch {
            return false;
          }
          if (searchRevealSeqRef.current !== token) {
            return false;
          }
          const resultNavigation =
            goResult && typeof goResult === "object"
              ? (goResult as ResolvedFoliateNavigation)
              : null;
          const freshResolved =
            resultNavigation && typeof resultNavigation.anchor !== "undefined"
              ? resultNavigation
              : (resolveFoliateCfiTarget(view, cfi) ?? resultNavigation ?? preResolved);
          const targetIndex =
            typeof resultNavigation?.index === "number"
              ? resultNavigation.index
              : typeof freshResolved?.index === "number"
                ? freshResolved.index
                : preResolved.index;
          const anchor = freshResolved?.anchor ?? preResolved.anchor;
          const entry = view.renderer
            ?.getContents?.()
            .find((item) => item.index === targetIndex && item.doc);
          if (!entry?.doc) {
            return false;
          }
          const range = resolveAnchorRange(anchor, entry.doc);
          if (!range) {
            return false;
          }
          if (searchRevealSeqRef.current !== token) {
            return false;
          }
          activeSearchRef.current = { cfi, sectionIndex: targetIndex };
          applySearchHighlightToOverlayer(targetIndex, range);
          return true;
        },
        clearSearchHighlight: () => {
          searchRevealSeqRef.current += 1;
          activeSearchRef.current = null;
          applySearchHighlightToOverlayer(-1, null);
        },
        scrollToRange: async (sectionIndex: number, range: Range, cfi?: EpubCfi) => {
          const view = viewRef.current;
          if (!view?.renderer) {
            return;
          }
          try {
            const current = view.renderer.getContents?.()[0];
            if (!current || current.index !== sectionIndex) {
              if (cfi) {
                await view.goTo(cfi);
                return;
              }
              await view.goTo(sectionIndex);
            }
            const activeEntry = view.renderer.getContents?.()[0];
            const isLiveRange =
              Boolean(activeEntry?.doc) &&
              range.startContainer?.ownerDocument === activeEntry?.doc &&
              Boolean(range.startContainer?.isConnected);
            const rects = isLiveRange ? range.getClientRects?.() : undefined;
            const hasRenderableRect = Boolean(
              rects &&
                rects.length > 0 &&
                Array.from(rects).some((rect) => rect.width > 0 && rect.height > 0),
            );
            if (hasRenderableRect && view.renderer.scrollToAnchor) {
              await view.renderer.scrollToAnchor(range, false);
              return;
            }
            if (cfi) {
              await view.goTo(cfi);
              return;
            }
            await view.renderer.scrollToAnchor?.(range, false);
          } catch {
            if (cfi) {
              try {
                await view.goTo(cfi);
              } catch {
                // Auto-follow scroll/navigation errors are best-effort and must not escape.
              }
            }
          }
        },
        goToSection: async (sectionIndex: number) => {
          const view = viewRef.current;
          if (!view) {
            return null;
          }
          try {
            await view.goTo(sectionIndex);
          } catch {
            return null;
          }
          const entry = view.renderer?.getContents?.().find((item) => item.index === sectionIndex);
          if (!entry?.doc) {
            return null;
          }
          return {
            index: entry.index,
            doc: entry.doc,
            language:
              entry.doc.documentElement?.lang ||
              normalizeLanguageCode(view.book?.metadata?.language),
          };
        },
        loadSectionDocument: async (sectionIndex: number) => {
          const view = viewRef.current;
          const section = view?.book?.sections?.[sectionIndex];
          if (!section?.createDocument) {
            return null;
          }
          const doc = await section.createDocument();
          if (!doc) {
            return null;
          }
          return {
            doc,
            language:
              doc.documentElement?.lang || normalizeLanguageCode(view?.book?.metadata?.language),
          };
        },
      }),
      [applySearchHighlightToOverlayer, applyTransientHighlightToOverlayer],
    );

    useEffect(() => {
      const host = hostRef.current;
      if (!host) {
        return;
      }
      let cancelled = false;
      let mountedView: FoliateViewElement | null = null;
      let activeDocCleanup: (() => void) | null = null;

      generationRef.current += 1;
      activeSearchRef.current = null;
      searchRevealSeqRef.current += 1;
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      startRequestedRef.current = false;
      desiredLayoutRef.current = null;
      activeSignatureRef.current = null;
      currentLayoutRef.current = null;
      publishedIndexRef.current = null;
      measuringRef.current = false;
      activeTargetSignatureRef.current = null;
      lastExactCounterRef.current = null;
      lastExactTargetPagesRef.current = null;
      latestLiveRef.current = null;
      setReaderBox((prev) =>
        prev.width === 0 && prev.height === 0 ? prev : { width: 0, height: 0 },
      );

      const mount = async () => {
        setReady(false);
        setErrorMessage(null);
        try {
          const [, overlayerMod] = await Promise.all([
            import("../../vendor/foliate-js/view.js"),
            import("../../vendor/foliate-js/overlayer.js"),
          ]);
          if (cancelled || !hostRef.current) {
            return;
          }
          const OverlayerClass = overlayerMod.Overlayer as {
            highlight: (rects: DOMRect[], options?: FoliateHighlightOptions) => SVGElement;
          };
          overlayerDrawRef.current = OverlayerClass.highlight;

          const view = document.createElement("foliate-view") as FoliateViewElement;
          view.style.display = "block";
          view.style.width = "100%";
          view.style.height = "100%";
          view.style.setProperty(
            "--overlayer-highlight-opacity",
            String(tokens.layout.reader["foliate-overlayer-highlight-opacity"]),
          );
          host.replaceChildren(view);
          mountedView = view;
          viewRef.current = view;

          view.addEventListener("relocate", (event) => {
            const detail = (
              event as CustomEvent<{
                cfi?: string;
                fraction?: number;
                startFraction?: number;
                size?: number;
                visibleScreen?: number;
                visibleScreenCount?: number;
                tocItem?: { label?: string; href?: string };
                location?: { current?: number; total?: number };
              }>
            ).detail;
            if (!detail?.cfi || !/^epubcfi\(.+\)$/.test(detail.cfi)) {
              return;
            }
            const sections = view.book?.sections ?? [];
            const sectionSizes = sections.map((section) => section.size ?? 0);
            const activeSectionIndex = view.renderer?.getContents?.()[0]?.index;
            const sectionSize =
              activeSectionIndex !== undefined ? sections[activeSectionIndex]?.size : undefined;
            const totalBookBytes = sectionSizes.reduce((sum, size) => sum + size, 0);
            const screenPage = detail.visibleScreen ?? view.renderer?.visibleScreen;
            const metricsInput = {
              screenPage,
              screenTotal: detail.visibleScreenCount ?? view.renderer?.visibleScreenCount,
              rendererPage: view.renderer?.page,
              rendererPages: view.renderer?.pages,
              sectionIndex: activeSectionIndex,
              sectionSizes,
              sectionSize,
              totalBookBytes,
              fraction: detail.fraction,
              startFraction: detail.startFraction,
              locationCurrent: detail.location?.current,
              locationTotal: detail.location?.total,
            };
            const fallbackMetrics = computeViewportPageMetrics(metricsInput);
            const progressPercent = Math.min(
              100,
              Math.max(0, Math.round(computeViewportProgressFraction(metricsInput) * 100)),
            );
            latestLiveRef.current = {
              sectionIndex: typeof activeSectionIndex === "number" ? activeSectionIndex : undefined,
              visibleScreen: typeof screenPage === "number" ? screenPage : undefined,
              fallback: {
                currentPage: fallbackMetrics.currentPage,
                totalPages: fallbackMetrics.totalPages,
              },
            };
            const published = publishedIndexRef.current;
            let matchesCurrentLayout = false;
            if (published) {
              const rect = view.getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0) {
                const fmt = formattingRef.current;
                const attrs = buildFoliatePaginatorAttributes(fmt.formatting, fmt.viewportWidth);
                const liveSignature = buildLayoutSignature(
                  fmt.formatting,
                  { width: rect.width, height: rect.height },
                  attrs,
                );
                matchesCurrentLayout = liveSignature === published.signature;
              } else {
                matchesCurrentLayout = currentLayoutRef.current?.signature === published.signature;
              }
            }
            const exact = matchesCurrentLayout
              ? resolveLivePage(published?.index, activeSectionIndex, screenPage)
              : null;
            if (exact) {
              measuringRef.current = false;
              lastExactCounterRef.current = exact;
              callbacksRef.current.onPageCounterChange?.({
                currentPage: exact.currentPage,
                totalPages: exact.totalPages,
                targetPages: lastExactTargetPagesRef.current,
                measuring: false,
              });
            } else if (!measuringRef.current) {
              const fallbackCounter = resolvePageCounter(null, activeSectionIndex, screenPage, {
                currentPage: fallbackMetrics.currentPage,
                totalPages: fallbackMetrics.totalPages,
              }) ?? { currentPage: 1, totalPages: 1 };
              callbacksRef.current.onPageCounterChange?.({
                currentPage: fallbackCounter.currentPage,
                totalPages: fallbackCounter.totalPages,
                targetPages: lastExactTargetPagesRef.current,
                measuring: false,
              });
            }
            const currentPage = exact?.currentPage ?? fallbackMetrics.currentPage;
            const totalPages = exact?.totalPages ?? fallbackMetrics.totalPages;
            const canGoPrev = !(view.renderer?.atStart ?? false);
            const canGoNext = !(view.renderer?.atEnd ?? false);
            const chapterId = resolveChapterIdFromHref(detail.tocItem?.href, hrefMapRef.current);
            const chapterTitle = detail.tocItem?.label?.trim() || bookTitle;
            latestLocRef.current = {
              chapterId: chapterId ?? "ch-1",
              chapterTitle,
              pageNumber: currentPage,
            };
            callbacksRef.current.onRelocate({
              cfi: detail.cfi as EpubCfi,
              currentPage,
              totalPages,
              chapterCurrentPage: fallbackMetrics.chapterCurrentPage,
              chapterTotalPages: fallbackMetrics.chapterTotalPages,
              pagesLeftInChapter: fallbackMetrics.pagesLeftInChapter,
              progressPercent,
              canGoPrev,
              canGoNext,
              chapterId,
              chapterTitle,
            });
          });

          view.addEventListener("load", (event) => {
            const detail = (event as CustomEvent<{ doc?: Document; index?: number }>).detail;
            const doc = detail?.doc;
            const index = detail?.index;
            if (!doc || index === undefined) {
              return;
            }
            const onMouseUp = () => {
              const sel = doc.getSelection();
              const quote = sel?.toString().trim() ?? "";
              if (!sel || sel.rangeCount === 0 || !quote) {
                return;
              }
              const range = sel.getRangeAt(0);
              const cfi = view.getCFI(index, range);
              if (!/^epubcfi\(.+\)$/.test(cfi)) {
                return;
              }
              callbacksRef.current.onTextSelected({
                quote,
                cfi: cfi as EpubCfi,
                chapterId: latestLocRef.current.chapterId,
                chapterTitle: latestLocRef.current.chapterTitle,
                pageNumber: latestLocRef.current.pageNumber,
                range: range.cloneRange(),
              });
            };
            const onKeyDown = (keyEvent: KeyboardEvent) => {
              if (keyEvent.metaKey || keyEvent.ctrlKey || keyEvent.altKey) {
                return;
              }
              if (keyEvent.key === "ArrowLeft") {
                keyEvent.preventDefault();
                callbacksRef.current.onManualNavigation?.();
                void view.prev();
              } else if (keyEvent.key === "ArrowRight" || keyEvent.key === " ") {
                keyEvent.preventDefault();
                callbacksRef.current.onManualNavigation?.();
                void view.next();
              }
            };
            const onMouseDown = () => {
              callbacksRef.current.onOutsideInteraction?.();
            };
            activeDocCleanup?.();
            doc.addEventListener("mousedown", onMouseDown);
            doc.addEventListener("mouseup", onMouseUp);
            doc.addEventListener("keydown", onKeyDown);
            const cleanup = () => {
              doc.removeEventListener("mousedown", onMouseDown);
              doc.removeEventListener("mouseup", onMouseUp);
              doc.removeEventListener("keydown", onKeyDown);
            };
            doc.defaultView?.addEventListener("pagehide", cleanup, { once: true });
            activeDocCleanup = cleanup;
          });

          view.addEventListener("create-overlay", (event) => {
            const detail = (event as CustomEvent<{ index?: number }>).detail;
            for (const hl of highlightsRef.current) {
              void view.addAnnotation({
                value: hl.anchor.cfi,
                color: hl.color,
                id: hl.id,
              });
            }
            const activeTransient = activeTransientRef.current;
            if (activeTransient && detail?.index === activeTransient.sectionIndex) {
              applyTransientHighlightToOverlayer(
                activeTransient.sectionIndex,
                activeTransient.range,
              );
            }
            const activeSearch = activeSearchRef.current;
            if (activeSearch && detail?.index === activeSearch.sectionIndex) {
              const token = searchRevealSeqRef.current;
              const expectedCfi = activeSearch.cfi;
              // view.js emits create-overlay before paginator assigns the new live #view.
              queueMicrotask(() => {
                if (searchRevealSeqRef.current !== token) {
                  return;
                }
                if (activeSearchRef.current?.cfi !== expectedCfi) {
                  return;
                }
                reapplySearchHighlight();
              });
            }
          });

          view.addEventListener("draw-annotation", (event) => {
            const detail = (
              event as CustomEvent<{
                draw: (
                  fn: (rects: DOMRect[], options?: { color?: string }) => SVGElement,
                  opts?: { color?: string },
                ) => void;
                annotation: { color?: string };
              }>
            ).detail;
            if (!detail) {
              return;
            }
            detail.draw(OverlayerClass.highlight, {
              color: getHighlightColorCss(
                detail.annotation.color ?? "botanical-sage",
                highlightPaletteRef.current,
              ),
            });
          });

          view.addEventListener("show-annotation", (event) => {
            const detail = (event as CustomEvent<{ value?: string; range?: Range }>).detail;
            if (!detail?.value) {
              return;
            }
            const matched = highlightsRef.current.find((hl) => hl.anchor.cfi === detail.value);
            if (matched) {
              callbacksRef.current.onSelectHighlight(matched, detail.range);
            }
          });

          await view.open(`tranquility-blob://epubs/${epubSha256}.epub`);
          if (cancelled) {
            return;
          }

          const mappedToc = mapFoliateTocToChapters(view.book?.toc);
          hrefMapRef.current = mappedToc.hrefByChapterId;
          if (mappedToc.chapters.length > 0) {
            callbacksRef.current.onTocLoaded(mappedToc.chapters, mappedToc.hrefByChapterId);
          }

          await view.init({
            ...(initialCfi ? { lastLocation: initialCfi } : {}),
            showTextStart: !initialCfi,
          });
          if (cancelled) {
            return;
          }

          const {
            formatting: fmt,
            resolvedTheme: theme,
            viewportWidth: width,
            effectiveReaderColors: colors,
          } = formattingRef.current;
          applyFoliateRendererSettings(view.renderer, fmt, theme, width, colors);
          setReady(true);
        } catch (err) {
          if (!cancelled) {
            setErrorMessage(err instanceof Error ? err.message : "Unable to render EPUB book.");
          }
        }
      };

      void mount();

      return () => {
        cancelled = true;
        activeDocCleanup?.();
        activeDocCleanup = null;
        viewRef.current = null;
        if (mountedView) {
          try {
            mountedView.close();
          } catch {
            // Best-effort cleanup on unmount.
          }
          mountedView.remove();
        }
      };
    }, [
      epubSha256,
      bookTitle,
      initialCfi,
      applyTransientHighlightToOverlayer,
      reapplySearchHighlight,
    ]);

    useEffect(() => {
      const view = viewRef.current;
      if (!ready || !view?.renderer) {
        return;
      }
      applyFoliateRendererSettings(
        view.renderer,
        formatting,
        resolvedTheme,
        viewportWidth,
        effectiveReaderColors,
      );
      const activeTransient = activeTransientRef.current;
      if (activeTransient) {
        applyTransientHighlightToOverlayer(activeTransient.sectionIndex, activeTransient.range);
      }
      if (activeSearchRef.current) {
        reapplySearchHighlight();
      }
    }, [
      ready,
      formatting,
      resolvedTheme,
      viewportWidth,
      effectiveReaderColors,
      applyTransientHighlightToOverlayer,
      reapplySearchHighlight,
    ]);

    useEffect(() => {
      if (!ready) {
        return;
      }
      const view = viewRef.current;
      if (!view) {
        return;
      }
      const updateBox = () => {
        const rect = view.getBoundingClientRect();
        setReaderBox((prev) =>
          prev.width === rect.width && prev.height === rect.height
            ? prev
            : { width: rect.width, height: rect.height },
        );
      };
      updateBox();
      if (typeof ResizeObserver === "undefined") {
        return;
      }
      const observer = new ResizeObserver(updateBox);
      observer.observe(view);
      return () => observer.disconnect();
    }, [ready]);

    useEffect(() => {
      if (!ready || !viewRef.current) {
        return;
      }
      if (!(readerBox.width > 0 && readerBox.height > 0)) {
        if (debounceTimerRef.current !== null) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        startRequestedRef.current = false;
        desiredLayoutRef.current = null;
        return;
      }
      const attributes = buildFoliatePaginatorAttributes(formatting, viewportWidth);
      const signature = buildLayoutSignature(formatting, readerBox, attributes);
      const layout: FoliatePageLayout = {
        signature,
        formatting,
        resolvedTheme,
        readerColors: effectiveReaderColors,
        box: readerBox,
        attributes,
      };
      currentLayoutRef.current = layout;
      const layoutChanged = activeSignatureRef.current !== signature;
      const targetsChanged = activeTargetSignatureRef.current !== annotationTargetSignature;
      if (!layoutChanged && !targetsChanged) {
        return;
      }
      activeSignatureRef.current = signature;
      activeTargetSignatureRef.current = annotationTargetSignature;
      desiredLayoutRef.current = layout;
      publishedIndexRef.current = null;
      const generation = ++generationRef.current;
      const last = lastExactCounterRef.current;
      measuringRef.current = true;
      emitPageCounter({
        currentPage: last?.currentPage ?? null,
        totalPages: last?.totalPages ?? null,
        targetPages: lastExactTargetPagesRef.current,
        measuring: true,
      });
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        if (disposedRef.current || generation !== generationRef.current) {
          return;
        }
        startRequestedRef.current = true;
        void runMeasureLoopRef.current();
      }, PAGE_MEASURE_DEBOUNCE_MS);
    }, [
      ready,
      formatting,
      resolvedTheme,
      viewportWidth,
      readerBox,
      annotationTargetSignature,
      emitPageCounter,
      effectiveReaderColors,
    ]);

    useEffect(() => {
      disposedRef.current = false;
      return () => {
        disposedRef.current = true;
        measuringRef.current = false;
        generationRef.current += 1;
        activeSearchRef.current = null;
        searchRevealSeqRef.current += 1;
        startRequestedRef.current = false;
        if (debounceTimerRef.current !== null) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        const measurers = new Set<FoliatePageMeasurer>();
        if (usedMeasurerRef.current) {
          measurers.add(usedMeasurerRef.current);
        }
        if (pageMeasurerRef.current) {
          measurers.add(pageMeasurerRef.current);
        }
        if (ownedMeasurerRef.current) {
          measurers.add(ownedMeasurerRef.current);
        }
        for (const measurer of measurers) {
          try {
            measurer.dispose();
          } catch {
            // Best-effort measurement cleanup on unmount.
          }
        }
        usedMeasurerRef.current = null;
        ownedMeasurerRef.current = null;
      };
    }, []);

    useEffect(() => {
      const view = viewRef.current;
      if (!ready || !view) {
        return;
      }
      const nextByCfi = new Map<string, { id: string; colorId: string; resolvedColor: string }>();
      for (const hl of highlights) {
        nextByCfi.set(hl.anchor.cfi, {
          id: hl.id,
          colorId: hl.color,
          resolvedColor: getHighlightColorCss(hl.color, activePalette),
        });
      }
      for (const [prevCfi] of syncedCfisRef.current) {
        if (!nextByCfi.has(prevCfi)) {
          void view.deleteAnnotation({ value: prevCfi });
        }
      }
      for (const hl of highlights) {
        const next = nextByCfi.get(hl.anchor.cfi);
        if (!next) {
          continue;
        }
        const previous = syncedCfisRef.current.get(hl.anchor.cfi);
        if (
          !previous ||
          previous.id !== next.id ||
          previous.colorId !== next.colorId ||
          previous.resolvedColor !== next.resolvedColor
        ) {
          void view.addAnnotation({ value: hl.anchor.cfi, color: hl.color, id: hl.id });
        }
      }
      syncedCfisRef.current = nextByCfi;
    }, [ready, highlights, activePalette]);

    return (
      <div className="relative w-full flex-1 min-h-0 overflow-hidden flex flex-col">
        {errorMessage ? (
          <div role="alert" className="w-full h-full flex items-center justify-center p-gutter-xl">
            <p className="font-ui text-ui-md text-error">{errorMessage}</p>
          </div>
        ) : null}
        <div ref={hostRef} data-testid="foliate-host" className="w-full flex-1 min-h-0" />
      </div>
    );
  },
);
