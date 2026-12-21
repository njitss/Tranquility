import {
  Button,
  ChevronDown,
  ChevronRight,
  Icon,
  IconButton,
  Input,
  Plus,
  cn,
} from "@tranquility/design-system";
import type { AppRoute, Collection, CollectionIcon } from "@tranquility/shared";
import type { DragEvent, FormEvent, RefObject } from "react";
import {
  type CollectionTreeNode,
  MAX_COLLECTION_DEPTH,
  MAX_COLLECTION_INDENT_STEPS,
} from "../../lib/collection-tree.js";
import { CollectionIcon as CollectionIconRenderer } from "../CollectionIcon.js";
import { CollectionIconFormButton } from "../CollectionIconFormButton.js";
import { CollectionOptionsMenu } from "./CollectionOptionsMenu.js";
import { InlineCollectionComposer } from "./InlineCollectionComposer.js";

export interface CollectionTreeDropTarget {
  kind: "collection" | "top-level";
  collectionId?: string;
  valid: boolean;
}

export interface CollectionTreeProps {
  nodes: readonly CollectionTreeNode[];
  depth?: number;
  activeRoute: AppRoute;
  activeCollectionId: string | null;
  renamingCollectionId: string | null;
  renameName: string;
  renameIcon: CollectionIcon | null;
  renaming: boolean;
  createIcon: CollectionIcon | null;
  creatingCollection: boolean;
  creatingParentId: string | null;
  collectionName: string;
  submitting: boolean;
  collapsedCollectionIds: ReadonlySet<string>;
  draggingCollectionId: string | null;
  draggingBooksActive: boolean;
  dragTarget: CollectionTreeDropTarget | null;
  movingCollection: Collection | null;
  moving: boolean;
  dragMoveInFlight: boolean;
  creationInputRef: RefObject<HTMLInputElement>;
  onSelectCollection: (collectionId: string) => void;
  onToggleCollectionExpanded: (collectionId: string) => void;
  onRenameNameChange: (value: string) => void;
  onRenameSubmit: (event: FormEvent<HTMLFormElement>, collectionId: string) => Promise<void> | void;
  onCloseRenameForm: () => void;
  onOpenIconPicker: (collectionId: string) => void;
  onOpenCreateIconPicker: () => void;
  onOpenRenameIconPicker: () => void;
  onOpenRenameForm: (collection: Collection) => void;
  onOpenCreationForm: (parentId: string | null) => void;
  onCloseCreationForm: () => void;
  onCollectionNameChange: (value: string) => void;
  onCreateSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
  onOpenMoveModal: (collection: Collection) => void;
  onDeleteCollection: (collection: Collection) => void;
  registerCollectionTrigger: (collectionId: string, node: HTMLButtonElement | null) => void;
  onCollectionDragStart: (event: DragEvent<HTMLFieldSetElement>, collectionId: string) => void;
  onCollectionDragOver: (
    event: DragEvent<HTMLFieldSetElement>,
    collectionId: string,
    hasChildren: boolean,
    expanded: boolean,
  ) => void;
  onCollectionDragLeave: (event: DragEvent<HTMLFieldSetElement>, collectionId: string) => void;
  onCollectionDrop: (event: DragEvent<HTMLFieldSetElement>, destinationId: string) => void;
  onCollectionDragEnd: (event: DragEvent<HTMLFieldSetElement>) => void;
}

export function CollectionTree({
  nodes,
  depth = 0,
  activeRoute,
  activeCollectionId,
  renamingCollectionId,
  renameName,
  renameIcon,
  renaming,
  createIcon,
  creatingCollection,
  creatingParentId,
  collectionName,
  submitting,
  collapsedCollectionIds,
  draggingCollectionId,
  draggingBooksActive,
  dragTarget,
  movingCollection,
  moving,
  dragMoveInFlight,
  creationInputRef,
  onSelectCollection,
  onToggleCollectionExpanded,
  onRenameNameChange,
  onRenameSubmit,
  onCloseRenameForm,
  onOpenIconPicker,
  onOpenCreateIconPicker,
  onOpenRenameIconPicker,
  onOpenRenameForm,
  onOpenCreationForm,
  onCloseCreationForm,
  onCollectionNameChange,
  onCreateSubmit,
  onOpenMoveModal,
  onDeleteCollection,
  registerCollectionTrigger,
  onCollectionDragStart,
  onCollectionDragOver,
  onCollectionDragLeave,
  onCollectionDrop,
  onCollectionDragEnd,
}: CollectionTreeProps) {
  return (
    <>
      {nodes.map((node) => {
        const { collection, children } = node;
        const isActive = activeRoute === "library" && activeCollectionId === collection.id;
        const isRenaming = renamingCollectionId === collection.id;
        const isCreatingInside = creatingCollection && creatingParentId === collection.id;
        const canCreateInside = depth < MAX_COLLECTION_DEPTH - 1;
        const hasChildren = children.length > 0;
        const expanded = !collapsedCollectionIds.has(collection.id);
        const isDragging = draggingCollectionId === collection.id;
        const dropState =
          (draggingCollectionId !== null || draggingBooksActive) &&
          dragTarget?.kind === "collection" &&
          dragTarget.collectionId === collection.id
            ? dragTarget.valid
              ? "valid"
              : "invalid"
            : null;
        return (
          <li key={collection.id} className="min-w-0">
            <fieldset
              aria-label={`Collection ${collection.name}`}
              data-drop-target={dropState ?? undefined}
              draggable={!isRenaming && !movingCollection && !moving && !dragMoveInFlight}
              onDragStart={(event) => onCollectionDragStart(event, collection.id)}
              onDragOver={(event) =>
                onCollectionDragOver(event, collection.id, hasChildren, expanded)
              }
              onDragLeave={(event) => onCollectionDragLeave(event, collection.id)}
              onDrop={(event) => onCollectionDrop(event, collection.id)}
              onDragEnd={onCollectionDragEnd}
              className="flex flex-col border-0 p-0 m-0 min-w-0"
            >
              {isRenaming ? (
                <form
                  onSubmit={(event) => void onRenameSubmit(event, collection.id)}
                  className={cn(
                    "flex flex-col gap-gutter-xs px-gutter-xs py-0.5 rounded-sm",
                    dropState === "valid" && "ring-2 ring-primary/60 bg-primary/10",
                    dropState === "invalid" && "ring-2 ring-error/60 bg-error-container/40",
                  )}
                >
                  <div className="flex items-center gap-gutter-xs">
                    <div className="min-w-0 flex-1">
                      <Input
                        aria-label="Collection name"
                        placeholder="Collection name"
                        value={renameName}
                        onChange={(event) => onRenameNameChange(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            onCloseRenameForm();
                          }
                        }}
                        autoFocus
                        disabled={renaming}
                      />
                    </div>
                    <CollectionIconFormButton
                      icon={renameIcon}
                      disabled={renaming}
                      onClick={onOpenRenameIconPicker}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-gutter-xs">
                    <Button
                      type="button"
                      variant="tertiary"
                      size="sm"
                      onClick={onCloseRenameForm}
                      disabled={renaming}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={renaming || !renameName.trim()}
                    >
                      Save
                    </Button>
                  </div>
                </form>
              ) : (
                <div
                  className={cn(
                    "group flex items-center gap-0.5 rounded-sm",
                    isDragging && "opacity-50",
                    dropState === "valid" && "ring-2 ring-primary/60 bg-primary/10",
                    dropState === "invalid" && "ring-2 ring-error/60 bg-error-container/40",
                  )}
                >
                  {hasChildren ? (
                    <IconButton
                      variant="ghost"
                      size="xs"
                      type="button"
                      aria-label={`${expanded ? "Collapse" : "Expand"} ${collection.name}`}
                      aria-expanded={expanded}
                      onClick={() => onToggleCollectionExpanded(collection.id)}
                      className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Icon icon={expanded ? ChevronDown : ChevronRight} size="xs" />
                    </IconButton>
                  ) : (
                    <span aria-hidden="true" className="w-5 h-6 shrink-0" />
                  )}
                  <div
                    className={cn(
                      "flex-1 min-w-0 rounded-sm flex items-center transition-colors duration-state-change",
                      isActive
                        ? "bg-surface-container text-on-surface"
                        : "text-on-surface-variant hover:bg-surface-container/70 hover:text-on-surface",
                    )}
                  >
                    <Button
                      size="unstyled"
                      variant="utility"
                      type="button"
                      aria-label={`Change icon for Collection ${collection.name}`}
                      aria-haspopup="dialog"
                      title="Change icon"
                      onClick={() => onOpenIconPicker(collection.id)}
                      className="pl-gutter-sm pr-1 py-1.5 rounded-l-sm inline-flex items-center justify-center shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <CollectionIconRenderer
                        icon={collection.icon}
                        size="sm"
                        className={
                          isActive && collection.icon === null ? "text-primary" : undefined
                        }
                      />
                    </Button>
                    <Button
                      size="unstyled"
                      variant="utility"
                      type="button"
                      onClick={() => onSelectCollection(collection.id)}
                      aria-current={isActive ? "page" : undefined}
                      className="flex-1 min-w-0 pl-1 pr-gutter-sm py-1.5 rounded-r-sm inline-flex items-center justify-start text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                    >
                      <span className="font-ui text-ui-md truncate">{collection.name}</span>
                    </Button>
                  </div>
                  <CollectionOptionsMenu
                    collection={collection}
                    canCreateInside={canCreateInside}
                    onRename={onOpenRenameForm}
                    onChangeIcon={(target) => onOpenIconPicker(target.id)}
                    onCreateInside={(target) => onOpenCreationForm(target.id)}
                    onMove={onOpenMoveModal}
                    onDelete={onDeleteCollection}
                    registerTrigger={registerCollectionTrigger}
                  />
                  {canCreateInside ? (
                    <IconButton
                      variant="ghost"
                      size="xs"
                      type="button"
                      aria-label={`New Collection Inside ${collection.name}`}
                      title="New Collection Inside"
                      onClick={() => onOpenCreationForm(collection.id)}
                      className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-primary shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Icon icon={Plus} size="xs" />
                    </IconButton>
                  ) : null}
                </div>
              )}
            </fieldset>
            {hasChildren && expanded ? (
              <ul
                className={cn(
                  "m-0 list-none flex flex-col gap-0.5",
                  depth < MAX_COLLECTION_INDENT_STEPS ? "pl-gutter-md" : "pl-0",
                )}
              >
                <CollectionTree
                  nodes={children}
                  depth={depth + 1}
                  activeRoute={activeRoute}
                  activeCollectionId={activeCollectionId}
                  renamingCollectionId={renamingCollectionId}
                  renameName={renameName}
                  renameIcon={renameIcon}
                  renaming={renaming}
                  createIcon={createIcon}
                  creatingCollection={creatingCollection}
                  creatingParentId={creatingParentId}
                  collectionName={collectionName}
                  submitting={submitting}
                  collapsedCollectionIds={collapsedCollectionIds}
                  draggingCollectionId={draggingCollectionId}
                  draggingBooksActive={draggingBooksActive}
                  dragTarget={dragTarget}
                  movingCollection={movingCollection}
                  moving={moving}
                  dragMoveInFlight={dragMoveInFlight}
                  creationInputRef={creationInputRef}
                  onSelectCollection={onSelectCollection}
                  onToggleCollectionExpanded={onToggleCollectionExpanded}
                  onRenameNameChange={onRenameNameChange}
                  onRenameSubmit={onRenameSubmit}
                  onCloseRenameForm={onCloseRenameForm}
                  onOpenIconPicker={onOpenIconPicker}
                  onOpenCreateIconPicker={onOpenCreateIconPicker}
                  onOpenRenameIconPicker={onOpenRenameIconPicker}
                  onOpenRenameForm={onOpenRenameForm}
                  onOpenCreationForm={onOpenCreationForm}
                  onCloseCreationForm={onCloseCreationForm}
                  onCollectionNameChange={onCollectionNameChange}
                  onCreateSubmit={onCreateSubmit}
                  onOpenMoveModal={onOpenMoveModal}
                  onDeleteCollection={onDeleteCollection}
                  registerCollectionTrigger={registerCollectionTrigger}
                  onCollectionDragStart={onCollectionDragStart}
                  onCollectionDragOver={onCollectionDragOver}
                  onCollectionDragLeave={onCollectionDragLeave}
                  onCollectionDrop={onCollectionDrop}
                  onCollectionDragEnd={onCollectionDragEnd}
                />
              </ul>
            ) : null}
            {isCreatingInside && canCreateInside ? (
              <InlineCollectionComposer
                variant="nested"
                value={collectionName}
                submitting={submitting}
                icon={createIcon}
                onChooseIcon={onOpenCreateIconPicker}
                inputRef={creationInputRef}
                className={
                  depth < MAX_COLLECTION_INDENT_STEPS ? "pl-gutter-md pr-gutter-xs" : "px-gutter-xs"
                }
                onChange={onCollectionNameChange}
                onSubmit={onCreateSubmit}
                onCancel={onCloseCreationForm}
              />
            ) : null}
          </li>
        );
      })}
    </>
  );
}
