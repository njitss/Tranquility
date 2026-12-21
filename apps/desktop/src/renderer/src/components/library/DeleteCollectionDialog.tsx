import { Button, Icon, Modal, Text, Trash2 } from "@tranquility/design-system";
import type { Collection } from "@tranquility/shared";

export interface DeleteCollectionDialogProps {
  deletingCollection: Collection | null;
  collections: readonly Collection[];
  deleting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function DeleteCollectionDialog({
  deletingCollection,
  collections,
  deleting,
  onClose,
  onConfirm,
}: DeleteCollectionDialogProps) {
  if (!deletingCollection) {
    return null;
  }
  const deletingChildCollections = collections.filter(
    (collection) => collection.parentId === deletingCollection.id,
  );
  const deletingParentName = deletingCollection.parentId
    ? collections.find((collection) => collection.id === deletingCollection.parentId)?.name
    : undefined;
  const deleteBody =
    deletingChildCollections.length > 0
      ? deletingParentName
        ? `This removes the Collection from your Library. Its child Collections move to “${deletingParentName}”. Books and Annotations stay in your Library.`
        : "This removes the Collection from your Library. Its child Collections move to the top level. Books and Annotations stay in your Library."
      : "This removes the Collection from your Library. Books and Annotations stay in your Library.";

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !deleting) {
          onClose();
        }
      }}
      role="alertdialog"
      aria-label="Delete Collection"
      closeOnEscape={!deleting}
      closeOnBackdropClick={!deleting}
    >
      <div className="flex items-start gap-gutter-sm">
        <span
          aria-hidden="true"
          className="w-9 h-9 rounded-full bg-error-container text-error flex items-center justify-center shrink-0"
        >
          <Icon icon={Trash2} size="sm" />
        </span>
        <div className="flex flex-col gap-gutter-xs">
          <Text as="h3" variant="title-md">
            Delete &ldquo;{deletingCollection.name}&rdquo;?
          </Text>
          <Text variant="ui-md" tone="muted">
            {deleteBody}
          </Text>
        </div>
      </div>
      <div className="flex items-center justify-end gap-gutter-sm">
        <Button variant="tertiary" disabled={deleting} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={deleting} onClick={onConfirm}>
          Delete
        </Button>
      </div>
    </Modal>
  );
}
