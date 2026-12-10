import { BookOpen, Button, Icon, ProgressBar, cn } from "@tranquility/design-system";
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
 * Compact tinted spotlight banner highlighting the most recently read book with direct resume action.
 */
export function ContinueReadingCard({ book, onResume }: ContinueReadingCardProps) {
  const tone = COVER_TONE_STYLES[book.coverTone];
  const coverUrl = getBookCoverUrl(book);

  return (
    <section
      aria-label="Continue Reading"
      className="p-gutter-lg rounded-lg bg-[#597D58]/[0.06] dark:bg-[#597D58]/[0.15] flex flex-wrap items-center justify-between gap-gutter-lg"
    >
      <div className="flex items-center gap-gutter-lg min-w-0 flex-1">
        <div
          aria-hidden={!coverUrl}
          className={cn(
            "w-16 h-24 rounded-sm overflow-hidden shrink-0 border flex flex-col justify-between",
            coverUrl ? "p-0" : "p-2",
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
              <span className="w-5 h-0.5 rounded-full bg-current opacity-80" />
              <div className="flex flex-col gap-1">
                <span className="w-full h-0.5 rounded-full bg-current opacity-90" />
                <span className="w-3/4 h-0.5 rounded-full bg-current opacity-75" />
                <span className="w-1/2 h-0.5 rounded-full bg-current opacity-60" />
              </div>
            </>
          )}
        </div>

        <div className="flex flex-col gap-1 min-w-0 max-w-xl">
          <div className="flex items-center gap-gutter-sm">
            <span className="font-label text-label-sm uppercase text-on-primary-container dark:text-primary">
              Continue Reading
            </span>
            <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
              {formatChapterProgress(book)}
            </span>
          </div>

          <h2 className="m-0 font-headline text-title-lg text-on-surface truncate">
            {book.title} — {book.author}
          </h2>

          {book.resumeQuote ? (
            <p className="m-0 font-body italic text-ui-md text-on-surface-variant truncate">
              &ldquo;{book.resumeQuote}&rdquo;
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-gutter-lg shrink-0">
        <div className="hidden sm:flex items-center gap-gutter-sm">
          <ProgressBar
            value={book.progressPercent}
            aria-label={`${book.title} reading progress`}
            className="w-28"
          />
          <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
            {book.progressPercent}%
          </span>
        </div>

        <Button
          variant="primary"
          onClick={() => onResume(book.id)}
          aria-label={`Resume ${book.title}`}
          className="gap-1.5 px-gutter-md py-2 text-label-md"
        >
          <Icon icon={BookOpen} size="sm" />
          <span>Resume</span>
        </Button>
      </div>
    </section>
  );
}
