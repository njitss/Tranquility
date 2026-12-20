import {
  type Collection,
  MAX_COLLECTION_DEPTH,
  getCollectionDepth as getEffectiveCollectionDepth,
  getCollectionSubtreeHeight as getEffectiveCollectionSubtreeHeight,
  resolveEffectiveCollectionParentIds,
} from "@tranquility/shared";

export { MAX_COLLECTION_DEPTH };
export const MAX_COLLECTION_INDENT_STEPS = 4;

export interface CollectionTreeNode {
  collection: Collection;
  children: CollectionTreeNode[];
}

/**
 * Builds a creation-ordered Collection tree from the flat clean Collection list.
 */
export function buildCollectionTree(collections: readonly Collection[]): CollectionTreeNode[] {
  const ordered = [...collections].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const nodesById = new Map<string, CollectionTreeNode>();
  for (const collection of ordered) {
    nodesById.set(collection.id, { collection, children: [] });
  }

  const roots: CollectionTreeNode[] = [];
  for (const collection of ordered) {
    const node = nodesById.get(collection.id);
    if (!node) {
      continue;
    }
    const parent = collection.parentId ? nodesById.get(collection.parentId) : undefined;
    if (parent && parent !== node) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

/**
 * Returns a Collection's 1-based level using effective parent links.
 */
export function collectionDepth(collections: readonly Collection[], collectionId: string): number {
  return getEffectiveCollectionDepth(
    collectionId,
    resolveEffectiveCollectionParentIds(collections),
  );
}

/**
 * Returns the number of levels occupied by a Collection and its descendants.
 */
export function collectionSubtreeHeight(
  collections: readonly Collection[],
  collectionId: string,
): number {
  return getEffectiveCollectionSubtreeHeight(
    collectionId,
    resolveEffectiveCollectionParentIds(collections),
  );
}

/**
 * Allows child Collection creation only while the parent stays below the max depth.
 */
export function canCreateCollectionInside(
  collections: readonly Collection[],
  parentId: string,
): boolean {
  return collectionDepth(collections, parentId) < MAX_COLLECTION_DEPTH;
}

/**
 * Checks whether moving a Collection and its complete subtree under a destination fits the max depth.
 */
export function canMoveCollectionToParent(
  collections: readonly Collection[],
  collectionId: string,
  destinationParentId: string | null,
): boolean {
  const effectiveParentIds = resolveEffectiveCollectionParentIds(collections);
  if (!effectiveParentIds.has(collectionId)) {
    return false;
  }
  if (destinationParentId !== null && !effectiveParentIds.has(destinationParentId)) {
    return false;
  }
  if (destinationParentId !== null) {
    let ancestorId: string | null = destinationParentId;
    const visited = new Set<string>();
    while (ancestorId !== null && !visited.has(ancestorId)) {
      if (ancestorId === collectionId) {
        return false;
      }
      visited.add(ancestorId);
      ancestorId = effectiveParentIds.get(ancestorId) ?? null;
    }
  }
  const destinationDepth =
    destinationParentId === null
      ? 0
      : getEffectiveCollectionDepth(destinationParentId, effectiveParentIds);
  const subtreeHeight = getEffectiveCollectionSubtreeHeight(collectionId, effectiveParentIds);
  return destinationDepth + subtreeHeight <= MAX_COLLECTION_DEPTH;
}
