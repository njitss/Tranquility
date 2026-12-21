import { Check, Folder, Icon, Input, cn } from "@tranquility/design-system";
import type { Collection } from "@tranquility/shared";
import {
  type CollectionTreeNode,
  MAX_COLLECTION_DEPTH,
  MAX_COLLECTION_INDENT_STEPS,
  canMoveCollectionToParent,
} from "../../lib/collection-tree.js";
import { CollectionIcon as CollectionIconRenderer } from "../CollectionIcon.js";

export interface MoveDestinationTreeProps {
  nodes: readonly CollectionTreeNode[];
  depth?: number;
  movingCollection: Collection;
  collections: readonly Collection[];
  moveDestination: string | null;
  moveDestinationGroupName: string;
  moving: boolean;
  onMoveDestinationChange: (destinationId: string) => void;
}

export function MoveDestinationTree({
  nodes,
  depth = 0,
  movingCollection,
  collections,
  moveDestination,
  moveDestinationGroupName,
  moving,
  onMoveDestinationChange,
}: MoveDestinationTreeProps) {
  return (
    <>
      {nodes.map((node) => {
        const { collection, children } = node;
        if (collection.id === movingCollection.id) {
          return null;
        }
        const selected = moveDestination === collection.id;
        const isCurrentParent = movingCollection.parentId === collection.id;
        const destinationAllowed =
          isCurrentParent ||
          canMoveCollectionToParent(collections, movingCollection.id, collection.id);
        const destinationDisabled = moving || !destinationAllowed;
        return (
          <li key={collection.id} className="min-w-0">
            <label
              htmlFor={`move-destination-${collection.id}`}
              title={
                destinationAllowed
                  ? undefined
                  : `Collections can be nested up to ${MAX_COLLECTION_DEPTH} levels.`
              }
              className={cn(
                "w-full px-2.5 py-1.5 rounded-sm flex items-center justify-between gap-gutter-sm text-left transition-colors duration-state-change focus-within:outline-2 focus-within:outline-primary",
                selected ? "bg-primary/10 text-on-surface" : "text-on-surface-variant",
                destinationDisabled
                  ? "opacity-60 cursor-not-allowed"
                  : "hover:bg-surface-container cursor-pointer",
              )}
            >
              <Input
                id={`move-destination-${collection.id}`}
                type="radio"
                name={moveDestinationGroupName}
                value={collection.id}
                checked={selected}
                onChange={() => {
                  if (destinationAllowed) {
                    onMoveDestinationChange(collection.id);
                  }
                }}
                disabled={destinationDisabled}
                className="sr-only"
              />
              <span className="flex items-center gap-gutter-sm min-w-0">
                {collection.icon ? (
                  <CollectionIconRenderer icon={collection.icon} size="sm" />
                ) : (
                  <Icon icon={Folder} size="sm" className={selected ? "text-primary" : undefined} />
                )}
                <span className="font-ui text-ui-md truncate">{collection.name}</span>
              </span>
              {selected ? <Icon icon={Check} size="xs" className="text-primary shrink-0" /> : null}
            </label>
            {children.length > 0 ? (
              <ul
                className={cn(
                  "m-0 list-none flex flex-col gap-0.5",
                  depth < MAX_COLLECTION_INDENT_STEPS ? "pl-gutter-md" : "pl-0",
                )}
              >
                <MoveDestinationTree
                  nodes={children}
                  depth={depth + 1}
                  movingCollection={movingCollection}
                  collections={collections}
                  moveDestination={moveDestination}
                  moveDestinationGroupName={moveDestinationGroupName}
                  moving={moving}
                  onMoveDestinationChange={onMoveDestinationChange}
                />
              </ul>
            ) : null}
          </li>
        );
      })}
    </>
  );
}
