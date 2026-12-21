import type { Book, Collection, CollectionIcon, UpdateBookInput } from "@tranquility/shared";
import type { DragEvent, MouseEvent } from "react";
import { BookGridCard } from "./BookGridCard.js";
import { BookListRow } from "./BookListRow.js";
import type { LibraryViewMode } from "./LibraryToolbar.js";

export interface BookCollectionProps {
  books: readonly Book[];
  viewMode: LibraryViewMode;
  collections: readonly Collection[];
  selectedBookIds: ReadonlySet<string>;
  selectedBooks: readonly Book[];
  onToggleSelected: (bookId: string) => void;
  onBookContextMenu: (book: Book, event: MouseEvent<HTMLElement>) => void;
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onUnassignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onAssignBooksToCollection: (
    bookIds: readonly string[],
    collectionId: string,
  ) => Promise<void> | void;
  onUnassignBooksFromCollection: (
    bookIds: readonly string[],
    collectionId: string,
  ) => Promise<void> | void;
  onCreateCollection: (
    name: string,
    icon?: CollectionIcon | null,
  ) => Promise<Collection> | Collection;
  onUpdateBook: (bookId: string, patch: UpdateBookInput) => Promise<Book> | Book;
  onDeleteBooks: (bookIds: readonly string[]) => Promise<void> | void;
  onDragStart?: (book: Book, event: DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
  primaryColor?: string;
}

export function BookCollection({
  books,
  viewMode,
  collections,
  selectedBookIds,
  selectedBooks,
  onToggleSelected,
  onBookContextMenu,
  onOpenBook,
  onAssignCollection,
  onUnassignCollection,
  onAssignBooksToCollection,
  onUnassignBooksFromCollection,
  onCreateCollection,
  onUpdateBook,
  onDeleteBooks,
  onDragStart,
  onDragEnd,
  primaryColor,
}: BookCollectionProps) {
  return viewMode === "grid" ? (
    <section
      aria-label="Book covers"
      className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-x-gutter-md gap-y-gutter-lg"
    >
      {books.map((book) => (
        <BookGridCard
          key={book.id}
          book={book}
          collections={collections}
          selected={selectedBookIds.has(book.id)}
          selectedBooks={selectedBooks}
          onToggleSelected={onToggleSelected}
          onBookContextMenu={onBookContextMenu}
          onOpenBook={onOpenBook}
          onAssignCollection={onAssignCollection}
          onUnassignCollection={onUnassignCollection}
          onAssignBooksToCollection={onAssignBooksToCollection}
          onUnassignBooksFromCollection={onUnassignBooksFromCollection}
          onCreateCollection={onCreateCollection}
          onUpdateBook={onUpdateBook}
          onDeleteBooks={onDeleteBooks}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          primaryColor={primaryColor}
        />
      ))}
    </section>
  ) : (
    <section
      aria-label="Book list"
      className="rounded-lg bg-surface-container-lowest dark:bg-surface-container-low border border-outline-variant overflow-visible"
    >
      <ul
        aria-label="Editorial list"
        className="m-0 p-0 list-none divide-y divide-outline-variant/60"
      >
        {books.map((book) => (
          <BookListRow
            key={book.id}
            book={book}
            collections={collections}
            selected={selectedBookIds.has(book.id)}
            selectedBooks={selectedBooks}
            onToggleSelected={onToggleSelected}
            onBookContextMenu={onBookContextMenu}
            onOpenBook={onOpenBook}
            onAssignCollection={onAssignCollection}
            onUnassignCollection={onUnassignCollection}
            onAssignBooksToCollection={onAssignBooksToCollection}
            onUnassignBooksFromCollection={onUnassignBooksFromCollection}
            onCreateCollection={onCreateCollection}
            onUpdateBook={onUpdateBook}
            onDeleteBooks={onDeleteBooks}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            primaryColor={primaryColor}
          />
        ))}
      </ul>
    </section>
  );
}
