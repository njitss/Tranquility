import { Badge, Bookmark, Card, Icon, ProgressBar, Text } from "@tranquility/design-system";
import type { Book, Collection } from "@tranquility/shared";
import { BookOptionsMenu } from "./BookOptionsMenu.js";
import { BookStatusBadge } from "./BookStatusBadge.js";
import { COVER_TONE_STYLES, formatAnnotationCount, getBookInitials } from "./coverTones.js";

export interface BookGridCardProps {
  book: Book;
  collections: readonly Collection[];
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
}

/**
 * Cover Grid card displaying book cover presentation, category, status, progress, and options.
 */
export function BookGridCard({
  book,
  collections,
  onOpenBook,
  onAssignCollection,
}: BookGridCardProps) {
  const tone = COVER_TONE_STYLES[book.coverTone];
  const annotationLabel = formatAnnotationCount(book.annotationCount);

  return (
    <Card
      variant="interactive"
      as="article"
      aria-label={book.title}
      className="p-0 overflow-visible flex flex-col"
    >
      <button
        type="button"
        onClick={() => onOpenBook(book.id)}
        className="w-full text-left p-panel-padding pb-gutter-sm flex-1 flex flex-col gap-gutter-md cursor-pointer focus-visible:outline-2 focus-visible:outline-primary rounded-t-lg"
      >
        <div
          className="w-full h-36 rounded-md p-gutter-md flex flex-col justify-between relative overflow-hidden border border-outline-variant/40"
          style={{ backgroundColor: tone.background, color: tone.foreground }}
        >
          <div className="flex items-start justify-between gap-gutter-sm">
            <span className="inline-flex items-center rounded-full px-2 py-0.5 font-label text-label-sm uppercase tracking-wider bg-black/15">
              {book.category}
            </span>
          </div>
          <span
            aria-hidden="true"
            className="font-display text-headline-lg tracking-tight leading-none opacity-90"
          >
            {getBookInitials(book.title)}
          </span>
        </div>

        <div className="flex flex-col gap-gutter-xs min-w-0 flex-1">
          <div className="flex items-start justify-between gap-gutter-sm">
            <Text as="h2" variant="title-md" className="line-clamp-2 min-w-0">
              {book.title}
            </Text>
            <BookStatusBadge book={book} />
          </div>
          <Text variant="ui-md" tone="muted" className="truncate">
            {book.author}
          </Text>
        </div>

        <ProgressBar value={book.progressPercent} aria-label={`${book.title} progress`} />
      </button>

      <div className="px-panel-padding py-gutter-sm border-t border-outline-variant flex items-center justify-between gap-gutter-sm">
        <Badge variant="count" aria-label={annotationLabel}>
          <Icon icon={Bookmark} size="xs" />
          <span>{book.annotationCount}</span>
        </Badge>
        <BookOptionsMenu
          book={book}
          collections={collections}
          onOpenBook={onOpenBook}
          onAssignCollection={onAssignCollection}
        />
      </div>
    </Card>
  );
}
