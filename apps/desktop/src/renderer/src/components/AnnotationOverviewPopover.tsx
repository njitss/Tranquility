import {
  Badge,
  Bookmark as BookmarkIcon,
  Button,
  Check,
  Copy,
  Highlighter,
  Icon,
  Input,
  List,
  Popover,
  Search,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  cn,
} from "@tranquility/design-system";
import {
  type Bookmark,
  type Chapter,
  type Highlight,
  type HighlightColor,
  type HighlightPaletteEntry,
  type Note,
  createDefaultHighlightPaletteEntries,
  pickContrastingTextColor,
  resolveHighlightPaletteEntry,
} from "@tranquility/shared";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { copyTextToClipboard } from "./TextSelectionPopover.js";

const DEFAULT_HIGHLIGHT_PALETTE_ENTRIES = createDefaultHighlightPaletteEntries();

function isActivePaletteEntry(entry: HighlightPaletteEntry): boolean {
  return (entry as { deletedAt?: string | null }).deletedAt == null;
}

function sortPaletteEntriesInOrder(
  palette: readonly HighlightPaletteEntry[] | undefined,
): HighlightPaletteEntry[] {
  const source = palette ?? DEFAULT_HIGHLIGHT_PALETTE_ENTRIES;
  return source
    .filter(isActivePaletteEntry)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export type AnnotationFilterTab = "all" | "highlights" | "bookmarks";

export interface AnnotationOverviewPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  bookTitle: string;
  chapters: readonly Chapter[];
  highlights: readonly Highlight[];
  notes: readonly Note[];
  bookmarks: readonly Bookmark[];
  palette?: readonly HighlightPaletteEntry[];
  livePageNumbersByCfi?: Readonly<Record<string, number>>;
  onSelectLocation: (location: { chapterId: string; pageNumber: number; cfi?: string }) => void;
}

interface OverviewHighlightItem {
  kind: "highlight";
  id: string;
  chapterId: string;
  chapterTitle: string;
  pageNumber: number | null;
  createdAt: string;
  highlight: Highlight;
  note: Note | null;
}

interface OverviewBookmarkItem {
  kind: "bookmark";
  id: string;
  chapterId: string;
  chapterTitle: string;
  pageNumber: number | null;
  createdAt: string;
  bookmark: Bookmark;
}

type OverviewItem = OverviewHighlightItem | OverviewBookmarkItem;

interface ChapterGroup {
  chapterId: string;
  chapterTitle: string;
  order: number;
  items: OverviewItem[];
}

function formatAnnotationTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(date);
}

function resolveDisplayPageNumber(
  livePageNumbersByCfi: Readonly<Record<string, number>> | undefined,
  cfi: string,
  storedPageNumber: number,
): number | null {
  if (livePageNumbersByCfi === undefined) {
    return storedPageNumber;
  }
  if (!Object.hasOwn(livePageNumbersByCfi, cfi)) {
    return null;
  }
  const livePageNumber = livePageNumbersByCfi[cfi];
  return typeof livePageNumber === "number" &&
    Number.isFinite(livePageNumber) &&
    livePageNumber >= 1
    ? Math.floor(livePageNumber)
    : null;
}

function formatDisplayPageLabel(pageNumber: number | null): string {
  return pageNumber === null ? "…" : String(pageNumber);
}

function AnnotationPageStamp({
  pageNumber,
  createdAt,
}: {
  pageNumber: number | null;
  createdAt: string;
}) {
  const timestamp = formatAnnotationTimestamp(createdAt);
  const stampClassName =
    "font-mono text-mono-sm tabular-nums text-on-surface-variant whitespace-nowrap tracking-tight";
  if (pageNumber !== null) {
    return (
      <span className={stampClassName}>
        p. {pageNumber} · {timestamp}
      </span>
    );
  }
  return (
    <span className={stampClassName}>
      <span className="sr-only">Page unavailable</span>
      <span aria-hidden="true">p. …</span>
      <span> · {timestamp}</span>
    </span>
  );
}

/**
 * Floating glass overview popover listing book Highlights, Notes, and Bookmarks grouped by chapter.
 */
export function AnnotationOverviewPopover({
  open,
  onOpenChange,
  anchorRef,
  bookTitle,
  chapters,
  highlights,
  notes,
  bookmarks,
  palette,
  livePageNumbersByCfi,
  onSelectLocation,
}: AnnotationOverviewPopoverProps) {
  const activePalette = useMemo(() => sortPaletteEntriesInOrder(palette), [palette]);
  const activePaletteIds = useMemo(
    () => new Set(activePalette.map((entry) => entry.id)),
    [activePalette],
  );
  const [activeTab, setActiveTab] = useState<AnnotationFilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedColor, setSelectedColor] = useState<HighlightColor | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCopyFeedback(null);
    }
  }, [open]);

  const activeSelectedColor =
    selectedColor && activePaletteIds.has(selectedColor) ? selectedColor : null;

  useEffect(() => {
    if (selectedColor && !activePaletteIds.has(selectedColor)) {
      setSelectedColor(null);
    }
  }, [activePaletteIds, selectedColor]);

  const chapterById = useMemo(
    () => new Map(chapters.map((chapter) => [chapter.id, chapter])),
    [chapters],
  );

  const noteByHighlightId = useMemo(() => {
    const map = new Map<string, Note>();
    for (const note of notes) {
      if (!map.has(note.highlightId)) {
        map.set(note.highlightId, note);
      }
    }
    return map;
  }, [notes]);

  const allItems = useMemo<OverviewItem[]>(() => {
    const items: OverviewItem[] = [];
    for (const highlight of highlights) {
      const chapter = chapterById.get(highlight.anchor.chapterId);
      items.push({
        kind: "highlight",
        id: highlight.id,
        chapterId: highlight.anchor.chapterId,
        chapterTitle: chapter?.title ?? highlight.anchor.chapterId,
        pageNumber: resolveDisplayPageNumber(
          livePageNumbersByCfi,
          highlight.anchor.cfi,
          highlight.anchor.pageNumber,
        ),
        createdAt: highlight.createdAt,
        highlight,
        note: noteByHighlightId.get(highlight.id) ?? null,
      });
    }
    for (const bookmark of bookmarks) {
      const chapter = chapterById.get(bookmark.anchor.chapterId);
      items.push({
        kind: "bookmark",
        id: bookmark.id,
        chapterId: bookmark.anchor.chapterId,
        chapterTitle: chapter?.title ?? bookmark.anchor.chapterId,
        pageNumber: resolveDisplayPageNumber(
          livePageNumbersByCfi,
          bookmark.anchor.cfi,
          bookmark.anchor.pageNumber,
        ),
        createdAt: bookmark.createdAt,
        bookmark,
      });
    }
    return items;
  }, [bookmarks, chapterById, highlights, livePageNumbersByCfi, noteByHighlightId]);

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return allItems.filter((item) => {
      if (activeTab === "highlights" && item.kind !== "highlight") {
        return false;
      }
      if (activeTab === "bookmarks" && item.kind !== "bookmark") {
        return false;
      }
      if (activeTab !== "bookmarks" && activeSelectedColor) {
        if (item.kind !== "highlight" || item.highlight.color !== activeSelectedColor) {
          return false;
        }
      }
      if (!query) {
        return true;
      }
      const pageMatch =
        item.pageNumber !== null &&
        (String(item.pageNumber).includes(query) || `p. ${item.pageNumber}`.includes(query));
      const chapterMatch = item.chapterTitle.toLowerCase().includes(query);
      if (item.kind === "highlight") {
        const quoteMatch = (item.highlight.anchor.quote ?? "").toLowerCase().includes(query);
        const noteMatch = (item.note?.body ?? "").toLowerCase().includes(query);
        return pageMatch || chapterMatch || quoteMatch || noteMatch;
      }
      const labelMatch = (item.bookmark.label ?? "").toLowerCase().includes(query);
      return pageMatch || chapterMatch || labelMatch;
    });
  }, [activeSelectedColor, activeTab, allItems, searchQuery]);

  const groupedByChapter = useMemo<ChapterGroup[]>(() => {
    const groups = new Map<string, ChapterGroup>();
    for (const item of filteredItems) {
      const chapter = chapterById.get(item.chapterId);
      const existing = groups.get(item.chapterId);
      if (existing) {
        existing.items.push(item);
      } else {
        groups.set(item.chapterId, {
          chapterId: item.chapterId,
          chapterTitle: item.chapterTitle,
          order: chapter?.order ?? Number.MAX_SAFE_INTEGER,
          items: [item],
        });
      }
    }
    const ordered = Array.from(groups.values()).sort((a, b) => a.order - b.order);
    for (const group of ordered) {
      group.items.sort((a, b) => {
        if (a.pageNumber === null || b.pageNumber === null) {
          if (a.pageNumber === b.pageNumber) {
            return a.createdAt.localeCompare(b.createdAt);
          }
          return a.pageNumber === null ? 1 : -1;
        }
        return a.pageNumber - b.pageNumber || a.createdAt.localeCompare(b.createdAt);
      });
    }
    return ordered;
  }, [chapterById, filteredItems]);

  const summaryLabel = `${highlights.length} ${highlights.length === 1 ? "highlight" : "highlights"} · ${bookmarks.length} ${bookmarks.length === 1 ? "bookmark" : "bookmarks"}`;

  const handleCopyAll = async () => {
    if (filteredItems.length === 0) {
      return;
    }
    const sections = groupedByChapter.map((group) => {
      const entries = group.items.map((item) => {
        const pageLabel = formatDisplayPageLabel(item.pageNumber);
        if (item.kind === "highlight") {
          const lines = [`- [p. ${pageLabel}] "${item.highlight.anchor.quote ?? ""}"`];
          if (item.note) {
            lines.push(`  Note: ${item.note.body}`);
          }
          return lines.join("\n");
        }
        const label = item.bookmark.label ?? `${item.chapterTitle} · p. ${pageLabel}`;
        return `- [Bookmark · p. ${pageLabel}] ${label}`;
      });
      return `## ${group.chapterTitle}\n${entries.join("\n")}`;
    });
    const text = `${bookTitle}\n\n${sections.join("\n\n")}`;
    const copied = await copyTextToClipboard(text);
    setCopyFeedback(copied ? "All annotations copied." : "Clipboard unavailable.");
  };

  const renderAnnotationList = () => {
    if (groupedByChapter.length === 0) {
      return (
        <Text variant="ui-md" tone="muted" className="py-gutter-md text-center">
          No matching annotations
        </Text>
      );
    }
    return (
      <div className="flex flex-col gap-gutter-md">
        {groupedByChapter.map((group) => (
          <section key={group.chapterId} className="flex flex-col gap-gutter-xs">
            <Text as="h3" variant="label-sm" tone="muted" className="truncate">
              {group.chapterTitle}
            </Text>
            <ul className="m-0 p-0 list-none flex flex-col gap-gutter-xs">
              {group.items.map((item) => {
                if (item.kind === "highlight") {
                  const meta = resolveHighlightPaletteEntry(activePalette, item.highlight.color);
                  const pageStamp =
                    item.pageNumber === null ? "Page unavailable" : `p. ${item.pageNumber}`;
                  const accessibleRowLabel = [
                    meta.label,
                    "Highlight",
                    item.highlight.anchor.quote ?? "",
                    item.note?.body ?? "",
                    `${pageStamp} · ${formatAnnotationTimestamp(item.createdAt)}`,
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <li key={item.id}>
                      <Button
                        size="unstyled"
                        variant="utility"
                        type="button"
                        aria-label={accessibleRowLabel}
                        title={meta.label}
                        onClick={() => {
                          onSelectLocation({
                            chapterId: item.chapterId,
                            pageNumber: item.pageNumber ?? item.highlight.anchor.pageNumber,
                            cfi: item.highlight.anchor.cfi,
                          });
                          onOpenChange(false);
                        }}
                        className={cn(
                          "w-full text-left rounded-default border border-outline-variant bg-surface-container-low p-gutter-sm",
                          "flex flex-col gap-gutter-xs cursor-pointer transition-colors duration-state-change hover:bg-surface-container",
                          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                        )}
                      >
                        <div className="flex items-center justify-between gap-gutter-sm">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              aria-hidden="true"
                              title={meta.label}
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: meta.swatchColor }}
                            />
                            <Badge variant="status">Highlight</Badge>
                          </span>
                          <AnnotationPageStamp
                            pageNumber={item.pageNumber}
                            createdAt={item.createdAt}
                          />
                        </div>
                        {item.highlight.anchor.quote ? (
                          <Text
                            variant="ui-md"
                            className="line-clamp-3 border-l-2 pl-2"
                            style={{ borderColor: meta.swatchColor }}
                          >
                            {item.highlight.anchor.quote}
                          </Text>
                        ) : null}
                        {item.note ? (
                          <Text
                            variant="ui-md"
                            tone="muted"
                            className="line-clamp-2 bg-surface-container px-2 py-1 rounded-sm"
                          >
                            {item.note.body}
                          </Text>
                        ) : null}
                      </Button>
                    </li>
                  );
                }
                return (
                  <li key={item.id}>
                    <Button
                      size="unstyled"
                      variant="utility"
                      type="button"
                      onClick={() => {
                        onSelectLocation({
                          chapterId: item.chapterId,
                          pageNumber: item.pageNumber ?? item.bookmark.anchor.pageNumber,
                          cfi: item.bookmark.anchor.cfi,
                        });
                        onOpenChange(false);
                      }}
                      className={cn(
                        "w-full text-left rounded-default border border-outline-variant bg-surface-container-low p-gutter-sm",
                        "flex flex-col gap-gutter-xs cursor-pointer transition-colors duration-state-change hover:bg-surface-container",
                        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                      )}
                    >
                      <div className="flex items-center justify-between gap-gutter-sm">
                        <Badge variant="status">
                          <Icon icon={BookmarkIcon} size="xs" />
                          <span>Bookmark</span>
                        </Badge>
                        <AnnotationPageStamp
                          pageNumber={item.pageNumber}
                          createdAt={item.createdAt}
                        />
                      </div>
                      <Text variant="ui-md">
                        {item.bookmark.label ??
                          `${item.chapterTitle} · p. ${formatDisplayPageLabel(item.pageNumber)}`}
                      </Text>
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    );
  };

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      aria-label="Annotations"
      className="absolute right-0 top-full mt-2 z-30 w-96 max-w-(--tq-layout-popover-max-width-viewport) max-h-(--tq-layout-popover-max-height-md) overflow-y-auto flex flex-col gap-gutter-sm"
    >
      <div className="flex items-center justify-between gap-gutter-sm pb-gutter-xs border-b border-outline-variant">
        <div>
          <Text as="h2" variant="title-md">
            Annotations
          </Text>
          <Text as="p" variant="label-md" tone="muted">
            {summaryLabel}
          </Text>
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={filteredItems.length === 0}
          onClick={() => void handleCopyAll()}
        >
          <Icon icon={Copy} size="xs" />
          <span>Copy All</span>
        </Button>
      </div>

      {copyFeedback ? (
        <Text as="output" aria-live="polite" variant="label-md" tone="primary">
          {copyFeedback}
        </Text>
      ) : null}

      <div className="relative">
        <Icon
          icon={Search}
          size="xs"
          className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none"
        />
        <Input
          type="search"
          aria-label="Search highlights and notes"
          placeholder="Search highlights and notes"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          className="pl-8 py-1.5"
        />
      </div>

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as AnnotationFilterTab)}>
        <TabList aria-label="Filter annotations" className="w-full grid grid-cols-3">
          <Tab value="all" aria-label="All" title="All">
            <Icon icon={List} size="sm" />
          </Tab>
          <Tab value="highlights" aria-label="Highlights & Notes" title="Highlights & Notes">
            <Icon icon={Highlighter} size="sm" />
          </Tab>
          <Tab value="bookmarks" aria-label="Bookmarks" title="Bookmarks">
            <Icon icon={BookmarkIcon} size="sm" />
          </Tab>
        </TabList>

        <fieldset
          aria-label="Filter by highlight color"
          className="m-0 p-0 border-0 min-w-0 max-w-full flex flex-wrap items-center justify-center gap-gutter-sm"
        >
          {activePalette.map((entry) => {
            const meta = resolveHighlightPaletteEntry(activePalette, entry.id);
            const isSelected = activeSelectedColor === entry.id;
            return (
              <Button
                size="unstyled"
                variant="utility"
                key={entry.id}
                type="button"
                aria-label={`${meta.label} color filter`}
                aria-pressed={isSelected}
                title={meta.label}
                onClick={() => setSelectedColor((prev) => (prev === entry.id ? null : entry.id))}
                style={{
                  backgroundColor: meta.swatchColor,
                  color: pickContrastingTextColor(meta.swatchColor),
                }}
                className={cn(
                  "h-5 w-5 rounded-full inline-flex items-center justify-center cursor-pointer",
                  "transition-transform duration-state-change ease-state-change hover:scale-110",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  isSelected ? "ring-2 ring-offset-2 ring-primary ring-offset-surface" : "",
                )}
              >
                {isSelected ? (
                  <Icon icon={Check} size="xs" strokeWidth={3} aria-hidden="true" />
                ) : null}
              </Button>
            );
          })}
        </fieldset>

        <TabPanel value="all">{renderAnnotationList()}</TabPanel>
        <TabPanel value="highlights">{renderAnnotationList()}</TabPanel>
        <TabPanel value="bookmarks">{renderAnnotationList()}</TabPanel>
      </Tabs>
    </Popover>
  );
}
