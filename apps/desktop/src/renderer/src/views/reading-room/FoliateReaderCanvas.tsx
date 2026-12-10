import type { Chapter, EpubCfi, Highlight, ReaderFormatting } from "@tranquility/shared";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  type FoliateTocItem,
  buildFoliatePaginatorAttributes,
  buildFoliateStyles,
  getHighlightColorCss,
  mapFoliateTocToChapters,
} from "./foliate-helpers.js";

export interface FoliateLocationUpdate {
  cfi: EpubCfi;
  currentPage: number;
  totalPages: number;
  progressPercent: number;
  chapterId: string | null;
  chapterTitle: string;
}

export interface FoliateTextSelection {
  quote: string;
  cfi: EpubCfi;
  chapterId: string;
  chapterTitle: string;
  pageNumber: number;
}

export interface FoliateReaderHandle {
  prev: () => Promise<void>;
  next: () => Promise<void>;
  goTo: (target: string) => Promise<void>;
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
}

interface FoliateRendererElement extends HTMLElement {
  setStyles: (css: string) => void;
}

interface FoliateViewElement extends HTMLElement {
  book?: { toc?: FoliateTocItem[] };
  renderer?: FoliateRendererElement;
  open: (url: string) => Promise<void>;
  init: (opts: { lastLocation?: string; showTextStart?: boolean }) => Promise<void>;
  prev: () => Promise<void>;
  next: () => Promise<void>;
  goTo: (target: string) => Promise<unknown>;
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
    },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<FoliateViewElement | null>(null);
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
    });
    callbacksRef.current = { onTocLoaded, onRelocate, onTextSelected, onSelectHighlight };

    const formattingRef = useRef({ formatting, resolvedTheme, viewportWidth });
    formattingRef.current = { formatting, resolvedTheme, viewportWidth };

    useImperativeHandle(
      ref,
      () => ({
        prev: async () => {
          await viewRef.current?.prev();
        },
        next: async () => {
          await viewRef.current?.next();
        },
        goTo: async (target: string) => {
          await viewRef.current?.goTo(target);
        },
      }),
      [],
    );

    useEffect(() => {
      const host = hostRef.current;
      if (!host) {
        return;
      }
      let cancelled = false;
      let mountedView: FoliateViewElement | null = null;
      const docCleanups: Array<() => void> = [];

      const applyRendererSettings = (view: FoliateViewElement) => {
        const renderer = view.renderer;
        if (!renderer) {
          return;
        }
        const {
          formatting: fmt,
          resolvedTheme: theme,
          viewportWidth: width,
        } = formattingRef.current;
        renderer.setStyles?.(buildFoliateStyles(fmt, theme));
        const attrs = buildFoliatePaginatorAttributes(fmt, width);
        renderer.setAttribute("gap", attrs.gap);
        renderer.setAttribute("margin", attrs.margin);
        renderer.setAttribute("max-inline-size", attrs.maxInlineSize);
        renderer.setAttribute("max-column-count", attrs.maxColumnCount);
      };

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
            highlight: (rects: DOMRect[], options?: { color?: string }) => SVGElement;
          };

          const view = document.createElement("foliate-view") as FoliateViewElement;
          view.style.display = "block";
          view.style.width = "100%";
          view.style.height = "100%";
          host.replaceChildren(view);
          mountedView = view;
          viewRef.current = view;

          view.addEventListener("relocate", (event) => {
            const detail = (
              event as CustomEvent<{
                cfi?: string;
                fraction?: number;
                tocItem?: { label?: string; href?: string };
                location?: { current?: number; total?: number };
              }>
            ).detail;
            if (!detail?.cfi || !/^epubcfi\(.+\)$/.test(detail.cfi)) {
              return;
            }
            const renderer = view.renderer as
              | (FoliateRendererElement & { page?: number; pages?: number })
              | undefined;
            const hasRenderedPages =
              typeof renderer?.page === "number" &&
              typeof renderer?.pages === "number" &&
              renderer.pages > 2;
            const currentPage = hasRenderedPages
              ? Math.max(1, renderer.page ?? 1)
              : Math.max(1, (detail.location?.current ?? 0) + 1);
            const totalPages = hasRenderedPages
              ? Math.max(1, (renderer.pages ?? 3) - 2)
              : Math.max(1, detail.location?.total ?? 1);
            const progressPercent = Math.min(
              100,
              Math.max(0, Math.round((detail.fraction ?? 0) * 100)),
            );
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
              progressPercent,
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
              });
            };
            const onKeyDown = (keyEvent: KeyboardEvent) => {
              if (keyEvent.metaKey || keyEvent.ctrlKey || keyEvent.altKey) {
                return;
              }
              if (keyEvent.key === "ArrowLeft") {
                keyEvent.preventDefault();
                void view.prev();
              } else if (keyEvent.key === "ArrowRight") {
                keyEvent.preventDefault();
                void view.next();
              }
            };
            doc.addEventListener("mouseup", onMouseUp);
            doc.addEventListener("keydown", onKeyDown);
            docCleanups.push(() => {
              doc.removeEventListener("mouseup", onMouseUp);
              doc.removeEventListener("keydown", onKeyDown);
            });
          });

          view.addEventListener("create-overlay", () => {
            for (const hl of highlightsRef.current) {
              void view.addAnnotation({
                value: hl.anchor.cfi,
                color: hl.color,
                id: hl.id,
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

          applyRendererSettings(view);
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
        for (const cleanup of docCleanups) {
          cleanup();
        }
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
    }, [epubSha256, bookTitle, initialCfi]);

    useEffect(() => {
      const view = viewRef.current;
      if (!ready || !view?.renderer) {
        return;
      }
      view.renderer.setStyles?.(buildFoliateStyles(formatting, resolvedTheme));
      const attrs = buildFoliatePaginatorAttributes(formatting, viewportWidth);
      view.renderer.setAttribute("gap", attrs.gap);
      view.renderer.setAttribute("margin", attrs.margin);
      view.renderer.setAttribute("max-inline-size", attrs.maxInlineSize);
      view.renderer.setAttribute("max-column-count", attrs.maxColumnCount);
    }, [ready, formatting, resolvedTheme, viewportWidth]);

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
