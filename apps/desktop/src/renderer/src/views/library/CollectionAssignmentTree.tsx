import {
  ArrowRight,
  Button,
  Check,
  FolderOpen,
  Icon,
  Input,
  Minus,
  cn,
} from "@tranquility/design-system";
import type { Book, Collection } from "@tranquility/shared";
import { CollectionIcon as CollectionIconRenderer } from "../../components/CollectionIcon.js";
import { type CollectionTreeNode, MAX_COLLECTION_INDENT_STEPS } from "../../lib/collection-tree.js";

export type CollectionMembershipState = "all" | "some" | "none";

export interface CollectionAssignmentTreeProps {
  nodes: readonly CollectionTreeNode[];
  depth?: number;
  books: readonly Book[];
  pendingCollectionId: string | null;
  submittingCollection: boolean;
  onToggleCollection: (
    collection: Collection,
    state: CollectionMembershipState,
  ) => Promise<void> | void;
}

function getMembershipState(
  books: readonly Book[],
  collectionId: string,
): CollectionMembershipState {
  let assignedCount = 0;
  for (const book of books) {
    if (book.collectionIds.includes(collectionId)) {
      assignedCount += 1;
    }
  }
  if (books.length > 0 && assignedCount === books.length) {
    return "all";
  }
  return assignedCount > 0 ? "some" : "none";
}

export function CollectionAssignmentTree({
  nodes,
  depth = 0,
  books,
  pendingCollectionId,
  submittingCollection,
  onToggleCollection,
}: CollectionAssignmentTreeProps) {
  const bulk = books.length > 1;
  const busy = pendingCollectionId !== null || submittingCollection;

  return (
    <ul
      className={cn(
        "m-0 list-none flex flex-col gap-0.5",
        depth === 0 ? "p-0" : depth <= MAX_COLLECTION_INDENT_STEPS ? "pl-gutter-md" : "pl-0",
      )}
    >
      {nodes.map((node) => {
        const { collection, children } = node;
        const membership = getMembershipState(books, collection.id);
        if (bulk) {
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
                htmlFor={`collection-assignment-${collection.id}`}
                className={cn(
                  "w-full flex items-center justify-between gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-within:outline-2 focus-within:outline-primary",
                  busy && "opacity-55 cursor-not-allowed",
                )}
              >
                <Input
                  id={`collection-assignment-${collection.id}`}
                  type="checkbox"
                  checked={membership === "all"}
                  aria-checked={checked}
                  aria-disabled={busy}
                  aria-label={actionLabel}
                  onChange={() => {
                    if (!busy) {
                      void onToggleCollection(collection, membership);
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
              {children.length > 0 ? (
                <CollectionAssignmentTree
                  nodes={children}
                  depth={depth + 1}
                  books={books}
                  pendingCollectionId={pendingCollectionId}
                  submittingCollection={submittingCollection}
                  onToggleCollection={onToggleCollection}
                />
              ) : null}
            </li>
          );
        }

        const assigned = membership === "all";
        return (
          <li key={collection.id} className="min-w-0">
            <Button
              size="unstyled"
              variant="utility"
              type="button"
              aria-disabled={busy}
              aria-label={`${assigned ? "Remove from" : "Add to"} ${collection.name}`}
              onClick={() => void onToggleCollection(collection, assigned ? "all" : "none")}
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
                books={books}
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
