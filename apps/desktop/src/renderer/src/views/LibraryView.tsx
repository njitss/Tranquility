import {
  Button,
  Card,
  ChevronRight,
  Icon,
  Library,
  List,
  Plus,
  Text,
  cn,
} from "@tranquility/design-system";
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
import { BookGridCard } from "./library/BookGridCard.js";
import { BookListRow } from "./library/BookListRow.js";
import { BookSelectionBar } from "./library/BookSelectionBar.js";
import { ContinueReadingCard } from "./library/ContinueReadingCard.js";

export interface LibraryViewProps {
  repository: LibraryRepository;
  activeCollectionId: string | null;
  onOpenBook: (bookId: string) => void;
  onSelectCollection?: (collectionId: string) => void;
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

function formatDirectBookCount(count: number): string {
  return `${count} ${count === 1 ? "book" : "books"}`;
}

function isFocusInBookSelectionBar(): boolean {
  const activeElement = document.activeElement;
  return (
    activeElement instanceof Element &&
    activeElement.closest("[data-book-selection-bar='true']") !== null
  );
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
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [selectedBookIds, setSelectedBookIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<LibraryNotice | null>(null);
  const collectionsSeqRef = useRef(0);
  const booksSeqRef = useRef(0);
  const librarySectionRef = useRef<HTMLElement | null>(null);
  const activeCollectionIdRef = useRef(activeCollectionId);
  activeCollectionIdRef.current = activeCollectionId;
  const previousActiveCollectionIdRef = useRef(activeCollectionId);

  const clearBookSelection = useCallback(() => {
    setSelectedBookIds((previous) => (previous.size === 0 ? previous : new Set()));
  }, []);

  const handleClearBookSelection = useCallback(() => {
    const focusWasInSelectionBar = isFocusInBookSelectionBar();
    clearBookSelection();
    if (focusWasInSelectionBar) {
      librarySectionRef.current?.focus();
    }
  }, [clearBookSelection]);

  const toggleBookSelection = useCallback((bookId: string) => {
    setSelectedBookIds((previous) => {
      const next = new Set(previous);
      if (next.has(bookId)) {
        next.delete(bookId);
      } else {
        next.add(bookId);
      }
      return next;
    });
  }, []);

  const handleOpenBook = useCallback(
    (bookId: string) => {
      clearBookSelection();
      onOpenBook(bookId);
    },
    [clearBookSelection, onOpenBook],
  );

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
      clearBookSelection();
    }
  }, [activeCollectionId, clearBookSelection]);

  useEffect(() => {
    if (selectedBookIds.size === 0) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        handleClearBookSelection();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [selectedBookIds.size, handleClearBookSelection]);

  useEffect(() => {
    if (selectedBookIds.size === 0) {
      return;
    }
    const handleOutsidePointer = (event: MouseEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("[data-book-item='true'], [data-book-selection-bar='true']")
      ) {
        return;
      }
      clearBookSelection();
    };
    document.addEventListener("mousedown", handleOutsidePointer);
    document.addEventListener("click", handleOutsidePointer);
    return () => {
      document.removeEventListener("mousedown", handleOutsidePointer);
      document.removeEventListener("click", handleOutsidePointer);
    };
  }, [selectedBookIds.size, clearBookSelection]);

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

  const handleBulkAssignCollection = async (bookIds: readonly string[], collectionId: string) => {
    if (bookIds.length === 0) {
      return;
    }
    setFeedback(null);
    try {
      const updatedBooks = await repository.assignBooksToCollection(bookIds, collectionId);
      const updatedById = new Map(updatedBooks.map((book) => [book.id, book]));
      setBooks((prev) => prev.map((book) => updatedById.get(book.id) ?? book));
      setAllBooks((prev) => prev.map((book) => updatedById.get(book.id) ?? book));
      await onLibraryMutated?.();
    } catch {
      setFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to add book to Collection.",
      });
    }
  };

  const handleBulkUnassignCollection = async (bookIds: readonly string[], collectionId: string) => {
    if (bookIds.length === 0) {
      return;
    }
    setFeedback(null);
    try {
      const updatedBooks = await repository.unassignBooksFromCollection(bookIds, collectionId);
      const updatedById = new Map(updatedBooks.map((book) => [book.id, book]));
      const updatedIds = new Set(updatedBooks.map((book) => book.id));
      setBooks((prev) =>
        activeCollectionIdRef.current === collectionId
          ? prev.filter((book) => !updatedIds.has(book.id))
          : prev.map((book) => updatedById.get(book.id) ?? book),
      );
      setAllBooks((prev) => prev.map((book) => updatedById.get(book.id) ?? book));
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
      setSelectedBookIds((previous) => {
        if (!previous.has(bookId)) {
          return previous;
        }
        const next = new Set(previous);
        next.delete(bookId);
        return next;
      });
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
        handleOpenBook(result.book.id);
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

  const visibleBookIds = useMemo(() => {
    const ids = new Set(books.map((book) => book.id));
    for (const previewBooks of previewBooksByChildId.values()) {
      for (const book of previewBooks) {
        ids.add(book.id);
      }
    }
    return ids;
  }, [books, previewBooksByChildId]);

  useEffect(() => {
    if (selectedBookIds.size === 0) {
      return;
    }
    let changed = false;
    const next = new Set<string>();
    for (const bookId of selectedBookIds) {
      if (visibleBookIds.has(bookId)) {
        next.add(bookId);
      } else {
        changed = true;
      }
    }
    if (!changed) {
      return;
    }
    const focusWasInSelectionBar = next.size === 0 && isFocusInBookSelectionBar();
    setSelectedBookIds(next);
    if (focusWasInSelectionBar) {
      librarySectionRef.current?.focus();
    }
  }, [selectedBookIds, visibleBookIds]);

  const hasPopulatedChildCollection = childCollections.some(
    (child) => (previewBooksByChildId.get(child.id)?.length ?? 0) > 0,
  );

  const continueBook = useMemo(
    () => (activeCollectionId === null ? pickMostRecentlyReadBook(books) : null),
    [activeCollectionId, books],
  );

  const selectedBooks = useMemo(
    () => allBooks.filter((book) => selectedBookIds.has(book.id)),
    [allBooks, selectedBookIds],
  );
  const selectedCount = selectedBooks.length;

  const renderBookCollection = (collectionBooks: readonly Book[]) =>
    viewMode === "grid" ? (
      <section
        aria-label="Book covers"
        className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-x-gutter-md gap-y-gutter-lg"
      >
        {collectionBooks.map((book) => (
          <BookGridCard
            key={book.id}
            book={book}
            collections={collections}
            selected={selectedBookIds.has(book.id)}
            onToggleSelected={toggleBookSelection}
            onOpenBook={handleOpenBook}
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
          {collectionBooks.map((book) => (
            <BookListRow
              key={book.id}
              book={book}
              collections={collections}
              selected={selectedBookIds.has(book.id)}
              onToggleSelected={toggleBookSelection}
              onOpenBook={handleOpenBook}
              onAssignCollection={handleAssignCollection}
              onUnassignCollection={handleUnassignCollection}
              onCreateCollection={handleCreateCollection}
              onUpdateBook={handleUpdateBook}
              onRemoveBook={handleRemoveBook}
            />
          ))}
        </ul>
      </section>
    );

  return (
    <section
      ref={librarySectionRef}
      aria-label="Library"
      tabIndex={-1}
      className="w-full max-w-[1000px] mx-auto flex flex-col gap-gutter-lg focus-visible:outline-2 focus-visible:outline-primary"
    >
      <header className="flex flex-col gap-2">
        {breadcrumb.length > 1 ? (
          <nav aria-label="Breadcrumb" className="min-w-0">
            <ol className="m-0 p-0 list-none flex flex-wrap items-center gap-1.5 font-label text-label-md text-on-surface-variant">
              {breadcrumb.map((collection, index) => {
                const isCurrent = index === breadcrumb.length - 1;
                return (
                  <li key={collection.id} className="inline-flex items-center gap-1.5 min-w-0">
                    {isCurrent ? (
                      <span aria-current="page" className="font-semibold text-on-surface truncate">
                        {collection.name}
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onSelectCollection?.(collection.id)}
                          className="min-w-0 truncate rounded-sm hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                        >
                          {collection.name}
                        </button>
                        <Icon icon={ChevronRight} size="xs" />
                      </>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
        ) : null}
        <Text as="h1" variant="headline-md">
          {activeCollectionName}
        </Text>
      </header>

      {!loading && continueBook ? (
        <ContinueReadingCard book={continueBook} onResume={handleOpenBook} />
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
                  onChange={() => {
                    setViewMode(option.value);
                    clearBookSelection();
                  }}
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
        {selectedCount > 0 ? (
          <BookSelectionBar
            selectedBooks={selectedBooks}
            collections={collections}
            onClear={handleClearBookSelection}
            onAssignCollection={handleBulkAssignCollection}
            onUnassignCollection={handleBulkUnassignCollection}
            onCreateCollection={handleCreateCollection}
          />
        ) : null}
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
            renderBookCollection(books)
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
              renderBookCollection(books)
            )}

            {childCollections.map((child) => {
              const childPreviewBooks = previewBooksByChildId.get(child.id) ?? [];
              const headingId = `${childSectionIdPrefix}-child-${child.id}`;
              return (
                <section
                  key={child.id}
                  aria-labelledby={headingId}
                  className="flex flex-col gap-gutter-md"
                >
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <Text
                      as="h2"
                      id={headingId}
                      variant="label-md"
                      className="flex flex-wrap items-center gap-gutter-sm"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectCollection?.(child.id)}
                        className="px-2.5 py-0.5 rounded-full bg-transparent border border-outline-variant/60 hover:bg-surface-container font-label text-label-md font-normal text-on-surface-variant hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        {child.name}
                      </button>{" "}
                      <span className="font-label text-label-md font-normal text-on-surface-variant">
                        {formatDirectBookCount(childPreviewBooks.length)}
                      </span>
                    </Text>
                  </div>
                  {childPreviewBooks.length === 0 ? (
                    <Card>
                      <Text variant="ui-md" tone="muted">
                        No books added directly to this Collection yet.
                      </Text>
                    </Card>
                  ) : (
                    renderBookCollection(childPreviewBooks)
                  )}
                </section>
              );
            })}
          </>
        )}
      </div>
    </section>
  );
}
