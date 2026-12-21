import {
  AlertCircle,
  Button,
  Check,
  Folder,
  Icon,
  Input,
  Modal,
  Text,
  cn,
} from "@tranquility/design-system";
import type { Collection } from "@tranquility/shared";
import {
  type CollectionTreeNode,
  MAX_COLLECTION_DEPTH,
  canMoveCollectionToParent,
} from "../../lib/collection-tree.js";
import { MoveDestinationTree } from "./MoveDestinationTree.js";

export interface MoveCollectionDialogProps {
  movingCollection: Collection | null;
  collections: readonly Collection[];
  collectionTree: readonly CollectionTreeNode[];
  moveDestination: string | null;
  moveDestinationGroupName: string;
  moving: boolean;
  moveError: boolean;
  onMoveDestinationChange: (destination: string | null) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function MoveCollectionDialog({
  movingCollection,
  collections,
  collectionTree,
  moveDestination,
  moveDestinationGroupName,
  moving,
  moveError,
  onMoveDestinationChange,
  onCancel,
  onConfirm,
}: MoveCollectionDialogProps) {
  if (!movingCollection) {
    return null;
  }
  const currentMoveParentId = movingCollection.parentId ?? null;
  const canMoveToTopLevel =
    currentMoveParentId === null ||
    canMoveCollectionToParent(collections, movingCollection.id, null);
  const selectedMoveDestinationAllowed =
    moveDestination === currentMoveParentId ||
    canMoveCollectionToParent(collections, movingCollection.id, moveDestination);
  const topLevelMoveDisabled = moving || !canMoveToTopLevel;

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !moving) {
          onCancel();
        }
      }}
      aria-label={`Move Collection ${movingCollection.name}`}
      closeOnEscape={!moving}
      closeOnBackdropClick={!moving}
    >
      <div className="flex flex-col gap-gutter-xs">
        <Text as="h3" variant="title-md">
          Move Collection…
        </Text>
        <Text variant="ui-md" tone="muted">
          Choose a new parent for {movingCollection.name}.
        </Text>
      </div>
      <div
        role="radiogroup"
        aria-label="Destination collection"
        className="tq-nested-card p-2 bg-surface-container-low flex flex-col gap-0.5"
      >
        <label
          htmlFor="move-destination-top-level"
          title={
            canMoveToTopLevel
              ? undefined
              : `Collections can be nested up to ${MAX_COLLECTION_DEPTH} levels.`
          }
          className={cn(
            "w-full px-2.5 py-1.5 rounded-sm flex items-center justify-between gap-gutter-sm text-left transition-colors duration-state-change focus-within:outline-2 focus-within:outline-primary",
            moveDestination === null ? "bg-primary/10 text-on-surface" : "text-on-surface-variant",
            topLevelMoveDisabled
              ? "opacity-60 cursor-not-allowed"
              : "hover:bg-surface-container cursor-pointer",
          )}
        >
          <Input
            id="move-destination-top-level"
            type="radio"
            name={moveDestinationGroupName}
            value=""
            checked={moveDestination === null}
            onChange={() => {
              if (canMoveToTopLevel) {
                onMoveDestinationChange(null);
              }
            }}
            disabled={topLevelMoveDisabled}
            className="sr-only"
          />
          <span className="flex items-center gap-gutter-sm min-w-0">
            <Icon
              icon={Folder}
              size="sm"
              className={moveDestination === null ? "text-primary" : undefined}
            />
            <span className="font-ui text-ui-md truncate">Top level</span>
          </span>
          {moveDestination === null ? (
            <Icon icon={Check} size="xs" className="text-primary shrink-0" />
          ) : null}
        </label>
        <ul className="m-0 p-0 list-none flex flex-col gap-0.5">
          <MoveDestinationTree
            nodes={collectionTree}
            movingCollection={movingCollection}
            collections={collections}
            moveDestination={moveDestination}
            moveDestinationGroupName={moveDestinationGroupName}
            moving={moving}
            onMoveDestinationChange={onMoveDestinationChange}
          />
        </ul>
      </div>
      {moveError ? (
        <div
          role="alert"
          className="px-3 py-2 rounded-default bg-error-container/70 border border-error/30 flex items-center gap-2"
        >
          <Icon icon={AlertCircle} size="xs" className="text-error shrink-0" />
          <span className="font-ui text-ui-sm text-on-error-container">
            Unable to move Collection.
          </span>
        </div>
      ) : null}
      <div className="flex items-center justify-end gap-gutter-sm">
        <Button variant="tertiary" onClick={onCancel} disabled={moving}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={
            moving || moveDestination === currentMoveParentId || !selectedMoveDestinationAllowed
          }
          onClick={onConfirm}
        >
          {moving ? "Moving…" : "Move"}
        </Button>
      </div>
    </Modal>
  );
}
