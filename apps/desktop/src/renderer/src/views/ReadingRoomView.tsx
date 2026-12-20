import {
  Bookmark as BookmarkIcon,
  Button,
  Card,
  ChevronLeft,
  ChevronRight,
  Eye,
  Highlighter,
  Icon,
  List,
  LoaderCircle,
  Search as SearchIcon,
  Text,
  type ThemePreference,
  cn,
  resolveAppTheme,
  resolveReaderTheme,
  tokens,
  useThemeOverrides,
} from "@tranquility/design-system";
import {
  type ActiveSlotStatus,
  type Annotation,
  type AppearanceSettings,
  type Book,
  type Bookmark,
  type Chapter,
  type ChapterPage,
  DEFAULT_APP_SETTINGS,
  DEFAULT_HIGHLIGHT_PALETTE_IDS,
  DEFAULT_READER_FORMATTING,
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type EpubCfi,
  type Highlight,
  type HighlightColor,
  type HighlightPaletteEntry,
  type LibraryRepository,
  type ModelDownloadProgressEvent,
  type NarrationSettings,
  type Note,
  type PartialReaderFormatting,
  type ProviderDescriptor,
  type ReadAloudSleepTimerMode,
  type ReadAloudSleepTimerSnapshot,
  type ReaderFormatting,
  type ReaderMargins,
  type TTSSettings,
  type UpdateNarrationSettingsInput,
  createDefaultHighlightPaletteEntries,
  readAloudSleepTimerMinutes,
  resolveEffectiveNarrationSettings,
  resolveHighlightPaletteEntry,
  resolveLastHighlightColor,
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
import { ReaderSearchPopover } from "../components/ReaderSearchPopover.js";
import { TextSelectionPopover } from "../components/TextSelectionPopover.js";
import { WindowTitlebar } from "../components/WindowTitlebar.js";
import {
  type FoliateLocationUpdate,
  type FoliatePageCounterUpdate,
  FoliateReaderCanvas,
  type FoliateReaderHandle,
  type FoliateTextSelection,
} from "./reading-room/FoliateReaderCanvas.js";
import { NarrationPopover, type NarrationReadinessState } from "./reading-room/NarrationPopover.js";
import { ReadAloudFab } from "./reading-room/ReadAloudFab.js";
import { TocPopover } from "./reading-room/TocPopover.js";
import {
  type BookSearchMatch,
  type BookSearchReaderPort,
  type BookSearchState,
  runBookSearch,
} from "./reading-room/book-search.js";
import { FONT_FAMILY_MAP, resolveReaderTextAlign } from "./reading-room/foliate-helpers.js";
import { formatWholeBookPageLabel } from "./reading-room/page-index.js";
import type { FoliatePageMeasurer } from "./reading-room/page-measurer.js";
import { resolveReadAloudChapterForSection } from "./reading-room/read-aloud-chapters.js";
import {
  type ReadAloudSnapshot,
  ReadingRoomReadAloudController,
} from "./reading-room/read-aloud-controller.js";

export type ReadingRoomPopover = "toc" | "formatting" | "annotations" | "search" | null;

const SEARCH_DEBOUNCE_MS = 200;
const SEARCH_JUMP_ERROR_MESSAGE = "Couldn’t jump to this match.";

function createIdleBookSearchState(query = ""): BookSearchState {
  return {
    query,
    status: "idle",
    matches: [],
    totalSections: 0,
    searchedSections: 0,
    failedSections: [],
    truncated: false,
  };
}

const MARGIN_INLINE_MAP: Record<ReaderMargins, string> = {
  tight: "max(2.5rem, 4vw)",
  standard: "max(3rem, 9vw)",
  wide: "max(3.5rem, 16vw)",
};

function pxToRel(px: number, unit: "rem" | "em"): string {
  return `${Number((px / 16).toFixed(3))}${unit}`;
}

const EMPTY_LIVE_PAGE_NUMBERS: Readonly<Record<string, number>> = Object.freeze({});

function promoteHighlightColor(
  order: HighlightColor[],
  selected: HighlightColor,
): HighlightColor[] {
  const selectedIndex = order.indexOf(selected);
  if (selectedIndex <= 0) {
    return order;
  }
  const latest = order[0];
  if (!latest) {
    return order;
  }
  const next = [...order];
  next[0] = selected;
  next[selectedIndex] = latest;
  return next;
}

function isActivePaletteEntry(entry: HighlightPaletteEntry): boolean {
  return (entry as { deletedAt?: string | null }).deletedAt == null;
}

function sortActivePaletteEntries(
  entries: readonly HighlightPaletteEntry[],
): HighlightPaletteEntry[] {
  return entries
    .filter(isActivePaletteEntry)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function reconcileColorOrder(
  previousOrder: readonly HighlightColor[],
  activePalette: readonly HighlightPaletteEntry[],
): HighlightColor[] {
  const activeIds = new Set(activePalette.map((entry) => entry.id));
  const seen = new Set<HighlightColor>();
  const next: HighlightColor[] = [];
  for (const id of previousOrder) {
    if (activeIds.has(id) && !seen.has(id)) {
      seen.add(id);
      next.push(id);
    }
  }
  for (const entry of activePalette) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      next.push(entry.id);
    }
  }
  return next;
}

const DEFAULT_HIGHLIGHT_PALETTE_ENTRIES = sortActivePaletteEntries(
  createDefaultHighlightPaletteEntries(),
);

const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";

function readSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(SYSTEM_DARK_QUERY).matches;
}

function useSystemPrefersDark(): boolean {
  const [prefersDark, setPrefersDark] = useState(readSystemPrefersDark);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mediaQuery = window.matchMedia(SYSTEM_DARK_QUERY);
    setPrefersDark(mediaQuery.matches);
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersDark(event.matches);
    };
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleChange);
      return () => mediaQuery.removeEventListener("change", handleChange);
    }
    mediaQuery.addListener(handleChange);
    return () => mediaQuery.removeListener(handleChange);
  }, []);

  return prefersDark;
}

function resolveNarrationReadiness(
  providers: readonly ProviderDescriptor[],
  effective: { providerId: string; modelId: string },
  activeSlot: ActiveSlotStatus | null,
  modelDownloads: Readonly<Record<string, ModelDownloadProgressEvent>>,
): NarrationReadinessState {
  if (providers.length === 0) {
    return null;
  }
  const provider = providers.find((candidate) => candidate.id === effective.providerId);
  const model = provider?.models.find((candidate) => candidate.id === effective.modelId);
  if (!provider || !model) {
    return null;
  }
  const download = modelDownloads[`${provider.id}:${model.id}`];
  const matchesActiveSlot =
    activeSlot?.provider_id === provider.id && activeSlot?.model_id === model.id;
  if (download && (download.state === "downloading" || download.state === "loading")) {
    return "downloading";
  }
  if (matchesActiveSlot && activeSlot?.state === "downloading") {
    return "downloading";
  }
  if (model.state === "downloading") {
    return "downloading";
  }
  if (
    download?.state === "error" ||
    model.state === "error" ||
    provider.state === "error" ||
    (matchesActiveSlot && activeSlot?.state === "error")
  ) {
    return "load-failed";
  }
  if (matchesActiveSlot && (activeSlot?.state === "ready" || activeSlot?.state === "loading")) {
    return null;
  }
  if (!matchesActiveSlot || activeSlot?.state === "unloaded" || model.state === "unloaded") {
    return "will-load-on-play";
  }
  return null;
}

export interface ReadingRoomViewProps {
  repository: LibraryRepository;
  bookId: string;
  themePreference?: ThemePreference;
  appearance?: AppearanceSettings;
  pageMeasurer?: FoliatePageMeasurer;
  onRetryPendingBook?: () => Promise<void> | void;
}

interface ViewportSize {
  width: number;
  height: number;
}

interface ReaderSpread {
  chapter: Chapter;
  pages: readonly ChapterPage[];
}

function splitLongParagraph(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) {
    return [text];
  }
  const chunks: string[] = [];
  let remaining = text.trim();
  while (remaining.length > maxChars) {
    let splitAt = remaining.lastIndexOf(". ", maxChars);
    if (splitAt < maxChars * 0.45) {
      splitAt = remaining.lastIndexOf(" ", maxChars);
    } else {
      splitAt += 1;
    }
    if (splitAt <= 0) {
      splitAt = maxChars;
    }
    chunks.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) {
    chunks.push(remaining);
  }
  return chunks;
}

function paginateChapterForViewport(
  pages: readonly ChapterPage[],
  availableHeight: number,
  charsPerLine: number,
  lineHeightPx: number,
  paragraphSpacingPx: number,
): ChapterPage[] {
  const maxLinesPerPage = Math.max(3, Math.floor(availableHeight / lineHeightPx));
  const maxCharsPerChunk = Math.max(120, Math.floor(maxLinesPerPage * charsPerLine * 0.95));

  // Stitch mid-sentence print-page splits while preserving natural page boundaries.
  const stitched: ChapterPage[] = pages.map((p) => ({ ...p, paragraphs: [...p.paragraphs] }));
  for (let i = 0; i < stitched.length - 1; i += 1) {
    const curr = stitched[i];
    const next = stitched[i + 1];
    if (!curr || !next || curr.paragraphs.length === 0 || next.paragraphs.length === 0) {
      continue;
    }
    const lastIdx = curr.paragraphs.length - 1;
    const lastPara = curr.paragraphs[lastIdx] ?? "";
    const firstNext = next.paragraphs[0] ?? "";
    if (/[a-z,]$/.test(lastPara) && /^[a-z]/.test(firstNext)) {
      curr.paragraphs[lastIdx] = `${lastPara} ${firstNext}`;
      next.paragraphs.shift();
    }
  }
  const nonEmptyPages = stitched.filter((p) => p.paragraphs.length > 0);

  const measurePara = (text: string, hasPrev: boolean) =>
    Math.max(1, Math.ceil(text.length / charsPerLine)) * lineHeightPx +
    (hasPrev ? paragraphSpacingPx : 0);

  const measurePage = (paragraphs: readonly string[]) =>
    paragraphs.reduce((sum, text, idx) => sum + measurePara(text, idx > 0), 0);

  const chunks: ChapterPage[] = [];
  let current: string[] = [];
  let currentMeta: { pageNumber: number; cfi: ChapterPage["cfi"] } | null = null;
  let usedHeight = 0;

  const flush = () => {
    if (current.length > 0 && currentMeta) {
      chunks.push({
        pageNumber: currentMeta.pageNumber,
        cfi: currentMeta.cfi,
        paragraphs: current,
      });
    }
    current = [];
    currentMeta = null;
    usedHeight = 0;
  };

  for (const page of nonEmptyPages) {
    const expanded = page.paragraphs.flatMap((p) => splitLongParagraph(p, maxCharsPerChunk));
    if (current.length === 0 && measurePage(expanded) <= availableHeight) {
      chunks.push({ pageNumber: page.pageNumber, cfi: page.cfi, paragraphs: expanded });
      continue;
    }

    for (const text of expanded) {
      const paraHeight = measurePara(text, current.length > 0);
      if (current.length > 0 && usedHeight + paraHeight > availableHeight) {
        flush();
      }
      current.push(text);
      currentMeta ??= { pageNumber: page.pageNumber, cfi: page.cfi };
      usedHeight += current.length === 1 ? measurePara(text, false) : paraHeight;
    }

    if (usedHeight >= availableHeight * 0.75) {
      flush();
    }
  }
  flush();
  return chunks;
}

export function buildSpreads(
  chapters: readonly Chapter[],
  formatting: ReaderFormatting = DEFAULT_READER_FORMATTING,
  viewport?: ViewportSize,
): ReaderSpread[] {
  const ordered = [...chapters].sort((a, b) => a.order - b.order);
  const activeViewport = viewport && viewport.width > 0 && viewport.height > 0 ? viewport : null;
  const isSingleColumn =
    activeViewport !== null && (activeViewport.width < 960 || activeViewport.height < 580);
  const pagesPerSpread = isSingleColumn ? 1 : 2;

  let availableHeight = 0;
  let charsPerLine = 60;
  let lineHeightPx = formatting.fontSizePx * formatting.lineHeight;

  if (activeViewport) {
    const marginRatio =
      formatting.margins === "tight" ? 0.04 : formatting.margins === "wide" ? 0.16 : 0.09;
    const minMargin = formatting.margins === "tight" ? 40 : formatting.margins === "wide" ? 56 : 48;
    const marginPx = Math.max(minMargin, activeViewport.width * marginRatio);
    const contentWidth = Math.max(240, activeViewport.width - marginPx * 2);
    const columnWidth = isSingleColumn
      ? contentWidth
      : Math.max(200, (contentWidth - formatting.columnGapPx) / 2);
    const charWidth =
      formatting.fontSizePx *
      (formatting.fontFamily === "red-hat-mono" && !formatting.publisherFont ? 0.6 : 0.45);
    charsPerLine = Math.max(20, Math.floor(columnWidth / charWidth));
    lineHeightPx = formatting.fontSizePx * formatting.lineHeight;
    // Account for pt-14 (56px) + pb-14 (56px) + 4px buffer
    availableHeight = Math.max(160, activeViewport.height - 116);
  }

  const spreads: ReaderSpread[] = [];
  for (const chapter of ordered) {
    const chapterPages = activeViewport
      ? paginateChapterForViewport(
          chapter.pages,
          availableHeight,
          charsPerLine,
          lineHeightPx,
          formatting.paragraphSpacingPx,
        )
      : chapter.pages;

    for (let index = 0; index < chapterPages.length; index += pagesPerSpread) {
      const slice = chapterPages.slice(index, index + pagesPerSpread);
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
  range?: Range;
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
 * Reading Room workspace rendering a full-bleed two-page spread with floating header and footer controls.
 */
export function ReadingRoomView({
  repository,
  bookId,
  themePreference,
  appearance,
  pageMeasurer,
  onRetryPendingBook,
}: ReadingRoomViewProps) {
  const [book, setBook] = useState<Book | null>(null);
  const [retryingBook, setRetryingBook] = useState(false);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [formatting, setFormatting] = useState<ReaderFormatting>(DEFAULT_READER_FORMATTING);
  const [clearedReaderThemeId, setClearedReaderThemeId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [spreadIndex, setSpreadIndex] = useState(0);
  const [activePopover, setActivePopover] = useState<ReadingRoomPopover>(null);
  const [headerHovered, setHeaderHovered] = useState(false);
  const [headerFocused, setHeaderFocused] = useState(false);
  const [footerHovered, setFooterHovered] = useState(false);
  const [hoveredEdge, setHoveredEdge] = useState<"prev" | "next" | null>(null);
  const [focusedEdge, setFocusedEdge] = useState<"prev" | "next" | null>(null);
  const [canvasSize, setCanvasSize] = useState<ViewportSize>({ width: 0, height: 0 });
  const [canvasNode, setCanvasNode] = useState<HTMLDivElement | null>(null);
  const [sectionNode, setSectionNode] = useState<HTMLElement | null>(null);
  const [selectionState, setSelectionState] = useState<ActiveSelectionState | null>(null);
  const [pendingAnnotationPageNumbers, setPendingAnnotationPageNumbers] = useState<
    Readonly<Record<string, number>>
  >({});
  const [initialFoliateCfi, setInitialFoliateCfi] = useState<EpubCfi | null>(null);
  const [foliateChapters, setFoliateChapters] = useState<Chapter[] | null>(null);
  const [foliateHrefMap, setFoliateHrefMap] = useState<ReadonlyMap<string, string>>(new Map());
  const [foliateLocation, setFoliateLocation] = useState<FoliateLocationUpdate | null>(null);
  const [foliatePageCounter, setFoliatePageCounter] = useState<FoliatePageCounterUpdate | null>(
    null,
  );
  const [paletteEntries, setPaletteEntries] = useState<HighlightPaletteEntry[]>(() => [
    ...DEFAULT_HIGHLIGHT_PALETTE_ENTRIES,
  ]);
  const [highlightColorOrder, setHighlightColorOrder] = useState<HighlightColor[]>(() => [
    ...DEFAULT_HIGHLIGHT_PALETTE_IDS,
  ]);
  const [readAloudState, setReadAloudState] = useState<ReadAloudSnapshot>({
    status: "idle",
    autoFollow: true,
    errorMessage: null,
    isUnsupportedLanguage: false,
    activeCfi: null,
    resumeCfi: null,
    hasSpokenPlace: false,
    spokenPlaceNotice: null,
  });
  const [readAloudTimer, setReadAloudTimer] = useState<ReadAloudSleepTimerSnapshot>(
    DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  );
  const [sleepTimerAnnouncement, setSleepTimerAnnouncement] = useState("");
  const previousSleepTimerRef = useRef<{
    mode: ReadAloudSleepTimerMode;
    available: boolean;
  } | null>(null);
  const sleepTimerMode = readAloudTimer.mode;
  const sleepTimerAvailable = readAloudTimer.available;
  const sleepTimerLastChange = readAloudTimer.lastChange;

  useEffect(() => {
    const previous = previousSleepTimerRef.current;
    if (!previous) {
      previousSleepTimerRef.current = {
        mode: sleepTimerMode,
        available: sleepTimerAvailable,
      };
      return;
    }
    if (previous.mode !== sleepTimerMode) {
      if (sleepTimerMode === "end-of-chapter") {
        setSleepTimerAnnouncement("Sleep timer set to end of chapter.");
      } else {
        const minutes = readAloudSleepTimerMinutes(sleepTimerMode);
        if (minutes !== null) {
          setSleepTimerAnnouncement(`Sleep timer set to ${minutes} minutes.`);
        } else {
          setSleepTimerAnnouncement(
            sleepTimerLastChange === "expired" ? "Sleep timer ended." : "Sleep timer off.",
          );
        }
      }
    }
    previousSleepTimerRef.current = {
      mode: sleepTimerMode,
      available: sleepTimerAvailable,
    };
  }, [sleepTimerMode, sleepTimerAvailable, sleepTimerLastChange]);
  const [ttsDefaults, setTtsDefaults] = useState<TTSSettings>(() =>
    structuredClone(DEFAULT_APP_SETTINGS.tts),
  );
  const [narrationOverrides, setNarrationOverrides] = useState<NarrationSettings | null>(null);
  const [narrationProviders, setNarrationProviders] = useState<ProviderDescriptor[]>([]);
  const [narrationCustomVoiceIds, setNarrationCustomVoiceIds] = useState<string[]>([]);
  const [narrationActiveSlot, setNarrationActiveSlot] = useState<ActiveSlotStatus | null>(null);
  const [narrationModelDownloads, setNarrationModelDownloads] = useState<
    Record<string, ModelDownloadProgressEvent>
  >({});
  const [narrationPopoverOpen, setNarrationPopoverOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchState, setSearchState] = useState<BookSearchState>(() =>
    createIdleBookSearchState(),
  );
  const [searchComposing, setSearchComposing] = useState(false);
  const [searchActiveMatchId, setSearchActiveMatchId] = useState<string | null>(null);
  const [searchJumpError, setSearchJumpError] = useState<string | null>(null);
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const foliateRef = useRef<FoliateReaderHandle | null>(null);
  const foliateLocationRef = useRef<FoliateLocationUpdate | null>(null);
  foliateLocationRef.current = foliateLocation;
  const bookRef = useRef<Book | null>(null);
  bookRef.current = book;
  const readAloudControllerRef = useRef<ReadingRoomReadAloudController | null>(null);
  const progressSeqRef = useRef(0);
  const formattingSeqRef = useRef(0);
  const tocAnchorRef = useRef<HTMLSpanElement | null>(null);
  const formattingAnchorRef = useRef<HTMLSpanElement | null>(null);
  const searchAnchorRef = useRef<HTMLSpanElement | null>(null);
  const annotationsAnchorRef = useRef<HTMLSpanElement | null>(null);
  const narrationTriggerRef = useRef<HTMLButtonElement | null>(null);
  const narrationStateSeqRef = useRef(0);
  const ignoreTrailingClickRef = useRef(false);
  const hasMeasuredCanvasRef = useRef(false);
  const highlightColorMutationSeqRef = useRef(0);
  const settingsEventReceivedRef = useRef(false);
  const paletteEntriesRef = useRef<HighlightPaletteEntry[]>([...DEFAULT_HIGHLIGHT_PALETTE_ENTRIES]);
  const paletteInitializedRef = useRef(false);
  const lastHighlightColorRef = useRef<string | null>(null);
  const orderedPaletteEntries = useMemo(() => {
    const byId = new Map(paletteEntries.map((entry) => [entry.id, entry]));
    const ordered: HighlightPaletteEntry[] = [];
    const seen = new Set<string>();
    for (const id of highlightColorOrder) {
      const entry = byId.get(id);
      if (entry && !seen.has(id)) {
        seen.add(id);
        ordered.push(entry);
      }
    }
    for (const entry of paletteEntries) {
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        ordered.push(entry);
      }
    }
    return ordered;
  }, [highlightColorOrder, paletteEntries]);
  const orderedPaletteEntriesRef = useRef<HighlightPaletteEntry[]>(orderedPaletteEntries);
  orderedPaletteEntriesRef.current = orderedPaletteEntries;
  const foliateChaptersRef = useRef<Chapter[] | null>(null);
  foliateChaptersRef.current = foliateChapters;
  const foliateHrefMapRef = useRef<ReadonlyMap<string, string>>(new Map());
  foliateHrefMapRef.current = foliateHrefMap;
  const searchStateRef = useRef<BookSearchState>(searchState);
  searchStateRef.current = searchState;
  const searchActiveMatchIdRef = useRef<string | null>(searchActiveMatchId);
  searchActiveMatchIdRef.current = searchActiveMatchId;
  const searchComposingRef = useRef(false);
  const searchGenerationRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchNavSeqRef = useRef(0);
  const wasSearchOpenRef = useRef(false);

  useEffect(() => {
    let active = true;
    progressSeqRef.current += 1;
    formattingSeqRef.current += 1;
    hasMeasuredCanvasRef.current = false;
    setLoading(true);
    setActivePopover(null);
    setSelectionState(null);
    setPendingAnnotationPageNumbers({});
    void Promise.all([
      repository.getBook(bookId),
      repository.listAnnotations(bookId).catch((): Annotation[] => []),
      repository.getReaderFormatting().catch(() => DEFAULT_READER_FORMATTING),
      repository
        .listHighlightPalette()
        .then((entries) => (Array.isArray(entries) ? entries : null))
        .catch(() => null),
    ])
      .then(([loaded, annotations, loadedFormatting, loadedPalette]) => {
        if (!active) {
          return;
        }
        if (loadedPalette) {
          const sortedPalette = sortActivePaletteEntries(loadedPalette);
          paletteEntriesRef.current = sortedPalette;
          setPaletteEntries(sortedPalette);
          const isInitialPalette = !paletteInitializedRef.current;
          paletteInitializedRef.current = true;
          setHighlightColorOrder((prev) => {
            const baseOrder = isInitialPalette
              ? sortedPalette.map((entry) => entry.id)
              : reconcileColorOrder(prev, sortedPalette);
            const resolved = resolveLastHighlightColor(
              lastHighlightColorRef.current,
              sortedPalette,
            );
            return resolved.colorId
              ? promoteHighlightColor(baseOrder, resolved.colorId)
              : baseOrder;
          });
        }
        setBook(loaded);
        setInitialFoliateCfi(loaded?.currentCfi ?? null);
        setFoliateChapters(null);
        setFoliateHrefMap(new Map());
        setFoliateLocation(null);
        setFoliatePageCounter(null);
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
    const seq = ++narrationStateSeqRef.current;
    setNarrationOverrides(null);
    setNarrationPopoverOpen(false);
    void repository
      .getNarrationSettings(bookId)
      .then((record) => {
        if (active && narrationStateSeqRef.current === seq) {
          setNarrationOverrides(record);
        }
      })
      .catch(() => {
        if (active && narrationStateSeqRef.current === seq) {
          setNarrationOverrides(null);
        }
      });
    return () => {
      active = false;
    };
  }, [repository, bookId]);

  useEffect(() => {
    let active = true;
    const unsubLibrary = window.tranquility?.onLibraryChanged?.((event) => {
      if (event.kind === "library") {
        void repository
          .getBook(bookId)
          .then((loaded) => {
            if (active) {
              setBook(loaded);
            }
          })
          .catch(() => {});
        return;
      }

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

      const refreshAnnotations = () => {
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
      };

      if (event.kind === "narration" && event.bookId === bookId) {
        const seq = ++narrationStateSeqRef.current;
        void repository
          .getNarrationSettings(bookId)
          .then((record) => {
            if (active && narrationStateSeqRef.current === seq) {
              setNarrationOverrides(record);
            }
          })
          .catch(() => {});
        return;
      }

      if (event.kind === "palette") {
        void repository
          .listHighlightPalette()
          .then((entries) => {
            if (!active || !Array.isArray(entries)) {
              return;
            }
            const sortedPalette = sortActivePaletteEntries(entries);
            paletteEntriesRef.current = sortedPalette;
            setPaletteEntries(sortedPalette);
            const isInitialPalette = !paletteInitializedRef.current;
            paletteInitializedRef.current = true;
            setHighlightColorOrder((prev) => {
              const baseOrder = isInitialPalette
                ? sortedPalette.map((entry) => entry.id)
                : reconcileColorOrder(prev, sortedPalette);
              const resolved = resolveLastHighlightColor(
                lastHighlightColorRef.current,
                sortedPalette,
              );
              return resolved.colorId
                ? promoteHighlightColor(baseOrder, resolved.colorId)
                : baseOrder;
            });
          })
          .catch(() => {});
        refreshAnnotations();
        return;
      }

      if (event.kind === "annotations" && (!event.bookId || event.bookId === bookId)) {
        refreshAnnotations();
      }
    });
    return () => {
      active = false;
      unsubLibrary?.();
    };
  }, [repository, bookId]);

  useEffect(() => {
    if (!canvasNode || typeof ResizeObserver === "undefined") {
      return;
    }
    const updateSize = () => {
      const nextWidth = Math.round(canvasNode.clientWidth);
      const nextHeight = Math.round(canvasNode.clientHeight);
      setCanvasSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight },
      );
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(canvasNode);
    return () => observer.disconnect();
  }, [canvasNode]);

  const epubPending = book?.pendingBlobs?.includes("epub") ?? false;
  const spreads = useMemo(
    () =>
      book && !book.epubSha256 && !epubPending
        ? buildSpreads(book.chapters, formatting, canvasSize)
        : [],
    [book, epubPending, formatting, canvasSize],
  );
  useEffect(() => {
    if (!book || spreads.length === 0) {
      return;
    }
    if (!hasMeasuredCanvasRef.current && canvasSize.width > 0 && canvasSize.height > 0) {
      hasMeasuredCanvasRef.current = true;
      setSpreadIndex(resolveInitialSpreadIndex(book, spreads));
      return;
    }
    if (spreadIndex >= spreads.length) {
      setSpreadIndex(spreads.length - 1);
    }
  }, [book, canvasSize.width, canvasSize.height, spreads, spreadIndex]);
  const currentSpread = spreads[spreadIndex] ?? spreads[0] ?? null;
  const leftPage = currentSpread?.pages[0] ?? null;
  const rightPage = currentSpread?.pages[1] ?? null;

  const isFoliateBook = Boolean(book?.epubSha256) && !epubPending;
  // Live CFI page targets already measured for annotations/TOC; search matches reuse this map and
  // omit badges when unresolved rather than reading stored page snapshots or measuring more.
  const liveAnnotationPageNumbers = useMemo<Readonly<Record<string, number>> | undefined>(() => {
    if (!isFoliateBook) {
      return undefined;
    }
    const targetPages = foliatePageCounter?.targetPages ?? EMPTY_LIVE_PAGE_NUMBERS;
    if (Object.keys(pendingAnnotationPageNumbers).length === 0) {
      return targetPages;
    }
    return { ...pendingAnnotationPageNumbers, ...targetPages };
  }, [foliatePageCounter?.targetPages, isFoliateBook, pendingAnnotationPageNumbers]);

  const rememberCreatedAnnotationPage = useCallback(
    (cfi: string, pageNumber: number) => {
      if (!isFoliateBook || !cfi || !Number.isFinite(pageNumber) || pageNumber < 1) {
        return;
      }
      const livePage = Math.floor(pageNumber);
      setPendingAnnotationPageNumbers((prev) =>
        prev[cfi] === livePage ? prev : { ...prev, [cfi]: livePage },
      );
    },
    [isFoliateBook],
  );

  useEffect(() => {
    const bridge = window.tranquility;
    if (!bridge) {
      return;
    }
    const syncLatestHighlightColor = (settings: { general?: { lastHighlightColor?: unknown } }) => {
      const lastColor = settings.general?.lastHighlightColor;
      if (typeof lastColor === "string") {
        lastHighlightColorRef.current = lastColor;
        const activePalette = paletteEntriesRef.current;
        setHighlightColorOrder((prev) => {
          const reconciled = reconcileColorOrder(prev, activePalette);
          const resolved = resolveLastHighlightColor(lastColor, activePalette);
          return resolved.colorId
            ? promoteHighlightColor(reconciled, resolved.colorId)
            : reconciled;
        });
      }
    };
    const initialColorMutationSeq = highlightColorMutationSeqRef.current;
    let active = true;
    void bridge
      .getSettings()
      .then((settings) => {
        if (!active) {
          return;
        }
        if (settings?.tts) {
          setTtsDefaults(structuredClone(settings.tts));
        }
        if (
          highlightColorMutationSeqRef.current === initialColorMutationSeq &&
          !settingsEventReceivedRef.current
        ) {
          syncLatestHighlightColor(settings);
        }
      })
      .catch(() => {});
    const unsub = bridge.onSettingsChanged((settings) => {
      if (settings?.tts) {
        setTtsDefaults(structuredClone(settings.tts));
      }
      settingsEventReceivedRef.current = true;
      syncLatestHighlightColor(settings);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    const bridge = window.tranquility;
    if (!bridge) {
      return;
    }
    let active = true;
    if (typeof bridge.getState === "function") {
      void bridge
        .getState()
        .then((state) => {
          if (active && state) {
            setNarrationProviders(state.providers?.tts ?? []);
            setNarrationActiveSlot(state.workerHealth?.active_tts ?? null);
            setNarrationModelDownloads(state.modelDownloads ?? {});
            if (state.readAloudTimer) {
              setReadAloudTimer(state.readAloudTimer);
            }
          }
        })
        .catch(() => {});
    }
    if (typeof bridge.listCustomVoices === "function") {
      void bridge
        .listCustomVoices()
        .then((voices) => {
          if (active && Array.isArray(voices)) {
            setNarrationCustomVoiceIds(voices.map((voice) => voice.id));
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isFoliateBook) {
      readAloudControllerRef.current?.dispose();
      readAloudControllerRef.current = null;
      return;
    }

    const controller = new ReadingRoomReadAloudController({
      bookId,
      reader: {
        getCurrentSection: () => foliateRef.current?.getCurrentSection() ?? null,
        getSectionCount: () => foliateRef.current?.getSectionCount() ?? 0,
        getBookLanguage: () => foliateRef.current?.getBookLanguage(),
        getCfiForRange: (sectionIndex, range) =>
          foliateRef.current?.getCfiForRange(sectionIndex, range) ?? null,
        setTransientHighlight: (sectionIndex, range) => {
          foliateRef.current?.setTransientHighlight(sectionIndex, range);
        },
        clearTransientHighlight: () => {
          foliateRef.current?.clearTransientHighlight();
        },
        scrollToRange: async (sectionIndex, range, cfi) => {
          await foliateRef.current?.scrollToRange(sectionIndex, range, cfi);
        },
        goToSection: async (sectionIndex) =>
          (await foliateRef.current?.goToSection(sectionIndex)) ?? null,
        loadSectionDocument: async (sectionIndex) =>
          (await foliateRef.current?.loadSectionDocument(sectionIndex)) ?? null,
        persistProgress: (cfi) => {
          const currentBook = bookRef.current;
          const loc = foliateLocationRef.current;
          if (!currentBook) {
            return;
          }
          const seq = ++progressSeqRef.current;
          void repository
            .updateReadingProgress(currentBook.id, {
              currentPage: loc?.currentPage ?? currentBook.currentPage,
              totalPages: loc?.totalPages ?? currentBook.totalPages,
              progressPercent: loc?.progressPercent ?? currentBook.progressPercent,
              currentChapterId: loc?.chapterId ?? currentBook.currentChapterId ?? undefined,
              currentCfi: cfi,
            })
            .then((updated) => {
              if (progressSeqRef.current === seq && updated) {
                setBook(updated);
              }
            })
            .catch(() => {});
        },
      },
      tts: {
        speak: (request) => {
          if (!window.tranquility?.speak) {
            return Promise.reject(new Error("Read-Aloud bridge unavailable"));
          }
          return window.tranquility.speak(request);
        },
        controlSpeech: (request) => {
          if (!window.tranquility?.controlSpeech) {
            return Promise.reject(new Error("Read-Aloud bridge unavailable"));
          }
          return window.tranquility.controlSpeech(request);
        },
      },
      spokenPlace: repository,
      ...(typeof window.tranquility?.reportReadAloudChapterBoundary === "function"
        ? {
            resolveChapterForSection: (sectionIndex: number) => {
              const chapters = foliateChaptersRef.current ?? bookRef.current?.chapters ?? [];
              const hrefByChapterId = foliateHrefMapRef.current;
              const sectionCount = foliateRef.current?.getSectionCount() ?? 0;
              if (chapters.length === 0 || hrefByChapterId.size === 0 || sectionCount <= 0) {
                return null;
              }
              return resolveReadAloudChapterForSection(
                {
                  chapters,
                  hrefByChapterId,
                  getSectionHref: (index) => foliateRef.current?.getSectionHref(index) ?? null,
                  sectionCount,
                },
                sectionIndex,
              );
            },
            onActiveChapter: (signal) => {
              const chapterBridge = window.tranquility;
              if (typeof chapterBridge?.reportReadAloudActiveChapter === "function") {
                void chapterBridge.reportReadAloudActiveChapter(signal).catch(() => {});
              }
            },
            onChapterBoundary: async (signal) => {
              const chapterBridge = window.tranquility;
              if (typeof chapterBridge?.reportReadAloudChapterBoundary !== "function") {
                return { stopRequested: false };
              }
              try {
                return (
                  (await chapterBridge.reportReadAloudChapterBoundary(signal)) ?? {
                    stopRequested: false,
                  }
                );
              } catch {
                return { stopRequested: false };
              }
            },
          }
        : {}),
      onChange: (snapshot) => {
        setReadAloudState(snapshot);
      },
    });

    readAloudControllerRef.current = controller;
    const flushSpokenPlace = () => {
      if (typeof controller.flushSpokenPlace === "function") {
        void controller.flushSpokenPlace();
      }
    };
    window.addEventListener("beforeunload", flushSpokenPlace);
    window.addEventListener("pagehide", flushSpokenPlace);
    const unsubState = window.tranquility?.onStateChanged?.((nextState) => {
      if (nextState?.overlay) {
        controller.handleOverlayState(nextState.overlay);
      }
      if (nextState) {
        setNarrationProviders(nextState.providers?.tts ?? []);
        setNarrationActiveSlot(nextState.workerHealth?.active_tts ?? null);
        setNarrationModelDownloads(nextState.modelDownloads ?? {});
        if (nextState.readAloudTimer) {
          setReadAloudTimer(nextState.readAloudTimer);
        }
      }
    });
    const unsubCommand = window.tranquility?.onReadAloudCommand?.((message) => {
      void controller.handleReadAloudCommand(message).catch(() => {});
    });

    return () => {
      window.removeEventListener("beforeunload", flushSpokenPlace);
      window.removeEventListener("pagehide", flushSpokenPlace);
      unsubState?.();
      unsubCommand?.();
      controller.dispose();
      if (readAloudControllerRef.current === controller) {
        readAloudControllerRef.current = null;
      }
    };
  }, [isFoliateBook, bookId, repository]);

  const searchOpen = activePopover === "search" && !formatting.zenMode && isFoliateBook;

  const cancelSearchRun = useCallback(() => {
    searchGenerationRef.current += 1;
    if (searchDebounceRef.current !== null) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
  }, []);

  const resetSearchState = useCallback(() => {
    cancelSearchRun();
    searchNavSeqRef.current += 1;
    setSearchQuery("");
    setSearchState(createIdleBookSearchState());
    setSearchActiveMatchId(null);
    setSearchJumpError(null);
    setSearchComposing(false);
    searchComposingRef.current = false;
    foliateRef.current?.clearSearchHighlight?.();
  }, [cancelSearchRun]);

  const handleSearchComposingChange = useCallback((composing: boolean) => {
    searchComposingRef.current = composing;
    setSearchComposing(composing);
  }, []);

  const createSearchReaderPort = useCallback((): BookSearchReaderPort => {
    const handle = foliateRef.current;
    return {
      getSectionCount: () => handle?.getSectionCount?.() ?? 0,
      getSectionInfo: (sectionIndex) => {
        const href = handle?.getSectionHref?.(sectionIndex) ?? null;
        if (!href) {
          return { href: null, chapterId: null, chapterTitle: null };
        }
        const chapters = foliateChaptersRef.current ?? bookRef.current?.chapters ?? [];
        const hrefMap = foliateHrefMapRef.current;
        const hrefWithoutFragment = href.split("#")[0] ?? href;
        for (const chapter of chapters) {
          const chapterHref = hrefMap.get(chapter.id);
          if (!chapterHref) {
            continue;
          }
          const chapterHrefWithoutFragment = chapterHref.split("#")[0] ?? chapterHref;
          if (
            chapterHref === href ||
            chapterHrefWithoutFragment === href ||
            chapterHrefWithoutFragment === hrefWithoutFragment
          ) {
            return {
              href,
              chapterId: chapter.id,
              chapterTitle: chapter.title,
            };
          }
        }
        return { href, chapterId: null, chapterTitle: null };
      },
      loadSectionDocument: async (sectionIndex) =>
        (await handle?.loadSectionDocument?.(sectionIndex)) ?? null,
      getCfiForRange: (sectionIndex, range) =>
        handle?.getCfiForRange?.(sectionIndex, range) ?? null,
    };
  }, []);

  useEffect(() => {
    if (searchOpen) {
      wasSearchOpenRef.current = true;
      return;
    }
    if (wasSearchOpenRef.current) {
      wasSearchOpenRef.current = false;
      resetSearchState();
    }
  }, [searchOpen, resetSearchState]);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current !== null) {
        clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      searchAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!searchOpen) {
      return;
    }
    cancelSearchRun();
    searchNavSeqRef.current += 1;
    setSearchActiveMatchId(null);
    setSearchJumpError(null);
    foliateRef.current?.clearSearchHighlight?.();
    const trimmedQuery = searchQuery.trim();
    if (searchComposing || trimmedQuery.length === 0) {
      setSearchState(createIdleBookSearchState(trimmedQuery));
      return;
    }
    setSearchState(createIdleBookSearchState(trimmedQuery));
    const generation = searchGenerationRef.current;
    const controller = new AbortController();
    searchAbortRef.current = controller;
    searchDebounceRef.current = setTimeout(() => {
      searchDebounceRef.current = null;
      if (searchGenerationRef.current !== generation || controller.signal.aborted) {
        return;
      }
      const readerPort = createSearchReaderPort();
      void runBookSearch(readerPort, searchQuery, {
        signal: controller.signal,
        onUpdate: (next) => {
          if (searchGenerationRef.current !== generation || controller.signal.aborted) {
            return;
          }
          setSearchState(next);
        },
      })
        .then((final) => {
          if (final && searchGenerationRef.current === generation && !controller.signal.aborted) {
            setSearchState(final);
          }
        })
        .catch(() => {
          if (searchGenerationRef.current !== generation || controller.signal.aborted) {
            return;
          }
          setSearchState({
            query: trimmedQuery,
            status: "complete",
            matches: [],
            totalSections: 1,
            searchedSections: 1,
            failedSections: [{ sectionIndex: 0, reason: "Unable to search book." }],
            truncated: false,
          });
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      if (searchDebounceRef.current !== null) {
        clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
    };
  }, [searchOpen, searchQuery, searchComposing, cancelSearchRun, createSearchReaderPort]);

  const handleSelectSearchMatch = useCallback((match: BookSearchMatch) => {
    setSearchActiveMatchId(match.id);
    setSearchJumpError(null);
    const token = ++searchNavSeqRef.current;
    readAloudControllerRef.current?.notifyManualNavigation();
    const handle = foliateRef.current;
    if (!handle?.revealSearchMatch) {
      setSearchJumpError(SEARCH_JUMP_ERROR_MESSAGE);
      return;
    }
    void (async () => {
      let jumped = false;
      try {
        jumped = await handle.revealSearchMatch(match.cfi);
      } catch {
        jumped = false;
      }
      if (searchNavSeqRef.current !== token) {
        return;
      }
      setSearchJumpError(jumped ? null : SEARCH_JUMP_ERROR_MESSAGE);
    })();
  }, []);

  const handleStepSearchMatch = useCallback(
    (delta: -1 | 1) => {
      const matches = searchStateRef.current.matches;
      if (matches.length === 0) {
        return;
      }
      const activeId = searchActiveMatchIdRef.current;
      const currentIndex = activeId ? matches.findIndex((match) => match.id === activeId) : -1;
      const nextIndex =
        currentIndex === -1
          ? delta > 0
            ? 0
            : matches.length - 1
          : (currentIndex + delta + matches.length) % matches.length;
      const nextMatch = matches[nextIndex];
      if (nextMatch) {
        handleSelectSearchMatch(nextMatch);
      }
    },
    [handleSelectSearchMatch],
  );

  const handleClearSearch = useCallback(() => {
    cancelSearchRun();
    searchNavSeqRef.current += 1;
    setSearchQuery("");
    setSearchState(createIdleBookSearchState());
    setSearchActiveMatchId(null);
    setSearchJumpError(null);
    setSearchComposing(false);
    searchComposingRef.current = false;
    foliateRef.current?.clearSearchHighlight?.();
  }, [cancelSearchRun]);

  useEffect(() => {
    const handleFindShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey) {
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "f") {
        return;
      }
      if (event.isComposing || event.keyCode === 229 || searchComposingRef.current) {
        return;
      }
      if (!isFoliateBook || formatting.zenMode) {
        return;
      }
      event.preventDefault();
      setSelectionState(null);
      setActivePopover((prev) => (prev === "search" ? prev : "search"));
      setSearchFocusRequest((count) => count + 1);
    };
    window.addEventListener("keydown", handleFindShortcut);
    return () => {
      window.removeEventListener("keydown", handleFindShortcut);
    };
  }, [formatting.zenMode, isFoliateBook]);

  const canGoPrev = isFoliateBook ? (foliateLocation?.canGoPrev ?? true) : spreadIndex > 0;
  const canGoNext = isFoliateBook
    ? (foliateLocation?.canGoNext ?? true)
    : spreadIndex < spreads.length - 1;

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

  const navigateStep = useCallback(
    (delta: -1 | 1) => {
      if (isFoliateBook) {
        setSelectionState(null);
        readAloudControllerRef.current?.notifyManualNavigation();
        if (delta < 0) {
          void foliateRef.current?.prev();
        } else {
          void foliateRef.current?.next();
        }
        return;
      }
      navigateToSpread(spreadIndex + delta);
    },
    [isFoliateBook, navigateToSpread, spreadIndex],
  );

  const handleTryAgainPending = async () => {
    if (retryingBook) {
      return;
    }
    setRetryingBook(true);
    try {
      await onRetryPendingBook?.();
    } catch {
      // Stay calmer than the failure: re-check local availability and keep waiting if still missing.
    }
    try {
      const refreshed = await repository.getBook(bookId);
      setBook(refreshed);
    } catch {
      // Keep the quiet waiting state if the re-check fails.
    } finally {
      setRetryingBook(false);
    }
  };

  useEffect(() => {
    if (!book || epubPending || (!isFoliateBook && spreads.length === 0)) {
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
          navigateStep(-1);
        }
      } else if (event.key === "ArrowRight") {
        if (canGoNext) {
          event.preventDefault();
          navigateStep(1);
        }
      } else if (event.key === " ") {
        const target = event.target;
        const isInteractiveTarget =
          target instanceof HTMLElement &&
          Boolean(target.closest("button, a, [role='button'], [role='menuitem'], [role='tab']"));
        if (!isInteractiveTarget && canGoNext) {
          event.preventDefault();
          navigateStep(1);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [book, epubPending, isFoliateBook, spreads.length, canGoPrev, canGoNext, navigateStep]);

  const spreadPageLabel =
    !isFoliateBook && leftPage
      ? rightPage
        ? `${leftPage.pageNumber} / ${rightPage.pageNumber}`
        : `${leftPage.pageNumber}`
      : "";
  const pageCounterIsMeasuring = isFoliateBook && (foliatePageCounter?.measuring ?? true);
  const foliatePageLabel =
    foliatePageCounter &&
    typeof foliatePageCounter.currentPage === "number" &&
    typeof foliatePageCounter.totalPages === "number"
      ? formatWholeBookPageLabel(foliatePageCounter.currentPage, foliatePageCounter.totalPages)
      : "… of …";

  const togglePopover = (target: Exclude<ReadingRoomPopover, null>) => {
    setSelectionState(null);
    setActivePopover((prev) => (prev === target ? null : target));
  };

  const handleSelectChapter = (chapterId: string) => {
    if (isFoliateBook) {
      readAloudControllerRef.current?.notifyManualNavigation();
      const targetHref = foliateHrefMap.get(chapterId);
      if (targetHref) {
        void foliateRef.current?.goTo(targetHref);
      }
      return;
    }
    const targetIndex = spreads.findIndex((spread) => spread.chapter.id === chapterId);
    if (targetIndex !== -1) {
      navigateToSpread(targetIndex);
    }
  };

  const handleSelectAnnotationLocation = ({
    chapterId,
    pageNumber,
    cfi,
  }: {
    chapterId: string;
    pageNumber: number;
    cfi?: string;
  }) => {
    if (isFoliateBook) {
      readAloudControllerRef.current?.notifyManualNavigation();
      if (cfi) {
        void foliateRef.current?.goTo(cfi);
      }
      return;
    }
    const byPage = spreads.findIndex((spread) =>
      spread.pages.some((page) => page.pageNumber === pageNumber),
    );
    if (byPage !== -1) {
      navigateToSpread(byPage);
      return;
    }
    handleSelectChapter(chapterId);
  };

  const currentFoliatePageNumber =
    !foliatePageCounter?.measuring && typeof foliatePageCounter?.currentPage === "number"
      ? foliatePageCounter.currentPage
      : (foliateLocation?.currentPage ??
        (typeof foliatePageCounter?.currentPage === "number"
          ? foliatePageCounter.currentPage
          : null));

  const activeBookmark = useMemo(() => {
    if (isFoliateBook) {
      if (!foliateLocation) {
        return null;
      }
      return bookmarks.find((bm) => bm.anchor.cfi === foliateLocation.cfi) ?? null;
    }
    if (!currentSpread) {
      return null;
    }
    return (
      bookmarks.find((bm) =>
        currentSpread.pages.some((page) => page.pageNumber === bm.anchor.pageNumber),
      ) ?? null
    );
  }, [bookmarks, currentSpread, foliateLocation, isFoliateBook]);

  const handleToggleBookmark = () => {
    if (!book) {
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

    let anchor: Bookmark["anchor"] | null = null;
    let label = "";
    if (isFoliateBook && foliateLocation && currentFoliatePageNumber !== null) {
      anchor = {
        cfi: foliateLocation.cfi,
        chapterId: foliateLocation.chapterId ?? "ch-1",
        pageNumber: currentFoliatePageNumber,
      };
      label = `${foliateLocation.chapterTitle} · p. ${currentFoliatePageNumber}`;
    } else if (currentSpread && leftPage) {
      anchor = {
        cfi: leftPage.cfi,
        chapterId: currentSpread.chapter.id,
        pageNumber: leftPage.pageNumber,
      };
      label = `${currentSpread.chapter.title} · p. ${leftPage.pageNumber}`;
    }
    if (!anchor) {
      return;
    }
    rememberCreatedAnnotationPage(anchor.cfi, anchor.pageNumber);
    const tempId = `pending-bm-${Date.now()}-${Math.random()}`;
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

  const handleUpdateFormatting = useCallback(
    (patch: PartialReaderFormatting) => {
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
    },
    [repository],
  );

  useEffect(() => {
    if (!formatting.zenMode) {
      return;
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      handleUpdateFormatting({ zenMode: false });
    };
    window.addEventListener("keydown", handleEscape);
    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [formatting.zenMode, handleUpdateFormatting]);

  useEffect(() => {
    if (formatting.zenMode) {
      setActivePopover(null);
      setSelectionState(null);
    }
    setHeaderHovered(false);
    setHeaderFocused(false);
    setFooterHovered(false);
    setHoveredEdge(null);
    setFocusedEdge(null);
  }, [formatting.zenMode]);

  const handleClearCustomReaderTheme = useCallback(() => {
    const readerTheme = appearance?.readerTheme;
    const activeCustomThemeId = readerTheme?.activeCustomThemeId ?? null;
    if (!readerTheme || !activeCustomThemeId) {
      return;
    }
    setClearedReaderThemeId(activeCustomThemeId);
    const result = window.tranquility?.updateSettings?.({
      appearance: {
        readerTheme: { ...readerTheme, activeCustomThemeId: null },
      },
    });
    if (result && typeof result.catch === "function") {
      void result.catch(() => {});
    }
  }, [appearance]);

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
    handleClearCustomReaderTheme();
  };

  const handleFoliateRelocate = useCallback(
    (loc: FoliateLocationUpdate) => {
      setFoliateLocation(loc);
      if (!book) {
        return;
      }
      const seq = ++progressSeqRef.current;
      void repository
        .updateReadingProgress(book.id, {
          currentPage: loc.currentPage,
          totalPages: loc.totalPages,
          progressPercent: loc.progressPercent,
          currentChapterId: loc.chapterId ?? undefined,
          currentCfi: loc.cfi,
        })
        .then((updated) => {
          if (progressSeqRef.current === seq && updated) {
            setBook(updated);
          }
        })
        .catch(() => {});
    },
    [book, repository],
  );

  const handleFoliateTextSelected = useCallback((sel: FoliateTextSelection) => {
    setActivePopover(null);
    setSelectionState({
      quote: sel.quote,
      cfi: sel.cfi,
      chapterId: sel.chapterId,
      chapterTitle: sel.chapterTitle,
      pageNumber: sel.pageNumber,
      textOffset: 0,
      highlightId: null,
      range: sel.range,
    });
  }, []);

  const handleFoliateSelectHighlight = useCallback(
    (highlight: Highlight, range?: Range) => {
      const chapterTitle =
        (foliateChapters ?? book?.chapters ?? []).find((c) => c.id === highlight.anchor.chapterId)
          ?.title ??
        foliateLocation?.chapterTitle ??
        book?.title ??
        "";
      setActivePopover(null);
      setSelectionState({
        quote: highlight.anchor.quote ?? "",
        cfi: highlight.anchor.cfi,
        chapterId: highlight.anchor.chapterId,
        chapterTitle,
        pageNumber: highlight.anchor.pageNumber,
        textOffset: highlight.anchor.textOffset ?? 0,
        highlightId: highlight.id,
        ...(range ? { range: range.cloneRange() } : {}),
      });
    },
    [book?.chapters, book?.title, foliateChapters, foliateLocation?.chapterTitle],
  );

  useEffect(() => {
    if ((appearance?.readerTheme.activeCustomThemeId ?? null) === null) {
      setClearedReaderThemeId(null);
    }
  }, [appearance?.readerTheme.activeCustomThemeId]);

  const effectiveAppearance = useMemo(() => {
    if (!appearance) {
      return appearance;
    }
    if (
      clearedReaderThemeId === null ||
      appearance.readerTheme.activeCustomThemeId !== clearedReaderThemeId
    ) {
      return appearance;
    }
    return {
      ...appearance,
      readerTheme: { ...appearance.readerTheme, activeCustomThemeId: null },
    };
  }, [appearance, clearedReaderThemeId]);

  const systemPrefersDark = useSystemPrefersDark();
  const resolvedAppTheme = useMemo(
    () =>
      resolveAppTheme({
        preset: themePreference ?? "system",
        appearance,
        systemPrefersDark,
      }),
    [themePreference, appearance, systemPrefersDark],
  );
  const resolvedReaderTheme = useMemo(
    () =>
      resolveReaderTheme({
        appearance: effectiveAppearance,
        formatting,
        systemPrefersDark,
      }),
    [effectiveAppearance, formatting, systemPrefersDark],
  );
  const resolvedFoliateTheme = resolvedReaderTheme.scheme;
  const readerSurface = resolvedReaderTheme.surface;
  const readerThemeOverride = resolvedReaderTheme.dataTheme;
  const sectionOverrides = useMemo(
    () => ({ ...resolvedAppTheme.overrides, ...resolvedReaderTheme.overrides }),
    [resolvedAppTheme.overrides, resolvedReaderTheme.overrides],
  );
  useThemeOverrides(sectionOverrides, { target: sectionNode });

  const proseStyle: CSSProperties = {
    fontFamily: formatting.publisherFont
      ? tokens.fontFamily.serif
      : FONT_FAMILY_MAP[formatting.fontFamily],
    fontSize: pxToRel(formatting.fontSizePx, "rem"),
    fontWeight: formatting.fontWeight === "medium" ? 500 : 400,
    lineHeight: String(formatting.lineHeight),
    rowGap: pxToRel(formatting.paragraphSpacingPx, "rem"),
    textAlign: resolveReaderTextAlign(formatting),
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

  // Re-anchor the action popup to the rendered Highlight when synthetic page markup swaps
  // selected text nodes for <mark> elements after creating a Highlight or Note.
  useEffect(() => {
    if (isFoliateBook || !selectionState?.highlightId || !canvasNode) {
      return;
    }
    const targetId = selectionState.highlightId;
    const targetElement = Array.from(
      canvasNode.querySelectorAll<HTMLElement>("[data-highlight-id]"),
    ).find((element) => element.dataset.highlightId === targetId);
    if (!targetElement) {
      return;
    }
    const currentRange = selectionState.range;
    const rangeAlreadyAnchored = Boolean(
      currentRange?.startContainer.isConnected &&
        currentRange.endContainer.isConnected &&
        targetElement.contains(currentRange.commonAncestorContainer),
    );
    if (rangeAlreadyAnchored) {
      return;
    }
    const anchoredRange = document.createRange();
    anchoredRange.selectNodeContents(targetElement);
    setSelectionState((prev) =>
      prev && prev.highlightId === targetId ? { ...prev, range: anchoredRange } : prev,
    );
  }, [canvasNode, isFoliateBook, selectionState]);

  const handleOpenExistingHighlight = (
    highlight: Highlight,
    chapter: Chapter,
    page: ChapterPage,
    range?: Range,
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
      ...(range ? { range: range.cloneRange() } : {}),
    });
  };

  const rememberLatestHighlightColor = (color: HighlightColor) => {
    highlightColorMutationSeqRef.current += 1;
    lastHighlightColorRef.current = color;
    setHighlightColorOrder((prev) =>
      promoteHighlightColor(reconcileColorOrder(prev, paletteEntriesRef.current), color),
    );
    void window.tranquility
      ?.updateSettings?.({ general: { lastHighlightColor: color } })
      .catch(() => {});
  };

  const handleSelectHighlightColor = async (color: HighlightColor) => {
    if (!book || !selectionState) {
      return;
    }
    const activePalette = orderedPaletteEntriesRef.current;
    const targetColor = activePalette.some((entry) => entry.id === color)
      ? color
      : (activePalette[0]?.id ?? null);
    if (!targetColor) {
      return;
    }
    if (activeSelectionHighlight) {
      const updated = await repository.updateHighlight(activeSelectionHighlight.id, {
        color: targetColor,
      });
      setHighlights((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      rememberLatestHighlightColor(targetColor);
      return;
    }
    const created = await repository.createHighlight({
      bookId: book.id,
      color: targetColor,
      anchor: {
        cfi: selectionState.cfi,
        chapterId: selectionState.chapterId,
        pageNumber: selectionState.pageNumber,
        textOffset: selectionState.textOffset,
        quote: selectionState.quote,
      },
    });
    rememberCreatedAnnotationPage(created.anchor.cfi, created.anchor.pageNumber);
    setHighlights((prev) => [...prev, created]);
    setSelectionState((prev) => (prev ? { ...prev, highlightId: created.id } : prev));
    rememberLatestHighlightColor(targetColor);
  };

  const handleSaveNote = async (body: string) => {
    if (!book || !selectionState) {
      return;
    }
    let targetHighlight = activeSelectionHighlight;
    if (!targetHighlight) {
      const targetColor = orderedPaletteEntriesRef.current[0]?.id;
      if (!targetColor) {
        throw new Error("No active highlight color available.");
      }
      targetHighlight = await repository.createHighlight({
        bookId: book.id,
        color: targetColor,
        anchor: {
          cfi: selectionState.cfi,
          chapterId: selectionState.chapterId,
          pageNumber: selectionState.pageNumber,
          textOffset: selectionState.textOffset,
          quote: selectionState.quote,
        },
      });
      rememberCreatedAnnotationPage(targetHighlight.anchor.cfi, targetHighlight.anchor.pageNumber);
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
      range: range.cloneRange(),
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
      const meta = resolveHighlightPaletteEntry(paletteEntries, match.highlight.color);
      parts.push(
        <mark
          key={match.highlight.id}
          data-highlight-id={match.highlight.id}
          data-highlight-color={match.highlight.color}
          title={meta.isFallback ? meta.label : undefined}
          onClick={(event) => {
            event.stopPropagation();
            const range = document.createRange();
            range.selectNodeContents(event.currentTarget);
            handleOpenExistingHighlight(match.highlight, chapter, page, range);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation();
              const range = document.createRange();
              range.selectNodeContents(event.currentTarget);
              handleOpenExistingHighlight(match.highlight, chapter, page, range);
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

  const renderSpreadPage = (page: ChapterPage, slot: number) => {
    const pageHighlights = highlights.filter((hl) => hl.anchor.pageNumber === page.pageNumber);
    const chapter = currentSpread?.chapter;
    return (
      <article
        key={`${page.pageNumber}-${slot}`}
        data-page-number={page.pageNumber}
        className="flex flex-col justify-between gap-gutter-lg w-full max-w-[66ch] mx-auto"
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
              const meta = resolveHighlightPaletteEntry(paletteEntries, fullMatch.highlight.color);
              return (
                <p
                  key={`${page.pageNumber}-${pIndex}`}
                  data-paragraph-index={pIndex}
                  data-highlight-id={fullMatch.highlight.id}
                  data-highlight-color={fullMatch.highlight.color}
                  title={meta.isFallback ? meta.label : undefined}
                  onClick={(event) => {
                    const range = document.createRange();
                    range.selectNodeContents(event.currentTarget);
                    handleOpenExistingHighlight(fullMatch.highlight, chapter, page, range);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      const range = document.createRange();
                      range.selectNodeContents(event.currentTarget);
                      handleOpenExistingHighlight(fullMatch.highlight, chapter, page, range);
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
      </article>
    );
  };

  const readAloudFabVisible =
    !loading && isFoliateBook && (!formatting.zenMode || readAloudState.status !== "idle");
  const narrationEffective = resolveEffectiveNarrationSettings({
    override: narrationOverrides,
    global: ttsDefaults,
    providers: narrationProviders,
  });
  const narrationReadiness = resolveNarrationReadiness(
    narrationProviders,
    narrationEffective,
    narrationActiveSlot,
    narrationModelDownloads,
  );

  const handleUpdateNarrationOverrides = useCallback(
    (patch: UpdateNarrationSettingsInput) => {
      const seq = ++narrationStateSeqRef.current;
      void repository
        .updateNarrationSettings(bookId, patch)
        .then((record) => {
          if (narrationStateSeqRef.current === seq) {
            setNarrationOverrides(record);
          }
        })
        .catch(() => {});
    },
    [repository, bookId],
  );

  const handleResetNarrationOverrides = useCallback(() => {
    const seq = ++narrationStateSeqRef.current;
    void repository
      .resetNarrationSettings(bookId)
      .then(() => {
        if (narrationStateSeqRef.current === seq) {
          setNarrationOverrides(null);
        }
      })
      .catch(() => {});
  }, [repository, bookId]);

  const handleOpenReadAloudSettings = useCallback(() => {
    void window.tranquility?.openSettings?.({ section: "read-aloud" }).catch(() => {});
  }, []);

  const handleSelectSleepTimer = useCallback((mode: ReadAloudSleepTimerMode) => {
    const bridge = window.tranquility;
    if (typeof bridge?.setReadAloudSleepTimer !== "function") {
      return;
    }
    void bridge
      .setReadAloudSleepTimer({ mode })
      .then((snapshot) => {
        if (snapshot) {
          setReadAloudTimer(snapshot);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!readAloudFabVisible && narrationPopoverOpen) {
      setNarrationPopoverOpen(false);
    }
  }, [readAloudFabVisible, narrationPopoverOpen]);

  const handleReadAloudStop = () => {
    const controller = readAloudControllerRef.current;
    if (!controller) {
      return;
    }
    const snapshot = controller.getSnapshot();
    const expectedSessionId = controller.getActiveSessionId();
    const bridge = window.tranquility;
    if (snapshot.status === "loading") {
      // Always reset/cancel the requesting controller's own loading attempt; main applies ownership
      // guards before canceling any attributed pending preparation.
      void controller.stop();
      if (typeof bridge?.stopReadAloud === "function") {
        void bridge.stopReadAloud({}).catch(() => {});
      }
      return;
    }
    if (snapshot.status === "error") {
      const errorSessionId = controller.getErrorSessionId();
      void controller.stop();
      if (errorSessionId && typeof bridge?.stopReadAloud === "function") {
        void bridge.stopReadAloud({ expectedSessionId: errorSessionId }).catch(() => {});
      }
      return;
    }
    void controller.stop();
    if (expectedSessionId && typeof bridge?.stopReadAloud === "function") {
      void bridge.stopReadAloud({ expectedSessionId }).catch(() => {});
    }
  };

  const headerVisible = headerHovered || headerFocused || activePopover !== null;
  const footerVisible = footerHovered;
  const floatingNavButtons = [
    {
      edge: "prev" as const,
      zoneTestId: "reader-prev-zone",
      label: "Previous page",
      icon: ChevronLeft,
      enabled: canGoPrev,
      delta: -1,
      zoneClass: "left-0 justify-start pl-3 sm:pl-4",
    },
    {
      edge: "next" as const,
      zoneTestId: "reader-next-zone",
      label: "Next page",
      icon: ChevronRight,
      enabled: canGoNext,
      delta: 1,
      zoneClass: "right-0 justify-end pr-3 sm:pr-4",
    },
  ];

  return (
    <section
      ref={setSectionNode}
      aria-label="Reading Room"
      data-reader-surface={readerSurface}
      data-theme={readerThemeOverride}
      data-zen-mode={formatting.zenMode ? "true" : undefined}
      onMouseMove={(event) => {
        const inHeaderZone = event.clientY <= 56 && event.clientX >= window.innerWidth - 256;
        setHeaderHovered((prev) => (prev === inHeaderZone ? prev : inHeaderZone));
      }}
      className="relative h-screen w-screen overflow-hidden flex flex-col bg-background text-on-surface transition-colors duration-theme-crossfade"
    >
      <WindowTitlebar title={book?.title ?? "Reading Room"} />
      <output aria-live="polite" data-testid="read-aloud-announcement" className="sr-only">
        {sleepTimerAnnouncement}
      </output>
      {!formatting.zenMode ? (
        <div
          data-testid="reader-header-zone"
          onMouseEnter={() => setHeaderHovered(true)}
          onMouseLeave={() => setHeaderHovered(false)}
          onFocus={() => setHeaderFocused(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setHeaderFocused(false);
            }
          }}
          className="absolute top-0 right-0 w-64 h-14 z-30 [-webkit-app-region:no-drag]"
        >
          <header
            id="reader-header"
            data-visible={headerVisible ? "true" : "false"}
            className={cn(
              "w-full h-full px-gutter-lg flex items-center justify-end bg-transparent transition-opacity duration-state-change",
              headerVisible ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none",
            )}
          >
            <div
              data-testid="reader-header-actions"
              className="flex items-center gap-gutter-xs [-webkit-app-region:no-drag]"
            >
              <div className="relative">
                <span ref={tocAnchorRef} className="inline-flex">
                  <Button
                    variant="icon"
                    size="icon"
                    aria-label="TOC"
                    aria-haspopup="dialog"
                    aria-expanded={activePopover === "toc"}
                    onClick={() => togglePopover("toc")}
                  >
                    <Icon icon={List} size="sm" />
                  </Button>
                </span>
                {book ? (
                  <TocPopover
                    open={activePopover === "toc"}
                    onOpenChange={(open) =>
                      setActivePopover((prev) => (open ? "toc" : prev === "toc" ? null : prev))
                    }
                    anchorRef={tocAnchorRef}
                    chapters={foliateChapters ?? book.chapters}
                    activeChapterId={
                      foliateLocation?.chapterId ??
                      currentSpread?.chapter.id ??
                      book.currentChapterId
                    }
                    progressPercent={book.progressPercent}
                    onSelectChapter={handleSelectChapter}
                    livePageNumbers={isFoliateBook ? (foliatePageCounter?.targetPages ?? {}) : null}
                    pageNumbersMeasuring={pageCounterIsMeasuring}
                  />
                ) : null}
              </div>
              <div className="relative">
                <span ref={formattingAnchorRef} className="inline-flex">
                  <Button
                    variant="icon"
                    size="icon"
                    aria-label="Formatting (Aa)"
                    aria-haspopup="dialog"
                    aria-expanded={activePopover === "formatting"}
                    onClick={() => togglePopover("formatting")}
                  >
                    <span className="font-label text-label-md">Aa</span>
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
                  customReaderThemeName={resolvedReaderTheme.activeCustomTheme?.name ?? null}
                  onClearCustomReaderTheme={handleClearCustomReaderTheme}
                />
              </div>
              {isFoliateBook ? (
                <div className="relative">
                  <span ref={searchAnchorRef} className="inline-flex">
                    <Button
                      id="search-toggle-btn"
                      variant="icon"
                      size="icon"
                      aria-label="Search in book"
                      title="Search in book (⌘F)"
                      aria-haspopup="dialog"
                      aria-expanded={activePopover === "search"}
                      aria-controls="search-popover"
                      aria-keyshortcuts="Meta+F"
                      onClick={() => togglePopover("search")}
                      className={cn(
                        "hover:bg-surface-container-low",
                        activePopover === "search" && "bg-surface-container text-on-surface",
                      )}
                    >
                      <Icon icon={SearchIcon} size="sm" />
                    </Button>
                  </span>
                </div>
              ) : null}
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
                    chapters={foliateChapters ?? book.chapters}
                    highlights={highlights}
                    notes={notes}
                    bookmarks={bookmarks}
                    palette={paletteEntries}
                    livePageNumbersByCfi={liveAnnotationPageNumbers}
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
            </div>
          </header>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => handleUpdateFormatting({ zenMode: false })}
          className="fixed top-4 right-6 z-30 inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded-full bg-surface-container-low/80 text-on-surface-variant border border-outline-variant/70 backdrop-blur-md opacity-40 hover:opacity-100 font-label text-label-md transition-opacity duration-state-change cursor-pointer [-webkit-app-region:no-drag] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <Icon icon={Eye} size="xs" />
          <span>Show UI</span>
        </button>
      )}

      <ReaderSearchPopover
        open={searchOpen}
        onOpenChange={(open) =>
          setActivePopover((prev) => (open ? "search" : prev === "search" ? null : prev))
        }
        anchorRef={searchAnchorRef}
        query={searchQuery}
        onQueryChange={setSearchQuery}
        onComposingChange={handleSearchComposingChange}
        focusRequest={searchFocusRequest}
        searchState={searchState}
        activeMatchId={searchActiveMatchId}
        pageNumbersByCfi={isFoliateBook ? liveAnnotationPageNumbers : undefined}
        jumpErrorMessage={searchJumpError}
        onSelectMatch={handleSelectSearchMatch}
        onStepMatch={handleStepSearchMatch}
        onClearSearch={handleClearSearch}
      />

      {loading ? (
        <div className="flex-1 flex items-center justify-center">
          <Text variant="ui-md" tone="muted">
            Opening book...
          </Text>
        </div>
      ) : !book ? (
        <div className="flex-1 flex items-center justify-center">
          <Text variant="ui-md" tone="muted">
            Book not found.
          </Text>
        </div>
      ) : epubPending ? (
        /* biome-ignore lint/a11y/useSemanticElements: Stitch pending waiting state is a status region containing a block Card */
        <section
          role="status"
          aria-live="polite"
          aria-busy="true"
          aria-label="Book downloading"
          className="flex-1 min-w-0 px-12 py-gutter-xl flex items-center justify-center"
        >
          <Card className="max-w-md w-full p-gutter-lg flex flex-col items-center text-center gap-3">
            <div className="w-11 h-11 rounded-full bg-surface-container border border-outline-variant/70 flex items-center justify-center text-primary">
              <Icon icon={LoaderCircle} size={22} className="animate-spin" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1 items-center">
              <span className="font-label text-label-sm uppercase tracking-wider font-semibold text-primary">
                Downloading…
              </span>
              <h2 className="m-0 font-headline text-title-md font-semibold text-on-surface">
                {book.title}
              </h2>
              <p className="m-0 font-ui text-ui-md leading-relaxed text-on-surface-variant">
                This book hasn’t finished downloading to this Mac yet. Tranquility will open it when
                it’s ready.
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button
                variant="secondary"
                size="sm"
                disabled={retryingBook}
                aria-busy={retryingBook || undefined}
                onClick={() => void handleTryAgainPending()}
              >
                {retryingBook ? "Trying…" : "Try Again"}
              </Button>
            </div>
          </Card>
        </section>
      ) : (
        <div
          ref={setCanvasNode}
          data-testid="reader-canvas"
          data-reader-margins={formatting.margins}
          style={{
            filter: `brightness(${formatting.brightness / 100})`,
            paddingInline: book.epubSha256 ? 0 : MARGIN_INLINE_MAP[formatting.margins],
          }}
          className="flex-1 min-h-0 overflow-hidden flex flex-col pt-14 pb-14"
        >
          {book.epubSha256 ? (
            <FoliateReaderCanvas
              ref={foliateRef}
              epubSha256={book.epubSha256}
              bookTitle={book.title}
              initialCfi={initialFoliateCfi}
              formatting={formatting}
              resolvedTheme={resolvedFoliateTheme}
              readerColors={resolvedReaderTheme.colors}
              viewportWidth={canvasSize.width}
              highlights={highlights}
              bookmarks={bookmarks}
              palette={paletteEntries}
              onTocLoaded={(chapters, hrefMap) => {
                setFoliateChapters(chapters);
                setFoliateHrefMap(hrefMap);
              }}
              onRelocate={handleFoliateRelocate}
              onTextSelected={handleFoliateTextSelected}
              onSelectHighlight={handleFoliateSelectHighlight}
              onOutsideInteraction={() => {
                setSelectionState(null);
                setActivePopover((prev) => (prev === "search" ? null : prev));
              }}
              onManualNavigation={() => {
                readAloudControllerRef.current?.notifyManualNavigation();
              }}
              pageMeasurer={pageMeasurer}
              onPageCounterChange={setFoliatePageCounter}
            />
          ) : (
            <div
              data-testid="reader-spread-grid"
              onMouseUp={handleSpreadMouseUp}
              style={{ columnGap: pxToRel(formatting.columnGapPx, "em") }}
              className="my-auto grid grid-cols-1 [@media(min-width:960px)_and_(min-height:580px)]:grid-cols-2 gap-y-gutter-xl w-full"
            >
              {leftPage ? renderSpreadPage(leftPage, 0) : null}
              {rightPage ? (
                renderSpreadPage(rightPage, 1)
              ) : (
                <div
                  aria-hidden="true"
                  className="hidden [@media(min-width:960px)_and_(min-height:580px)]:block"
                />
              )}
            </div>
          )}
        </div>
      )}

      {!loading && book && !epubPending
        ? floatingNavButtons.map(({ edge, zoneTestId, label, icon, enabled, delta, zoneClass }) => {
            const isVisible = enabled && (hoveredEdge === edge || focusedEdge === edge);
            return (
              <div
                key={edge}
                data-testid={zoneTestId}
                onMouseEnter={() => setHoveredEdge(edge)}
                onMouseLeave={() => setHoveredEdge((prev) => (prev === edge ? null : prev))}
                className={cn("absolute inset-y-14 w-16 sm:w-20 z-20 flex items-center", zoneClass)}
              >
                <button
                  type="button"
                  aria-label={label}
                  data-visible={isVisible ? "true" : "false"}
                  disabled={!enabled}
                  onClick={() => navigateStep(delta as -1 | 1)}
                  onFocus={() => setFocusedEdge(edge)}
                  onBlur={() => setFocusedEdge((prev) => (prev === edge ? null : prev))}
                  className={cn(
                    "w-10 h-14 flex items-center justify-center rounded-full bg-transparent text-ink-muted hover:text-on-surface hover:bg-surface-hover/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-opacity duration-state-change cursor-pointer disabled:opacity-0 disabled:pointer-events-none",
                    isVisible ? "opacity-85 hover:opacity-100" : "opacity-0",
                  )}
                >
                  <Icon icon={icon} size="xl" strokeWidth={1.5} />
                </button>
              </div>
            );
          })
        : null}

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
          anchorRange={selectionState.range ?? null}
          boundaryElement={canvasNode}
          palette={orderedPaletteEntries}
          highlight={activeSelectionHighlight}
          note={activeSelectionNote}
          onSelectColor={handleSelectHighlightColor}
          onSaveNote={handleSaveNote}
          onRemoveHighlight={handleRemoveHighlight}
          onLookupDefinition={(term) => repository.lookupDefinition(term)}
          onReadAloudFromHere={
            isFoliateBook
              ? () => {
                  const target = selectionState;
                  setSelectionState(null);
                  void readAloudControllerRef.current?.playFromPassage(
                    target.cfi,
                    target.quote,
                    target.range,
                  );
                }
              : undefined
          }
        />
      ) : null}

      {readAloudFabVisible ? (
        <ReadAloudFab
          status={readAloudState.status}
          autoFollow={readAloudState.autoFollow}
          speed={narrationEffective.speed}
          errorMessage={readAloudState.errorMessage}
          isUnsupportedLanguage={readAloudState.isUnsupportedLanguage}
          onPlay={() => void readAloudControllerRef.current?.play()}
          onPause={() => void readAloudControllerRef.current?.pause()}
          onStop={handleReadAloudStop}
          onPrev={() => void readAloudControllerRef.current?.prevSentence()}
          onNext={() => void readAloudControllerRef.current?.nextSentence()}
          onPrevParagraph={() => void readAloudControllerRef.current?.prevParagraph()}
          onNextParagraph={() => void readAloudControllerRef.current?.nextParagraph()}
          onSpeedChange={(nextSpeed) => handleUpdateNarrationOverrides({ speed: nextSpeed })}
          onReturnToAudio={() => void readAloudControllerRef.current?.returnToAudio()}
          onOpenSettings={() => void window.tranquility?.openSettings?.().catch(() => {})}
          onDismissError={() => readAloudControllerRef.current?.dismissError()}
          hasSpokenPlace={readAloudState.hasSpokenPlace}
          sleepTimer={readAloudTimer}
          narrationSettingsOpen={narrationPopoverOpen}
          onOpenNarrationSettings={() => setNarrationPopoverOpen((prev) => !prev)}
          onOpenSleepTimer={() => setNarrationPopoverOpen(true)}
          narrationTriggerRef={narrationTriggerRef}
        >
          <NarrationPopover
            open={narrationPopoverOpen}
            onOpenChange={setNarrationPopoverOpen}
            anchorRef={narrationTriggerRef}
            overrides={narrationOverrides}
            effective={narrationEffective}
            globalTts={ttsDefaults}
            providers={narrationProviders}
            customVoiceIds={narrationCustomVoiceIds}
            readiness={narrationReadiness}
            hasSpokenPlace={readAloudState.hasSpokenPlace}
            spokenPlaceNotice={readAloudState.spokenPlaceNotice}
            sleepTimer={readAloudTimer}
            onSelectSleepTimer={handleSelectSleepTimer}
            onUpdateOverrides={handleUpdateNarrationOverrides}
            onResetOverrides={handleResetNarrationOverrides}
            onOpenReadAloudSettings={handleOpenReadAloudSettings}
          />
        </ReadAloudFab>
      ) : null}

      {!formatting.zenMode && !epubPending ? (
        <div
          data-testid="reader-footer-zone"
          onMouseEnter={() => setFooterHovered(true)}
          onMouseLeave={() => setFooterHovered(false)}
          className="absolute bottom-0 inset-x-0 h-14 z-20"
        >
          <footer
            id="reader-footer"
            data-visible={footerVisible ? "true" : "false"}
            className={cn(
              "w-full h-full px-gutter-lg flex items-center justify-center bg-transparent transition-opacity duration-state-change",
              footerVisible ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none",
            )}
          >
            <div className="flex items-center justify-center gap-gutter-md w-full max-w-3xl">
              {formatting.showPageNumbers && isFoliateBook ? (
                <Text
                  as="output"
                  aria-live="polite"
                  aria-atomic="true"
                  aria-busy={pageCounterIsMeasuring}
                  data-testid="reader-page-counter"
                  data-measuring={pageCounterIsMeasuring ? "true" : "false"}
                  variant="mono-md"
                  tabularNums
                  className={cn(
                    "transition-opacity duration-state-change",
                    pageCounterIsMeasuring ? "opacity-60" : "opacity-100",
                  )}
                >
                  {foliatePageLabel}
                </Text>
              ) : formatting.showPageNumbers && spreadPageLabel ? (
                leftPage && rightPage ? (
                  <>
                    <div
                      aria-hidden="true"
                      className="flex-1 grid grid-cols-2 gap-gutter-xl items-center"
                    >
                      <div className="text-center">
                        <Text as="span" variant="mono-sm" tone="muted" tabularNums>
                          {leftPage.pageNumber}
                        </Text>
                      </div>
                      <div className="text-center">
                        <Text as="span" variant="mono-sm" tone="muted" tabularNums>
                          {rightPage.pageNumber}
                        </Text>
                      </div>
                    </div>
                    <span className="sr-only">
                      {`${leftPage.pageNumber} / ${rightPage.pageNumber}`}
                    </span>
                  </>
                ) : leftPage ? (
                  <div className="flex-1 flex items-center justify-center">
                    <Text as="span" variant="mono-sm" tone="muted" tabularNums>
                      {leftPage.pageNumber}
                    </Text>
                  </div>
                ) : null
              ) : null}
            </div>
          </footer>
        </div>
      ) : null}
    </section>
  );
}
