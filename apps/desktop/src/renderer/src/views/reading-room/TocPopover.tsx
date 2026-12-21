import { Button, Popover, Text, cn } from "@tranquility/design-system";
import type { Chapter } from "@tranquility/shared";
import { type RefObject, useMemo } from "react";

export interface TocPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  chapters: readonly Chapter[];
  activeChapterId: string | null;
  progressPercent: number;
  onSelectChapter: (chapterId: string) => void;
  /**
   * Live whole-book start page map keyed by chapter id. When provided, foliate-backed TOC
   * entries show mapped pages and `…` for unavailable targets; when absent, stored chapter
   * numbering is preserved (non-foliate books).
   */
  livePageNumbers?: Readonly<Record<string, number>> | null;
  pageNumbersMeasuring?: boolean;
}

interface TocEntry {
  chapter: Chapter;
  level: 1 | 2;
}

function buildTocEntries(chapters: readonly Chapter[]): TocEntry[] {
  const ordered = [...chapters].sort((a, b) => a.order - b.order);
  const byId = new Map(ordered.map((chapter) => [chapter.id, chapter]));

  const resolveRootId = (chapter: Chapter): string | null => {
    let parentId = chapter.parentChapterId;
    const seen = new Set<string>([chapter.id]);
    while (parentId && !seen.has(parentId)) {
      const parent = byId.get(parentId);
      if (!parent) {
        return null;
      }
      if (!parent.parentChapterId || !byId.has(parent.parentChapterId)) {
        return parent.id;
      }
      seen.add(parentId);
      parentId = parent.parentChapterId;
    }
    return null;
  };

  const childrenByRoot = new Map<string, Chapter[]>();
  const roots: Chapter[] = [];

  for (const chapter of ordered) {
    const rootId = chapter.parentChapterId ? resolveRootId(chapter) : null;
    if (!rootId) {
      roots.push(chapter);
    } else {
      const existing = childrenByRoot.get(rootId) ?? [];
      existing.push(chapter);
      childrenByRoot.set(rootId, existing);
    }
  }

  const entries: TocEntry[] = [];
  for (const root of roots) {
    entries.push({ chapter: root, level: 1 });
    for (const child of childrenByRoot.get(root.id) ?? []) {
      entries.push({ chapter: child, level: 2 });
    }
  }
  return entries;
}

/**
 * Floating glass Table of Contents popover supporting up to two nested chapter levels.
 */
export function TocPopover({
  open,
  onOpenChange,
  anchorRef,
  chapters,
  activeChapterId,
  progressPercent,
  onSelectChapter,
  livePageNumbers = null,
  pageNumbersMeasuring = false,
}: TocPopoverProps) {
  const entries = useMemo(() => buildTocEntries(chapters), [chapters]);
  const hasLiveMap = livePageNumbers != null;
  const isMeasuring = hasLiveMap && pageNumbersMeasuring;

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      aria-label="Table of Contents"
      className="absolute right-0 top-full mt-2 z-30 w-80 max-h-96 overflow-y-auto flex flex-col gap-gutter-sm"
    >
      <div className="flex items-center justify-between gap-gutter-sm pb-gutter-xs border-b border-outline-variant">
        <Text as="h2" variant="title-md">
          Table of Contents
        </Text>
        <Text as="span" variant="mono-sm" tone="muted" tabularNums>
          {progressPercent}%
        </Text>
      </div>

      {entries.length === 0 ? (
        <Text variant="ui-md" tone="muted" className="py-gutter-sm">
          No chapters available.
        </Text>
      ) : (
        <ul aria-busy={isMeasuring} className="m-0 p-0 list-none flex flex-col gap-gutter-xs">
          {entries.map(({ chapter, level }) => {
            const isActive = chapter.id === activeChapterId;
            const rawPage = hasLiveMap ? livePageNumbers[chapter.id] : chapter.startPage;
            const pageNumber =
              typeof rawPage === "number" && Number.isFinite(rawPage) && rawPage > 0
                ? rawPage
                : null;
            const hasPage = pageNumber !== null;
            const showUnavailable = !hasPage && !isMeasuring;
            const pageText =
              pageNumber === null ? "…" : String(hasLiveMap ? Math.floor(pageNumber) : pageNumber);
            return (
              <li key={chapter.id}>
                <Button
                  size="unstyled"
                  variant="utility"
                  type="button"
                  data-toc-level={level}
                  aria-current={isActive ? "location" : undefined}
                  onClick={() => {
                    onSelectChapter(chapter.id);
                    onOpenChange(false);
                  }}
                  className={cn(
                    "w-full flex items-center justify-between gap-gutter-sm rounded-default py-2 pr-3 text-left",
                    "font-ui text-ui-md transition-colors duration-state-change ease-state-change cursor-pointer",
                    "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                    level === 2 ? "pl-6 text-on-surface-variant" : "pl-3 text-on-surface",
                    isActive
                      ? "bg-primary-container/70 text-on-primary-container font-medium"
                      : "hover:bg-surface-container",
                  )}
                >
                  <span className="inline-flex items-center gap-gutter-sm min-w-0">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-1.5 w-1.5 rounded-full shrink-0",
                        isActive ? "bg-primary" : "bg-transparent",
                      )}
                    />
                    <span className="truncate">{chapter.title}</span>
                  </span>
                  <span
                    data-toc-page={hasPage ? "available" : "unavailable"}
                    aria-label={showUnavailable ? "Page unavailable" : undefined}
                    title={showUnavailable ? "Page unavailable" : undefined}
                    className={cn(
                      "font-mono text-mono-sm tabular-nums text-on-surface-variant shrink-0 transition-opacity duration-state-change",
                      isMeasuring ? "opacity-60" : "opacity-100",
                    )}
                  >
                    {pageText}
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {entries.length === 1 ? (
        <Text
          variant="label-md"
          tone="muted"
          className="pt-gutter-xs border-t border-outline-variant/60"
        >
          Single-section edition
        </Text>
      ) : null}
    </Popover>
  );
}
