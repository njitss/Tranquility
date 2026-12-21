import { Button, Card, Text, cn } from "@tranquility/design-system";
import type { Book, Collection, CollectionIcon, UpdateBookInput } from "@tranquility/shared";
import type { DragEvent } from "react";
import { CollectionIcon as CollectionIconRenderer } from "../../components/CollectionIcon.js";
import { BookCollection } from "./BookCollection.js";
import type { LibraryViewMode } from "./LibraryToolbar.js";

export interface ChildCollectionSectionProps {
  child: Collection;
  headingId: string;
  books: readonly Book[];
  viewMode: LibraryViewMode;
  collections: readonly Collection[];
  selectedBookIds: ReadonlySet<string>;
  onToggleSelected: (bookId: string) => void;
  onSelectCollection?: (collectionId: string) => void;
  onOpenBook: (bookId: string) => void;
  onAssignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onUnassignCollection: (bookId: string, collectionId: string) => Promise<void> | void;
  onCreateCollection: (
    name: string,
    icon?: CollectionIcon | null,
  ) => Promise<Collection> | Collection;
  onUpdateBook: (bookId: string, patch: UpdateBookInput) => Promise<Book> | Book;
  onRemoveBook: (bookId: string) => Promise<void> | void;
  onDragStart?: (book: Book, event: DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
  primaryColor?: string;
}

function formatDirectBookCount(count: number): string {
  return `${count} ${count === 1 ? "book" : "books"}`;
}

export function ChildCollectionSection({
  child,
  headingId,
  books,
  viewMode,
  collections,
  selectedBookIds,
  onToggleSelected,
  onSelectCollection,
  onOpenBook,
  onAssignCollection,
  onUnassignCollection,
  onCreateCollection,
  onUpdateBook,
  onRemoveBook,
  onDragStart,
  onDragEnd,
  primaryColor,
}: ChildCollectionSectionProps) {
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-gutter-md">
      <div className="flex flex-wrap items-center gap-gutter-sm">
        <Text
          as="h2"
          id={headingId}
          variant="label-md"
          className="flex flex-wrap items-center gap-gutter-sm"
        >
          <Button
            size="unstyled"
            variant="utility"
            type="button"
            onClick={() => onSelectCollection?.(child.id)}
            className={cn(
              "px-2.5 py-0.5 rounded-full bg-transparent border border-outline-variant/60 hover:bg-surface-container font-label text-label-md font-normal text-on-surface-variant hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
              child.icon && "inline-flex items-center gap-1.5",
            )}
          >
            {child.icon ? <CollectionIconRenderer icon={child.icon} size="xs" /> : null}
            {child.name}
          </Button>{" "}
          <span className="font-label text-label-md font-normal text-on-surface-variant">
            {formatDirectBookCount(books.length)}
          </span>
        </Text>
      </div>
      {books.length === 0 ? (
        <Card>
          <Text variant="ui-md" tone="muted">
            No books added directly to this Collection yet.
          </Text>
        </Card>
      ) : (
        <BookCollection
          books={books}
          viewMode={viewMode}
          collections={collections}
          selectedBookIds={selectedBookIds}
          onToggleSelected={onToggleSelected}
          onOpenBook={onOpenBook}
          onAssignCollection={onAssignCollection}
          onUnassignCollection={onUnassignCollection}
          onCreateCollection={onCreateCollection}
          onUpdateBook={onUpdateBook}
          onRemoveBook={onRemoveBook}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          primaryColor={primaryColor}
        />
      )}
    </section>
  );
}
