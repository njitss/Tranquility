import { Button, Card, Icon, Library, List, Plus, Text, cn } from "@tranquility/design-system";
import type {
  Book,
  BookSortBy,
  Collection,
  LibraryRepository,
  UpdateBookInput,
} from "@tranquility/shared";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { type LibraryNotice, LibraryNoticeBanner } from "../components/LibraryNoticeBanner.js";
import { BookGridCard } from "./library/BookGridCard.js";
import { BookListRow } from "./library/BookListRow.js";
import { ContinueReadingCard } from "./library/ContinueReadingCard.js";

export interface LibraryViewProps {
  repository: LibraryRepository;
  activeCollectionId: string | null;
  onOpenBook: (bookId: string) => void;
  collections?: readonly Collection[];
  onLibraryMutated?: () => Promise<void> | void;
}

type ViewMode = "grid" | "list";

const SORT_OPTIONS: ReadonlyArray<{ value: BookSortBy; label: string }> = [
  { value: "recent", label: "Recent" },
  { value: "title", label: "Title" },
  { value: "author", label: "Author" },
  { value: "progress", label: "Progress" },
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
 * Library view displaying Continue Reading spotlight, Collection filtering, sorting, Grid/List views, and EPUB import.
 */
export function LibraryView({
  repository,
  activeCollectionId,
  onOpenBook,
  collections: collectionsProp,
  onLibraryMutated,
}: LibraryViewProps) {
  const viewModeGroupName = useId();
  const [books, setBooks] = useState<Book[]>([]);
  const [loadedCollections, setLoadedCollections] = useState<Collection[]>([]);
  const collections = collectionsProp ?? loadedCollections;
  const [sortBy, setSortBy] = useState<BookSortBy>("recent");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<LibraryNotice | null>(null);
  const collectionsSeqRef = useRef(0);
  const booksSeqRef = useRef(0);
  const activeCollectionIdRef = useRef(activeCollectionId);
  activeCollectionIdRef.current = activeCollectionId;
  const previousActiveCollectionIdRef = useRef(activeCollectionId);

  const loadCollections = useCallback(() => {
    if (collectionsProp) {
      return;
    }
    const seq = ++collectionsSeqRef.current;
    void repository
      .listCollections()
      .then((nextCollections) => {
        if (collectionsSeqRef.current === seq) {
          setLoadedCollections(nextCollections);
        }
      })
      .catch(() => {
        if (collectionsSeqRef.current === seq) {
          setLoadedCollections([]);
        }
      });
  }, [repository, collectionsProp]);

  const loadBooks = useCallback(
    (showLoading: boolean) => {
      const seq = ++booksSeqRef.current;
      if (showLoading) {
        setLoading(true);
      }
      void repository
        .listBooks({
          ...(activeCollectionId ? { collectionId: activeCollectionId } : {}),
          sortBy,
        })
        .then((nextBooks) => {
          if (booksSeqRef.current === seq) {
            setBooks(nextBooks);
            setLoading(false);
          }
        })
        .catch(() => {
          if (booksSeqRef.current === seq) {
            setBooks([]);
            setLoading(false);
          }
        });
    },
    [repository, activeCollectionId, sortBy],
  );

  useEffect(() => {
    loadCollections();
    return () => {
      collectionsSeqRef.current += 1;
    };
  }, [loadCollections]);

  useEffect(() => {
    loadBooks(true);
    return () => {
      booksSeqRef.current += 1;
    };
  }, [loadBooks]);

  useEffect(() => {
    if (previousActiveCollectionIdRef.current !== activeCollectionId) {
      previousActiveCollectionIdRef.current = activeCollectionId;
      setFeedback(null);
    }
  }, [activeCollectionId]);

  useEffect(() => {
    const unsub = window.tranquility?.onLibraryChanged?.((event) => {
      if (event.kind === "library" || event.kind === "annotations") {
        loadCollections();
        loadBooks(false);
      }
    });
    return () => {
      unsub?.();
    };
  }, [loadCollections, loadBooks]);

  const handleAssignCollection = async (bookId: string, collectionId: string) => {
    setFeedback(null);
    try {
      const updated = await repository.assignBookToCollection(bookId, collectionId);
      setBooks((prev) => prev.map((book) => (book.id === updated.id ? updated : book)));
      await onLibraryMutated?.();
    } catch {
      setFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to add book to Collection.",
      });
    }
  };

  const handleCreateCollection = async (name: string): Promise<Collection> => {
    setFeedback(null);
    try {
      const created = await repository.createCollection({ name });
      await onLibraryMutated?.();
      return created;
    } catch (error) {
      setFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to create Collection.",
      });
      throw error;
    }
  };

  const handleUnassignCollection = async (bookId: string, collectionId: string) => {
    setFeedback(null);
    try {
      const updated = await repository.unassignBookFromCollection(bookId, collectionId);
      setBooks((prev) =>
        activeCollectionIdRef.current === collectionId
          ? prev.filter((book) => book.id !== updated.id)
          : prev.map((book) => (book.id === updated.id ? updated : book)),
      );
      await onLibraryMutated?.();
    } catch {
      setFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to remove book from Collection.",
      });
    }
  };

  const handleUpdateBook = async (bookId: string, patch: UpdateBookInput): Promise<Book> => {
    setFeedback(null);
    try {
      const updated = await repository.updateBook(bookId, patch);
      setBooks((prev) => prev.map((book) => (book.id === updated.id ? updated : book)));
      await onLibraryMutated?.();
      loadBooks(false);
      return updated;
    } catch (error) {
      setFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to update Book details.",
      });
      throw error;
    }
  };

  const handleRemoveBook = async (bookId: string) => {
    setFeedback(null);
    try {
      await repository.removeBook(bookId);
      setBooks((prev) => prev.filter((book) => book.id !== bookId));
      await onLibraryMutated?.();
    } catch {
      setFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to remove book from Library.",
      });
    }
  };

  const handleImportEpub = async () => {
    if (importing) {
      return;
    }
    setImporting(true);
    setFeedback(null);
    try {
      const result = await repository.importEpub();
      if (result.status === "cancelled") {
        setFeedback(null);
      } else if (result.status === "error") {
        setFeedback({ tone: "error", badge: "Error", message: result.message });
      } else if (result.status === "duplicate") {
        setFeedback(null);
        onOpenBook(result.book.id);
      } else if (result.status === "imported" || result.status === "restored") {
        setFeedback({
          tone: "info",
          badge: result.status === "restored" ? "Restored" : "Imported",
          message: result.message,
        });
        loadBooks(false);
      } else {
        setFeedback({ tone: "info", badge: "Sprint 2", message: result.message });
      }
    } catch {
      setFeedback({
        tone: "error",
        badge: "Error",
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

  return (
    <section
      aria-label="Library"
      className="w-full max-w-[1000px] mx-auto flex flex-col gap-gutter-lg"
    >
      <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <Text as="h1" variant="headline-md">
          {activeCollectionName}
        </Text>
      </header>

      {!loading && continueBook ? (
        <ContinueReadingCard book={continueBook} onResume={onOpenBook} />
      ) : null}

      <div className="flex items-center justify-end gap-gutter-sm">
        <select
          aria-label="Sort books"
          value={sortBy}
          onChange={(event) => setSortBy(event.target.value as BookSortBy)}
          className="px-2 py-1 rounded-sm bg-transparent text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface font-label text-label-md border-0 cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary"
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        <div
          role="radiogroup"
          aria-label="Library view mode"
          className="inline-flex items-center p-0.5 rounded-default bg-surface-container-low border border-outline-variant/70"
        >
          {(
            [
              { value: "grid", label: "Cover grid view", icon: Library },
              { value: "list", label: "Editorial list view", icon: List },
            ] as const
          ).map((option) => {
            const selected = viewMode === option.value;
            return (
              <label
                key={option.value}
                className={cn(
                  "inline-flex items-center justify-center w-7 h-6 rounded-sm transition-colors duration-state-change cursor-pointer focus-within:outline-2 focus-within:outline-primary",
                  selected
                    ? "bg-surface-container-lowest dark:bg-surface-container-high text-on-surface shadow-sm"
                    : "text-on-surface-variant hover:text-on-surface",
                )}
              >
                <input
                  type="radio"
                  name={viewModeGroupName}
                  value={option.value}
                  checked={selected}
                  aria-label={option.label}
                  onChange={() => setViewMode(option.value)}
                  className="sr-only"
                />
                <Icon icon={option.icon} size="sm" />
              </label>
            );
          })}
        </div>

        <Button
          variant="utility"
          size="sm"
          aria-label="Import EPUB"
          title="Import EPUB"
          onClick={() => void handleImportEpub()}
          disabled={importing}
          className="gap-gutter-xs px-2 py-1 text-primary hover:bg-surface-container-low"
        >
          <Icon icon={Plus} size="sm" />
          <span>Import</span>
        </Button>
      </div>

      <div className="flex flex-col gap-gutter-lg">
        {feedback ? (
          <LibraryNoticeBanner
            tone={feedback.tone}
            badge={feedback.badge}
            message={feedback.message}
            onDismiss={() => setFeedback(null)}
          />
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
        ) : viewMode === "grid" ? (
          <section
            aria-label="Book covers"
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-x-gutter-md gap-y-gutter-lg"
          >
            {books.map((book) => (
              <BookGridCard
                key={book.id}
                book={book}
                collections={collections}
                onOpenBook={onOpenBook}
                onAssignCollection={handleAssignCollection}
                onUnassignCollection={handleUnassignCollection}
                onCreateCollection={handleCreateCollection}
                onUpdateBook={handleUpdateBook}
                onRemoveBook={handleRemoveBook}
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
                  onOpenBook={onOpenBook}
                  onAssignCollection={handleAssignCollection}
                  onUnassignCollection={handleUnassignCollection}
                  onCreateCollection={handleCreateCollection}
                  onUpdateBook={handleUpdateBook}
                  onRemoveBook={handleRemoveBook}
                />
              ))}
            </ul>
          </section>
        )}
      </div>
    </section>
  );
}
