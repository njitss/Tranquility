import {
  ArrowRight,
  Button,
  Check,
  Folder,
  FolderOpen,
  Icon,
  IconButton,
  Input,
  Minus,
  Plus,
  Popover,
  Text,
  Trash2,
  X,
  cn,
  tokens,
} from "@tranquility/design-system";
import type { Book, Collection, CollectionIcon } from "@tranquility/shared";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { CollectionIcon as CollectionIconRenderer } from "../../components/CollectionIcon.js";
import { CollectionIconFormButton } from "../../components/CollectionIconFormButton.js";
import { CollectionIconPickerModal } from "../../components/CollectionIconPickerModal.js";
import {
  type CollectionTreeNode,
  MAX_COLLECTION_INDENT_STEPS,
  buildCollectionTree,
} from "../../lib/collection-tree.js";

export interface BookSelectionBarProps {
  selectedBooks: readonly Book[];
  collections: readonly Collection[];
  onClear: () => void;
  onDeleteBooks: () => void;
  onAssignCollection: (bookIds: readonly string[], collectionId: string) => Promise<void> | void;
  onUnassignCollection: (bookIds: readonly string[], collectionId: string) => Promise<void> | void;
  onCreateCollection: (
    name: string,
    icon?: CollectionIcon | null,
  ) => Promise<Collection> | Collection;
  primaryColor?: string;
}

type MembershipState = "all" | "some" | "none";

/**
 * Compact toolbar for clearing a multi-book selection or updating Collection membership for it.
 */
export function BookSelectionBar({
  selectedBooks,
  collections,
  onClear,
  onDeleteBooks,
  onAssignCollection,
  onUnassignCollection,
  onCreateCollection,
  primaryColor = tokens.light.primary,
}: BookSelectionBarProps) {
  const [collectionMenuOpen, setCollectionMenuOpen] = useState(false);
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [newCollectionIcon, setNewCollectionIcon] = useState<CollectionIcon | null>(null);
  const [newCollectionIconPickerOpen, setNewCollectionIconPickerOpen] = useState(false);
  const [submittingCollection, setSubmittingCollection] = useState(false);
  const [pendingCollectionId, setPendingCollectionId] = useState<string | null>(null);
  const collectionMenuAnchorRef = useRef<HTMLButtonElement | null>(null);
  const newCollectionButtonRef = useRef<HTMLButtonElement | null>(null);
  const newCollectionInputRef = useRef<HTMLInputElement | null>(null);
  const restoreNewCollectionFocusRef = useRef(false);
  const restoreNewCollectionInputFocusRef = useRef(false);

  const selectedCount = selectedBooks.length;
  const selectedBookLabel = `${selectedCount} selected ${selectedCount === 1 ? "book" : "books"}`;
  const deleteLabel = selectedCount === 1 ? "Delete Book" : "Delete Books";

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

  const resetMenu = () => {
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

  const getMembershipState = (collectionId: string): MembershipState => {
    let assignedCount = 0;
    for (const book of selectedBooks) {
      if (book.collectionIds.includes(collectionId)) {
        assignedCount += 1;
      }
    }
    if (selectedCount > 0 && assignedCount === selectedCount) {
      return "all";
    }
    return assignedCount > 0 ? "some" : "none";
  };

  const handleToggleCollection = async (collectionId: string, state: MembershipState) => {
    if (pendingCollectionId || submittingCollection) {
      return;
    }
    const bookIds = selectedBooks
      .filter((book) =>
        state === "all"
          ? book.collectionIds.includes(collectionId)
          : !book.collectionIds.includes(collectionId),
      )
      .map((book) => book.id);
    if (bookIds.length === 0) {
      return;
    }
    setPendingCollectionId(collectionId);
    try {
      if (state === "all") {
        await onUnassignCollection(bookIds, collectionId);
      } else {
        await onAssignCollection(bookIds, collectionId);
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
    if (!trimmed || submittingCollection) {
      return;
    }
    const bookIds = selectedBooks.map((book) => book.id);
    setSubmittingCollection(true);
    let collectionCreated = false;
    try {
      const created = await onCreateCollection(trimmed, newCollectionIcon);
      collectionCreated = true;
      closeCollectionCreation();
      await onAssignCollection(bookIds, created.id);
    } catch {
      if (!collectionCreated) {
        restoreNewCollectionInputFocusRef.current = true;
      }
      // Caller surfaces non-blocking error feedback.
    } finally {
      setSubmittingCollection(false);
    }
  };

  const collectionTree = useMemo(() => buildCollectionTree(collections), [collections]);
  const collectionBusy = pendingCollectionId !== null || submittingCollection;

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
        const membership = getMembershipState(collection.id);
        const checked = membership === "all" ? true : membership === "some" ? "mixed" : false;
        const actionLabel =
          membership === "all"
            ? `Remove all selected books from ${collection.name}`
            : membership === "some"
              ? `Add missing selected books to ${collection.name}`
              : `Add all selected books to ${collection.name}`;
        return (
          <li key={collection.id} className="min-w-0">
            <label
              htmlFor={`book-selection-collection-${collection.id}`}
              className={cn(
                "w-full flex items-center justify-between gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-within:outline-2 focus-within:outline-primary",
                collectionBusy && "opacity-55 cursor-not-allowed",
              )}
            >
              <Input
                id={`book-selection-collection-${collection.id}`}
                type="checkbox"
                checked={membership === "all"}
                aria-checked={checked}
                aria-disabled={collectionBusy}
                aria-label={actionLabel}
                onChange={() => {
                  if (!collectionBusy) {
                    void handleToggleCollection(collection.id, membership);
                  }
                }}
                className="sr-only"
              />
              <span className="inline-flex items-center gap-gutter-sm min-w-0">
                {collection.icon ? (
                  <CollectionIconRenderer icon={collection.icon} size="xs" />
                ) : (
                  <Icon
                    icon={depth === 0 ? FolderOpen : ArrowRight}
                    size="xs"
                    className={depth === 0 ? undefined : "text-on-surface-variant"}
                  />
                )}
                <span className="truncate">{collection.name}</span>
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border",
                  membership === "none"
                    ? "border-outline-variant"
                    : "border-primary bg-primary text-on-primary",
                )}
              >
                {membership === "all" ? <Icon icon={Check} size="xs" /> : null}
                {membership === "some" ? <Icon icon={Minus} size="xs" /> : null}
              </span>
            </label>
            {children.length > 0 ? renderCollectionOptions(children, depth + 1) : null}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div
      role="toolbar"
      aria-label="Book selection actions"
      data-book-selection-bar="true"
      className="flex items-center justify-between gap-gutter-md rounded-lg border border-outline-variant bg-surface-container-low px-panel-padding py-gutter-sm"
    >
      <span className="font-label text-label-md text-on-surface">{selectedCount} selected</span>
      <div className="flex items-center gap-gutter-sm">
        <div className="relative">
          <Button
            variant="secondary"
            size="sm"
            ref={collectionMenuAnchorRef}
            type="button"
            aria-label={`Add to Collection for ${selectedBookLabel}`}
            aria-haspopup="dialog"
            aria-expanded={collectionMenuOpen}
            onClick={() => setCollectionMenuOpen(true)}
          >
            <Icon icon={Folder} size="sm" />
            <span>Add to Collection</span>
          </Button>

          <Popover
            open={collectionMenuOpen}
            onOpenChange={(nextOpen) => {
              if (nextOpen) {
                setCollectionMenuOpen(true);
              } else {
                resetMenu();
              }
            }}
            anchorRef={collectionMenuAnchorRef}
            aria-label={`Add to Collection for ${selectedBookLabel}`}
            closeOnEscape={!newCollectionIconPickerOpen}
            closeOnOutsideClick={!newCollectionIconPickerOpen}
            className="absolute right-0 top-full mt-2 z-30 w-64 p-gutter-sm flex flex-col gap-gutter-xs"
          >
            <div className="px-gutter-sm py-0.5 flex items-center justify-between gap-gutter-xs">
              <Text as="p" variant="label-sm" tone="muted">
                Add to Collection
              </Text>
              <IconButton
                variant="ghost"
                size="xs"
                type="button"
                aria-label="Close Add to Collection menu"
                title="Close Add to Collection menu"
                onClick={() => {
                  resetMenu();
                  collectionMenuAnchorRef.current?.focus();
                }}
                className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
              >
                <Icon icon={X} size="xs" />
              </IconButton>
            </div>

            {collections.length === 0 ? (
              <Text variant="ui-md" tone="muted" className="px-gutter-sm py-1">
                No collections yet
              </Text>
            ) : (
              renderCollectionOptions(collectionTree, 0)
            )}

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
                  <div className="flex items-center gap-gutter-xs">
                    <div className="min-w-0 flex-1">
                      <Input
                        ref={newCollectionInputRef}
                        aria-label="New Collection name"
                        placeholder="Collection name"
                        value={newCollectionName}
                        onChange={(event) => setNewCollectionName(event.target.value)}
                        autoFocus
                        disabled={submittingCollection}
                      />
                    </div>
                    <CollectionIconFormButton
                      icon={newCollectionIcon}
                      disabled={submittingCollection}
                      onClick={() => setNewCollectionIconPickerOpen(true)}
                    />
                  </div>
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
                <Button
                  size="unstyled"
                  variant="utility"
                  ref={newCollectionButtonRef}
                  type="button"
                  aria-label="New Collection for selected books"
                  aria-disabled={collectionBusy}
                  onClick={() => {
                    if (collectionBusy) {
                      return;
                    }
                    setCreatingCollection(true);
                  }}
                  className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-primary hover:bg-surface-container cursor-pointer aria-disabled:opacity-55 aria-disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <Icon icon={Plus} size="xs" />
                  <span>New Collection</span>
                </Button>
              )}
            </div>
          </Popover>
        </div>

        <Button
          variant="utility"
          size="sm"
          type="button"
          aria-label={`${deleteLabel} for ${selectedBookLabel}`}
          onClick={onDeleteBooks}
          className="text-error hover:bg-error-container/40"
        >
          <Icon icon={Trash2} size="sm" />
          <span>{deleteLabel}</span>
        </Button>

        <Button
          variant="utility"
          size="sm"
          type="button"
          aria-label={`Clear selection of ${selectedBookLabel}`}
          onClick={onClear}
        >
          Clear
        </Button>
      </div>

      {newCollectionIconPickerOpen && creatingCollection ? (
        <CollectionIconPickerModal
          collectionName={newCollectionName.trim() || "New Collection"}
          icon={newCollectionIcon}
          primaryColor={primaryColor}
          onApply={setNewCollectionIcon}
          onClose={() => setNewCollectionIconPickerOpen(false)}
        />
      ) : null}
    </div>
  );
}
