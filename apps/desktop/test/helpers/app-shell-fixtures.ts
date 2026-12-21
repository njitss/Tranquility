import { createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import type { Book, Collection, TranquilityBridge } from "@tranquility/shared";
import { vi } from "vitest";
import { createTestBridge, installTestBridge } from "./bridge-factory.js";
import { TEST_BOOKS } from "./library-fixtures.js";

export async function openCollectionOptions(row: HTMLElement, collectionName: string) {
  const trigger = within(row).getByRole("button", {
    name: `Collection options ${collectionName}`,
  });
  fireEvent.click(trigger);
  const menu = await screen.findByRole("dialog", {
    name: `Collection options ${collectionName}`,
  });
  return { trigger, menu };
}

export function testCollection(
  id: string,
  name: string,
  parentId: string | null,
  createdAt: string,
): Collection {
  return { id, name, parentId, icon: null, createdAt };
}

export function createDragDataTransfer(): DataTransfer {
  const store = new Map<string, string>();
  return {
    dropEffect: "none",
    effectAllowed: "all",
    setData: (format: string, value: string) => {
      store.set(format, value);
    },
    getData: (format: string) => store.get(format) ?? "",
    clearData: () => {
      store.clear();
    },
    setDragImage: () => {},
    files: [],
    items: [],
    types: [],
  } as unknown as DataTransfer;
}

export function dispatchDragOver(element: Element, dataTransfer: DataTransfer): Event {
  const event = createEvent.dragOver(element, { dataTransfer });
  fireEvent(element, event);
  return event;
}

export function renderLibraryShell(ui: Parameters<typeof render>[0]) {
  const result = render(ui);
  fireEvent.click(screen.getByRole("button", { name: /Expand sidebar/i }));
  fireEvent.click(screen.getByRole("button", { name: /^All Books/ }));
  return result;
}

export function testBook(
  id: string,
  title: string,
  collectionIds: string[],
  overrides: Partial<Book> = {},
): Book {
  const base = TEST_BOOKS[0];
  if (!base) {
    throw new Error("Expected TEST_BOOKS fixture");
  }
  return {
    ...base,
    id,
    title,
    collectionIds,
    ...overrides,
  };
}

export function installBridgeMock(overrides: Partial<TranquilityBridge> = {}) {
  const mockBridge = createTestBridge({
    openBookWindow: vi.fn(async () => {}),
    onLibraryChanged: vi.fn(() => () => {}),
    ...overrides,
  });
  const restore = installTestBridge(mockBridge);
  return { mockBridge, restore };
}
