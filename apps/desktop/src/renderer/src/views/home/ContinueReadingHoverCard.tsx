import { ArrowRight, Button, Icon, Text, cn } from "@tranquility/design-system";
import type { Book } from "@tranquility/shared";
import { formatHoverCardMetadata } from "../../lib/continue-reading.js";
import { BookCoverImage } from "../library/BookCoverImage.js";
import { COVER_TONE_STYLES, getBookCoverUrl } from "../library/coverTones.js";

export interface ContinueReadingHoverCardProps {
  book: Book;
  onResume: (bookId: string) => void;
}

function clampProgressPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, value));
}

/**
 * Minimal floating Continue Reading card anchored below the Library pill. It reveals on hover or
 * keyboard focus within the Library pill group and resumes the active book directly.
 */
export function ContinueReadingHoverCard({ book, onResume }: ContinueReadingHoverCardProps) {
  const tone = COVER_TONE_STYLES[book.coverTone];
  const coverUrl = getBookCoverUrl(book);
  const progressPercent = clampProgressPercent(book.progressPercent);
  const metadata = formatHoverCardMetadata(book);

  return (
    <Button
      variant="utility"
      size="unstyled"
      onClick={() => onResume(book.id)}
      aria-label={`Continue reading ${book.title} by ${book.author}, ${progressPercent}% complete`}
      className="group/card flex w-full flex-col items-stretch justify-start gap-0 overflow-hidden rounded-card border border-outline-variant/85 bg-surface-card p-0 text-left font-ui shadow-card transition-colors duration-state-change ease-state-change hover:border-primary/60 active:scale-100"
    >
      <span className="flex items-center gap-3 px-3.5 py-3">
        <span
          aria-hidden={!coverUrl}
          style={{ backgroundColor: tone.background, color: tone.foreground }}
          className={cn(
            "flex h-(--tq-layout-home-hover-card-spine-height) w-(--tq-layout-home-hover-card-spine-width) shrink-0 overflow-hidden rounded-sm border border-outline-variant/40 shadow-card",
            coverUrl ? "p-0" : "flex-col justify-between p-1",
          )}
        >
          {coverUrl ? (
            <BookCoverImage src={coverUrl} alt={`${book.title} cover`} />
          ) : (
            <>
              <span className="h-0.5 w-2.5 rounded-full bg-current opacity-75" />
              <span className="flex flex-col gap-0.5">
                <span className="h-0.5 w-full rounded-full bg-current opacity-90" />
                <span className="h-0.5 w-2/3 rounded-full bg-current opacity-70" />
              </span>
            </>
          )}
        </span>

        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center justify-between gap-2">
            <Text
              as="span"
              variant="label-sm"
              tone="primary"
              className="font-semibold tracking-wider"
            >
              Continue Reading
            </Text>
            <Text as="span" variant="mono-sm" className="text-on-surface-variant">
              {progressPercent}%
            </Text>
          </span>
          <Text
            as="span"
            variant="ui-md"
            className="truncate font-headline leading-snug font-semibold text-on-surface"
          >
            {book.title}
          </Text>
          <Text as="span" variant="ui-sm" tone="muted" className="truncate leading-tight">
            {metadata}
          </Text>
        </span>

        <Icon
          icon={ArrowRight}
          size="sm"
          className="shrink-0 text-on-surface-variant/70 transition-[transform,color] duration-state-change ease-state-change group-hover/card:translate-x-0.5 group-hover/card:text-primary"
        />
      </span>

      <span
        aria-hidden="true"
        className="block h-(--tq-layout-home-hover-card-progress-height) w-full bg-surface-container-high"
      >
        <span className="block h-full bg-primary" style={{ width: `${progressPercent}%` }} />
      </span>
    </Button>
  );
}
