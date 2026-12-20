import { Button, Modal, Text } from "@tranquility/design-system";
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
  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && removing) {
          return;
        }
        onOpenChange(nextOpen);
      }}
      role="alertdialog"
      aria-label="Remove Book"
      closeOnEscape={!removing}
      closeOnBackdropClick={!removing}
      className="max-w-sm gap-gutter-md"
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
    </Modal>
  );
}
