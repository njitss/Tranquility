import { ChevronDown, ChevronUp, Icon, Search, X, cn } from "@tranquility/design-system";
import {
  type ChangeEvent,
  type CompositionEvent as ReactCompositionEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type BookSearchMatch,
  type BookSearchState,
  isSearchCatastrophic,
} from "../views/reading-room/book-search.js";

export interface ReaderSearchPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  query: string;
  onQueryChange: (query: string) => void;
  onComposingChange?: (composing: boolean) => void;
  focusRequest?: number;
  searchState: BookSearchState;
  activeMatchId: string | null;
  pageNumbersByCfi?: Readonly<Record<string, number>> | undefined;
  jumpErrorMessage?: string | null;
  onSelectMatch: (match: BookSearchMatch) => void;
  onStepMatch: (delta: -1 | 1) => void;
  onClearSearch: () => void;
}

const SEARCH_DIALOG_ROLE = "dialog" as const;
const SEARCH_STATUS_ROLE = "status" as const;
const SEARCH_GROUP_ROLE = "group" as const;

interface MatchGroup {
  key: string;
  title: string;
  matches: BookSearchMatch[];
}

function groupMatches(matches: readonly BookSearchMatch[]): MatchGroup[] {
  const groups: MatchGroup[] = [];
  const byKey = new Map<string, MatchGroup>();
  for (const match of matches) {
    const key = match.chapterId ?? `section-${match.sectionIndex}`;
    let group = byKey.get(key);
    if (!group) {
      const title = match.chapterTitle?.trim() || `Section ${match.sectionIndex + 1}`;
      group = { key, title, matches: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.matches.push(match);
  }
  return groups;
}

function resolvePageNumber(
  pageNumbersByCfi: Readonly<Record<string, number>> | undefined,
  cfi: string,
): number | null {
  if (!pageNumbersByCfi) {
    return null;
  }
  const value = pageNumbersByCfi[cfi];
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : null;
}

/**
 * Stitch-styled anchored Reading Room Search popdown with glass input pill and grouped results.
 */
export function ReaderSearchPopover({
  open,
  onOpenChange,
  anchorRef,
  query,
  onQueryChange,
  onComposingChange,
  focusRequest = 0,
  searchState,
  activeMatchId,
  pageNumbersByCfi,
  jumpErrorMessage = null,
  onSelectMatch,
  onStepMatch,
  onClearSearch,
}: ReaderSearchPopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);
  const pointerDownInsideRef = useRef(false);
  const dismissedOnPointerDownRef = useRef(false);
  const composingRef = useRef(false);
  const [searchingAnnouncement, setSearchingAnnouncement] = useState<string | null>(null);
  const announcedStartKeyRef = useRef<string | null>(null);

  const catastrophic = isSearchCatastrophic(searchState);
  const isSearching = searchState.status === "searching";
  const matches = searchState.matches;
  const hasMatches = matches.length > 0 && !catastrophic;
  const groups = useMemo(() => groupMatches(matches), [matches]);
  const activeIndex = activeMatchId ? matches.findIndex((match) => match.id === activeMatchId) : -1;
  const activeNumber = activeIndex >= 0 ? activeIndex + 1 : 0;

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
      try {
        inputRef.current?.select();
      } catch {
        // Selection is best-effort in non-browser test environments.
      }
    } else if (wasOpenRef.current) {
      const anchor = anchorRef.current;
      if (anchor?.isConnected) {
        const focusTarget = anchor.matches("button, [href], input, select, textarea, [tabindex]")
          ? anchor
          : anchor.querySelector<HTMLElement>(
              "button, [href], input, select, textarea, [tabindex]",
            );
        focusTarget?.focus();
      }
    }
    wasOpenRef.current = open;
  }, [open, anchorRef]);

  useEffect(() => {
    if (!open || focusRequest === 0) {
      return;
    }
    inputRef.current?.focus();
  }, [open, focusRequest]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const rootSection = panelRef.current?.closest('[aria-label="Reading Room"]') ?? null;
    const isInside = (target: EventTarget | null) => {
      if (!(target instanceof Node)) {
        return false;
      }
      return Boolean(panelRef.current?.contains(target) || anchorRef.current?.contains(target));
    };
    const isInAnotherReadingRoom = (target: EventTarget | null) => {
      if (!rootSection || !(target instanceof Element)) {
        return false;
      }
      const targetSection = target.closest('[aria-label="Reading Room"]');
      return Boolean(targetSection && targetSection !== rootSection);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || composingRef.current) {
        return;
      }
      event.stopPropagation();
      onOpenChange(false);
    };
    const handleMouseDown = (event: MouseEvent) => {
      if (isInAnotherReadingRoom(event.target)) {
        pointerDownInsideRef.current = false;
        dismissedOnPointerDownRef.current = false;
        return;
      }
      if (isInside(event.target)) {
        pointerDownInsideRef.current = true;
        dismissedOnPointerDownRef.current = false;
      } else {
        pointerDownInsideRef.current = false;
        dismissedOnPointerDownRef.current = true;
        onOpenChange(false);
      }
    };
    const handleClick = (event: MouseEvent) => {
      if (isInAnotherReadingRoom(event.target)) {
        pointerDownInsideRef.current = false;
        dismissedOnPointerDownRef.current = false;
        return;
      }
      const wasInside = pointerDownInsideRef.current;
      const alreadyDismissed = dismissedOnPointerDownRef.current;
      pointerDownInsideRef.current = false;
      dismissedOnPointerDownRef.current = false;
      if (wasInside || alreadyDismissed || isInside(event.target)) {
        return;
      }
      onOpenChange(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("click", handleClick);
    return () => {
      pointerDownInsideRef.current = false;
      dismissedOnPointerDownRef.current = false;
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("click", handleClick);
    };
  }, [open, onOpenChange, anchorRef]);

  useEffect(() => {
    if (!open || searchState.status !== "searching" || !searchState.query.trim()) {
      announcedStartKeyRef.current = null;
      setSearchingAnnouncement(null);
      return;
    }
    const startKey = `start:${searchState.query}`;
    if (announcedStartKeyRef.current === startKey) {
      return;
    }
    announcedStartKeyRef.current = startKey;
    setSearchingAnnouncement("Searching in book…");
  }, [open, searchState.status, searchState.query]);

  useEffect(() => {
    if (!open) {
      composingRef.current = false;
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    onQueryChange(event.currentTarget.value);
  };

  const handleCompositionStart = () => {
    composingRef.current = true;
    onComposingChange?.(true);
  };

  const handleCompositionEnd = (event: ReactCompositionEvent<HTMLInputElement>) => {
    composingRef.current = false;
    onComposingChange?.(false);
    onQueryChange(event.currentTarget.value);
  };

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (composingRef.current || event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      onStepMatch(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
    }
  };

  const liveRegionVisible = searchState.status === "complete" && !catastrophic;
  const rawQuery = query.length > 0;
  const showCounter = matches.length > 0;

  const renderCompletionMessages = () => {
    if (searchState.status !== "complete" || catastrophic) {
      return null;
    }
    const messages: string[] = [];
    if (matches.length > 0) {
      messages.push(matches.length === 1 ? "1 match" : `${matches.length} matches`);
    } else {
      messages.push(
        searchState.failedSections.length > 0
          ? "No matches found in the sections that could be searched."
          : "No matches found.",
      );
    }
    const warning =
      searchState.failedSections.length > 0
        ? `Couldn’t search ${searchState.failedSections.length} sections. Results may be incomplete.`
        : null;
    return (
      <>
        {messages.map((message) => (
          <p key={message} className="px-2.5 py-2 font-ui text-[12px] text-on-surface-variant">
            {message}
          </p>
        ))}
        {warning ? (
          <p className="px-2.5 py-2 font-ui text-[12px] text-on-surface-variant">{warning}</p>
        ) : null}
      </>
    );
  };

  return (
    <aside
      ref={panelRef}
      id="search-popover"
      role={SEARCH_DIALOG_ROLE}
      aria-label="Search in book"
      className="reader-search-popdown is-open fixed top-16 right-8 z-30 w-80 max-w-[calc(100vw-2rem)]"
    >
      <div className="reader-search-inner flex flex-col gap-2">
        <div className="tq-glass flex items-center gap-2 px-3.5 py-2 rounded-full border border-outline-variant/80">
          <Icon icon={Search} size="sm" className="text-on-surface-variant shrink-0" />
          <input
            ref={inputRef}
            id="reader-search-input"
            type="search"
            aria-label="Search in book"
            placeholder="Search in book…"
            value={query}
            onChange={handleInputChange}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            onKeyDown={handleInputKeyDown}
            className="flex-1 min-w-0 bg-transparent border-0 p-0 focus:ring-0 focus:outline-none font-ui text-[13px] text-on-surface placeholder:text-on-surface-variant/70"
          />
          <span
            id="search-match-count"
            aria-hidden={!showCounter}
            className={cn(
              "font-mono text-[11px] tabular-nums text-on-surface-variant shrink-0",
              showCounter ? "inline" : "hidden",
            )}
          >
            {activeNumber}/{matches.length}
          </span>
          <button
            id="search-clear-btn"
            type="button"
            aria-label="Clear search"
            onClick={() => {
              onClearSearch();
              inputRef.current?.focus();
            }}
            className={cn(
              "w-5 h-5 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container transition-colors duration-state-change cursor-pointer",
              "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
              rawQuery ? "" : "opacity-60",
            )}
          >
            <Icon icon={X} size="xs" />
          </button>
          {hasMatches ? (
            <div className="flex items-center gap-0.5 pl-1 border-l border-outline-variant/60">
              <button
                type="button"
                aria-label="Previous match"
                onClick={() => onStepMatch(-1)}
                className="w-6 h-6 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
              >
                <Icon icon={ChevronUp} size="sm" />
              </button>
              <button
                type="button"
                aria-label="Next match"
                onClick={() => onStepMatch(1)}
                className="w-6 h-6 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
              >
                <Icon icon={ChevronDown} size="sm" />
              </button>
            </div>
          ) : null}
        </div>

        <div
          className="tq-popover overflow-hidden flex flex-col divide-y divide-outline-variant/50"
          aria-busy={isSearching ? "true" : undefined}
        >
          <div className="overflow-y-auto overscroll-contain flex flex-col divide-y divide-outline-variant/50 max-h-[min(28rem,calc(100vh-6rem))]">
            <div
              role={SEARCH_STATUS_ROLE}
              aria-live="polite"
              aria-atomic="true"
              aria-busy={isSearching ? "true" : undefined}
              className={cn(
                liveRegionVisible ? "flex flex-col divide-y divide-outline-variant/50" : "sr-only",
              )}
            >
              {searchState.status === "searching" ? searchingAnnouncement : null}
              {renderCompletionMessages()}
            </div>

            {searchState.status === "idle" ? (
              <p className="px-2.5 py-2 font-ui text-[12px] text-on-surface-variant">
                Search the whole book for words or phrases.
              </p>
            ) : null}

            {isSearching ? (
              <p className="px-2.5 py-2 font-ui text-[12px] text-on-surface-variant">
                {`Searching ${searchState.searchedSections} of ${searchState.totalSections} sections…`}
              </p>
            ) : null}

            {isSearching && searchState.failedSections.length > 0 ? (
              <p className="px-2.5 py-2 font-ui text-[12px] text-on-surface-variant">
                {`Couldn’t search ${searchState.failedSections.length} sections. Results may be incomplete.`}
              </p>
            ) : null}

            {catastrophic ? (
              <p role="alert" className="px-2.5 py-2 font-ui text-[12px] text-error">
                Couldn’t search this book. Try again.
              </p>
            ) : null}

            {searchState.truncated && !catastrophic ? (
              <p className="px-2.5 py-2 font-ui text-[12px] text-on-surface-variant">
                Showing the first 200 matches. Refine your search to see more.
              </p>
            ) : null}

            {jumpErrorMessage ? (
              <p role="alert" className="px-2.5 py-1.5 font-ui text-[12px] text-error">
                {jumpErrorMessage}
              </p>
            ) : null}

            {hasMatches
              ? groups.map((group) => (
                  <div
                    key={group.key}
                    role={SEARCH_GROUP_ROLE}
                    aria-label={group.title}
                    className="flex flex-col divide-y divide-outline-variant/50"
                  >
                    <div className="px-2.5 pt-2 pb-1 font-label text-[11px] font-medium uppercase tracking-wider text-on-surface-variant">
                      {group.title}
                    </div>
                    <div className="flex flex-col divide-y divide-outline-variant/50">
                      {group.matches.map((match) => {
                        const isActive = match.id === activeMatchId;
                        const pageNumber = resolvePageNumber(pageNumbersByCfi, match.cfi);
                        return (
                          <button
                            key={match.id}
                            type="button"
                            aria-current={isActive ? "true" : undefined}
                            onClick={() => onSelectMatch(match)}
                            className={cn(
                              "w-full text-left px-2.5 py-2 flex items-start justify-between gap-2 transition-colors duration-state-change cursor-pointer",
                              "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary",
                              isActive
                                ? "bg-surface-container/80"
                                : "hover:bg-surface-container/70",
                            )}
                          >
                            <span className="font-body text-[12px] leading-snug text-on-surface-variant line-clamp-2">
                              {match.context.clippedBefore ? "…" : ""}
                              {match.context.before}
                              <span className="font-medium text-on-surface underline decoration-primary/60 underline-offset-2">
                                {match.context.match}
                              </span>
                              {match.context.after}
                              {match.context.clippedAfter ? "…" : ""}
                            </span>
                            {pageNumber !== null ? (
                              <span className="font-mono text-[10px] tabular-nums text-on-surface-variant shrink-0 pt-0.5">
                                p. {pageNumber}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              : null}
          </div>
        </div>
      </div>
    </aside>
  );
}
