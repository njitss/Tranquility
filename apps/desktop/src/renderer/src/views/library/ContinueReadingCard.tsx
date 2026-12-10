import {
  Badge,
  BookOpen,
  Button,
  Card,
  Icon,
  Play,
  ProgressBar,
  Text,
} from "@tranquility/design-system";
import type { Book } from "@tranquility/shared";
import { COVER_TONE_STYLES, formatAnnotationCount, getBookInitials } from "./coverTones.js";

export interface ContinueReadingCardProps {
  book: Book;
  onResume: (bookId: string) => void;
}

function formatChapterProgress(book: Book): string {
  const chapter = book.chapters.find((item) => item.id === book.currentChapterId);
  const pageReadout = `p. ${book.currentPage} of ${book.totalPages}`;
  return chapter ? `${chapter.title} · ${pageReadout}` : pageReadout;
}

/**
 * Editorial hero card highlighting the most recently read book with direct resume action.
 */
export function ContinueReadingCard({ book, onResume }: ContinueReadingCardProps) {
  const tone = COVER_TONE_STYLES[book.coverTone];

  return (
    <Card
      as="section"
      variant="elevated"
      aria-label="Continue Reading"
      className="flex flex-col md:flex-row gap-gutter-lg items-stretch"
    >
      <div
        aria-hidden="true"
        className="w-full md:w-36 h-44 md:h-auto shrink-0 rounded-md p-gutter-md flex flex-col justify-between relative overflow-hidden border border-outline-variant/40"
        style={{ backgroundColor: tone.background, color: tone.foreground }}
      >
        <span className="font-label text-label-sm uppercase tracking-wider opacity-85">
          {book.category}
        </span>
        <span className="font-display text-headline-lg tracking-tight leading-none opacity-90">
          {getBookInitials(book.title)}
        </span>
      </div>

      <div className="flex-1 min-w-0 flex flex-col justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <span className="inline-flex items-center gap-1.5 font-label text-label-sm uppercase text-primary">
              <Icon icon={BookOpen} size="xs" />
              <span>Continue Reading</span>
            </span>
            <Text as="span" variant="mono-sm" tabularNums>
              {formatChapterProgress(book)}
            </Text>
          </div>

          <Text as="h2" variant="headline-md" className="truncate">
            {book.title}
          </Text>
          <Text variant="ui-md" tone="muted">
            {book.author}
          </Text>

          {book.resumeQuote ? (
            <blockquote className="m-0 mt-gutter-xs border-l-2 border-primary/40 pl-gutter-md font-body text-body-lg italic text-on-surface-variant line-clamp-2">
              {book.resumeQuote}
            </blockquote>
          ) : null}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-gutter-md">
          <div className="flex-1 min-w-0">
            <ProgressBar
              value={book.progressPercent}
              displayValue={`${book.progressPercent}%`}
              aria-label={`${book.title} reading progress`}
            />
          </div>
          <div className="flex items-center gap-gutter-sm shrink-0">
            {book.annotationCount > 0 ? (
              <Badge variant="count">{formatAnnotationCount(book.annotationCount)}</Badge>
            ) : null}
            <Button
              variant="primary"
              onClick={() => onResume(book.id)}
              aria-label={`Resume ${book.title}`}
            >
              <Icon icon={Play} size="sm" />
              <span>Resume</span>
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
