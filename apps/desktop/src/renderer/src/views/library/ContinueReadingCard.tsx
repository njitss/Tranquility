import { BookOpen, Button, Card, Icon, ProgressBar, cn } from "@tranquility/design-system";
import type { Book } from "@tranquility/shared";
import { BOOK_SPINE_SHADOW_CLASS, COVER_TONE_STYLES, getBookCoverUrl } from "./coverTones.js";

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
 * Compact Continue Reading shell Card highlighting the most recently read book with direct resume action.
 */
export function ContinueReadingCard({ book, onResume }: ContinueReadingCardProps) {
  const tone = COVER_TONE_STYLES[book.coverTone];
  const coverUrl = getBookCoverUrl(book);

  return (
    <Card
      as="section"
      variant="shell"
      aria-label="Continue Reading"
      className="p-gutter-md flex flex-wrap items-center justify-between gap-gutter-md"
    >
      <div className="flex items-center gap-gutter-md min-w-0 flex-1">
        <div
          aria-hidden={!coverUrl}
          className={cn(
            "w-11 h-16 rounded-sm overflow-hidden shrink-0 border flex flex-col justify-between",
            coverUrl ? "p-0" : "p-gutter-xs",
            tone.isLight
              ? "border-outline-variant/60 dark:border-outline-variant/40"
              : "border-outline-variant/40",
            BOOK_SPINE_SHADOW_CLASS,
          )}
          style={
            coverUrl ? undefined : { backgroundColor: tone.background, color: tone.foreground }
          }
        >
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={`${book.title} cover`}
              className="w-full h-full object-cover"
            />
          ) : (
            <>
              <span className="w-3.5 h-0.5 rounded-full bg-current opacity-80" />
              <div className="flex flex-col gap-0.5">
                <span className="w-full h-0.5 rounded-full bg-current opacity-90" />
                <span className="w-2/3 h-0.5 rounded-full bg-current opacity-70" />
              </div>
            </>
          )}
        </div>

        <div className="flex flex-col gap-gutter-xs min-w-0 max-w-xl">
          <div className="flex items-center gap-gutter-sm">
            <span className="font-label text-label-sm uppercase text-primary">
              CONTINUE READING
            </span>
            <span className="font-mono text-mono-sm leading-none tabular-nums text-on-surface-variant">
              {formatChapterProgress(book)}
            </span>
          </div>

          <h2 className="m-0 font-headline text-title-md text-on-surface truncate">
            {book.title} — {book.author}
          </h2>
        </div>
      </div>

      <div className="flex items-center gap-gutter-md shrink-0">
        <div className="hidden sm:flex items-center gap-gutter-sm">
          <ProgressBar
            value={book.progressPercent}
            aria-label={`${book.title} reading progress`}
            className="w-24"
          />
          <span className="font-mono text-mono-sm leading-none tabular-nums text-on-surface-variant">
            {book.progressPercent}%
          </span>
        </div>

        <Button
          variant="primary"
          size="sm"
          onClick={() => onResume(book.id)}
          aria-label={`Resume ${book.title}`}
        >
          <Icon icon={BookOpen} size="sm" />
          <span>Resume</span>
        </Button>
      </div>
    </Card>
  );
}
