import { Button, Text } from "@tranquility/design-system";
import type { Book } from "@tranquility/shared";

export interface RemoveBookConfirmDialogProps {
  book: Book;
  open: boolean;
  removing: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void> | void;
}

export function RemoveBookConfirmDialog({
  book,
  open,
  removing,
  onOpenChange,
  onConfirm,
}: RemoveBookConfirmDialogProps) {
  if (!open) {
    return null;
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/40 p-gutter-lg">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="Remove Book"
        className="w-full max-w-sm rounded-lg bg-surface-container-lowest dark:bg-surface-container-low border border-outline-variant p-panel-padding shadow-lg flex flex-col gap-gutter-md"
      >
        <div className="flex flex-col gap-gutter-xs">
          <Text as="h3" variant="title-md">
            Remove &ldquo;{book.title}&rdquo;?
          </Text>
          <Text variant="ui-md" tone="muted">
            This removes the book and its annotations from your Library. You can re-import the EPUB
            file later.
          </Text>
        </div>
        <div className="flex items-center justify-end gap-gutter-sm">
          <Button variant="tertiary" disabled={removing} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={removing} onClick={() => void onConfirm()}>
            Remove
          </Button>
        </div>
      </div>
    </div>
  );
}
