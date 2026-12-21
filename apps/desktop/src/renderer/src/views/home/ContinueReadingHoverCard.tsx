import { ArrowRight, Button, Icon, Text } from "@tranquility/design-system";
import type { Book } from "@tranquility/shared";
import { COVER_TONE_STYLES } from "../library/coverTones.js";

export interface ContinueReadingHoverCardProps {
  book: Book;
  onResume: (bookId: string) => void;
}

function formatChapterMetadata(book: Book): string {
  const chapter = book.chapters.find((item) => item.id === book.currentChapterId);
  const pageReadout = `p. ${book.currentPage} of ${book.totalPages}`;
  return chapter ? `${chapter.title} · ${pageReadout}` : pageReadout;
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
  const progressPercent = clampProgressPercent(book.progressPercent);
  const chapterMetadata = formatChapterMetadata(book);

  return (
    <Button
      variant="utility"
      size="unstyled"
      onClick={() => onResume(book.id)}
      aria-label={`Continue reading ${book.title} by ${book.author}, ${progressPercent}% complete`}
      className="tq-glass group/card relative flex w-full items-stretch justify-start gap-gutter-sm overflow-hidden rounded-lg border border-outline-variant/70 p-gutter-sm pr-gutter-md text-left font-ui shadow-glass"
    >
      <span
        aria-hidden="true"
        style={{ backgroundColor: tone.background, color: tone.foreground }}
        className="relative flex h-(--tq-layout-home-hover-card-spine-height) w-(--tq-layout-home-hover-card-spine-width) shrink-0 items-center justify-center overflow-hidden rounded-sm shadow-card"
      >
        <span className="absolute inset-y-0 left-0 w-1 bg-current opacity-20" />
        <span className="flex w-1/2 flex-col gap-1 opacity-75">
          <span className="h-0.5 w-full rounded-full bg-current" />
          <span className="h-0.5 w-2/3 rounded-full bg-current" />
        </span>
      </span>

      <span className="flex min-w-0 flex-1 flex-col gap-gutter-xs">
        <span className="flex min-w-0 items-center justify-between gap-gutter-sm">
          <Text as="span" variant="label-sm" tone="primary" className="truncate">
            Continue Reading
          </Text>
          <Text
            as="span"
            variant="mono-sm"
            className="shrink-0 leading-none text-on-surface-variant"
          >
            {progressPercent}%
          </Text>
        </span>
        <Text as="span" variant="title-md" className="truncate font-headline text-on-surface">
          {book.title}
        </Text>
        <Text as="span" variant="ui-sm" tone="muted" className="truncate">
          {book.author}
        </Text>
        <Text as="span" variant="mono-sm" tone="muted" className="truncate">
          {chapterMetadata}
        </Text>
      </span>

      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center self-center rounded-full border border-outline-variant/60 p-gutter-xs text-on-surface-variant transition-[transform,color] duration-state-change ease-state-change group-hover/card:translate-x-0.5 group-hover/card:text-primary"
      >
        <Icon icon={ArrowRight} size="sm" />
      </span>

      <span
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-(--tq-layout-home-hover-card-progress-height) overflow-hidden bg-surface-container-high"
      >
        <span
          className="block h-full rounded-full bg-primary"
          style={{ width: `${progressPercent}%` }}
        />
      </span>
    </Button>
  );
}
