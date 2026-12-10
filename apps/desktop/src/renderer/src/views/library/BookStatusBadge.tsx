import { Badge, Check, Icon } from "@tranquility/design-system";
import type { Book } from "@tranquility/shared";

export interface BookStatusBadgeProps {
  book: Book;
}

/**
 * Displays NEW for unopened volumes, a completed indicator at 100%, or progress percentage.
 */
export function BookStatusBadge({ book }: BookStatusBadgeProps) {
  if (book.progressPercent === 0 && book.lastOpenedAt === null) {
    return (
      <Badge variant="new" tone="primary">
        NEW
      </Badge>
    );
  }

  if (book.progressPercent >= 100) {
    return (
      <span
        aria-label="100% Completed"
        className="inline-flex items-center gap-0.5 font-mono text-mono-sm tabular-nums text-on-primary-container dark:text-primary"
      >
        <Icon icon={Check} size={14} />
        <span>100%</span>
        <span className="sr-only">Completed</span>
      </span>
    );
  }

  return (
    <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
      {book.progressPercent}%
    </span>
  );
}
