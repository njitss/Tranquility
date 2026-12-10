import { ArrowLeft, Button, Card, Icon, Text } from "@tranquility/design-system";
import type { Book, LibraryRepository } from "@tranquility/shared";
import { useEffect, useState } from "react";

export interface ReadingRoomViewProps {
  repository: LibraryRepository;
  bookId: string;
  onBackToLibrary: () => void;
}

/**
 * Minimal Sprint 1 Reading Room boundary displaying the opened book and a Library back action.
 */
export function ReadingRoomView({ repository, bookId, onBackToLibrary }: ReadingRoomViewProps) {
  const [book, setBook] = useState<Book | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void repository
      .getBook(bookId)
      .then((loaded) => {
        if (active) {
          setBook(loaded);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setBook(null);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [repository, bookId]);

  const firstParagraph = book?.chapters[0]?.pages[0]?.paragraphs[0];

  return (
    <section aria-label="Reading Room" className="max-w-4xl mx-auto flex flex-col gap-gutter-lg">
      <div className="flex items-center justify-between gap-gutter-md">
        <Button variant="secondary" size="sm" onClick={onBackToLibrary}>
          <Icon icon={ArrowLeft} size="sm" />
          <span>Library</span>
        </Button>
        <Text variant="label-sm" tone="muted">
          Reading Room
        </Text>
      </div>

      {loading ? (
        <Card>
          <Text variant="ui-md" tone="muted">
            Opening book...
          </Text>
        </Card>
      ) : !book ? (
        <Card>
          <Text variant="ui-md" tone="muted">
            Book not found.
          </Text>
        </Card>
      ) : (
        <Card className="flex flex-col gap-gutter-md">
          <div>
            <Text as="h1" variant="headline-md">
              {book.title}
            </Text>
            <Text variant="ui-md" tone="muted">
              {book.author}
            </Text>
          </div>
          {firstParagraph ? (
            <Text as="p" variant="body-lg">
              {firstParagraph}
            </Text>
          ) : null}
        </Card>
      )}
    </section>
  );
}
