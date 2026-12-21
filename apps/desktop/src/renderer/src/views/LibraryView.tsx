import { Button, Card, Icon, Modal, Text, Trash2, tokens } from "@tranquility/design-system";
import type {
  Book,
  BookSortBy,
  Collection,
  CollectionIcon,
  ImportEpubResult,
  LibraryRepository,
  UpdateBookInput,
} from "@tranquility/shared";
import { resolveEffectiveCollectionParentIds } from "@tranquility/shared";
import {
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { CollectionIcon as CollectionIconRenderer } from "../components/CollectionIcon.js";
import { type LibraryNotice, LibraryNoticeBanner } from "../components/LibraryNoticeBanner.js";
import { BookCollection } from "./library/BookCollection.js";
import { BookDetailsModal } from "./library/BookDetailsModal.js";
import { BookOptionsMenu } from "./library/BookOptionsMenu.js";
import { BookSelectionBar } from "./library/BookSelectionBar.js";
import { ChildCollectionSection } from "./library/ChildCollectionSection.js";
import { CollectionBreadcrumb } from "./library/CollectionBreadcrumb.js";
import { ContinueReadingCard } from "./library/ContinueReadingCard.js";
import { LibraryToolbar, type LibraryViewMode } from "./library/LibraryToolbar.js";

export interface LibraryUndoNotice {
  bookIds: string[];
  count: number;
  busy: boolean;
  dismissed: boolean;
}

export interface LibraryViewProps {
  repository: LibraryRepository;
  activeCollectionId: string | null;
  onOpenBook: (bookId: string) => void;
  onSelectCollection?: (collectionId: string) => void;
  collections?: readonly Collection[];
  onLibraryMutated?: () => Promise<void> | void;
  libraryRevision?: number;
  onBookDragStart?: (bookIds: readonly string[]) => void;
  onBookDragEnd?: () => void;
  undoNotice?: LibraryUndoNotice | null;
  onUndoNoticeChange?: (notice: LibraryUndoNotice | null) => void;
  primaryColor?: string;
}

function isFocusInBookSelectionBar(): boolean {
  const activeElement = document.activeElement;
  return (
    activeElement instanceof Element &&
    activeElement.closest("[data-book-selection-bar='true']") !== null
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.closest("input, textarea, select")) {
    return true;
  }
  const editable = target.closest("[contenteditable]");
  return editable !== null && editable.getAttribute("contenteditable") !== "false";
}

function hasOpenLibraryOverlay(): boolean {
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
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
  libraryRevision,
  onBookDragStart,
  onBookDragEnd,
  undoNotice: controlledUndoNotice,
  onUndoNoticeChange,
  primaryColor = tokens.light.primary,
}: LibraryViewProps) {
  const viewModeGroupName = useId();
  const childSectionIdPrefix = useId();
  const [books, setBooks] = useState<Book[]>([]);
  const [allBooks, setAllBooks] = useState<Book[]>([]);
  const [loadedCollections, setLoadedCollections] = useState<Collection[]>([]);
  const collections = collectionsProp ?? loadedCollections;
  const [sortBy, setSortBy] = useState<BookSortBy>("recent");
  const [viewMode, setViewMode] = useState<LibraryViewMode>("grid");
  const [selectedBookIds, setSelectedBookIds] = useState<Set<string>>(() => new Set());
  const [bookDragNotice, setBookDragNotice] = useState<{
    count: number;
    fromSelection: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<LibraryNotice | null>(null);
  const [deleteRequest, setDeleteRequest] = useState<{
    bookIds: string[];
    count: number;
    singleTitle: string | null;
  } | null>(null);
  const [deletingBooks, setDeletingBooks] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    id: number;
    bookId: string;
    book: Book;
    point: { x: number; y: number };
  } | null>(null);
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [localUndoNotice, setLocalUndoNotice] = useState<LibraryUndoNotice | null>(null);
  const undoNotice = onUndoNoticeChange ? (controlledUndoNotice ?? null) : localUndoNotice;
  const setUndoNotice = useCallback(
    (
      update:
        | LibraryUndoNotice
        | null
        | ((current: LibraryUndoNotice | null) => LibraryUndoNotice | null),
    ) => {
      if (onUndoNoticeChange) {
        const next = typeof update === "function" ? update(controlledUndoNotice ?? null) : update;
        onUndoNoticeChange(next);
      } else {
        setLocalUndoNotice(update);
      }
    },
    [onUndoNoticeChange, controlledUndoNotice],
  );
  const undoInFlightRef = useRef(false);
  const focusLibraryAfterDeleteRef = useRef(false);
  const contextMenuSeqRef = useRef(0);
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

  const lastLibraryRevisionRef = useRef(libraryRevision);
  useEffect(() => {
    if (lastLibraryRevisionRef.current === libraryRevision) {
      return;
    }
    lastLibraryRevisionRef.current = libraryRevision;
    loadBooks(false);
  }, [libraryRevision, loadBooks]);

  useEffect(() => {
    if (previousActiveCollectionIdRef.current !== activeCollectionId) {
      previousActiveCollectionIdRef.current = activeCollectionId;
      setFeedback(null);
      clearBookSelection();
    }
  }, [activeCollectionId, clearBookSelection]);

  useEffect(() => {
    if (selectedBookIds.size === 0 || deleteRequest) {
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
  }, [selectedBookIds.size, deleteRequest, handleClearBookSelection]);

  useEffect(() => {
    if (selectedBookIds.size === 0 || deleteRequest) {
      return;
    }
    const handleOutsidePointer = (event: MouseEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          "[data-book-item='true'], [data-book-selection-bar='true'], [data-book-options-menu='true']",
        )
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
  }, [selectedBookIds.size, deleteRequest, clearBookSelection]);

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

  useEffect(() => {
    if (!undoNotice) {
      return;
    }
    const activeBookIds = new Set(allBooks.map((book) => book.id));
    if (undoNotice.bookIds.some((bookId) => activeBookIds.has(bookId))) {
      setUndoNotice(null);
    }
  }, [allBooks, undoNotice, setUndoNotice]);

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

  const handleCreateCollection = async (
    name: string,
    icon?: CollectionIcon | null,
  ): Promise<Collection> => {
    setFeedback(null);
    try {
      const created = await repository.createCollection({
        name,
        ...(icon ? { icon } : {}),
      });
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

  const deleteBooks = useCallback(
    async (bookIds: readonly string[]) => {
      if (bookIds.length === 0) {
        return;
      }
      setFeedback(null);
      try {
        await repository.removeBooks(bookIds);
      } catch {
        setFeedback({
          tone: "error",
          badge: "Error",
          message:
            bookIds.length === 1
              ? "Unable to delete book from Library."
              : "Unable to delete selected books.",
        });
        return;
      }
      const removedIds = new Set(bookIds);
      setBooks((prev) => prev.filter((book) => !removedIds.has(book.id)));
      setAllBooks((prev) => prev.filter((book) => !removedIds.has(book.id)));
      clearBookSelection();
      setUndoNotice({
        bookIds: [...bookIds],
        count: bookIds.length,
        busy: false,
        dismissed: false,
      });
      focusLibraryAfterDeleteRef.current = true;
      try {
        await onLibraryMutated?.();
      } catch {
        // Library refresh is best-effort after a committed removal.
      }
    },
    [repository, clearBookSelection, onLibraryMutated, setUndoNotice],
  );

  const clearUndoNoticeForRestoredBooks = (bookIds: readonly string[]) => {
    if (bookIds.length === 0) {
      return;
    }
    const restoredIds = new Set(bookIds);
    setUndoNotice((current) =>
      current?.bookIds.some((bookId) => restoredIds.has(bookId)) ? null : current,
    );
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
        if (result.status === "restored") {
          clearUndoNoticeForRestoredBooks([result.book.id]);
        }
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
    const restoredBookIds: string[] = [];
    for (const result of results) {
      if (result.status === "imported") {
        imported += 1;
      } else if (result.status === "restored") {
        restored += 1;
        restoredBookIds.push(result.book.id);
      } else if (result.status === "duplicate") {
        duplicates += 1;
      } else if (result.status === "error") {
        failed += 1;
        firstError ??= result.message;
      }
    }
    clearUndoNoticeForRestoredBooks(restoredBookIds);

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

  const handleBookDragStart = useCallback(
    (book: Book, event: DragEvent<HTMLElement>) => {
      const target = event.target;
      if (
        (target instanceof Element &&
          target.closest("[role='dialog'], [role='alertdialog']") !== null) ||
        event.currentTarget.querySelector("[role='dialog'], [role='alertdialog']") !== null
      ) {
        event.preventDefault();
        return;
      }
      const fromSelection = selectedBookIds.has(book.id);
      const draggedBookIds = fromSelection ? selectedBooks.map((entry) => entry.id) : [book.id];
      if (!fromSelection && selectedBookIds.size > 0) {
        // Clearing selection unmounts the selection bar above the grid/list.
        // Defer that layout shift until after native dragstart so the browser
        // keeps the drag session alive.
        const clearAfterDragStart = () => clearBookSelection();
        if (typeof window.requestAnimationFrame === "function") {
          window.requestAnimationFrame(clearAfterDragStart);
        } else {
          window.setTimeout(clearAfterDragStart, 0);
        }
      }
      setBookDragNotice({ count: draggedBookIds.length, fromSelection });
      const dataTransfer = event.dataTransfer;
      if (dataTransfer) {
        dataTransfer.effectAllowed = "copy";
        dataTransfer.setData("text/plain", draggedBookIds.join(","));
      }
      onBookDragStart?.(draggedBookIds);
    },
    [clearBookSelection, onBookDragStart, selectedBookIds, selectedBooks],
  );

  const handleBookDragEnd = useCallback(() => {
    setBookDragNotice(null);
    onBookDragEnd?.();
  }, [onBookDragEnd]);

  const handleBookContextMenu = useCallback(
    (book: Book, event: ReactMouseEvent<HTMLElement>) => {
      event.preventDefault();
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("[role='dialog'], [role='alertdialog']") !== null
      ) {
        return;
      }
      if (!selectedBookIds.has(book.id)) {
        clearBookSelection();
      }
      contextMenuSeqRef.current += 1;
      setContextMenu({
        id: contextMenuSeqRef.current,
        bookId: book.id,
        book,
        point: { x: event.clientX, y: event.clientY },
      });
    },
    [clearBookSelection, selectedBookIds],
  );

  const contextMenuBook = contextMenu
    ? (allBooks.find((entry) => entry.id === contextMenu.bookId) ??
      books.find((entry) => entry.id === contextMenu.bookId) ??
      contextMenu.book)
    : null;

  const bookCollectionProps = {
    viewMode,
    collections,
    selectedBookIds,
    selectedBooks,
    onToggleSelected: toggleBookSelection,
    onBookContextMenu: handleBookContextMenu,
    onOpenBook: handleOpenBook,
    onAssignCollection: handleAssignCollection,
    onUnassignCollection: handleUnassignCollection,
    onAssignBooksToCollection: handleBulkAssignCollection,
    onUnassignBooksFromCollection: handleBulkUnassignCollection,
    onCreateCollection: handleCreateCollection,
    onUpdateBook: handleUpdateBook,
    onDeleteBooks: deleteBooks,
    onDragStart: handleBookDragStart,
    onDragEnd: handleBookDragEnd,
    primaryColor,
  } as const;
  const requestDeleteBooks = useCallback(() => {
    if (selectedBooks.length === 0) {
      return;
    }
    setFeedback(null);
    setDeleteRequest({
      bookIds: selectedBooks.map((book) => book.id),
      count: selectedBooks.length,
      singleTitle: selectedBooks.length === 1 ? (selectedBooks[0]?.title ?? "book") : null,
    });
  }, [selectedBooks]);

  useEffect(() => {
    if (selectedBookIds.size === 0 || deleteRequest) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) {
        return;
      }
      if (event.key !== "Backspace" && event.key !== "Delete") {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) {
        return;
      }
      if (hasOpenLibraryOverlay()) {
        return;
      }
      event.preventDefault();
      requestDeleteBooks();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [selectedBookIds.size, deleteRequest, requestDeleteBooks]);

  const handleConfirmDeleteBooks = useCallback(async () => {
    const request = deleteRequest;
    if (!request || deletingBooks) {
      return;
    }
    setDeletingBooks(true);
    try {
      await deleteBooks(request.bookIds);
    } finally {
      setDeletingBooks(false);
      setDeleteRequest(null);
    }
  }, [deleteRequest, deletingBooks, deleteBooks]);

  useEffect(() => {
    if (!focusLibraryAfterDeleteRef.current || deleteRequest || selectedBookIds.size > 0) {
      return;
    }
    focusLibraryAfterDeleteRef.current = false;
    librarySectionRef.current?.focus();
  }, [deleteRequest, selectedBookIds.size]);

  const handleUndoBookRemoval = useCallback(async () => {
    if (!undoNotice || undoNotice.busy || undoInFlightRef.current) {
      return;
    }
    undoInFlightRef.current = true;
    setUndoNotice((current) => (current ? { ...current, busy: true } : current));
    setFeedback(null);
    try {
      let restored: Book[];
      try {
        restored = await repository.undoLastBookRemoval();
      } catch {
        setUndoNotice((current) => (current ? { ...current, busy: false } : current));
        setFeedback({
          tone: "error",
          badge: "Error",
          message: "Unable to undo book removal.",
        });
        return;
      }
      if (restored.length === 0) {
        setUndoNotice(null);
        loadBooks(false);
        return;
      }
      setUndoNotice(null);
      loadBooks(false);
      loadCollections();
      try {
        await onLibraryMutated?.();
      } catch {
        // Library refresh is best-effort after a committed undo.
      }
    } finally {
      undoInFlightRef.current = false;
    }
  }, [undoNotice, repository, loadBooks, loadCollections, onLibraryMutated, setUndoNotice]);

  useEffect(() => {
    if (!undoNotice) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) {
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
        return;
      }
      if (event.key.toLowerCase() !== "z") {
        return;
      }
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) {
        return;
      }
      if (deleteRequest || hasOpenLibraryOverlay()) {
        return;
      }
      event.preventDefault();
      void handleUndoBookRemoval();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [undoNotice, deleteRequest, handleUndoBookRemoval]);

  return (
    <section
      ref={librarySectionRef}
      aria-label="Library"
      tabIndex={-1}
      className="w-full max-w-(--tq-layout-library-max-width) mx-auto flex flex-col gap-gutter-lg focus-visible:outline-2 focus-visible:outline-primary"
    >
      {bookDragNotice ? (
        <output
          aria-live="polite"
          aria-label={
            bookDragNotice.fromSelection
              ? `Dragging ${bookDragNotice.count} selected ${bookDragNotice.count === 1 ? "book" : "books"}`
              : `Dragging ${bookDragNotice.count} ${bookDragNotice.count === 1 ? "book" : "books"}`
          }
          className="pointer-events-none fixed left-1/2 top-14 -translate-x-1/2 z-50 px-3 py-1 rounded-full bg-primary text-on-primary shadow-card font-label text-label-md"
        >
          {bookDragNotice.fromSelection
            ? `${bookDragNotice.count} selected`
            : `${bookDragNotice.count} ${bookDragNotice.count === 1 ? "book" : "books"}`}
        </output>
      ) : null}
      <header className="flex flex-col gap-2">
        <CollectionBreadcrumb breadcrumb={breadcrumb} onSelectCollection={onSelectCollection} />
        <Text
          as="h1"
          variant="headline-md"
          className={activeCollection?.icon ? "flex items-center gap-gutter-sm" : undefined}
        >
          {activeCollection?.icon ? (
            <CollectionIconRenderer icon={activeCollection.icon} size="md" />
          ) : null}
          <span>{activeCollectionName}</span>
        </Text>
      </header>

      {!loading && continueBook ? (
        <ContinueReadingCard book={continueBook} onResume={handleOpenBook} />
      ) : null}

      <LibraryToolbar
        sortBy={sortBy}
        onSortChange={setSortBy}
        viewMode={viewMode}
        viewModeGroupName={viewModeGroupName}
        onViewModeChange={(mode) => {
          setViewMode(mode);
          clearBookSelection();
        }}
        importing={importing}
        onImport={() => void handleImportEpub()}
      />

      <div className="flex flex-col gap-gutter-lg">
        {selectedCount > 0 ? (
          <BookSelectionBar
            selectedBooks={selectedBooks}
            collections={collections}
            onClear={handleClearBookSelection}
            onDeleteBooks={requestDeleteBooks}
            onAssignCollection={handleBulkAssignCollection}
            onUnassignCollection={handleBulkUnassignCollection}
            onCreateCollection={handleCreateCollection}
            primaryColor={primaryColor}
          />
        ) : null}
        {undoNotice && !undoNotice.dismissed ? (
          <LibraryNoticeBanner
            tone="info"
            badge="Deleted"
            message={`Deleted ${undoNotice.count} ${undoNotice.count === 1 ? "book" : "books"}.`}
            action={{
              label: "Undo",
              onClick: () => void handleUndoBookRemoval(),
              disabled: undoNotice.busy,
            }}
            onDismiss={() =>
              setUndoNotice((current) => (current ? { ...current, dismissed: true } : current))
            }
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

      {contextMenu && contextMenuBook ? (
        <BookOptionsMenu
          key={contextMenu.id}
          book={contextMenuBook}
          collections={collections}
          selected={selectedBookIds.has(contextMenuBook.id)}
          selectedBooks={selectedBooks}
          onOpenBook={handleOpenBook}
          onAssignCollection={handleAssignCollection}
          onUnassignCollection={handleUnassignCollection}
          onAssignBooksToCollection={handleBulkAssignCollection}
          onUnassignBooksFromCollection={handleBulkUnassignCollection}
          onCreateCollection={handleCreateCollection}
          onUpdateBook={handleUpdateBook}
          onEditBook={setEditingBook}
          onDeleteBooks={deleteBooks}
          contextMenuPoint={contextMenu.point}
          onContextMenuClose={() => setContextMenu(null)}
          showTrigger={false}
        />
      ) : null}

      {editingBook ? (
        <BookDetailsModal
          book={editingBook}
          open
          onOpenChange={(open) => {
            if (!open) {
              setEditingBook(null);
            }
          }}
          onSave={handleUpdateBook}
        />
      ) : null}

      {deleteRequest ? (
        <Modal
          open
          onOpenChange={(open) => {
            if (!open && !deletingBooks) {
              setDeleteRequest(null);
            }
          }}
          role="alertdialog"
          aria-label={
            deleteRequest.singleTitle !== null
              ? `Delete “${deleteRequest.singleTitle}”?`
              : `Delete ${deleteRequest.count} books?`
          }
          closeOnEscape={!deletingBooks}
          closeOnBackdropClick={!deletingBooks}
        >
          <div className="flex items-start gap-gutter-sm">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-full bg-error-container text-error flex items-center justify-center shrink-0"
            >
              <Icon icon={Trash2} size="sm" />
            </span>
            <div className="flex flex-col gap-gutter-xs">
              <Text as="h3" variant="title-md">
                {deleteRequest.singleTitle !== null
                  ? `Delete “${deleteRequest.singleTitle}”?`
                  : `Delete ${deleteRequest.count} books?`}
              </Text>
              <Text variant="ui-md" tone="muted">
                {deleteRequest.singleTitle !== null
                  ? "This deletes the book and its annotations from your Library. You can re-import the EPUB file later."
                  : `This deletes ${deleteRequest.count} books and their annotations from your Library. You can re-import the EPUB files later.`}
              </Text>
            </div>
          </div>
          <div className="flex items-center justify-end gap-gutter-sm">
            <Button
              variant="tertiary"
              disabled={deletingBooks}
              onClick={() => setDeleteRequest(null)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={deletingBooks}
              onClick={() => void handleConfirmDeleteBooks()}
            >
              Delete
            </Button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
