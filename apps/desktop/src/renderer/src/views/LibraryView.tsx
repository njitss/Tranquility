import {
  Badge,
  Button,
  Card,
  Icon,
  Library,
  List,
  Plus,
  SegmentedControl,
  Select,
  Text,
  X,
} from "@tranquility/design-system";
import type { Book, BookSortBy, Collection, LibraryRepository } from "@tranquility/shared";
import { useEffect, useMemo, useState } from "react";
import { BookGridCard } from "./library/BookGridCard.js";
import { BookListRow } from "./library/BookListRow.js";
import { ContinueReadingCard } from "./library/ContinueReadingCard.js";

export interface LibraryViewProps {
  repository: LibraryRepository;
  activeCollectionId: string | null;
  onOpenBook: (bookId: string) => void;
}

type ViewMode = "grid" | "list";

interface ImportFeedback {
  tone: "info" | "error";
  message: string;
}

const SORT_OPTIONS: ReadonlyArray<{ value: BookSortBy; label: string }> = [
  { value: "recent", label: "Recent" },
  { value: "title", label: "Title" },
  { value: "author", label: "Author" },
  { value: "progress", label: "Progress" },
];

const VIEW_MODE_OPTIONS = [
  {
    value: "grid" as const,
    "aria-label": "Grid view",
    label: (
      <span className="inline-flex items-center gap-1.5">
        <Icon icon={Library} size="xs" />
        <span>Grid</span>
      </span>
    ),
  },
  {
    value: "list" as const,
    "aria-label": "List view",
    label: (
      <span className="inline-flex items-center gap-1.5">
        <Icon icon={List} size="xs" />
        <span>List</span>
      </span>
    ),
  },
];

function pickMostRecentlyReadBook(books: readonly Book[]): Book | null {
  let latest: Book | null = null;
  let latestOpenedAt = "";
  for (const book of books) {
    if (!book.lastOpenedAt) {
      continue;
    }
    if (!latest) {
      latest = book;
      latestOpenedAt = book.lastOpenedAt;
      continue;
    }
    const cmp = book.lastOpenedAt.localeCompare(latestOpenedAt);
    if (cmp > 0 || (cmp === 0 && book.addedAt.localeCompare(latest.addedAt) > 0)) {
      latest = book;
      latestOpenedAt = book.lastOpenedAt;
    }
  }
  return latest;
}

/**
 * Library view displaying Continue Reading hero, Collection filtering, sorting, Grid/List views, and EPUB import stub.
 */
export function LibraryView({ repository, activeCollectionId, onOpenBook }: LibraryViewProps) {
  const [books, setBooks] = useState<Book[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [sortBy, setSortBy] = useState<BookSortBy>("recent");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importFeedback, setImportFeedback] = useState<ImportFeedback | null>(null);

  useEffect(() => {
    let active = true;
    void repository
      .listCollections()
      .then((nextCollections) => {
        if (active) {
          setCollections(nextCollections);
        }
      })
      .catch(() => {
        if (active) {
          setCollections([]);
        }
      });
    return () => {
      active = false;
    };
  }, [repository]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void repository
      .listBooks({
        ...(activeCollectionId ? { collectionId: activeCollectionId } : {}),
        sortBy,
      })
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
  }, [repository, activeCollectionId, sortBy]);

  const handleAssignCollection = async (bookId: string, collectionId: string) => {
    const updated = await repository.assignBookToCollection(bookId, collectionId);
    setBooks((prev) => prev.map((book) => (book.id === updated.id ? updated : book)));
  };

  const handleImportEpub = async () => {
    if (importing) {
      return;
    }
    setImporting(true);
    try {
      const result = await repository.importEpub();
      setImportFeedback({ tone: "info", message: result.message });
    } catch {
      setImportFeedback({
        tone: "error",
        message: "Unable to start EPUB import.",
      });
    } finally {
      setImporting(false);
    }
  };

  const activeCollectionName = useMemo(() => {
    if (!activeCollectionId) {
      return "All Books";
    }
    return (
      collections.find((collection) => collection.id === activeCollectionId)?.name ?? "Collection"
    );
  }, [activeCollectionId, collections]);

  const continueBook = useMemo(
    () => (activeCollectionId === null ? pickMostRecentlyReadBook(books) : null),
    [activeCollectionId, books],
  );

  const catalogBooks = useMemo(
    () => (continueBook ? books.filter((book) => book.id !== continueBook.id) : books),
    [books, continueBook],
  );

  return (
    <section aria-label="Library" className="flex flex-col gap-gutter-lg">
      {!loading && continueBook ? (
        <ContinueReadingCard book={continueBook} onResume={onOpenBook} />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div>
          <Text as="h1" variant="headline-md">
            {activeCollectionName}
          </Text>
          <Text variant="ui-md" tone="muted">
            {books.length} {books.length === 1 ? "volume" : "volumes"}
          </Text>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <Select
            aria-label="Sort books"
            value={sortBy}
            onChange={(event) => setSortBy(event.target.value as BookSortBy)}
            className="w-auto min-w-36"
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                Sort: {option.label}
              </option>
            ))}
          </Select>

          <SegmentedControl
            aria-label="Library view mode"
            size="sm"
            options={VIEW_MODE_OPTIONS}
            value={viewMode}
            onChange={setViewMode}
          />

          <Button
            variant="primary"
            size="sm"
            onClick={() => void handleImportEpub()}
            disabled={importing}
          >
            <Icon icon={Plus} size="sm" />
            <span>Import EPUB</span>
          </Button>
        </div>
      </div>

      {importFeedback ? (
        <Card
          as="div"
          role={importFeedback.tone === "error" ? "alert" : "status"}
          aria-live="polite"
          className="py-gutter-sm px-panel-padding flex items-center justify-between gap-gutter-md bg-surface-container"
        >
          <div className="flex items-center gap-gutter-sm min-w-0">
            <Badge variant="status" tone={importFeedback.tone === "error" ? "err" : "warn"}>
              {importFeedback.tone === "error" ? "Error" : "Sprint 2"}
            </Badge>
            <Text variant="ui-md" tone={importFeedback.tone === "error" ? "error" : "default"}>
              {importFeedback.message}
            </Text>
          </div>
          <Button
            variant="tertiary"
            size="icon"
            aria-label="Dismiss import notice"
            onClick={() => setImportFeedback(null)}
            className="h-8 w-8 shrink-0"
          >
            <Icon icon={X} size="sm" />
          </Button>
        </Card>
      ) : null}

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
      ) : catalogBooks.length === 0 ? null : viewMode === "grid" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
          {catalogBooks.map((book) => (
            <BookGridCard
              key={book.id}
              book={book}
              collections={collections}
              onOpenBook={onOpenBook}
              onAssignCollection={handleAssignCollection}
            />
          ))}
        </div>
      ) : (
        <Card as="div" className="p-0 overflow-visible">
          <ul
            aria-label="Editorial list"
            className="m-0 p-0 list-none divide-y divide-outline-variant"
          >
            {catalogBooks.map((book) => (
              <BookListRow
                key={book.id}
                book={book}
                collections={collections}
                onOpenBook={onOpenBook}
                onAssignCollection={handleAssignCollection}
              />
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}
