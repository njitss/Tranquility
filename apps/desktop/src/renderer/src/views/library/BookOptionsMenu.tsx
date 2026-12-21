import {
  BookOpen,
  ChevronRight,
  Folder,
  Icon,
  MoreHorizontal,
  PenLine,
  Popover,
  Trash2,
  tokens,
} from "@tranquility/design-system";
import type { Book, Collection, CollectionIcon, UpdateBookInput } from "@tranquility/shared";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { CollectionIconPickerModal } from "../../components/CollectionIconPickerModal.js";
import { buildCollectionTree } from "../../lib/collection-tree.js";
import { AddToCollectionSubmenu } from "./AddToCollectionSubmenu.js";
import { BookDetailsModal } from "./BookDetailsModal.js";
import { RemoveBookConfirmDialog } from "./RemoveBookConfirmDialog.js";

export interface BookOptionsMenuProps {
  book: Book;
  collections: readonly Collection[];
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onUnassignCollection?: (bookId: string, collectionId: string) => Promise<void> | void;
  onCreateCollection?: (
    name: string,
    icon?: CollectionIcon | null,
  ) => Promise<Collection> | Collection;
  onUpdateBook?: (bookId: string, patch: UpdateBookInput) => Promise<Book> | Book;
  onRemoveBook?: (bookId: string) => Promise<void> | void;
  primaryColor?: string;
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
  onCreateCollection,
  onUpdateBook,
  onRemoveBook,
  primaryColor = tokens.light.primary,
}: BookOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [collectionMenuOpen, setCollectionMenuOpen] = useState(false);
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [newCollectionIcon, setNewCollectionIcon] = useState<CollectionIcon | null>(null);
  const [newCollectionIconPickerOpen, setNewCollectionIconPickerOpen] = useState(false);
  const [submittingCollection, setSubmittingCollection] = useState(false);
  const [pendingCollectionId, setPendingCollectionId] = useState<string | null>(null);
  const [editDetailsOpen, setEditDetailsOpen] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const collectionMenuAnchorRef = useRef<HTMLButtonElement | null>(null);
  const newCollectionButtonRef = useRef<HTMLButtonElement | null>(null);
  const newCollectionInputRef = useRef<HTMLInputElement | null>(null);
  const restoreNewCollectionFocusRef = useRef(false);
  const restoreNewCollectionInputFocusRef = useRef(false);
  const submenuCloseTimerRef = useRef<number | null>(null);

  const cancelSubmenuClose = () => {
    if (submenuCloseTimerRef.current !== null) {
      window.clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
  };

  useEffect(
    () => () => {
      if (submenuCloseTimerRef.current !== null) {
        window.clearTimeout(submenuCloseTimerRef.current);
      }
    },
    [],
  );

  const openCollectionSubmenu = () => {
    cancelSubmenuClose();
    setCollectionMenuOpen(true);
  };

  const scheduleCollectionSubmenuClose = () => {
    if (creatingCollection) {
      return;
    }
    cancelSubmenuClose();
    submenuCloseTimerRef.current = window.setTimeout(() => {
      submenuCloseTimerRef.current = null;
      setCollectionMenuOpen(false);
    }, 180);
  };

  const resetSubmenu = () => {
    cancelSubmenuClose();
    setCollectionMenuOpen(false);
    setCreatingCollection(false);
    setNewCollectionName("");
    setNewCollectionIcon(null);
    setNewCollectionIconPickerOpen(false);
  };

  const closeCollectionCreation = () => {
    restoreNewCollectionFocusRef.current = true;
    setCreatingCollection(false);
    setNewCollectionName("");
    setNewCollectionIcon(null);
    setNewCollectionIconPickerOpen(false);
  };

  const cancelCollectionCreation = () => {
    if (submittingCollection) {
      return;
    }
    closeCollectionCreation();
  };

  useEffect(() => {
    if (!creatingCollection && !submittingCollection && restoreNewCollectionFocusRef.current) {
      restoreNewCollectionFocusRef.current = false;
      newCollectionButtonRef.current?.focus();
    }
  }, [creatingCollection, submittingCollection]);

  useEffect(() => {
    if (!submittingCollection && creatingCollection && restoreNewCollectionInputFocusRef.current) {
      restoreNewCollectionInputFocusRef.current = false;
      newCollectionInputRef.current?.focus();
    }
  }, [submittingCollection, creatingCollection]);

  const handleMainOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      resetSubmenu();
    }
  };

  const handleToggleCollection = async (collection: Collection) => {
    if (pendingCollectionId || submittingCollection) {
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
    }
  };

  const handleCreateCollection = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = newCollectionName.trim();
    if (!onCreateCollection || !trimmed || submittingCollection) {
      return;
    }
    setSubmittingCollection(true);
    let collectionCreated = false;
    try {
      const created = await onCreateCollection(trimmed, newCollectionIcon);
      collectionCreated = true;
      closeCollectionCreation();
      await onAssignCollection(book.id, created.id);
    } catch {
      if (!collectionCreated) {
        restoreNewCollectionInputFocusRef.current = true;
      }
      // Caller surfaces non-blocking error feedback.
    } finally {
      setSubmittingCollection(false);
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

  const collectionTree = useMemo(() => buildCollectionTree(collections), [collections]);

  return (
    <div className="relative">
      <button
        ref={anchorRef}
        type="button"
        aria-label="Book options"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => handleMainOpenChange(!open)}
        className="inline-flex items-center justify-center h-6 w-6 rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon icon={MoreHorizontal} size="md" />
      </button>

      <Popover
        open={open}
        onOpenChange={handleMainOpenChange}
        anchorRef={anchorRef}
        aria-label="Book options"
        closeOnEscape={!newCollectionIconPickerOpen}
        closeOnOutsideClick={!newCollectionIconPickerOpen}
        className="absolute right-0 bottom-10 z-30 w-60 p-gutter-sm flex flex-col gap-gutter-xs"
      >
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            resetSubmenu();
            onOpenBook(book.id);
          }}
          className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={BookOpen} size="xs" />
          <span>Open in Reading Room</span>
        </button>

        {onUpdateBook ? (
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              resetSubmenu();
              setEditDetailsOpen(true);
            }}
            className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Icon icon={PenLine} size="xs" />
            <span>Edit Book Details</span>
          </button>
        ) : null}

        <div className="border-t border-outline-variant pt-gutter-xs mt-0.5">
          <button
            ref={collectionMenuAnchorRef}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={collectionMenuOpen}
            onMouseEnter={openCollectionSubmenu}
            onMouseLeave={scheduleCollectionSubmenuClose}
            onClick={openCollectionSubmenu}
            className="w-full flex items-center justify-between gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          >
            <span className="inline-flex items-center gap-gutter-sm min-w-0">
              <Icon icon={Folder} size="xs" />
              <span>Add to Collection</span>
            </span>
            <Icon icon={ChevronRight} size="xs" className="text-on-surface-variant" />
          </button>
        </div>

        {onRemoveBook ? (
          <div className="border-t border-outline-variant pt-gutter-xs mt-0.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                resetSubmenu();
                setConfirmingRemove(true);
              }}
              className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-error hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={Trash2} size="xs" />
              <span>Remove Book</span>
            </button>
          </div>
        ) : null}

        <AddToCollectionSubmenu
          open={collectionMenuOpen}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              resetSubmenu();
            } else {
              openCollectionSubmenu();
            }
          }}
          anchorRef={collectionMenuAnchorRef}
          onMouseEnter={cancelSubmenuClose}
          onMouseLeave={scheduleCollectionSubmenuClose}
          collections={collections}
          collectionTree={collectionTree}
          canCreateCollection={Boolean(onCreateCollection)}
          bookCollectionIds={book.collectionIds}
          pendingCollectionId={pendingCollectionId}
          submittingCollection={submittingCollection}
          creatingCollection={creatingCollection}
          newCollectionName={newCollectionName}
          newCollectionIcon={newCollectionIcon}
          collectionIconPickerOpen={newCollectionIconPickerOpen}
          onOpenNewCollectionIconPicker={() => setNewCollectionIconPickerOpen(true)}
          newCollectionButtonRef={newCollectionButtonRef}
          newCollectionInputRef={newCollectionInputRef}
          onNewCollectionNameChange={setNewCollectionName}
          onStartCollectionCreation={() => {
            if (submittingCollection) {
              return;
            }
            setCreatingCollection(true);
          }}
          onCancelCollectionCreation={cancelCollectionCreation}
          onCreateCollection={handleCreateCollection}
          onToggleCollection={handleToggleCollection}
          onCloseMenu={() => {
            resetSubmenu();
            collectionMenuAnchorRef.current?.focus();
          }}
        />
      </Popover>

      {newCollectionIconPickerOpen && creatingCollection ? (
        <CollectionIconPickerModal
          collectionName={newCollectionName.trim() || "New Collection"}
          icon={newCollectionIcon}
          primaryColor={primaryColor}
          onApply={setNewCollectionIcon}
          onClose={() => setNewCollectionIconPickerOpen(false)}
        />
      ) : null}

      {onUpdateBook ? (
        <BookDetailsModal
          book={book}
          open={editDetailsOpen}
          onOpenChange={setEditDetailsOpen}
          onSave={onUpdateBook}
        />
      ) : null}

      {onRemoveBook ? (
        <RemoveBookConfirmDialog
          book={book}
          open={confirmingRemove}
          removing={removing}
          onOpenChange={setConfirmingRemove}
          onConfirm={handleConfirmRemove}
        />
      ) : null}
    </div>
  );
}
