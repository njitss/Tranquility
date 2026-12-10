import {
  BookOpen,
  Check,
  Folder,
  Icon,
  MoreHorizontal,
  Popover,
  Text,
} from "@tranquility/design-system";
import type { Book, Collection } from "@tranquility/shared";
import { useRef, useState } from "react";

export interface BookOptionsMenuProps {
  book: Book;
  collections: readonly Collection[];
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
}

/**
 * Popover action menu for opening a book in Reading Room or assigning it to a Collection.
 */
export function BookOptionsMenu({
  book,
  collections,
  onOpenBook,
  onAssignCollection,
}: BookOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [pendingCollectionId, setPendingCollectionId] = useState<string | null>(null);
  const anchorRef = useRef<HTMLButtonElement | null>(null);

  const handleAssign = async (collectionId: string) => {
    if (pendingCollectionId) {
      return;
    }
    setPendingCollectionId(collectionId);
    try {
      await onAssignCollection(book.id, collectionId);
      setOpen(false);
    } finally {
      setPendingCollectionId(null);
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
            Add to Collection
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
                  onClick={() => void handleAssign(collection.id)}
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
      </Popover>
    </div>
  );
}
