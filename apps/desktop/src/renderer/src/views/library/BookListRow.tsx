import { Badge, Book as BookIcon, Bookmark, Icon, Text } from "@tranquility/design-system";
import type { Book, Collection } from "@tranquility/shared";
import { BookOptionsMenu } from "./BookOptionsMenu.js";
import { BookStatusBadge } from "./BookStatusBadge.js";
import { COVER_TONE_STYLES, formatAnnotationCount } from "./coverTones.js";

export interface BookListRowProps {
  book: Book;
  collections: readonly Collection[];
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
}

/**
 * Compact Editorial List row displaying icon, title, author + category, annotations, and progress.
 */
export function BookListRow({
  book,
  collections,
  onOpenBook,
  onAssignCollection,
}: BookListRowProps) {
  const tone = COVER_TONE_STYLES[book.coverTone];
  const annotationLabel = formatAnnotationCount(book.annotationCount);

  return (
    <li
      aria-label={book.title}
      className="flex items-center justify-between gap-gutter-md px-panel-padding py-gutter-sm hover:bg-surface-container transition-colors duration-state-change ease-state-change"
    >
      <button
        type="button"
        onClick={() => onOpenBook(book.id)}
        className="flex-1 min-w-0 flex items-center justify-between gap-gutter-md text-left cursor-pointer rounded-default py-1 focus-visible:outline-2 focus-visible:outline-primary"
      >
        <div className="flex items-center gap-gutter-md min-w-0">
          <div
            aria-hidden="true"
            className="h-10 w-8 rounded-sm flex items-center justify-center shrink-0 border border-outline-variant/40"
            style={{ backgroundColor: tone.background, color: tone.foreground }}
          >
            <Icon icon={BookIcon} size="sm" />
          </div>
          <div className="min-w-0">
            <Text as="h2" variant="title-md" className="truncate">
              {book.title}
            </Text>
            <Text variant="ui-md" tone="muted" className="truncate">
              {book.author} · {book.category}
            </Text>
          </div>
        </div>

        <div className="flex items-center gap-gutter-sm shrink-0">
          <Badge variant="count" aria-label={annotationLabel}>
            <Icon icon={Bookmark} size="xs" />
            <span>{book.annotationCount}</span>
          </Badge>
          <BookStatusBadge book={book} />
        </div>
      </button>

      <BookOptionsMenu
        book={book}
        collections={collections}
        onOpenBook={onOpenBook}
        onAssignCollection={onAssignCollection}
      />
    </li>
  );
}
