import { Card, Text } from "@tranquility/design-system";
import type {
  Book,
  BookSortBy,
  Collection,
  ImportEpubResult,
  LibraryRepository,
  UpdateBookInput,
} from "@tranquility/shared";
import { resolveEffectiveCollectionParentIds } from "@tranquility/shared";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { type LibraryNotice, LibraryNoticeBanner } from "../components/LibraryNoticeBanner.js";
import { BookCollection } from "./library/BookCollection.js";
import { ChildCollectionSection } from "./library/ChildCollectionSection.js";
import { CollectionBreadcrumb } from "./library/CollectionBreadcrumb.js";
import { ContinueReadingCard } from "./library/ContinueReadingCard.js";
import { LibraryToolbar, type LibraryViewMode } from "./library/LibraryToolbar.js";

export interface LibraryViewProps {
  repository: LibraryRepository;
  activeCollectionId: string | null;
  onOpenBook: (bookId: string) => void;
  onSelectCollection?: (collectionId: string) => void;
  collections?: readonly Collection[];
  onLibraryMutated?: () => Promise<void> | void;
}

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
  onSelectCollection,
  collections: collectionsProp,
  onLibraryMutated,
}: LibraryViewProps) {
  const viewModeGroupName = useId();
  const childSectionIdPrefix = useId();
  const [books, setBooks] = useState<Book[]>([]);
  const [allBooks, setAllBooks] = useState<Book[]>([]);
  const [loadedCollections, setLoadedCollections] = useState<Collection[]>([]);
  const collections = collectionsProp ?? loadedCollections;
  const [sortBy, setSortBy] = useState<BookSortBy>("recent");
  const [viewMode, setViewMode] = useState<LibraryViewMode>("grid");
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
      const allBooksPromise = activeCollectionId ? repository.listBooks({ sortBy }) : null;
      const directBooksPromise = repository.listBooks({
        ...(activeCollectionId ? { collectionId: activeCollectionId } : {}),
        sortBy,
      });
      void Promise.all([directBooksPromise, allBooksPromise])
        .then(([nextBooks, nextAllBooks]) => {
          if (booksSeqRef.current === seq) {
            setBooks(nextBooks);
            setAllBooks(nextAllBooks ?? nextBooks);
            setLoading(false);
          }
        })
        .catch(() => {
          if (booksSeqRef.current === seq) {
            setBooks([]);
            setAllBooks([]);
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
      setAllBooks((prev) => prev.map((book) => (book.id === updated.id ? updated : book)));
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
      if (!collectionsProp) {
        setLoadedCollections((prev) =>
          prev.some((collection) => collection.id === created.id) ? prev : [...prev, created],
        );
      }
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
      setAllBooks((prev) => prev.map((book) => (book.id === updated.id ? updated : book)));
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
      setAllBooks((prev) => prev.map((book) => (book.id === updated.id ? updated : book)));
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
      setAllBooks((prev) => prev.filter((book) => book.id !== bookId));
      await onLibraryMutated?.();
    } catch {
      setFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to remove book from Library.",
      });
    }
  };

  const applyImportResults = (results: readonly ImportEpubResult[]) => {
    if (results.length === 0) {
      setFeedback(null);
      return;
    }
    if (results.length === 1) {
      const result = results[0];
      if (!result || result.status === "cancelled") {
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
      return;
    }

    let imported = 0;
    let restored = 0;
    let duplicates = 0;
    let failed = 0;
    let firstError: string | null = null;
    for (const result of results) {
      if (result.status === "imported") {
        imported += 1;
      } else if (result.status === "restored") {
        restored += 1;
      } else if (result.status === "duplicate") {
        duplicates += 1;
      } else if (result.status === "error") {
        failed += 1;
        firstError ??= result.message;
      }
    }

    const parts: string[] = [];
    if (imported > 0) {
      parts.push(`imported ${imported} ${imported === 1 ? "book" : "books"}`);
    }
    if (restored > 0) {
      parts.push(`restored ${restored} ${restored === 1 ? "book" : "books"}`);
    }
    if (duplicates > 0) {
      parts.push(`${duplicates} ${duplicates === 1 ? "duplicate" : "duplicates"} skipped`);
    }
    if (failed > 0) {
      parts.push(
        `${failed} ${failed === 1 ? "file" : "files"} failed${firstError ? `: ${firstError}` : ""}`,
      );
    }
    if (parts.length === 0) {
      setFeedback({
        tone: "info",
        badge: "Sprint 2",
        message: results[0]?.message ?? "EPUB file import is unavailable.",
      });
      return;
    }

    const badge =
      failed > 0 ? "Error" : imported > 0 ? "Imported" : restored > 0 ? "Restored" : "Duplicate";
    const summary = parts.join(", ");
    setFeedback({
      tone: failed > 0 ? "error" : "info",
      badge,
      message: `${summary.charAt(0).toUpperCase()}${summary.slice(1)}.`,
    });
    if (imported > 0 || restored > 0) {
      loadBooks(false);
    }
  };

  const handleImportEpub = async () => {
    if (importing) {
      return;
    }
    setImporting(true);
    setFeedback(null);
    try {
      const batch = await repository.importEpubs();
      if (batch.status === "cancelled") {
        setFeedback(null);
      } else {
        applyImportResults(batch.results);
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

  const effectiveParentIds = useMemo(
    () => resolveEffectiveCollectionParentIds(collections),
    [collections],
  );

  const activeCollection = useMemo(
    () => collections.find((collection) => collection.id === activeCollectionId) ?? null,
    [activeCollectionId, collections],
  );

  const activeCollectionName = activeCollectionId
    ? (activeCollection?.name ?? "Collection")
    : "All Books";

  const breadcrumb = useMemo(() => {
    if (!activeCollectionId) {
      return [];
    }
    const byId = new Map(collections.map((collection) => [collection.id, collection]));
    const path: Collection[] = [];
    const visited = new Set<string>();
    let currentId: string | null = activeCollectionId;
    while (currentId !== null && !visited.has(currentId)) {
      const collection = byId.get(currentId);
      if (!collection) {
        break;
      }
      path.unshift(collection);
      visited.add(currentId);
      currentId = effectiveParentIds.get(currentId) ?? null;
    }
    return path;
  }, [activeCollectionId, collections, effectiveParentIds]);

  const childCollections = useMemo(() => {
    if (!activeCollectionId) {
      return [];
    }
    return collections
      .filter(
        (collection) =>
          collection.id !== activeCollectionId &&
          effectiveParentIds.get(collection.id) === activeCollectionId,
      )
      .sort(
        (a, b) =>
          a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
  }, [activeCollectionId, collections, effectiveParentIds]);

  const previewBooksByChildId = useMemo(() => {
    const previews = new Map<string, Book[]>(
      childCollections.map((collection) => [collection.id, []]),
    );
    for (const book of allBooks) {
      for (const child of childCollections) {
        if (book.collectionIds.includes(child.id)) {
          previews.get(child.id)?.push(book);
        }
      }
    }
    return previews;
  }, [allBooks, childCollections]);

  const hasPopulatedChildCollection = childCollections.some(
    (child) => (previewBooksByChildId.get(child.id)?.length ?? 0) > 0,
  );

  const continueBook = useMemo(
    () => (activeCollectionId === null ? pickMostRecentlyReadBook(books) : null),
    [activeCollectionId, books],
  );

  const bookCollectionProps = {
    viewMode,
    collections,
    onOpenBook,
    onAssignCollection: handleAssignCollection,
    onUnassignCollection: handleUnassignCollection,
    onCreateCollection: handleCreateCollection,
    onUpdateBook: handleUpdateBook,
    onRemoveBook: handleRemoveBook,
  } as const;

  return (
    <section
      aria-label="Library"
      className="w-full max-w-[1000px] mx-auto flex flex-col gap-gutter-lg"
    >
      <header className="flex flex-col gap-2">
        <CollectionBreadcrumb breadcrumb={breadcrumb} onSelectCollection={onSelectCollection} />
        <Text as="h1" variant="headline-md">
          {activeCollectionName}
        </Text>
      </header>

      {!loading && continueBook ? (
        <ContinueReadingCard book={continueBook} onResume={onOpenBook} />
      ) : null}

      <LibraryToolbar
        sortBy={sortBy}
        onSortChange={setSortBy}
        viewMode={viewMode}
        viewModeGroupName={viewModeGroupName}
        onViewModeChange={setViewMode}
        importing={importing}
        onImport={() => void handleImportEpub()}
      />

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
        ) : activeCollectionId === null ? (
          books.length === 0 ? (
            <Card>
              <Text variant="ui-md" tone="muted">
                No books in this collection yet.
              </Text>
            </Card>
          ) : (
            <BookCollection books={books} {...bookCollectionProps} />
          )
        ) : (
          <>
            {books.length === 0 ? (
              hasPopulatedChildCollection ? null : (
                <Card>
                  <Text variant="ui-md" tone="muted">
                    {childCollections.length > 0
                      ? "No books added directly to this Collection yet."
                      : "No books in this Collection yet."}
                  </Text>
                </Card>
              )
            ) : (
              <BookCollection books={books} {...bookCollectionProps} />
            )}

            {childCollections.map((child) => {
              const childPreviewBooks = previewBooksByChildId.get(child.id) ?? [];
              const headingId = `${childSectionIdPrefix}-child-${child.id}`;
              return (
                <ChildCollectionSection
                  key={child.id}
                  child={child}
                  headingId={headingId}
                  books={childPreviewBooks}
                  onSelectCollection={onSelectCollection}
                  {...bookCollectionProps}
                />
              );
            })}
          </>
        )}
      </div>
    </section>
  );
}
