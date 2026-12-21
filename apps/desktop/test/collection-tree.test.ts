import type { Collection } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import {
  buildCollectionTree,
  canCreateCollectionInside,
  canMoveCollectionToParent,
  collectionDepth,
  collectionSubtreeHeight,
} from "../src/renderer/src/lib/collection-tree.js";

function collection(
  id: string,
  parentId: string | null,
  createdAt = "2026-01-01T00:00:00.000Z",
): Collection {
  return { id, name: id, parentId, icon: null, createdAt };
}

const nestedCollections: Collection[] = [
  collection("level-1", null, "2026-01-01T00:00:00.000Z"),
  collection("level-2", "level-1", "2026-01-02T00:00:00.000Z"),
  collection("level-3", "level-2", "2026-01-03T00:00:00.000Z"),
  collection("level-4", "level-3", "2026-01-04T00:00:00.000Z"),
];

describe("collection-tree depth helpers", () => {
  it("builds parent, child, grandchild, and root leaf Collections in creation order", () => {
    const tree = buildCollectionTree([
      {
        id: "col-root-leaf",
        name: "test",
        parentId: null,
        createdAt: "2026-12-01T00:00:03.000Z",
      },
      {
        id: "col-harry-potter",
        name: "Harry Potter",
        parentId: "col-fiction",
        createdAt: "2026-12-01T00:00:01.000Z",
      },
      {
        id: "col-fiction",
        name: "Fiction",
        parentId: null,
        createdAt: "2026-12-01T00:00:00.000Z",
      },
      {
        id: "col-nested-leaf",
        name: "test",
        parentId: "col-harry-potter",
        createdAt: "2026-12-01T00:00:02.000Z",
      },
    ]);

    const [fiction, rootLeaf] = tree;
    expect(tree.map((node) => node.collection.name)).toEqual(["Fiction", "test"]);
    expect(fiction?.children.map((node) => node.collection.name)).toEqual(["Harry Potter"]);
    expect(fiction?.children[0]?.children.map((node) => node.collection.name)).toEqual(["test"]);
    expect(fiction?.children[0]?.children[0]?.children).toEqual([]);
    expect(rootLeaf?.children).toEqual([]);
  });

  it("computes 1-based depths and subtree heights for nested Collections", () => {
    expect(collectionDepth(nestedCollections, "level-1")).toBe(1);
    expect(collectionDepth(nestedCollections, "level-3")).toBe(3);
    expect(collectionDepth(nestedCollections, "level-4")).toBe(4);
    expect(collectionSubtreeHeight(nestedCollections, "level-1")).toBe(4);
    expect(collectionSubtreeHeight(nestedCollections, "level-2")).toBe(3);
    expect(collectionSubtreeHeight(nestedCollections, "level-4")).toBe(1);
  });

  it("only allows creating child Collections below levels 1 and 2", () => {
    expect(canCreateCollectionInside(nestedCollections, "level-1")).toBe(true);
    expect(canCreateCollectionInside(nestedCollections, "level-2")).toBe(true);
    expect(canCreateCollectionInside(nestedCollections, "level-3")).toBe(false);
    expect(canCreateCollectionInside(nestedCollections, "level-4")).toBe(false);
  });

  it("accounts for the moved subtree height when checking destination parents", () => {
    const collections = [
      collection("root-a", null, "2026-01-01T00:00:00.000Z"),
      collection("child-a", "root-a", "2026-01-02T00:00:00.000Z"),
      collection("grandchild-a", "child-a", "2026-01-03T00:00:00.000Z"),
      collection("root-b", null, "2026-01-04T00:00:00.000Z"),
      collection("child-b", "root-b", "2026-01-05T00:00:00.000Z"),
      collection("grandchild-b", "child-b", "2026-01-06T00:00:00.000Z"),
    ];

    expect(canMoveCollectionToParent(collections, "grandchild-a", null)).toBe(true);
    expect(canMoveCollectionToParent(collections, "grandchild-a", "child-b")).toBe(true);
    expect(canMoveCollectionToParent(collections, "grandchild-a", "grandchild-b")).toBe(false);
    expect(canMoveCollectionToParent(collections, "child-a", "root-b")).toBe(true);
    expect(canMoveCollectionToParent(collections, "child-a", "child-b")).toBe(false);
    expect(canMoveCollectionToParent(collections, "child-a", null)).toBe(true);
    expect(canMoveCollectionToParent(nestedCollections, "level-1", null)).toBe(false);
    expect(canMoveCollectionToParent(nestedCollections, "level-3", null)).toBe(true);
    expect(canMoveCollectionToParent(nestedCollections, "level-4", null)).toBe(true);
  });

  it("rejects self and descendant destinations", () => {
    const collections = [
      collection("root-a", null, "2026-01-01T00:00:00.000Z"),
      collection("child-a", "root-a", "2026-01-02T00:00:00.000Z"),
    ];

    expect(canMoveCollectionToParent(collections, "root-a", "root-a")).toBe(false);
    expect(canMoveCollectionToParent(collections, "root-a", "child-a")).toBe(false);
    expect(canMoveCollectionToParent(collections, "child-a", "child-a")).toBe(false);
  });
});
