import {
  BookOpen,
  Button,
  Check,
  Folder,
  Icon,
  MoreHorizontal,
  Popover,
  Text,
  Trash2,
} from "@tranquility/design-system";
import type { Book, Collection } from "@tranquility/shared";
import { useRef, useState } from "react";

export interface BookOptionsMenuProps {
  book: Book;
  collections: readonly Collection[];
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onUnassignCollection?: (bookId: string, collectionId: string) => Promise<void> | void;
  onRemoveBook?: (bookId: string) => Promise<void> | void;
}

/**
 * Popover action menu for opening a book in Reading Room, assigning it to a Collection, or removing it.
 */
export function BookOptionsMenu({
  book,
  collections,
  onOpenBook,
  onAssignCollection,
  onUnassignCollection,
  onRemoveBook,
}: BookOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [pendingCollectionId, setPendingCollectionId] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);

  const handleToggleCollection = async (collection: Collection) => {
    if (pendingCollectionId) {
      return;
    }
    const assigned = book.collectionIds.includes(collection.id);
    if (assigned && !onUnassignCollection) {
      return;
    }
    setPendingCollectionId(collection.id);
    try {
      if (assigned) {
        await onUnassignCollection?.(book.id, collection.id);
      } else {
        await onAssignCollection(book.id, collection.id);
      }
    } catch {
      // Caller surfaces non-blocking error feedback.
    } finally {
      setPendingCollectionId(null);
      setOpen(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!onRemoveBook || removing) {
      return;
    }
    setRemoving(true);
    try {
      await onRemoveBook(book.id);
    } catch {
      // Caller surfaces non-blocking error feedback.
    } finally {
      setRemoving(false);
      setConfirmingRemove(false);
    }
  };

  return (
    <div className="relative">
      <button
        ref={anchorRef}
        type="button"
        aria-label="Book options"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center justify-center h-6 w-6 rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon icon={MoreHorizontal} size="md" />
      </button>

      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        aria-label="Book options"
        className="absolute right-0 bottom-10 z-30 w-60 p-gutter-sm flex flex-col gap-gutter-xs"
      >
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onOpenBook(book.id);
          }}
          className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={BookOpen} size="xs" />
          <span>Open in Reading Room</span>
        </button>

        <div className="border-t border-outline-variant pt-gutter-xs mt-0.5 flex flex-col gap-gutter-xs">
          <Text as="p" variant="label-sm" tone="muted" className="px-gutter-sm py-0.5">
            Collections
          </Text>
          {collections.length === 0 ? (
            <Text variant="ui-md" tone="muted" className="px-gutter-sm py-1">
              No collections yet
            </Text>
          ) : (
            collections.map((collection) => {
              const assigned = book.collectionIds.includes(collection.id);
              return (
                <button
                  key={collection.id}
                  type="button"
                  disabled={pendingCollectionId !== null}
                  aria-pressed={assigned}
                  aria-label={`${assigned ? "Remove from" : "Add to"} ${collection.name}`}
                  onClick={() => void handleToggleCollection(collection)}
                  className="w-full flex items-center justify-between gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <span className="inline-flex items-center gap-gutter-sm min-w-0">
                    <Icon icon={Folder} size="xs" />
                    <span className="truncate">{collection.name}</span>
                  </span>
                  {assigned ? <Icon icon={Check} size="xs" className="text-primary" /> : null}
                </button>
              );
            })
          )}
        </div>

        {onRemoveBook ? (
          <div className="border-t border-outline-variant pt-gutter-xs mt-0.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setConfirmingRemove(true);
              }}
              className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-error hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={Trash2} size="xs" />
              <span>Remove Book</span>
            </button>
          </div>
        ) : null}
      </Popover>

      {confirmingRemove ? (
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
                This removes the book and its annotations from your Library. You can re-import the
                EPUB file later.
              </Text>
            </div>
            <div className="flex items-center justify-end gap-gutter-sm">
              <Button
                variant="tertiary"
                disabled={removing}
                onClick={() => setConfirmingRemove(false)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={removing}
                onClick={() => void handleConfirmRemove()}
              >
                Remove
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
