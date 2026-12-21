import {
  Book as BookIcon,
  Check,
  Icon,
  LoaderCircle,
  PenLine,
  cn,
} from "@tranquility/design-system";
import type { Book, Collection, CollectionIcon, UpdateBookInput } from "@tranquility/shared";
import type { DragEvent, MouseEvent } from "react";
import { BookCoverImage } from "./BookCoverImage.js";
import { BookOptionsMenu } from "./BookOptionsMenu.js";
import { BookStatusBadge } from "./BookStatusBadge.js";
import { COVER_TONE_STYLES, formatAnnotationCount, getBookCoverUrl } from "./coverTones.js";

export interface BookListRowProps {
  book: Book;
  collections: readonly Collection[];
  selected?: boolean;
  selectedBooks?: readonly Book[];
  onToggleSelected?: (bookId: string) => void;
  onBookContextMenu?: (book: Book, event: MouseEvent<HTMLElement>) => void;
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onUnassignCollection?: (bookId: string, collectionId: string) => Promise<void> | void;
  onAssignBooksToCollection?: (
    bookIds: readonly string[],
    collectionId: string,
  ) => Promise<void> | void;
  onUnassignBooksFromCollection?: (
    bookIds: readonly string[],
    collectionId: string,
  ) => Promise<void> | void;
  onCreateCollection?: (
    name: string,
    icon?: CollectionIcon | null,
  ) => Promise<Collection> | Collection;
  onUpdateBook?: (bookId: string, patch: UpdateBookInput) => Promise<Book> | Book;
  onDeleteBooks?: (bookIds: readonly string[]) => Promise<void> | void;
  onDragStart?: (book: Book, event: DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
  primaryColor?: string;
}

/**
 * Compact Editorial List row displaying cover swatch, title, author + category, annotations, and status.
 */
export function BookListRow({
  book,
  collections,
  selected = false,
  selectedBooks = [],
  onToggleSelected,
  onBookContextMenu,
  onOpenBook,
  onAssignCollection,
  onUnassignCollection,
  onAssignBooksToCollection,
  onUnassignBooksFromCollection,
  onCreateCollection,
  onUpdateBook,
  onDeleteBooks,
  onDragStart,
  onDragEnd,
  primaryColor,
}: BookListRowProps) {
  const tone = COVER_TONE_STYLES[book.coverTone];
  const coverUrl = getBookCoverUrl(book);
  const annotationLabel = formatAnnotationCount(book.annotationCount);
  const pending = book.pendingBlobs.length > 0;

  return (
    <li
      aria-label={book.title}
      aria-busy={pending || undefined}
      data-book-item="true"
      draggable
      onContextMenu={(event) => onBookContextMenu?.(book, event)}
      onDragStart={(event) => onDragStart?.(book, event)}
      onDragEnd={onDragEnd}
      className={cn(
        "px-gutter-md py-2.5 flex items-center justify-between gap-gutter-md hover:bg-surface-container-low dark:hover:bg-surface-container/60 transition-colors duration-state-change ease-state-change",
        pending && "bg-surface-container-low/40 dark:bg-surface-container/40",
        selected && "bg-primary/10 ring-1 ring-inset ring-primary",
      )}
    >
      <button
        type="button"
        onClick={(event) => {
          if (event.shiftKey) {
            return;
          }
          if (event.metaKey || event.ctrlKey) {
            event.preventDefault();
            onToggleSelected?.(book.id);
            return;
          }
          onOpenBook(book.id);
        }}
        aria-pressed={selected}
        aria-busy={pending || undefined}
        className="flex-1 min-w-0 flex items-center justify-between gap-gutter-md text-left cursor-pointer rounded-sm py-0.5 focus-visible:outline-2 focus-visible:outline-primary"
      >
        <div className="flex items-center gap-gutter-md min-w-0">
          <div
            aria-hidden={pending || !coverUrl}
            className={cn(
              "h-10 w-8 rounded-sm overflow-hidden flex items-center justify-center shrink-0 border",
              pending
                ? "border-outline-variant/60 bg-surface-container-low/75 dark:bg-surface-container/60 text-primary"
                : "border-outline-variant/40",
            )}
            style={
              pending ? undefined : { backgroundColor: tone.background, color: tone.foreground }
            }
          >
            {pending ? (
              <Icon icon={LoaderCircle} size="sm" className="animate-spin" aria-hidden="true" />
            ) : coverUrl ? (
              <BookCoverImage src={coverUrl} alt={`${book.title} cover`} />
            ) : (
              <Icon icon={BookIcon} size="sm" />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <h2 className="m-0 font-headline text-title-md text-on-surface truncate">
              {book.title}
            </h2>
            <span className="font-ui text-label-md text-on-surface-variant truncate">
              {book.author} · {book.category}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-gutter-lg shrink-0">
          {book.annotationCount > 0 ? (
            <span
              aria-label={annotationLabel}
              className="inline-flex items-center gap-0.5 font-mono text-mono-sm tabular-nums text-primary"
            >
              <Icon icon={PenLine} size={13} />
              <span>{book.annotationCount}</span>
            </span>
          ) : null}
          {pending ? (
            <span className="font-mono text-mono-sm text-primary">Downloading…</span>
          ) : (
            <BookStatusBadge book={book} />
          )}
          {selected ? (
            <span
              role="img"
              aria-label="Selected"
              className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-on-primary"
            >
              <Icon icon={Check} size="xs" />
            </span>
          ) : null}
        </div>
      </button>

      <BookOptionsMenu
        book={book}
        collections={collections}
        selected={selected}
        selectedBooks={selectedBooks}
        onOpenBook={onOpenBook}
        onAssignCollection={onAssignCollection}
        onUnassignCollection={onUnassignCollection}
        onAssignBooksToCollection={onAssignBooksToCollection}
        onUnassignBooksFromCollection={onUnassignBooksFromCollection}
        onCreateCollection={onCreateCollection}
        onUpdateBook={onUpdateBook}
        onDeleteBooks={onDeleteBooks}
        primaryColor={primaryColor}
      />
    </li>
  );
}
