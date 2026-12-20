import type { Book, Collection, UpdateBookInput } from "@tranquility/shared";
import type { DragEvent } from "react";
import { BookGridCard } from "./BookGridCard.js";
import { BookListRow } from "./BookListRow.js";
import type { LibraryViewMode } from "./LibraryToolbar.js";

export interface BookCollectionProps {
  books: readonly Book[];
  viewMode: LibraryViewMode;
  collections: readonly Collection[];
  selectedBookIds: ReadonlySet<string>;
  onToggleSelected: (bookId: string) => void;
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onUnassignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onCreateCollection: (name: string) => Promise<Collection> | Collection;
  onUpdateBook: (bookId: string, patch: UpdateBookInput) => Promise<Book> | Book;
  onRemoveBook: (bookId: string) => Promise<void> | void;
  onDragStart?: (book: Book, event: DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
}

export function BookCollection({
  books,
  viewMode,
  collections,
  selectedBookIds,
  onToggleSelected,
  onOpenBook,
  onAssignCollection,
  onUnassignCollection,
  onCreateCollection,
  onUpdateBook,
  onRemoveBook,
  onDragStart,
  onDragEnd,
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
          onToggleSelected={onToggleSelected}
          onOpenBook={onOpenBook}
          onAssignCollection={onAssignCollection}
          onUnassignCollection={onUnassignCollection}
          onCreateCollection={onCreateCollection}
          onUpdateBook={onUpdateBook}
          onRemoveBook={onRemoveBook}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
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
            onToggleSelected={onToggleSelected}
            onOpenBook={onOpenBook}
            onAssignCollection={onAssignCollection}
            onUnassignCollection={onUnassignCollection}
            onCreateCollection={onCreateCollection}
            onUpdateBook={onUpdateBook}
            onRemoveBook={onRemoveBook}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
          />
        ))}
      </ul>
    </section>
  );
}
