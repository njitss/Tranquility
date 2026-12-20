import type { Collection } from "@tranquility/shared";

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
