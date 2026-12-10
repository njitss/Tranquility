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
      <Badge variant="status" tone="ok" aria-label="100% Completed">
        <Icon icon={Check} size="xs" />
        <span>100%</span>
        <span className="sr-only">Completed</span>
      </Badge>
    );
  }

  return <Badge variant="count">{book.progressPercent}%</Badge>;
}
