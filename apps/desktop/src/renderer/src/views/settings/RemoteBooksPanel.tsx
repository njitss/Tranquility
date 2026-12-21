import {
  BookOpen,
  Button,
  ChevronDown,
  ChevronRight,
  Icon,
  Input,
  LoaderCircle,
  cn,
} from "@tranquility/design-system";
import type { RemoteBook, RemoteBooksErrorReason } from "@tranquility/shared";
import { useEffect, useState } from "react";
import { REMOTE_BOOKS_LOADING_COPY } from "./storageCopy.js";

export type RemoteBooksState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "listed"; books: RemoteBook[] }
  | { status: "error"; reason: RemoteBooksErrorReason };

function formatRemoteBookCount(count: number): string {
  return count === 1 ? "1 book stored in the cloud" : `${count} books stored in the cloud`;
}

function filterRemoteBooks(books: readonly RemoteBook[], query: string): RemoteBook[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return [...books];
  }
  return books.filter(
    (book) =>
      book.title.toLowerCase().includes(normalized) ||
      book.author.toLowerCase().includes(normalized),
  );
}

export interface RemoteBooksPanelProps {
  open: boolean;
  panelId: string;
  state: RemoteBooksState;
  emptyCopy: string;
  errorCopy: Record<RemoteBooksErrorReason, string>;
  onToggle: () => void;
  onRetry: () => void;
}

export function RemoteBooksPanel({
  open,
  panelId,
  state,
  emptyCopy,
  errorCopy,
  onToggle,
  onRetry,
}: RemoteBooksPanelProps) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) {
      setQuery("");
    }
  }, [open]);

  const triggerLabel = open ? "Hide books stored in the cloud" : "See books stored in the cloud";
  const listedBooks = state.status === "listed" ? state.books : [];
  const filteredBooks = filterRemoteBooks(listedBooks, query);

  return (
    <div
      data-testid="remote-books"
      className="flex flex-col gap-2 border-t border-outline-variant/60 pt-2"
    >
      <Button
        size="unstyled"
        variant="utility"
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className="-ml-1.5 inline-flex min-w-0 cursor-pointer items-center justify-start gap-1.5 rounded-default px-1.5 py-1 text-left hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon icon={BookOpen} size="xs" className="text-on-surface-variant" />
        <span className="font-label text-label-md text-on-surface">{triggerLabel}</span>
        <Icon
          icon={open ? ChevronDown : ChevronRight}
          size="xs"
          className="text-on-surface-variant"
        />
      </Button>
      <div
        id={panelId}
        data-testid="remote-books-panel"
        hidden={!open}
        className="flex flex-col gap-2"
      >
        {open && (state.status === "idle" || state.status === "loading") ? (
          <output
            aria-live="polite"
            aria-busy="true"
            className="flex items-center gap-1.5 font-ui text-ui-sm leading-snug text-on-surface-variant"
          >
            <Icon icon={LoaderCircle} size="sm" className="animate-spin" />
            <span>{REMOTE_BOOKS_LOADING_COPY}</span>
          </output>
        ) : open && state.status === "listed" && state.books.length === 0 ? (
          <p className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant">{emptyCopy}</p>
        ) : open && state.status === "listed" ? (
          <div className="flex flex-col gap-1.5">
            <p className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant">
              {formatRemoteBookCount(state.books.length)}
            </p>
            <Input
              type="search"
              aria-label="Search books stored in the cloud"
              placeholder="Search by title or author"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="py-1.5"
            />
            {filteredBooks.length === 0 ? (
              <p
                role="status"
                className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant"
              >
                No books match your search.
              </p>
            ) : (
              <ul
                aria-label="Books stored in the cloud"
                data-testid="remote-books-list"
                className="m-0 flex list-none flex-col gap-0.5 overflow-y-auto overscroll-contain p-0 pr-1 max-h-(--tq-layout-settings-remote-books-list-max-height)"
              >
                {filteredBooks.map((book) => (
                  <li
                    key={`${book.title}\u0000${book.author}`}
                    className="break-words font-ui text-ui-sm leading-snug text-on-surface"
                  >
                    {`${book.title} — ${book.author}`}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : open && state.status === "error" ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p
              role={
                state.reason === "cancelled" || state.reason === "disconnected" ? "status" : "alert"
              }
              className={cn(
                "m-0 font-ui text-ui-sm leading-snug",
                state.reason === "cancelled" || state.reason === "disconnected"
                  ? "text-on-surface-variant"
                  : "text-status-err",
              )}
            >
              {errorCopy[state.reason]}
            </p>
            {state.reason !== "disconnected" ? (
              <Button variant="secondary" size="sm" onClick={onRetry}>
                Retry
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
