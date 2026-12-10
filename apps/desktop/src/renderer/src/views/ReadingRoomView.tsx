import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  Button,
  Card,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  Icon,
  List,
  Maximize2,
  Text,
  cn,
  tokens,
} from "@tranquility/design-system";
import {
  type Annotation,
  type Book,
  type Bookmark,
  type Chapter,
  type ChapterPage,
  DEFAULT_READER_FORMATTING,
  type Highlight,
  type HighlightColor,
  type LibraryRepository,
  type Note,
  type PartialReaderFormatting,
  type ReaderFontFamily,
  type ReaderFormatting,
  type ReaderMargins,
  type ReaderSurfaceTheme,
} from "@tranquility/shared";
import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnnotationOverviewPopover } from "../components/AnnotationOverviewPopover.js";
import { ReaderFormattingPopover } from "../components/ReaderFormattingPopover.js";
import { HIGHLIGHT_COLOR_META, TextSelectionPopover } from "../components/TextSelectionPopover.js";
import { TocPopover } from "./reading-room/TocPopover.js";

export type ReadingRoomPopover = "toc" | "formatting" | "annotations" | null;

const FONT_FAMILY_MAP: Record<ReaderFontFamily, string> = {
  gelasio: tokens.fontFamily.serif,
  commissioner: tokens.fontFamily.sans,
  "open-dyslexic": tokens.fontFamily.dyslexic,
  "red-hat-mono": tokens.fontFamily.mono,
};

const MARGIN_PADDING_MAP: Record<ReaderMargins, string> = {
  tight: "px-gutter-md sm:px-gutter-lg",
  standard: "px-gutter-lg sm:px-gutter-xl",
  wide: "px-gutter-xl sm:px-section",
};

const SURFACE_THEME_MAP: Record<ReaderSurfaceTheme, "light" | "dark" | undefined> = {
  paper: "light",
  warm: undefined,
  obsidian: "dark",
};

export interface ReadingRoomViewProps {
  repository: LibraryRepository;
  bookId: string;
  onBackToLibrary: () => void;
}

interface ReaderSpread {
  chapter: Chapter;
  pages: readonly ChapterPage[];
}

function buildSpreads(chapters: readonly Chapter[]): ReaderSpread[] {
  const ordered = [...chapters].sort((a, b) => a.order - b.order);
  const spreads: ReaderSpread[] = [];
  for (const chapter of ordered) {
    for (let index = 0; index < chapter.pages.length; index += 2) {
      const slice = chapter.pages.slice(index, index + 2);
      if (slice.length > 0) {
        spreads.push({ chapter, pages: slice });
      }
    }
  }
  return spreads;
}

function resolveInitialSpreadIndex(book: Book, spreads: readonly ReaderSpread[]): number {
  const byPage = spreads.findIndex((spread) =>
    spread.pages.some((page) => page.pageNumber === book.currentPage),
  );
  if (byPage !== -1) {
    return byPage;
  }
  if (book.currentChapterId) {
    const byChapter = spreads.findIndex((spread) => spread.chapter.id === book.currentChapterId);
    if (byChapter !== -1) {
      return byChapter;
    }
  }
  return 0;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tagName = target.tagName;
  return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT";
}

interface HighlightMatch {
  start: number;
  end: number;
  highlight: Highlight;
}

interface ActiveSelectionState {
  highlightId: string | null;
  quote: string;
  chapterId: string;
  chapterTitle: string;
  pageNumber: number;
  cfi: ChapterPage["cfi"];
  textOffset: number;
}

function findParagraphHighlights(
  paragraph: string,
  pageHighlights: readonly Highlight[],
): HighlightMatch[] {
  const candidates: HighlightMatch[] = [];
  for (const highlight of pageHighlights) {
    const quote = highlight.anchor.quote;
    if (!quote) {
      continue;
    }
    const offset = highlight.anchor.textOffset;
    let start = -1;
    if (offset !== undefined && paragraph.slice(offset, offset + quote.length) === quote) {
      start = offset;
    } else {
      start = paragraph.indexOf(quote);
    }
    if (start !== -1) {
      candidates.push({ start, end: start + quote.length, highlight });
    }
  }
  candidates.sort((a, b) => a.start - b.start || a.end - b.end);

  const nonOverlapping: HighlightMatch[] = [];
  let cursor = 0;
  for (const match of candidates) {
    if (match.start < cursor) {
      continue;
    }
    nonOverlapping.push(match);
    cursor = match.end;
  }
  return nonOverlapping;
}

/**
 * Reading Room workspace rendering a two-page spread, toolbar controls, and spread footer.
 */
export function ReadingRoomView({ repository, bookId, onBackToLibrary }: ReadingRoomViewProps) {
  const [book, setBook] = useState<Book | null>(null);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [formatting, setFormatting] = useState<ReaderFormatting>(DEFAULT_READER_FORMATTING);
  const [zenMode, setZenMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [spreadIndex, setSpreadIndex] = useState(0);
  const [activePopover, setActivePopover] = useState<ReadingRoomPopover>(null);
  const [selectionState, setSelectionState] = useState<ActiveSelectionState | null>(null);
  const progressSeqRef = useRef(0);
  const formattingSeqRef = useRef(0);
  const tocAnchorRef = useRef<HTMLSpanElement | null>(null);
  const formattingAnchorRef = useRef<HTMLSpanElement | null>(null);
  const annotationsAnchorRef = useRef<HTMLSpanElement | null>(null);
  const ignoreTrailingClickRef = useRef(false);

  useEffect(() => {
    let active = true;
    progressSeqRef.current += 1;
    formattingSeqRef.current += 1;
    setLoading(true);
    setActivePopover(null);
    setSelectionState(null);
    void Promise.all([
      repository.getBook(bookId),
      repository.listAnnotations(bookId).catch((): Annotation[] => []),
      repository.getReaderFormatting().catch(() => DEFAULT_READER_FORMATTING),
    ])
      .then(([loaded, annotations, loadedFormatting]) => {
        if (!active) {
          return;
        }
        setBook(loaded);
        setHighlights(annotations.filter((item): item is Highlight => item.type === "highlight"));
        setNotes(annotations.filter((item): item is Note => item.type === "note"));
        setBookmarks(annotations.filter((item): item is Bookmark => item.type === "bookmark"));
        setFormatting(loadedFormatting);
        if (loaded) {
          const initialSpreads = buildSpreads(loaded.chapters);
          setSpreadIndex(resolveInitialSpreadIndex(loaded, initialSpreads));
        } else {
          setSpreadIndex(0);
        }
        setLoading(false);
      })
      .catch(() => {
        if (active) {
          setBook(null);
          setHighlights([]);
          setNotes([]);
          setBookmarks([]);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [repository, bookId]);

  useEffect(() => {
    let active = true;
    const unsubLibrary = window.tranquility?.onLibraryChanged?.((event) => {
      if (event.kind === "formatting") {
        const seq = ++formattingSeqRef.current;
        void repository
          .getReaderFormatting()
          .then((nextFormatting) => {
            if (active && formattingSeqRef.current === seq) {
              setFormatting(nextFormatting);
            }
          })
          .catch(() => {});
        return;
      }

      if (event.kind === "annotations" && (!event.bookId || event.bookId === bookId)) {
        void repository
          .listAnnotations(bookId)
          .then((annotations) => {
            if (!active) {
              return;
            }
            setHighlights(
              annotations.filter((item): item is Highlight => item.type === "highlight"),
            );
            setNotes(annotations.filter((item): item is Note => item.type === "note"));
            setBookmarks(annotations.filter((item): item is Bookmark => item.type === "bookmark"));
          })
          .catch(() => {});
      }
    });
    return () => {
      active = false;
      unsubLibrary?.();
    };
  }, [repository, bookId]);

  const spreads = useMemo(() => (book ? buildSpreads(book.chapters) : []), [book]);
  const currentSpread = spreads[spreadIndex] ?? spreads[0] ?? null;
  const leftPage = currentSpread?.pages[0] ?? null;
  const rightPage = currentSpread?.pages[1] ?? null;

  const canGoPrev = spreadIndex > 0;
  const canGoNext = spreadIndex < spreads.length - 1;

  const navigateToSpread = useCallback(
    (nextIndex: number) => {
      if (!book || nextIndex < 0 || nextIndex >= spreads.length || nextIndex === spreadIndex) {
        return;
      }
      const targetSpread = spreads[nextIndex];
      const targetPage = targetSpread?.pages[0];
      if (!targetSpread || !targetPage) {
        return;
      }
      setSpreadIndex(nextIndex);
      setSelectionState(null);
      const seq = ++progressSeqRef.current;
      void repository
        .updateReadingProgress(book.id, {
          currentPage: targetPage.pageNumber,
          currentChapterId: targetSpread.chapter.id,
          currentCfi: targetPage.cfi,
        })
        .then((updated) => {
          if (progressSeqRef.current === seq && updated) {
            setBook(updated);
          }
        })
        .catch(() => {});
    },
    [book, repository, spreadIndex, spreads],
  );

  useEffect(() => {
    if (!book || spreads.length === 0) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
        return;
      }
      if (event.key === "ArrowLeft") {
        if (canGoPrev) {
          event.preventDefault();
          navigateToSpread(spreadIndex - 1);
        }
      } else if (event.key === "ArrowRight") {
        if (canGoNext) {
          event.preventDefault();
          navigateToSpread(spreadIndex + 1);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [book, spreads.length, canGoPrev, canGoNext, spreadIndex, navigateToSpread]);

  const spreadPageLabel = leftPage
    ? rightPage
      ? `${leftPage.pageNumber} / ${rightPage.pageNumber}`
      : `${leftPage.pageNumber}`
    : "";

  const togglePopover = (target: Exclude<ReadingRoomPopover, null>) => {
    setSelectionState(null);
    setActivePopover((prev) => (prev === target ? null : target));
  };

  const handleSelectChapter = (chapterId: string) => {
    const targetIndex = spreads.findIndex((spread) => spread.chapter.id === chapterId);
    if (targetIndex !== -1) {
      navigateToSpread(targetIndex);
    }
  };

  const handleSelectAnnotationLocation = ({
    chapterId,
    pageNumber,
  }: {
    chapterId: string;
    pageNumber: number;
  }) => {
    const byPage = spreads.findIndex((spread) =>
      spread.pages.some((page) => page.pageNumber === pageNumber),
    );
    if (byPage !== -1) {
      navigateToSpread(byPage);
      return;
    }
    handleSelectChapter(chapterId);
  };

  const activeBookmark = useMemo(() => {
    if (!currentSpread) {
      return null;
    }
    return (
      bookmarks.find((bm) =>
        currentSpread.pages.some((page) => page.pageNumber === bm.anchor.pageNumber),
      ) ?? null
    );
  }, [bookmarks, currentSpread]);

  const handleToggleBookmark = () => {
    if (!book || !currentSpread || !leftPage) {
      return;
    }
    if (activeBookmark) {
      const removed = activeBookmark;
      setBookmarks((prev) => prev.filter((item) => item.id !== removed.id));
      void repository.deleteBookmark(removed.id).catch(() => {
        setBookmarks((prev) => [...prev, removed]);
      });
      return;
    }

    const tempId = `pending-bm-${Date.now()}-${Math.random()}`;
    const anchor = {
      cfi: leftPage.cfi,
      chapterId: currentSpread.chapter.id,
      pageNumber: leftPage.pageNumber,
    };
    const label = `${currentSpread.chapter.title} · p. ${leftPage.pageNumber}`;
    const optimistic: Bookmark = {
      id: tempId,
      type: "bookmark",
      bookId: book.id,
      anchor,
      label,
      createdAt: new Date().toISOString(),
    };
    setBookmarks((prev) => [...prev, optimistic]);
    void repository
      .createBookmark({ bookId: book.id, anchor, label })
      .then((created) => {
        setBookmarks((prev) => prev.map((item) => (item.id === tempId ? created : item)));
      })
      .catch(() => {
        setBookmarks((prev) => prev.filter((item) => item.id !== tempId));
      });
  };

  const handleUpdateFormatting = (patch: PartialReaderFormatting) => {
    setFormatting((prev) => ({ ...prev, ...patch }));
    const seq = ++formattingSeqRef.current;
    void repository
      .updateReaderFormatting(patch)
      .then((updated) => {
        if (formattingSeqRef.current === seq && updated) {
          setFormatting(updated);
        }
      })
      .catch(() => {});
  };

  const handleResetFormatting = () => {
    setFormatting(DEFAULT_READER_FORMATTING);
    const seq = ++formattingSeqRef.current;
    void repository
      .resetReaderFormatting()
      .then((reset) => {
        if (formattingSeqRef.current === seq && reset) {
          setFormatting(reset);
        }
      })
      .catch(() => {});
  };

  const handleToggleZenMode = (nextZenMode: boolean) => {
    if (nextZenMode) {
      setActivePopover(null);
      setSelectionState(null);
    }
    setZenMode(nextZenMode);
  };

  const readerSurface = formatting.matchSystemTheme ? "system" : formatting.surfaceTheme;
  const readerThemeOverride = formatting.matchSystemTheme
    ? undefined
    : SURFACE_THEME_MAP[formatting.surfaceTheme];

  const proseStyle: CSSProperties = {
    fontFamily: formatting.publisherFont
      ? tokens.fontFamily.serif
      : FONT_FAMILY_MAP[formatting.fontFamily],
    fontSize: `${formatting.fontSizePx}px`,
    fontWeight: formatting.fontWeight === "medium" ? 500 : 400,
    lineHeight: String(formatting.lineHeight),
    rowGap: `${formatting.paragraphSpacingPx}px`,
    textAlign: formatting.justifyText ? "justify" : "left",
    hyphens: formatting.autoHyphenation ? "auto" : "none",
  };

  const activeSelectionHighlight = useMemo(() => {
    if (!selectionState?.highlightId) {
      return null;
    }
    return highlights.find((item) => item.id === selectionState.highlightId) ?? null;
  }, [highlights, selectionState]);

  const activeSelectionNote = useMemo(() => {
    if (!activeSelectionHighlight) {
      return null;
    }
    return notes.find((item) => item.highlightId === activeSelectionHighlight.id) ?? null;
  }, [notes, activeSelectionHighlight]);

  const handleOpenExistingHighlight = (
    highlight: Highlight,
    chapter: Chapter,
    page: ChapterPage,
  ) => {
    setActivePopover(null);
    setSelectionState({
      highlightId: highlight.id,
      quote: highlight.anchor.quote ?? "",
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      pageNumber: page.pageNumber,
      cfi: highlight.anchor.cfi,
      textOffset: highlight.anchor.textOffset ?? 0,
    });
  };

  const handleSelectHighlightColor = async (color: HighlightColor) => {
    if (!book || !selectionState) {
      return;
    }
    if (activeSelectionHighlight) {
      const updated = await repository.updateHighlight(activeSelectionHighlight.id, { color });
      setHighlights((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      return;
    }
    const created = await repository.createHighlight({
      bookId: book.id,
      color,
      anchor: {
        cfi: selectionState.cfi,
        chapterId: selectionState.chapterId,
        pageNumber: selectionState.pageNumber,
        textOffset: selectionState.textOffset,
        quote: selectionState.quote,
      },
    });
    setHighlights((prev) => [...prev, created]);
    setSelectionState((prev) => (prev ? { ...prev, highlightId: created.id } : prev));
  };

  const handleSaveNote = async (body: string) => {
    if (!book || !selectionState) {
      return;
    }
    let targetHighlight = activeSelectionHighlight;
    if (!targetHighlight) {
      targetHighlight = await repository.createHighlight({
        bookId: book.id,
        color: "botanical-sage",
        anchor: {
          cfi: selectionState.cfi,
          chapterId: selectionState.chapterId,
          pageNumber: selectionState.pageNumber,
          textOffset: selectionState.textOffset,
          quote: selectionState.quote,
        },
      });
      setHighlights((prev) => [...prev, targetHighlight as Highlight]);
      setSelectionState((prev) =>
        prev ? { ...prev, highlightId: targetHighlight?.id ?? null } : prev,
      );
    }
    const existingNote = notes.find((item) => item.highlightId === targetHighlight.id);
    if (existingNote) {
      const updated = await repository.updateNote(existingNote.id, { body });
      setNotes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      return;
    }
    const createdNote = await repository.createNote({
      bookId: book.id,
      highlightId: targetHighlight.id,
      body,
    });
    setNotes((prev) => [...prev, createdNote]);
  };

  const handleRemoveHighlight = async () => {
    if (!activeSelectionHighlight) {
      return;
    }
    const targetId = activeSelectionHighlight.id;
    await repository.deleteHighlight(targetId);
    setHighlights((prev) => prev.filter((item) => item.id !== targetId));
    setNotes((prev) => prev.filter((item) => item.highlightId !== targetId));
    setSelectionState(null);
  };

  const handleSpreadMouseUp = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!currentSpread) {
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      return;
    }
    const quote = selection.toString().trim();
    if (!quote) {
      return;
    }
    const range = selection.getRangeAt(0);
    const startNode = range.startContainer;
    const originEl =
      startNode instanceof Element
        ? startNode
        : (startNode.parentElement ?? (event.target instanceof Element ? event.target : null));
    const pageEl = originEl?.closest<HTMLElement>("[data-page-number]");
    const pageNumberAttr = pageEl?.dataset.pageNumber;
    const pageNumber = pageNumberAttr ? Number(pageNumberAttr) : Number.NaN;
    const page = currentSpread.pages.find((item) => item.pageNumber === pageNumber);
    if (!page) {
      return;
    }

    const paragraphEl = originEl?.closest<HTMLElement>("[data-paragraph-index]");
    const pIndexAttr = paragraphEl?.dataset.paragraphIndex;
    const paragraphText =
      pIndexAttr !== undefined ? page.paragraphs[Number(pIndexAttr)] : undefined;
    const foundOffset = paragraphText ? paragraphText.indexOf(quote) : -1;
    const textOffset = foundOffset >= 0 ? foundOffset : Math.max(0, range.startOffset);
    const cfiBase = page.cfi.replace(/\/1:0\)$/, "");
    const cfi: ChapterPage["cfi"] =
      cfiBase !== page.cfi
        ? (`${cfiBase},/1:${textOffset},/1:${textOffset + quote.length})` as ChapterPage["cfi"])
        : page.cfi;

    const matchingHighlight = highlights.find(
      (item) => item.anchor.pageNumber === page.pageNumber && item.anchor.quote === quote,
    );

    ignoreTrailingClickRef.current = true;
    setTimeout(() => {
      ignoreTrailingClickRef.current = false;
    }, 0);

    setActivePopover(null);
    setSelectionState({
      highlightId: matchingHighlight?.id ?? null,
      quote,
      chapterId: currentSpread.chapter.id,
      chapterTitle: currentSpread.chapter.title,
      pageNumber: page.pageNumber,
      cfi,
      textOffset,
    });
  };

  const renderParagraphContent = (
    paragraph: string,
    matches: readonly HighlightMatch[],
    chapter: Chapter,
    page: ChapterPage,
  ): ReactNode => {
    if (matches.length === 0) {
      return paragraph;
    }
    const parts: ReactNode[] = [];
    let cursor = 0;
    for (const match of matches) {
      if (match.start > cursor) {
        parts.push(paragraph.slice(cursor, match.start));
      }
      const meta = HIGHLIGHT_COLOR_META[match.highlight.color];
      parts.push(
        <mark
          key={match.highlight.id}
          data-highlight-id={match.highlight.id}
          data-highlight-color={match.highlight.color}
          onClick={(event) => {
            event.stopPropagation();
            handleOpenExistingHighlight(match.highlight, chapter, page);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation();
              handleOpenExistingHighlight(match.highlight, chapter, page);
            }
          }}
          style={{
            backgroundColor: meta.highlightBg,
            borderBottom: `2px solid ${meta.highlightBorder}`,
          }}
          className="rounded-sm px-0.5 text-inherit cursor-pointer transition-colors duration-state-change"
        >
          {paragraph.slice(match.start, match.end)}
        </mark>,
      );
      cursor = match.end;
    }
    if (cursor < paragraph.length) {
      parts.push(paragraph.slice(cursor));
    }
    return parts;
  };

  const renderSpreadPage = (page: ChapterPage) => {
    const pageHighlights = highlights.filter((hl) => hl.anchor.pageNumber === page.pageNumber);
    const chapter = currentSpread?.chapter;
    return (
      <article
        key={page.pageNumber}
        data-page-number={page.pageNumber}
        className="flex flex-col justify-between gap-gutter-lg min-h-64"
      >
        <div lang="en" style={proseStyle} className="flex flex-col">
          {page.paragraphs.map((paragraph, pIndex) => {
            const matches = findParagraphHighlights(paragraph, pageHighlights);
            const fullMatch =
              matches.length === 1 &&
              matches[0]?.start === 0 &&
              matches[0]?.end === paragraph.length
                ? matches[0]
                : null;
            if (fullMatch && chapter) {
              const meta = HIGHLIGHT_COLOR_META[fullMatch.highlight.color];
              return (
                <p
                  key={`${page.pageNumber}-${pIndex}`}
                  data-paragraph-index={pIndex}
                  data-highlight-id={fullMatch.highlight.id}
                  data-highlight-color={fullMatch.highlight.color}
                  onClick={() => handleOpenExistingHighlight(fullMatch.highlight, chapter, page)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      handleOpenExistingHighlight(fullMatch.highlight, chapter, page);
                    }
                  }}
                  style={{
                    backgroundColor: meta.highlightBg,
                    borderBottom: `2px solid ${meta.highlightBorder}`,
                  }}
                  className="m-0 rounded-sm px-1 -mx-1 cursor-pointer transition-colors duration-state-change"
                >
                  {paragraph}
                </p>
              );
            }
            return (
              <p key={`${page.pageNumber}-${pIndex}`} data-paragraph-index={pIndex} className="m-0">
                {chapter ? renderParagraphContent(paragraph, matches, chapter, page) : paragraph}
              </p>
            );
          })}
        </div>
        {formatting.showPageNumbers ? (
          <Text variant="mono-sm" tone="muted" tabularNums className="text-center">
            {page.pageNumber}
          </Text>
        ) : null}
      </article>
    );
  };

  return (
    <section
      aria-label="Reading Room"
      data-reader-surface={readerSurface}
      data-theme={readerThemeOverride}
      className="min-h-full max-w-6xl mx-auto rounded-lg px-gutter-md py-gutter-sm bg-background text-on-surface flex flex-col justify-between gap-gutter-lg transition-colors duration-theme-crossfade"
    >
      {zenMode ? (
        <Button
          variant="secondary"
          size="sm"
          aria-label="Show UI"
          onClick={() => handleToggleZenMode(false)}
          className="fixed top-6 right-6 z-30 tq-pill-glass border-outline-variant/80"
        >
          <span>Show UI</span>
        </Button>
      ) : (
        <header
          id="reader-header"
          className="flex items-center justify-between gap-gutter-md py-gutter-sm border-b border-outline-variant"
        >
          <div className="flex items-center gap-gutter-md min-w-0">
            <Button variant="secondary" size="sm" onClick={onBackToLibrary}>
              <Icon icon={ArrowLeft} size="sm" />
              <span>Library</span>
            </Button>
            {book ? (
              <div className="min-w-0">
                <Text as="h1" variant="title-md" className="truncate">
                  {book.title}
                </Text>
                {currentSpread ? (
                  <Text as="p" variant="label-md" tone="muted" className="truncate">
                    {currentSpread.chapter.title}
                  </Text>
                ) : null}
              </div>
            ) : (
              <Text variant="label-sm" tone="muted">
                Reading Room
              </Text>
            )}
          </div>

          <div className="flex items-center gap-gutter-xs shrink-0">
            <div className="relative">
              <span ref={tocAnchorRef} className="inline-flex">
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label="TOC"
                  aria-haspopup="dialog"
                  aria-expanded={activePopover === "toc"}
                  onClick={() => togglePopover("toc")}
                >
                  <Icon icon={List} size="sm" />
                  <span>TOC</span>
                </Button>
              </span>
              {book ? (
                <TocPopover
                  open={activePopover === "toc"}
                  onOpenChange={(open) =>
                    setActivePopover((prev) => (open ? "toc" : prev === "toc" ? null : prev))
                  }
                  anchorRef={tocAnchorRef}
                  chapters={book.chapters}
                  activeChapterId={currentSpread?.chapter.id ?? book.currentChapterId}
                  progressPercent={book.progressPercent}
                  onSelectChapter={handleSelectChapter}
                />
              ) : null}
            </div>
            <div className="relative">
              <span ref={formattingAnchorRef} className="inline-flex">
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label="Formatting (Aa)"
                  aria-haspopup="dialog"
                  aria-expanded={activePopover === "formatting"}
                  onClick={() => togglePopover("formatting")}
                >
                  <span>Aa</span>
                </Button>
              </span>
              <ReaderFormattingPopover
                open={activePopover === "formatting"}
                onOpenChange={(open) =>
                  setActivePopover((prev) =>
                    open ? "formatting" : prev === "formatting" ? null : prev,
                  )
                }
                anchorRef={formattingAnchorRef}
                formatting={formatting}
                onUpdateFormatting={handleUpdateFormatting}
                onResetFormatting={handleResetFormatting}
              />
            </div>
            <div className="relative">
              <span ref={annotationsAnchorRef} className="inline-flex">
                <Button
                  variant="icon"
                  size="icon"
                  aria-label="Annotations"
                  aria-haspopup="dialog"
                  aria-expanded={activePopover === "annotations"}
                  onClick={() => togglePopover("annotations")}
                >
                  <Icon icon={Highlighter} size="sm" />
                </Button>
              </span>
              {book ? (
                <AnnotationOverviewPopover
                  open={activePopover === "annotations"}
                  onOpenChange={(open) =>
                    setActivePopover((prev) =>
                      open ? "annotations" : prev === "annotations" ? null : prev,
                    )
                  }
                  anchorRef={annotationsAnchorRef}
                  bookTitle={book.title}
                  chapters={book.chapters}
                  highlights={highlights}
                  notes={notes}
                  bookmarks={bookmarks}
                  onSelectLocation={handleSelectAnnotationLocation}
                />
              ) : null}
            </div>
            <Button
              variant="icon"
              size="icon"
              aria-label="Bookmark"
              aria-pressed={Boolean(activeBookmark)}
              onClick={handleToggleBookmark}
              className={cn(
                activeBookmark && "bg-primary text-on-primary border-primary hover:opacity-90",
              )}
            >
              <Icon icon={BookmarkIcon} size="sm" />
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-label="Focus"
              aria-pressed={zenMode}
              onClick={() => handleToggleZenMode(true)}
            >
              <Icon icon={Maximize2} size="sm" />
              <span>Focus</span>
            </Button>
          </div>
        </header>
      )}

      {loading ? (
        <Card>
          <Text variant="ui-md" tone="muted">
            Opening book...
          </Text>
        </Card>
      ) : !book ? (
        <Card>
          <Text variant="ui-md" tone="muted">
            Book not found.
          </Text>
        </Card>
      ) : (
        <div
          data-testid="reader-canvas"
          data-reader-margins={formatting.margins}
          style={{ filter: `brightness(${formatting.brightness / 100})` }}
          className={cn(
            "flex-1 rounded-lg border border-outline-variant bg-surface-container-low py-gutter-xl",
            MARGIN_PADDING_MAP[formatting.margins],
          )}
        >
          <div
            data-testid="reader-spread-grid"
            onMouseUp={handleSpreadMouseUp}
            style={{ columnGap: `${formatting.columnGapPx}px` }}
            className="grid grid-cols-1 md:grid-cols-2 gap-y-gutter-xl"
          >
            {leftPage ? renderSpreadPage(leftPage) : null}
            {rightPage ? (
              renderSpreadPage(rightPage)
            ) : (
              <div aria-hidden="true" className="hidden md:block" />
            )}
          </div>
        </div>
      )}

      {selectionState ? (
        <TextSelectionPopover
          key={`${selectionState.pageNumber}-${selectionState.quote}`}
          open={Boolean(selectionState)}
          onOpenChange={(open) => {
            if (!open) {
              if (ignoreTrailingClickRef.current) {
                ignoreTrailingClickRef.current = false;
                return;
              }
              setSelectionState(null);
            }
          }}
          passageQuote={selectionState.quote}
          chapterTitle={selectionState.chapterTitle}
          pageNumber={selectionState.pageNumber}
          highlight={activeSelectionHighlight}
          note={activeSelectionNote}
          onSelectColor={handleSelectHighlightColor}
          onSaveNote={handleSaveNote}
          onLookupDefinition={(term) => repository.lookupDefinition(term)}
          onRemoveHighlight={handleRemoveHighlight}
        />
      ) : null}

      {!zenMode ? (
        <footer
          id="reader-footer"
          className="flex items-center justify-between gap-gutter-md py-gutter-sm border-t border-outline-variant"
        >
          <Button
            variant="secondary"
            size="sm"
            aria-label="Previous spread"
            disabled={!canGoPrev}
            onClick={() => navigateToSpread(spreadIndex - 1)}
          >
            <Icon icon={ChevronLeft} size="sm" />
            <span>Previous</span>
          </Button>
          <div className="flex items-center gap-gutter-md">
            {formatting.showPageNumbers && spreadPageLabel ? (
              <Text as="span" variant="mono-md" tabularNums>
                {spreadPageLabel}
              </Text>
            ) : null}
            {book ? (
              <Text as="span" variant="mono-sm" tone="muted" tabularNums>
                {book.progressPercent}%
              </Text>
            ) : null}
          </div>
          <Button
            variant="secondary"
            size="sm"
            aria-label="Next spread"
            disabled={!canGoNext}
            onClick={() => navigateToSpread(spreadIndex + 1)}
          >
            <span>Next</span>
            <Icon icon={ChevronRight} size="sm" />
          </Button>
        </footer>
      ) : null}
    </section>
  );
}
