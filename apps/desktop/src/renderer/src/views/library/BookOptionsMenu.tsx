import {
  ArrowRight,
  BookOpen,
  Button,
  Check,
  ChevronRight,
  Folder,
  FolderOpen,
  Icon,
  Input,
  MoreHorizontal,
  PenLine,
  Plus,
  Popover,
  Text,
  Trash2,
  X,
  cn,
} from "@tranquility/design-system";
import type { Book, Collection, UpdateBookInput } from "@tranquility/shared";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  type CollectionTreeNode,
  MAX_COLLECTION_INDENT_STEPS,
  buildCollectionTree,
} from "../../lib/collection-tree.js";
import { BookDetailsModal } from "./BookDetailsModal.js";

export interface BookOptionsMenuProps {
  book: Book;
  collections: readonly Collection[];
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onUnassignCollection?: (bookId: string, collectionId: string) => Promise<void> | void;
  onCreateCollection?: (name: string) => Promise<Collection> | Collection;
  onUpdateBook?: (bookId: string, patch: UpdateBookInput) => Promise<Book> | Book;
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
  onCreateCollection,
  onUpdateBook,
  onRemoveBook,
}: BookOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [collectionMenuOpen, setCollectionMenuOpen] = useState(false);
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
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
  };

  const closeCollectionCreation = () => {
    restoreNewCollectionFocusRef.current = true;
    setCreatingCollection(false);
    setNewCollectionName("");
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
      const created = await onCreateCollection(trimmed);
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

  const renderCollectionOptions = (
    nodes: readonly CollectionTreeNode[],
    depth: number,
  ): ReactNode => (
    <ul
      className={cn(
        "m-0 list-none flex flex-col gap-0.5",
        depth === 0 ? "p-0" : depth <= MAX_COLLECTION_INDENT_STEPS ? "pl-gutter-md" : "pl-0",
      )}
    >
      {nodes.map((node) => {
        const { collection, children } = node;
        const assigned = book.collectionIds.includes(collection.id);
        return (
          <li key={collection.id} className="min-w-0">
            <button
              type="button"
              aria-disabled={pendingCollectionId !== null || submittingCollection}
              aria-label={`${assigned ? "Remove from" : "Add to"} ${collection.name}`}
              onClick={() => void handleToggleCollection(collection)}
              className="w-full flex items-center justify-between gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer aria-disabled:opacity-55 aria-disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span className="inline-flex items-center gap-gutter-sm min-w-0">
                <Icon
                  icon={depth === 0 ? FolderOpen : ArrowRight}
                  size="xs"
                  className={depth === 0 ? undefined : "text-on-surface-variant"}
                />
                <span className="truncate">{collection.name}</span>
              </span>
              {assigned ? (
                <span className="inline-flex items-center gap-1 shrink-0">
                  <Icon icon={Check} size="xs" className="text-primary" />
                  <span className="font-label text-label-sm uppercase text-on-surface-variant">
                    Remove
                  </span>
                </span>
              ) : null}
            </button>
            {children.length > 0 ? renderCollectionOptions(children, depth + 1) : null}
          </li>
        );
      })}
    </ul>
  );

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

        <Popover
          open={collectionMenuOpen}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              resetSubmenu();
            } else {
              openCollectionSubmenu();
            }
          }}
          anchorRef={collectionMenuAnchorRef}
          aria-label="Add to Collection"
          onMouseEnter={cancelSubmenuClose}
          onMouseLeave={scheduleCollectionSubmenuClose}
          className="absolute left-full top-0 ml-2 z-40 w-64 p-gutter-sm flex flex-col gap-gutter-xs"
        >
          <div className="px-gutter-sm py-0.5 flex items-center justify-between gap-gutter-xs">
            <Text as="p" variant="label-sm" tone="muted">
              Add to Collection
            </Text>
            <button
              type="button"
              aria-label="Close menu"
              title="Close menu"
              onClick={() => {
                resetSubmenu();
                collectionMenuAnchorRef.current?.focus();
              }}
              className="w-5 h-5 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={X} size="xs" />
            </button>
          </div>
          {collections.length === 0 ? (
            <Text variant="ui-md" tone="muted" className="px-gutter-sm py-1">
              No collections yet
            </Text>
          ) : (
            renderCollectionOptions(collectionTree, 0)
          )}

          {onCreateCollection ? (
            <div className="border-t border-outline-variant pt-gutter-xs mt-0.5">
              {creatingCollection ? (
                <form
                  onSubmit={(event) => void handleCreateCollection(event)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      cancelCollectionCreation();
                    }
                  }}
                  className="flex flex-col gap-gutter-xs px-gutter-xs pb-1"
                >
                  <Input
                    ref={newCollectionInputRef}
                    aria-label="New Collection name"
                    placeholder="Collection name"
                    value={newCollectionName}
                    onChange={(event) => setNewCollectionName(event.target.value)}
                    autoFocus
                    disabled={submittingCollection}
                  />
                  <div className="flex items-center justify-end gap-gutter-xs">
                    <Button
                      type="button"
                      variant="tertiary"
                      size="sm"
                      disabled={submittingCollection}
                      onClick={cancelCollectionCreation}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={submittingCollection || !newCollectionName.trim()}
                    >
                      Create
                    </Button>
                  </div>
                </form>
              ) : (
                <button
                  ref={newCollectionButtonRef}
                  type="button"
                  aria-label="New Collection"
                  aria-disabled={submittingCollection}
                  onClick={() => {
                    if (submittingCollection) {
                      return;
                    }
                    setCreatingCollection(true);
                  }}
                  className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-primary hover:bg-surface-container cursor-pointer aria-disabled:opacity-55 aria-disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <Icon icon={Plus} size="xs" />
                  <span>New Collection</span>
                </button>
              )}
            </div>
          ) : null}
        </Popover>
      </Popover>

      {onUpdateBook ? (
        <BookDetailsModal
          book={book}
          open={editDetailsOpen}
          onOpenChange={setEditDetailsOpen}
          onSave={onUpdateBook}
        />
      ) : null}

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
