import { fireEvent, screen, within } from "@testing-library/react";
import type {
  Book,
  Collection,
  CreateCollectionInput,
  LibraryRepository,
  LibrarySeedData,
  ListBooksQuery,
  UpdateBookInput,
} from "@tranquility/shared";
import { vi } from "vitest";
import { TEST_BOOKS, createTestLibraryRepository } from "./library-fixtures.js";

export function testCollection(
  id: string,
  name: string,
  parentId: string | null,
  createdAt: string,
): Collection {
  return { id, name, parentId, icon: null, createdAt };
}

export function makeTestBook(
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

export function createFakeRepository(overrides?: Partial<LibrarySeedData>) {
  const inner = createTestLibraryRepository(overrides);
  const listBooks = vi.fn((query?: ListBooksQuery) => inner.listBooks(query));
  const listCollections = vi.fn(() => inner.listCollections());
  const assignBookToCollection = vi.fn((bookId: string, collectionId: string) =>
    inner.assignBookToCollection(bookId, collectionId),
  );
  const assignBooksToCollection = vi.fn((bookIds: readonly string[], collectionId: string) =>
    inner.assignBooksToCollection(bookIds, collectionId),
  );
  const unassignBookFromCollection = vi.fn((bookId: string, collectionId: string) =>
    inner.unassignBookFromCollection(bookId, collectionId),
  );
  const unassignBooksFromCollection = vi.fn((bookIds: readonly string[], collectionId: string) =>
    inner.unassignBooksFromCollection(bookIds, collectionId),
  );
  const updateCollection = vi.fn((collectionId: string, input: { name: string }) =>
    inner.updateCollection(collectionId, input),
  );
  const deleteCollection = vi.fn((collectionId: string) => inner.deleteCollection(collectionId));
  const createCollection = vi.fn((input: CreateCollectionInput) => inner.createCollection(input));
  const updateBook = vi.fn((bookId: string, patch: UpdateBookInput) =>
    inner.updateBook(bookId, patch),
  );
  const removeBook = vi.fn((bookId: string) => inner.removeBook(bookId));
  const removeBooks = vi.fn((bookIds: readonly string[]) => inner.removeBooks(bookIds));
  const undoLastBookRemoval = vi.fn(() => inner.undoLastBookRemoval());
  const importEpub = vi.fn((filePath?: string) => inner.importEpub(filePath));
  const importEpubs = vi.fn((filePaths?: string[]) => inner.importEpubs(filePaths));

  const repository: LibraryRepository = {
    listBooks,
    getBook: (bookId) => inner.getBook(bookId),
    listCollections,
    createCollection,
    updateCollection,
    deleteCollection,
    assignBookToCollection,
    assignBooksToCollection,
    unassignBookFromCollection,
    unassignBooksFromCollection,
    updateBook,
    removeBook,
    removeBooks,
    undoLastBookRemoval,
    updateReadingProgress: (bookId, progress) => inner.updateReadingProgress(bookId, progress),
    getReaderFormatting: () => inner.getReaderFormatting(),
    updateReaderFormatting: (patch) => inner.updateReaderFormatting(patch),
    resetReaderFormatting: () => inner.resetReaderFormatting(),
    listAnnotations: (bookId) => inner.listAnnotations(bookId),
    createHighlight: (input) => inner.createHighlight(input),
    updateHighlight: (highlightId, patch) => inner.updateHighlight(highlightId, patch),
    deleteHighlight: (highlightId) => inner.deleteHighlight(highlightId),
    createNote: (input) => inner.createNote(input),
    updateNote: (noteId, patch) => inner.updateNote(noteId, patch),
    deleteNote: (noteId) => inner.deleteNote(noteId),
    createBookmark: (input) => inner.createBookmark(input),
    updateBookmark: (bookmarkId, patch) => inner.updateBookmark(bookmarkId, patch),
    deleteBookmark: (bookmarkId) => inner.deleteBookmark(bookmarkId),
    getNarrationSettings: (bookId) => inner.getNarrationSettings(bookId),
    updateNarrationSettings: (bookId, patch) => inner.updateNarrationSettings(bookId, patch),
    clearNarrationSetting: (bookId, field) => inner.clearNarrationSetting(bookId, field),
    resetNarrationSettings: (bookId) => inner.resetNarrationSettings(bookId),
    importEpub,
    importEpubs,
    lookupDefinition: (term) => inner.lookupDefinition(term),
  };

  return {
    repository,
    spies: {
      listBooks,
      listCollections,
      createCollection,
      updateCollection,
      deleteCollection,
      assignBookToCollection,
      assignBooksToCollection,
      unassignBookFromCollection,
      unassignBooksFromCollection,
      updateBook,
      removeBook,
      removeBooks,
      undoLastBookRemoval,
      importEpub,
      importEpubs,
    },
  };
}

export async function openBookCollectionMenu(card: HTMLElement) {
  fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
  const menu = await screen.findByRole("dialog", { name: "Book options" });
  fireEvent.click(within(menu).getByRole("button", { name: "Add to Collection" }));
  const collectionMenu = await screen.findByRole("dialog", { name: "Add to Collection" });
  return { menu, collectionMenu };
}

export function clickWithPointerSequence(element: HTMLElement) {
  fireEvent.mouseDown(element);
  fireEvent.click(element);
}
