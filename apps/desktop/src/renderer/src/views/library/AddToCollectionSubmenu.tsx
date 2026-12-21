import { Button, Icon, Input, Plus, Popover, Text, X } from "@tranquility/design-system";
import type { Book, Collection, CollectionIcon } from "@tranquility/shared";
import type { FormEvent, RefObject } from "react";
import { CollectionIconFormButton } from "../../components/CollectionIconFormButton.js";
import type { CollectionTreeNode } from "../../lib/collection-tree.js";
import {
  CollectionAssignmentTree,
  type CollectionMembershipState,
} from "./CollectionAssignmentTree.js";

export interface AddToCollectionSubmenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  collections: readonly Collection[];
  collectionTree: readonly CollectionTreeNode[];
  canCreateCollection: boolean;
  books: readonly Book[];
  pendingCollectionId: string | null;
  submittingCollection: boolean;
  creatingCollection: boolean;
  newCollectionName: string;
  newCollectionIcon: CollectionIcon | null;
  collectionIconPickerOpen: boolean;
  onOpenNewCollectionIconPicker: () => void;
  newCollectionButtonRef: RefObject<HTMLButtonElement>;
  newCollectionInputRef: RefObject<HTMLInputElement>;
  onNewCollectionNameChange: (value: string) => void;
  onStartCollectionCreation: () => void;
  onCancelCollectionCreation: () => void;
  onCreateCollection: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
  onToggleCollection: (
    collection: Collection,
    state: CollectionMembershipState,
  ) => Promise<void> | void;
  onCloseMenu: () => void;
}

export function AddToCollectionSubmenu({
  open,
  onOpenChange,
  anchorRef,
  onMouseEnter,
  onMouseLeave,
  collections,
  collectionTree,
  canCreateCollection,
  books,
  pendingCollectionId,
  submittingCollection,
  creatingCollection,
  newCollectionName,
  newCollectionIcon,
  collectionIconPickerOpen,
  onOpenNewCollectionIconPicker,
  newCollectionButtonRef,
  newCollectionInputRef,
  onNewCollectionNameChange,
  onStartCollectionCreation,
  onCancelCollectionCreation,
  onCreateCollection,
  onToggleCollection,
  onCloseMenu,
}: AddToCollectionSubmenuProps) {
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      aria-label="Add to Collection"
      closeOnEscape={!collectionIconPickerOpen}
      closeOnOutsideClick={!collectionIconPickerOpen}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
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
          onClick={onCloseMenu}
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
        <CollectionAssignmentTree
          nodes={collectionTree}
          books={books}
          pendingCollectionId={pendingCollectionId}
          submittingCollection={submittingCollection}
          onToggleCollection={onToggleCollection}
        />
      )}

      {canCreateCollection ? (
        <div className="border-t border-outline-variant pt-gutter-xs mt-0.5">
          {creatingCollection ? (
            <form
              onSubmit={(event) => void onCreateCollection(event)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  onCancelCollectionCreation();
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
                    onChange={(event) => onNewCollectionNameChange(event.target.value)}
                    autoFocus
                    disabled={submittingCollection}
                  />
                </div>
                <CollectionIconFormButton
                  icon={newCollectionIcon}
                  disabled={submittingCollection}
                  onClick={onOpenNewCollectionIconPicker}
                />
              </div>
              <div className="flex items-center justify-end gap-gutter-xs">
                <Button
                  type="button"
                  variant="tertiary"
                  size="sm"
                  disabled={submittingCollection}
                  onClick={onCancelCollectionCreation}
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
              onClick={onStartCollectionCreation}
              className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-primary hover:bg-surface-container cursor-pointer aria-disabled:opacity-55 aria-disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={Plus} size="xs" />
              <span>New Collection</span>
            </button>
          )}
        </div>
      ) : null}
    </Popover>
  );
}
