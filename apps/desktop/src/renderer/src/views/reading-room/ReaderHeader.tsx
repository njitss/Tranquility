import {
  Bookmark as BookmarkIcon,
  Button,
  Highlighter,
  Icon,
  List,
  Search as SearchIcon,
  cn,
} from "@tranquility/design-system";
import type {
  Book,
  Bookmark,
  Chapter,
  Highlight,
  HighlightPaletteEntry,
  Note,
  PartialReaderFormatting,
  ReaderFormatting,
} from "@tranquility/shared";
import type { RefObject } from "react";
import { AnnotationOverviewPopover } from "../../components/AnnotationOverviewPopover.js";
import { ReaderFormattingPopover } from "../../components/ReaderFormattingPopover.js";
import { TocPopover } from "./TocPopover.js";

export type ReadingRoomPopoverState = "toc" | "formatting" | "annotations" | "search" | null;

export interface ReaderHeaderProps {
  headerVisible: boolean;
  onHeaderHoveredChange: (hovered: boolean) => void;
  onHeaderFocusedChange: (focused: boolean) => void;
  activePopover: ReadingRoomPopoverState;
  onTogglePopover: (target: Exclude<ReadingRoomPopoverState, null>) => void;
  onTocOpenChange: (open: boolean) => void;
  onFormattingOpenChange: (open: boolean) => void;
  onAnnotationsOpenChange: (open: boolean) => void;
  tocAnchorRef: RefObject<HTMLSpanElement>;
  formattingAnchorRef: RefObject<HTMLSpanElement>;
  searchAnchorRef: RefObject<HTMLSpanElement>;
  annotationsAnchorRef: RefObject<HTMLSpanElement>;
  book: Book | null;
  chapters: readonly Chapter[];
  activeChapterId: string | null | undefined;
  progressPercent: number;
  onSelectChapter: (chapterId: string) => void;
  livePageNumbers: Readonly<Record<string, number>> | null;
  pageNumbersMeasuring: boolean;
  formatting: ReaderFormatting;
  onUpdateFormatting: (patch: PartialReaderFormatting) => void;
  onResetFormatting: () => void;
  customReaderThemeName: string | null | undefined;
  onClearCustomReaderTheme: () => void;
  isFoliateBook: boolean;
  highlights: readonly Highlight[];
  notes: readonly Note[];
  bookmarks: readonly Bookmark[];
  paletteEntries: readonly HighlightPaletteEntry[];
  liveAnnotationPageNumbers: Readonly<Record<string, number>> | undefined;
  onSelectAnnotationLocation: (selection: {
    chapterId: string;
    pageNumber: number;
    cfi?: string;
  }) => void;
  activeBookmark: Bookmark | null;
  onToggleBookmark: () => void;
}

export function ReaderHeader({
  headerVisible,
  onHeaderHoveredChange,
  onHeaderFocusedChange,
  activePopover,
  onTogglePopover,
  onTocOpenChange,
  onFormattingOpenChange,
  onAnnotationsOpenChange,
  tocAnchorRef,
  formattingAnchorRef,
  searchAnchorRef,
  annotationsAnchorRef,
  book,
  chapters,
  activeChapterId,
  progressPercent,
  onSelectChapter,
  livePageNumbers,
  pageNumbersMeasuring,
  formatting,
  onUpdateFormatting,
  onResetFormatting,
  customReaderThemeName,
  onClearCustomReaderTheme,
  isFoliateBook,
  highlights,
  notes,
  bookmarks,
  paletteEntries,
  liveAnnotationPageNumbers,
  onSelectAnnotationLocation,
  activeBookmark,
  onToggleBookmark,
}: ReaderHeaderProps) {
  return (
    <div
      data-testid="reader-header-zone"
      onMouseEnter={() => onHeaderHoveredChange(true)}
      onMouseLeave={() => onHeaderHoveredChange(false)}
      onFocus={() => onHeaderFocusedChange(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          onHeaderFocusedChange(false);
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
                onClick={() => onTogglePopover("toc")}
              >
                <Icon icon={List} size="sm" />
              </Button>
            </span>
            {book ? (
              <TocPopover
                open={activePopover === "toc"}
                onOpenChange={onTocOpenChange}
                anchorRef={tocAnchorRef}
                chapters={chapters}
                activeChapterId={activeChapterId ?? null}
                progressPercent={progressPercent}
                onSelectChapter={onSelectChapter}
                livePageNumbers={livePageNumbers}
                pageNumbersMeasuring={pageNumbersMeasuring}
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
                onClick={() => onTogglePopover("formatting")}
              >
                <span className="font-label text-label-md">Aa</span>
              </Button>
            </span>
            <ReaderFormattingPopover
              open={activePopover === "formatting"}
              onOpenChange={onFormattingOpenChange}
              anchorRef={formattingAnchorRef}
              formatting={formatting}
              onUpdateFormatting={onUpdateFormatting}
              onResetFormatting={onResetFormatting}
              customReaderThemeName={customReaderThemeName ?? null}
              onClearCustomReaderTheme={onClearCustomReaderTheme}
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
                  onClick={() => onTogglePopover("search")}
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
                onClick={() => onTogglePopover("annotations")}
              >
                <Icon icon={Highlighter} size="sm" />
              </Button>
            </span>
            {book ? (
              <AnnotationOverviewPopover
                open={activePopover === "annotations"}
                onOpenChange={onAnnotationsOpenChange}
                anchorRef={annotationsAnchorRef}
                bookTitle={book.title}
                chapters={chapters}
                highlights={highlights}
                notes={notes}
                bookmarks={bookmarks}
                palette={paletteEntries}
                livePageNumbersByCfi={liveAnnotationPageNumbers}
                onSelectLocation={onSelectAnnotationLocation}
              />
            ) : null}
          </div>
          <Button
            variant="icon"
            size="icon"
            aria-label="Bookmark"
            aria-pressed={Boolean(activeBookmark)}
            onClick={onToggleBookmark}
            className={cn(
              activeBookmark && "bg-primary text-on-primary border-primary hover:opacity-90",
            )}
          >
            <Icon icon={BookmarkIcon} size="sm" />
          </Button>
        </div>
      </header>
    </div>
  );
}
