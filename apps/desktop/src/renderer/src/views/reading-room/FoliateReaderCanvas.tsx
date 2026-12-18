import { tokens } from "@tranquility/design-system";
import type { Chapter, EpubCfi, Highlight, ReaderFormatting } from "@tranquility/shared";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  type FoliateTocItem,
  buildFoliatePaginatorAttributes,
  buildFoliateStyles,
  computeViewportPageMetrics,
  computeViewportProgressFraction,
  getHighlightColorCss,
  mapFoliateTocToChapters,
} from "./foliate-helpers.js";
import type { CurrentSectionInfo } from "./read-aloud-controller.js";
import { normalizeLanguageCode } from "./read-aloud-sentences.js";

export const TRANSIENT_READ_ALOUD_KEY = "tranquility-read-aloud-active";

function hexToRgba(hex: string, alpha: number): string {
  const normalized = hex.replace("#", "");
  const red = Number.parseInt(normalized.slice(0, 2), 16);
  const green = Number.parseInt(normalized.slice(2, 4), 16);
  const blue = Number.parseInt(normalized.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${Number(alpha.toFixed(2))})`;
}

export function getTransientReadAloudColor(theme: "light" | "dark"): string {
  const primary = theme === "dark" ? tokens.dark.primary : tokens.light.primary;
  return hexToRgba(primary, theme === "dark" ? 0.3 : 0.32);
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

export interface FoliateReaderHandle {
  prev: () => Promise<void>;
  next: () => Promise<void>;
  goTo: (target: string | number) => Promise<void>;
  getCurrentSection: () => CurrentSectionInfo | null;
  getSectionCount: () => number;
  getBookLanguage: () => string | undefined;
  getCfiForRange: (sectionIndex: number, range: Range) => EpubCfi | null;
  setTransientHighlight: (sectionIndex: number, range: Range | null) => void;
  clearTransientHighlight: () => void;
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
  viewportWidth: number;
  highlights: readonly Highlight[];
  onTocLoaded: (chapters: Chapter[], hrefByChapterId: ReadonlyMap<string, string>) => void;
  onRelocate: (location: FoliateLocationUpdate) => void;
  onTextSelected: (selection: FoliateTextSelection) => void;
  onSelectHighlight: (highlight: Highlight) => void;
  onManualNavigation?: () => void;
}

interface FoliateOverlayerLike {
  add: (
    key: string,
    range: Range,
    draw: (
      rects: DOMRect[],
      options?: { color?: string; opacity?: string; blendMode?: string },
    ) => SVGElement,
    options?: { color?: string; opacity?: string; blendMode?: string },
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
}

function applyFoliateRendererSettings(
  renderer: FoliateRendererElement | undefined,
  formatting: ReaderFormatting,
  resolvedTheme: "light" | "dark",
  viewportWidth: number,
): void {
  if (!renderer) {
    return;
  }
  renderer.setStyles?.(buildFoliateStyles(formatting, resolvedTheme));
  const attrs = buildFoliatePaginatorAttributes(formatting, viewportWidth);
  renderer.setAttribute("gap", attrs.gap);
  renderer.setAttribute("margin", attrs.margin);
  renderer.setAttribute("max-inline-size", attrs.maxInlineSize);
  renderer.setAttribute("max-column-count", attrs.maxColumnCount);
}

interface FoliateSectionLike {
  size?: number;
  createDocument?: () => Promise<Document>;
}

interface FoliateViewElement extends HTMLElement {
  book?: {
    toc?: FoliateTocItem[];
    sections?: FoliateSectionLike[];
    metadata?: { language?: string | string[] };
  };
  lastLocation?: { range?: Range };
  renderer?: FoliateRendererElement;
  open: (url: string) => Promise<void>;
  init: (opts: { lastLocation?: string; showTextStart?: boolean }) => Promise<void>;
  prev: () => Promise<void>;
  next: () => Promise<void>;
  goTo: (target: string | number) => Promise<unknown>;
  close: () => void;
  getCFI: (index: number, range: Range) => string;
  addAnnotation: (annotation: { value: string; color?: string; id?: string }) => Promise<unknown>;
  deleteAnnotation: (annotation: { value: string }) => Promise<unknown>;
}

function resolveChapterIdFromHref(
  href: string | undefined,
  hrefByChapterId: ReadonlyMap<string, string>,
): string | null {
  if (!href) {
    return null;
  }
  const baseHref = href.split("#")[0] ?? href;
  for (const [chapterId, candidateHref] of hrefByChapterId.entries()) {
    if (candidateHref === href || (candidateHref.split("#")[0] ?? candidateHref) === baseHref) {
      return chapterId;
    }
  }
  return null;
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
      viewportWidth,
      highlights,
      onTocLoaded,
      onRelocate,
      onTextSelected,
      onSelectHighlight,
      onManualNavigation,
    },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<FoliateViewElement | null>(null);
    const overlayerDrawRef = useRef<
      ((rects: DOMRect[], options?: { color?: string }) => SVGElement) | null
    >(null);
    const activeTransientRef = useRef<{ sectionIndex: number; range: Range } | null>(null);
    const [ready, setReady] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
    const highlightsRef = useRef<readonly Highlight[]>(highlights);
    highlightsRef.current = highlights;
    const syncedCfisRef = useRef<Map<string, string>>(new Map());

    const callbacksRef = useRef({
      onTocLoaded,
      onRelocate,
      onTextSelected,
      onSelectHighlight,
      onManualNavigation,
    });
    callbacksRef.current = {
      onTocLoaded,
      onRelocate,
      onTextSelected,
      onSelectHighlight,
      onManualNavigation,
    };

    const formattingRef = useRef({ formatting, resolvedTheme, viewportWidth });
    formattingRef.current = { formatting, resolvedTheme, viewportWidth };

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
              color: getTransientReadAloudColor(formattingRef.current.resolvedTheme),
              opacity: "1",
            });
          } catch {
            // Ignore detached range errors during rapid section transitions.
          }
        }
      },
      [],
    );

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
          return {
            doc,
            language:
              doc.documentElement?.lang || normalizeLanguageCode(view?.book?.metadata?.language),
          };
        },
      }),
      [applyTransientHighlightToOverlayer],
    );

    useEffect(() => {
      const host = hostRef.current;
      if (!host) {
        return;
      }
      let cancelled = false;
      let mountedView: FoliateViewElement | null = null;
      let activeDocCleanup: (() => void) | null = null;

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
            highlight: (
              rects: DOMRect[],
              options?: { color?: string; opacity?: string; blendMode?: string },
            ) => SVGElement;
          };
          overlayerDrawRef.current = OverlayerClass.highlight;

          const view = document.createElement("foliate-view") as FoliateViewElement;
          view.style.display = "block";
          view.style.width = "100%";
          view.style.height = "100%";
          view.style.setProperty("--overlayer-highlight-opacity", "0.38");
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
            const metricsInput = {
              screenPage: detail.visibleScreen ?? view.renderer?.visibleScreen,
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
            const pageMetrics = computeViewportPageMetrics(metricsInput);
            const progressPercent = Math.min(
              100,
              Math.max(0, Math.round(computeViewportProgressFraction(metricsInput) * 100)),
            );
            const canGoPrev = !(view.renderer?.atStart ?? false);
            const canGoNext = !(view.renderer?.atEnd ?? false);
            const chapterId = resolveChapterIdFromHref(detail.tocItem?.href, hrefMapRef.current);
            const chapterTitle = detail.tocItem?.label?.trim() || bookTitle;
            latestLocRef.current = {
              chapterId: chapterId ?? "ch-1",
              chapterTitle,
              pageNumber: pageMetrics.currentPage,
            };
            callbacksRef.current.onRelocate({
              cfi: detail.cfi as EpubCfi,
              currentPage: pageMetrics.currentPage,
              totalPages: pageMetrics.totalPages,
              chapterCurrentPage: pageMetrics.chapterCurrentPage,
              chapterTotalPages: pageMetrics.chapterTotalPages,
              pagesLeftInChapter: pageMetrics.pagesLeftInChapter,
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
            activeDocCleanup?.();
            doc.addEventListener("mouseup", onMouseUp);
            doc.addEventListener("keydown", onKeyDown);
            const cleanup = () => {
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
              color: getHighlightColorCss(detail.annotation.color ?? "botanical-sage"),
            });
          });

          view.addEventListener("show-annotation", (event) => {
            const detail = (event as CustomEvent<{ value?: string }>).detail;
            if (!detail?.value) {
              return;
            }
            const matched = highlightsRef.current.find((hl) => hl.anchor.cfi === detail.value);
            if (matched) {
              callbacksRef.current.onSelectHighlight(matched);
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
          } = formattingRef.current;
          applyFoliateRendererSettings(view.renderer, fmt, theme, width);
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
    }, [epubSha256, bookTitle, initialCfi, applyTransientHighlightToOverlayer]);

    useEffect(() => {
      const view = viewRef.current;
      if (!ready || !view?.renderer) {
        return;
      }
      applyFoliateRendererSettings(view.renderer, formatting, resolvedTheme, viewportWidth);
      const activeTransient = activeTransientRef.current;
      if (activeTransient) {
        applyTransientHighlightToOverlayer(activeTransient.sectionIndex, activeTransient.range);
      }
    }, [ready, formatting, resolvedTheme, viewportWidth, applyTransientHighlightToOverlayer]);

    useEffect(() => {
      const view = viewRef.current;
      if (!ready || !view) {
        return;
      }
      const nextByCfi = new Map(highlights.map((hl) => [hl.anchor.cfi, hl.color]));
      for (const [prevCfi] of syncedCfisRef.current) {
        if (!nextByCfi.has(prevCfi)) {
          void view.deleteAnnotation({ value: prevCfi });
        }
      }
      for (const hl of highlights) {
        if (syncedCfisRef.current.get(hl.anchor.cfi) !== hl.color) {
          void view.addAnnotation({ value: hl.anchor.cfi, color: hl.color, id: hl.id });
        }
      }
      syncedCfisRef.current = nextByCfi;
    }, [ready, highlights]);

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
