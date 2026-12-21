import {
  BookOpen,
  ChevronRight,
  Folder,
  Icon,
  IconButton,
  MenuItem,
  MoreHorizontal,
  PenLine,
  Popover,
  Trash2,
  cn,
  tokens,
} from "@tranquility/design-system";
import type { Book, Collection, CollectionIcon, UpdateBookInput } from "@tranquility/shared";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { CollectionIconPickerModal } from "../../components/CollectionIconPickerModal.js";
import { buildCollectionTree } from "../../lib/collection-tree.js";
import { AddToCollectionSubmenu } from "./AddToCollectionSubmenu.js";
import { BookDetailsModal } from "./BookDetailsModal.js";
import type { CollectionMembershipState } from "./CollectionAssignmentTree.js";

export interface BookOptionsMenuProps {
  book: Book;
  collections: readonly Collection[];
  selected?: boolean;
  selectedBooks?: readonly Book[];
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onUnassignCollection?: (bookId: string, collectionId: string) => Promise<void> | void;
  onAssignBooksToCollection?: (
    bookIds: readonly string[],
    collectionId: string,
  ) => Promise<void> | void;
  onUnassignBooksFromCollection?: (
    bookIds: readonly string[],
    collectionId: string,
  ) => Promise<void> | void;
  onCreateCollection?: (
    name: string,
    icon?: CollectionIcon | null,
  ) => Promise<Collection> | Collection;
  onUpdateBook?: (bookId: string, patch: UpdateBookInput) => Promise<Book> | Book;
  onEditBook?: (book: Book) => void;
  onDeleteBooks?: (bookIds: readonly string[]) => Promise<void> | void;
  contextMenuPoint?: { x: number; y: number } | null;
  onContextMenuClose?: () => void;
  showTrigger?: boolean;
  primaryColor?: string;
}

/**
 * Popover action menu for opening a book in Reading Room, assigning books to Collections, or deleting them.
 */
export function BookOptionsMenu({
  book,
  collections,
  selected = false,
  selectedBooks = [],
  onOpenBook,
  onAssignCollection,
  onUnassignCollection,
  onAssignBooksToCollection,
  onUnassignBooksFromCollection,
  onCreateCollection,
  onUpdateBook,
  onEditBook,
  onDeleteBooks,
  contextMenuPoint = null,
  onContextMenuClose,
  showTrigger = true,
  primaryColor = tokens.light.primary,
}: BookOptionsMenuProps) {
  const [buttonOpen, setButtonOpen] = useState(false);
  const [collectionMenuOpen, setCollectionMenuOpen] = useState(false);
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [newCollectionIcon, setNewCollectionIcon] = useState<CollectionIcon | null>(null);
  const [newCollectionIconPickerOpen, setNewCollectionIconPickerOpen] = useState(false);
  const [submittingCollection, setSubmittingCollection] = useState(false);
  const [pendingCollectionId, setPendingCollectionId] = useState<string | null>(null);
  const [editDetailsOpen, setEditDetailsOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const collectionMenuAnchorRef = useRef<HTMLButtonElement | null>(null);
  const newCollectionButtonRef = useRef<HTMLButtonElement | null>(null);
  const newCollectionInputRef = useRef<HTMLInputElement | null>(null);
  const restoreNewCollectionFocusRef = useRef(false);
  const restoreNewCollectionInputFocusRef = useRef(false);
  const submenuCloseTimerRef = useRef<number | null>(null);

  const contextMenuOpen = contextMenuPoint !== null;
  const open = contextMenuOpen || buttonOpen;
  const bulkSelection = selected && selectedBooks.length > 1 ? selectedBooks : null;
  const isBulk = bulkSelection !== null;
  const targetBooks = bulkSelection ?? [book];
  const targetBookIds = targetBooks.map((targetBook) => targetBook.id);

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

  const closeMenu = () => {
    setButtonOpen(false);
    onContextMenuClose?.();
    resetSubmenu();
  };

  const handleMainOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      closeMenu();
      return;
    }
    if (!contextMenuOpen) {
      setButtonOpen(true);
    }
  };

  const handleToggleCollection = async (
    collection: Collection,
    state: CollectionMembershipState,
  ) => {
    if (pendingCollectionId || submittingCollection) {
      return;
    }
    if (bulkSelection) {
      const bookIds = bulkSelection
        .filter((targetBook) =>
          state === "all"
            ? targetBook.collectionIds.includes(collection.id)
            : !targetBook.collectionIds.includes(collection.id),
        )
        .map((targetBook) => targetBook.id);
      if (
        bookIds.length === 0 ||
        (state === "all" ? !onUnassignBooksFromCollection : !onAssignBooksToCollection)
      ) {
        return;
      }
      setPendingCollectionId(collection.id);
      try {
        if (state === "all") {
          await onUnassignBooksFromCollection?.(bookIds, collection.id);
        } else {
          await onAssignBooksToCollection?.(bookIds, collection.id);
        }
      } catch {
        // Caller surfaces non-blocking error feedback.
      } finally {
        setPendingCollectionId(null);
      }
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
      if (isBulk) {
        await onAssignBooksToCollection?.(targetBookIds, created.id);
      } else {
        await onAssignCollection(book.id, created.id);
      }
    } catch {
      if (!collectionCreated) {
        restoreNewCollectionInputFocusRef.current = true;
      }
      // Caller surfaces non-blocking error feedback.
    } finally {
      setSubmittingCollection(false);
    }
  };

  const handleDeleteBooks = () => {
    if (!onDeleteBooks) {
      return;
    }
    const bookIds = targetBookIds;
    closeMenu();
    void onDeleteBooks(bookIds);
  };

  const collectionTree = useMemo(() => buildCollectionTree(collections), [collections]);

  return (
    <div className="relative" data-book-options-menu="true">
      {showTrigger ? (
        <IconButton
          variant="ghost"
          size="sm"
          ref={anchorRef}
          aria-label="Book options"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => handleMainOpenChange(!open)}
        >
          <Icon icon={MoreHorizontal} size="md" />
        </IconButton>
      ) : null}

      <Popover
        open={open}
        onOpenChange={handleMainOpenChange}
        anchorRef={showTrigger ? anchorRef : undefined}
        aria-label="Book options"
        closeOnEscape={!newCollectionIconPickerOpen}
        closeOnOutsideClick={!newCollectionIconPickerOpen}
        className={cn(
          "z-30 w-60 p-gutter-sm flex flex-col gap-gutter-xs",
          contextMenuOpen ? "fixed" : "absolute right-0 bottom-10",
        )}
        style={
          contextMenuOpen && contextMenuPoint
            ? { left: contextMenuPoint.x, top: contextMenuPoint.y }
            : undefined
        }
      >
        <MenuItem
          icon={BookOpen}
          disabled={isBulk}
          onClick={() => {
            if (isBulk) {
              return;
            }
            closeMenu();
            onOpenBook(book.id);
          }}
        >
          Open in Reading Room
        </MenuItem>

        {onUpdateBook ? (
          <MenuItem
            icon={PenLine}
            disabled={isBulk}
            onClick={() => {
              if (isBulk) {
                return;
              }
              closeMenu();
              if (onEditBook) {
                onEditBook(book);
                return;
              }
              setEditDetailsOpen(true);
            }}
          >
            Edit Book Details
          </MenuItem>
        ) : null}

        <div className="border-t border-outline-variant pt-gutter-xs mt-0.5">
          <MenuItem
            ref={collectionMenuAnchorRef}
            icon={Folder}
            trailing={<Icon icon={ChevronRight} size="xs" className="text-on-surface-variant" />}
            aria-haspopup="dialog"
            aria-expanded={collectionMenuOpen}
            onMouseEnter={openCollectionSubmenu}
            onMouseLeave={scheduleCollectionSubmenuClose}
            onClick={openCollectionSubmenu}
          >
            Add to Collection
          </MenuItem>
        </div>

        {onDeleteBooks ? (
          <div className="border-t border-outline-variant pt-gutter-xs mt-0.5">
            <MenuItem icon={Trash2} tone="danger" onClick={handleDeleteBooks}>
              {isBulk ? "Delete Books" : "Delete Book"}
            </MenuItem>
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
          books={targetBooks}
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
    </div>
  );
}
