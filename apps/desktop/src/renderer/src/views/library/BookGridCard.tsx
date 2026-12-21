import { Button, Check, Icon, LoaderCircle, PenLine, cn } from "@tranquility/design-system";
import type { Book, Collection, CollectionIcon, UpdateBookInput } from "@tranquility/shared";
import type { DragEvent, MouseEvent } from "react";
import { BookCoverImage } from "./BookCoverImage.js";
import { BookOptionsMenu } from "./BookOptionsMenu.js";
import { BookStatusBadge } from "./BookStatusBadge.js";
import {
  BOOK_SPINE_SHADOW_CLASS,
  COVER_TONE_STYLES,
  formatAnnotationCount,
  getBookCoverUrl,
} from "./coverTones.js";

export interface BookGridCardProps {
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
 * Portrait 2:3 book-spine cover card with quiet status metadata and options menu underneath.
 */
export function BookGridCard({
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
}: BookGridCardProps) {
  const tone = COVER_TONE_STYLES[book.coverTone];
  const coverUrl = getBookCoverUrl(book);
  const annotationLabel = formatAnnotationCount(book.annotationCount);
  const pending = book.pendingBlobs.length > 0;

  return (
    <article
      aria-label={book.title}
      aria-busy={pending || undefined}
      data-book-item="true"
      draggable
      onContextMenu={(event) => onBookContextMenu?.(book, event)}
      onDragStart={(event) => onDragStart?.(book, event)}
      onDragEnd={onDragEnd}
      className="w-full max-w-(--tq-layout-library-cover-card-max-width) mx-auto flex flex-col gap-gutter-xs group"
    >
      <Button
        size="unstyled"
        variant="utility"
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
        aria-label={
          pending
            ? `${book.title} by ${book.author}, Downloading…`
            : `${book.title} by ${book.author}`
        }
        aria-pressed={selected}
        aria-busy={pending || undefined}
        className={cn(
          "relative aspect-[2/3] w-full rounded-sm overflow-hidden flex flex-col justify-between text-left border cursor-pointer",
          selected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
          pending
            ? "p-gutter-md bg-surface-container-low/75 border-dashed border-outline-variant"
            : [
                coverUrl ? "p-0" : "p-gutter-md",
                tone.isLight ? "border-outline-variant/60" : "border-outline-variant/40",
                BOOK_SPINE_SHADOW_CLASS,
              ],
          "group-hover:-translate-y-0.5 transition-transform duration-state-change ease-state-change",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        )}
        style={pending ? undefined : { backgroundColor: tone.background, color: tone.foreground }}
      >
        {pending ? (
          <>
            <div className="flex items-center justify-between gap-1">
              <span className="font-label text-label-sm uppercase text-on-surface-variant">
                {book.category}
              </span>
              <Icon
                icon={LoaderCircle}
                size="xs"
                className="animate-spin text-primary"
                aria-hidden="true"
              />
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="m-0 font-headline text-body-lg font-medium leading-snug text-on-surface line-clamp-3">
                {book.title}
              </h2>
              <span className="font-ui text-label-md text-on-surface-variant truncate">
                {book.author}
              </span>
            </div>
          </>
        ) : coverUrl ? (
          <BookCoverImage src={coverUrl} alt={`${book.title} cover`} />
        ) : (
          <>
            <span className="font-label text-label-sm uppercase opacity-90">{book.category}</span>
            <div className="flex flex-col gap-1">
              <h2 className="m-0 font-headline text-body-lg font-medium leading-snug">
                {book.title}
              </h2>
              <span className="font-ui text-label-md opacity-90">{book.author}</span>
            </div>
          </>
        )}
        {selected ? (
          <span
            role="img"
            aria-label="Selected"
            className="absolute right-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-on-primary shadow-control"
          >
            <Icon icon={Check} size="xs" />
          </span>
        ) : null}
      </Button>

      <div className="flex items-center justify-between px-0.5">
        <div className="flex items-center gap-gutter-sm">
          {pending ? (
            <span className="font-mono text-mono-sm text-primary">Downloading…</span>
          ) : (
            <BookStatusBadge book={book} />
          )}
          {book.annotationCount > 0 ? (
            <span
              aria-label={annotationLabel}
              className="inline-flex items-center gap-0.5 font-mono text-mono-sm tabular-nums text-primary"
            >
              <Icon icon={PenLine} size="xs" />
              <span>{book.annotationCount}</span>
            </span>
          ) : null}
        </div>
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
      </div>
    </article>
  );
}
