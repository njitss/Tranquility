import { ArrowRight, Button, Check, FolderOpen, Icon, cn } from "@tranquility/design-system";
import type { Collection } from "@tranquility/shared";
import { CollectionIcon as CollectionIconRenderer } from "../../components/CollectionIcon.js";
import { type CollectionTreeNode, MAX_COLLECTION_INDENT_STEPS } from "../../lib/collection-tree.js";

export interface CollectionAssignmentTreeProps {
  nodes: readonly CollectionTreeNode[];
  depth?: number;
  bookCollectionIds: readonly string[];
  pendingCollectionId: string | null;
  submittingCollection: boolean;
  onToggleCollection: (collection: Collection) => Promise<void> | void;
}

export function CollectionAssignmentTree({
  nodes,
  depth = 0,
  bookCollectionIds,
  pendingCollectionId,
  submittingCollection,
  onToggleCollection,
}: CollectionAssignmentTreeProps) {
  return (
    <ul
      className={cn(
        "m-0 list-none flex flex-col gap-0.5",
        depth === 0 ? "p-0" : depth <= MAX_COLLECTION_INDENT_STEPS ? "pl-gutter-md" : "pl-0",
      )}
    >
      {nodes.map((node) => {
        const { collection, children } = node;
        const assigned = bookCollectionIds.includes(collection.id);
        return (
          <li key={collection.id} className="min-w-0">
            <Button
              size="unstyled"
              variant="utility"
              type="button"
              aria-disabled={pendingCollectionId !== null || submittingCollection}
              aria-label={`${assigned ? "Remove from" : "Add to"} ${collection.name}`}
              onClick={() => void onToggleCollection(collection)}
              className="w-full flex items-center justify-between gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer aria-disabled:opacity-55 aria-disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
            >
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
              {assigned ? (
                <span className="inline-flex items-center gap-1 shrink-0">
                  <Icon icon={Check} size="xs" className="text-primary" />
                  <span className="font-label text-label-sm uppercase text-on-surface-variant">
                    Remove
                  </span>
                </span>
              ) : null}
            </Button>
            {children.length > 0 ? (
              <CollectionAssignmentTree
                nodes={children}
                depth={depth + 1}
                bookCollectionIds={bookCollectionIds}
                pendingCollectionId={pendingCollectionId}
                submittingCollection={submittingCollection}
                onToggleCollection={onToggleCollection}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
