import { Badge, Card, ProgressBar, Text } from "@tranquility/design-system";
import type { Book, LibraryRepository } from "@tranquility/shared";
import { useEffect, useState } from "react";

export interface LibraryViewProps {
  repository: LibraryRepository;
  activeCollectionId: string | null;
  onOpenBook: (bookId: string) => void;
}

/**
 * Minimal Sprint 1 Library view listing books and opening them into the Reading Room.
 */
export function LibraryView({ repository, activeCollectionId, onOpenBook }: LibraryViewProps) {
  const [books, setBooks] = useState<Book[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void repository
      .listBooks(activeCollectionId ? { collectionId: activeCollectionId } : undefined)
      .then((nextBooks) => {
        if (active) {
          setBooks(nextBooks);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setBooks([]);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [repository, activeCollectionId]);

  return (
    <section aria-label="Library" className="flex flex-col gap-gutter-lg">
      <div className="flex items-center justify-between gap-gutter-md">
        <div>
          <Text as="h1" variant="headline-md">
            Library
          </Text>
          <Text variant="ui-md" tone="muted">
            {books.length} {books.length === 1 ? "book" : "books"}
          </Text>
        </div>
      </div>

      {loading ? (
        <Card>
          <Text variant="ui-md" tone="muted">
            Loading Library...
          </Text>
        </Card>
      ) : books.length === 0 ? (
        <Card>
          <Text variant="ui-md" tone="muted">
            No books in this collection yet.
          </Text>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
          {books.map((book) => (
            <Card key={book.id} variant="interactive" as="article" className="p-0 overflow-hidden">
              <button
                type="button"
                onClick={() => onOpenBook(book.id)}
                className="w-full h-full text-left p-panel-padding flex flex-col gap-gutter-sm cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
              >
                <div className="flex items-start justify-between gap-gutter-sm">
                  <div className="min-w-0">
                    <Text as="h2" variant="title-md" className="truncate">
                      {book.title}
                    </Text>
                    <Text variant="ui-md" tone="muted" className="truncate">
                      {book.author}
                    </Text>
                  </div>
                  <Badge variant="count">{book.progressPercent}%</Badge>
                </div>
                <ProgressBar value={book.progressPercent} aria-label={`${book.title} progress`} />
              </button>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
