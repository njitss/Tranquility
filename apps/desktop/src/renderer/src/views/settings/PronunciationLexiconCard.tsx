import {
  Button,
  Card,
  ChevronRight,
  Icon,
  Languages,
  Select,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  cn,
} from "@tranquility/design-system";
import {
  MAX_PRONUNCIATION_ENTRIES_PER_SCOPE,
  type PronunciationEntry,
  type PronunciationValidationErrors,
  normalizePronunciationKey,
  normalizePronunciationPhrase,
  normalizePronunciationRespelling,
  validatePronunciationDraft,
  validatePronunciationPhrase,
  validatePronunciationRespelling,
} from "@tranquility/shared";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { PronunciationLexiconManager } from "./PronunciationLexiconManager.js";
import {
  PRONUNCIATION_LEXICON_CHOOSE_BOOK_COPY,
  PRONUNCIATION_LEXICON_DESCRIPTION,
  PRONUNCIATION_LEXICON_EMPTY_COPY,
  PRONUNCIATION_LEXICON_INFO_COPY,
  PRONUNCIATION_LEXICON_OVERRIDES_GLOBAL_COPY,
  PRONUNCIATION_LEXICON_PAGE_SIZE,
  perBookEmptyCopy,
  perBookRemovalCopy,
} from "./pronunciationCopy.js";

export {
  PRONUNCIATION_LEXICON_CHOOSE_BOOK_COPY,
  PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
  PRONUNCIATION_LEXICON_DESCRIPTION,
  PRONUNCIATION_LEXICON_EMPTY_COPY,
  PRONUNCIATION_LEXICON_INFO_COPY,
  PRONUNCIATION_LEXICON_LIMIT_COPY,
  PRONUNCIATION_LEXICON_LOADING_COPY,
  PRONUNCIATION_LEXICON_LOAD_ERROR_COPY,
  PRONUNCIATION_LEXICON_MATCHING_HELPER,
  PRONUNCIATION_LEXICON_MOCK_NOTE,
  PRONUNCIATION_LEXICON_NO_BOOKS_COPY,
  PRONUNCIATION_LEXICON_OVERRIDES_GLOBAL_COPY,
  PRONUNCIATION_LEXICON_PAGE_SIZE,
  PRONUNCIATION_LEXICON_REPLACE_GLOBAL_HINT,
  PRONUNCIATION_LEXICON_SAVE_ERROR_COPY,
} from "./pronunciationCopy.js";

export type PronunciationLexiconScope = "global" | "book";

export interface PronunciationBookOption {
  id: string;
  title: string;
  author?: string;
}

export interface PronunciationLexiconDraft {
  phrase: string;
  respelling: string;
}

export interface PronunciationLexiconCardProps {
  entries: readonly PronunciationEntry[];
  bookEntries?: readonly PronunciationEntry[];
  books?: readonly PronunciationBookOption[];
  scope?: PronunciationLexiconScope;
  selectedBookId?: string | null;
  onScopeChange?: (scope: PronunciationLexiconScope) => void;
  onBookChange?: (bookId: string | null) => void;
  loading: boolean;
  loadError: boolean;
  saving: boolean;
  saveError: string | null;
  deleteError: string | null;
  previewBusy: boolean;
  previewError: string | null;
  previewingDraft: boolean;
  previewingEntryId: string | null;
  isMockTts: boolean;
  disabled?: boolean;
  searchActive?: boolean;
  onRetryLoad: () => void;
  onSaveEntry: (
    entryId: string | null,
    draft: PronunciationLexiconDraft,
  ) => Promise<boolean> | boolean | undefined;
  onDeleteEntry: (entryId: string) => Promise<boolean> | boolean | undefined;
  onPreviewDraft: (draft: PronunciationLexiconDraft) => void | Promise<void>;
  onPreviewEntry: (entry: PronunciationEntry) => void | Promise<void>;
  onStopPreview: () => void | Promise<void>;
  onClearDeleteError?: () => void;
  onClearSaveError?: () => void;
  onClearPreviewError?: () => void;
}

type FocusRequest =
  | { type: "confirm" }
  | { type: "delete"; entryId: string }
  | { type: "phrase" }
  | { type: "add" }
  | { type: "heading" };

/**
 * Progressive-disclosure Global/Per-book Pronunciation Lexicon card in Read-Aloud Settings.
 * Presentational only: data loading, persistence, and speech live behind callbacks.
 */
export function PronunciationLexiconCard({
  entries,
  bookEntries = [],
  books = [],
  scope,
  selectedBookId,
  onScopeChange,
  onBookChange,
  loading,
  loadError,
  saving,
  saveError,
  deleteError,
  previewBusy,
  previewError,
  previewingDraft,
  previewingEntryId,
  isMockTts,
  disabled = false,
  searchActive = false,
  onRetryLoad,
  onSaveEntry,
  onDeleteEntry,
  onPreviewDraft,
  onPreviewEntry,
  onStopPreview,
  onClearDeleteError,
  onClearSaveError,
  onClearPreviewError,
}: PronunciationLexiconCardProps) {
  const [open, setOpen] = useState(false);
  const [internalScope, setInternalScope] = useState<PronunciationLexiconScope>("global");
  const [internalBookId, setInternalBookId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PronunciationLexiconDraft>({ phrase: "", respelling: "" });
  const [errors, setErrors] = useState<PronunciationValidationErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const [page, setPage] = useState(1);

  const baseId = useId();
  const panelId = `${baseId}-panel`;
  const bookSelectId = `${baseId}-book`;
  const helperId = `${baseId}-matching-helper`;
  const phraseErrorId = `${baseId}-phrase-error`;
  const respellingErrorId = `${baseId}-respelling-error`;
  const phraseInputId = `${baseId}-phrase`;
  const respellingInputId = `${baseId}-respelling`;

  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const phraseInputRef = useRef<HTMLInputElement | null>(null);
  const listHeadingRef = useRef<HTMLDivElement | null>(null);
  const deleteButtonRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const previousScopeKeyRef = useRef<string | null>(null);
  const deleteOperationTokenRef = useRef(0);

  const activeScope: PronunciationLexiconScope = scope ?? internalScope;
  const activeBookId = selectedBookId !== undefined ? selectedBookId : internalBookId;
  const activeBook = activeBookId ? (books.find((book) => book.id === activeBookId) ?? null) : null;
  const visibleEntries = activeScope === "global" ? entries : bookEntries;
  const totalPages = Math.max(
    1,
    Math.ceil(visibleEntries.length / PRONUNCIATION_LEXICON_PAGE_SIZE),
  );
  const currentPage = Math.min(page, totalPages);
  const pageStartIndex = (currentPage - 1) * PRONUNCIATION_LEXICON_PAGE_SIZE;
  const pagedEntries = visibleEntries.slice(
    pageStartIndex,
    pageStartIndex + PRONUNCIATION_LEXICON_PAGE_SIZE,
  );
  const activeScopeKey = `${activeScope}:${activeBookId ?? ""}`;
  const activeScopeKeyRef = useRef(activeScopeKey);
  activeScopeKeyRef.current = activeScopeKey;

  useEffect(() => {
    if (previousScopeKeyRef.current === null) {
      previousScopeKeyRef.current = activeScopeKey;
      return;
    }
    if (previousScopeKeyRef.current === activeScopeKey) {
      return;
    }
    previousScopeKeyRef.current = activeScopeKey;
    deleteOperationTokenRef.current += 1;
    setFormOpen(false);
    setEditingId(null);
    setDraft({ phrase: "", respelling: "" });
    setErrors({});
    setConfirmingId(null);
    setDeletingId(null);
    setPage(1);
  }, [activeScopeKey]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const isOpen = open || searchActive;
  const busy = saving || submitting;
  const deleteInFlight = deletingId !== null;
  const atLimit = visibleEntries.length >= MAX_PRONUNCIATION_ENTRIES_PER_SCOPE;
  const showMockNote = isMockTts && (previewingDraft || previewingEntryId !== null);
  const hasSelectedBook = activeScope === "global" || activeBook !== null;
  const supportsEntries = activeScope === "global" || (books.length > 0 && activeBook !== null);
  const showDeleteConfirmation =
    !loading &&
    !loadError &&
    supportsEntries &&
    confirmingId !== null &&
    pagedEntries.some((entry) => entry.id === confirmingId);
  const paginationLocked = deleteInFlight || showDeleteConfirmation;

  useEffect(() => {
    const request = focusRequest;
    if (!request) {
      return;
    }
    setFocusRequest(null);
    if (request.type === "confirm") {
      cancelRef.current?.focus();
    } else if (request.type === "delete") {
      deleteButtonRefs.current.get(request.entryId)?.focus();
    } else if (request.type === "phrase") {
      phraseInputRef.current?.focus();
    } else if (request.type === "add") {
      if (addButtonRef.current && !addButtonRef.current.disabled) {
        addButtonRef.current.focus();
      } else {
        listHeadingRef.current?.focus();
      }
    } else if (request.type === "heading") {
      listHeadingRef.current?.focus();
    }
  }, [focusRequest]);

  const handleScopeChange = (nextScope: string) => {
    if (nextScope !== "global" && nextScope !== "book") {
      return;
    }
    if (scope === undefined) {
      setInternalScope(nextScope);
    }
    onScopeChange?.(nextScope);
  };

  const handleBookChange = (nextBookId: string) => {
    const value = nextBookId === "" ? null : nextBookId;
    if (selectedBookId === undefined) {
      setInternalBookId(value);
    }
    onBookChange?.(value);
  };

  const resetForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setDraft({ phrase: "", respelling: "" });
    setErrors({});
  };

  const handleToggleOpen = async () => {
    if (isOpen) {
      if (previewingDraft || previewingEntryId !== null) {
        await onStopPreview();
      }
      onClearSaveError?.();
      onClearPreviewError?.();
    }
    setOpen((prev) => !prev);
  };

  const handleOpenAdd = () => {
    if (busy || deleteInFlight || disabled || !supportsEntries) {
      return;
    }
    onClearSaveError?.();
    onClearPreviewError?.();
    setEditingId(null);
    setDraft({ phrase: "", respelling: "" });
    setErrors({});
    setConfirmingId(null);
    setFormOpen(true);
    setFocusRequest({ type: "phrase" });
  };

  const handleOpenEdit = (entry: PronunciationEntry) => {
    if (busy || deleteInFlight || disabled) {
      return;
    }
    onClearSaveError?.();
    onClearPreviewError?.();
    setEditingId(entry.id);
    setDraft({ phrase: entry.phrase, respelling: entry.respelling });
    setErrors({});
    setConfirmingId(null);
    setFormOpen(true);
    setFocusRequest({ type: "phrase" });
  };

  const handleCancelForm = async () => {
    if (busy) {
      return;
    }
    if (previewingDraft) {
      await onStopPreview();
    }
    onClearSaveError?.();
    onClearPreviewError?.();
    resetForm();
    setFocusRequest({ type: "add" });
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || disabled || !hasSelectedBook) {
      return;
    }
    const nextErrors = validatePronunciationDraft(
      draft,
      visibleEntries,
      editingId,
      activeScope === "book" ? activeBookId : null,
    );
    setErrors(nextErrors);
    if (nextErrors.phrase || nextErrors.respelling) {
      return;
    }
    setSubmitting(true);
    try {
      const result = await onSaveEntry(editingId, {
        phrase: normalizePronunciationPhrase(draft.phrase),
        respelling: normalizePronunciationRespelling(draft.respelling),
      });
      if (result !== false) {
        if (previewingDraft) {
          await onStopPreview();
        }
        onClearSaveError?.();
        onClearPreviewError?.();
        resetForm();
        setFocusRequest({ type: "add" });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handlePreviewDraft = async () => {
    if (busy || disabled || !hasSelectedBook) {
      return;
    }
    if (previewingDraft) {
      await onStopPreview();
      return;
    }
    const nextErrors: PronunciationValidationErrors = {};
    const phraseError = validatePronunciationPhrase(draft.phrase);
    if (phraseError) {
      nextErrors.phrase = phraseError;
    }
    const respellingError = validatePronunciationRespelling(draft.respelling);
    if (respellingError) {
      nextErrors.respelling = respellingError;
    }
    setErrors(nextErrors);
    if (nextErrors.phrase || nextErrors.respelling) {
      return;
    }
    await onPreviewDraft({
      phrase: normalizePronunciationPhrase(draft.phrase),
      respelling: normalizePronunciationRespelling(draft.respelling),
    });
  };

  const handlePreviewEntry = async (entry: PronunciationEntry) => {
    if (busy || previewBusy || disabled || deleteInFlight) {
      return;
    }
    if (previewingEntryId === entry.id) {
      await onStopPreview();
      return;
    }
    await onPreviewEntry(entry);
  };

  const handleStartDelete = (entry: PronunciationEntry) => {
    if (busy || deleteInFlight || disabled || formOpen) {
      return;
    }
    deleteOperationTokenRef.current += 1;
    onClearDeleteError?.();
    setConfirmingId(entry.id);
    setFocusRequest({ type: "confirm" });
  };

  const handleCancelDelete = (entryId: string) => {
    setConfirmingId(null);
    onClearDeleteError?.();
    setFocusRequest({ type: "delete", entryId });
  };

  useEffect(() => {
    if (confirmingId === null) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      event.stopPropagation();
      if (busy || deletingId !== null) {
        return;
      }
      setConfirmingId(null);
      onClearDeleteError?.();
      setFocusRequest({ type: "delete", entryId: confirmingId });
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [confirmingId, busy, deletingId, onClearDeleteError]);

  const handleConfirmDelete = async (entryId: string) => {
    if (busy || deletingId !== null || disabled) {
      return;
    }
    const operationToken = ++deleteOperationTokenRef.current;
    const selectionKey = activeScopeKeyRef.current;
    const isCurrentOperation = (): boolean =>
      deleteOperationTokenRef.current === operationToken &&
      activeScopeKeyRef.current === selectionKey;
    setDeletingId(entryId);
    try {
      const result = await onDeleteEntry(entryId);
      if (!isCurrentOperation()) {
        return;
      }
      if (result !== false) {
        setConfirmingId(null);
        setFocusRequest({ type: "add" });
      }
    } finally {
      if (isCurrentOperation()) {
        setDeletingId(null);
      }
    }
  };

  const hasGlobalMatch = (phrase: string): boolean => {
    const key = normalizePronunciationKey(phrase);
    return entries.some((entry) => normalizePronunciationKey(entry.phrase) === key);
  };

  const listLabel =
    activeScope === "global"
      ? "Global pronunciation entries"
      : activeBook
        ? `${activeBook.title} pronunciation overrides`
        : "Per-book pronunciation overrides";

  const emptyCopy =
    activeScope === "global"
      ? PRONUNCIATION_LEXICON_EMPTY_COPY
      : activeBook
        ? perBookEmptyCopy(activeBook.title)
        : PRONUNCIATION_LEXICON_CHOOSE_BOOK_COPY;

  const managerProps = {
    loading,
    loadError,
    onRetryLoad,
    activeScope,
    activeBook,
    activeBookTitle: activeBook?.title ?? "",
    booksCount: books.length,
    draft,
    errors,
    formOpen,
    editingId,
    busy,
    disabled,
    previewingDraft,
    previewBusy,
    previewingEntryId,
    deleteInFlight,
    saving,
    saveError,
    previewError,
    deleteError,
    showMockNote,
    confirmingId,
    deletingId,
    showDeleteConfirmation,
    paginationLocked,
    atLimit,
    supportsEntries,
    isEmpty: visibleEntries.length === 0,
    emptyCopy,
    listLabel,
    pagedEntries,
    currentPage,
    totalPages,
    hasGlobalMatch,
    showReplaceHint:
      activeScope === "book" &&
      activeBook !== null &&
      draft.phrase.trim().length > 0 &&
      hasGlobalMatch(draft.phrase),
    phraseInputId,
    respellingInputId,
    phraseErrorId,
    respellingErrorId,
    helperId,
    phraseInputRef,
    listHeadingRef,
    addButtonRef,
    cancelRef,
    onPhraseChange: (value: string) => {
      setDraft((prev) => ({ ...prev, phrase: value }));
      if (errors.phrase) {
        setErrors((prev) => ({ ...prev, phrase: undefined }));
      }
    },
    onRespellingChange: (value: string) => {
      setDraft((prev) => ({ ...prev, respelling: value }));
      if (errors.respelling) {
        setErrors((prev) => ({ ...prev, respelling: undefined }));
      }
    },
    onClearSaveError: () => onClearSaveError?.(),
    onClearPreviewError: () => onClearPreviewError?.(),
    onSubmit: handleSave,
    onPreviewDraft: () => void handlePreviewDraft(),
    onCancelForm: () => void handleCancelForm(),
    onOpenAdd: handleOpenAdd,
    onPreviewEntry: (entry: PronunciationEntry) => void handlePreviewEntry(entry),
    onOpenEdit: handleOpenEdit,
    onStartDelete: handleStartDelete,
    onCancelDelete: handleCancelDelete,
    onConfirmDelete: (entryId: string) => void handleConfirmDelete(entryId),
    onSetPage: setPage,
    registerDeleteButton: (entryId: string, node: HTMLButtonElement | null) => {
      deleteButtonRefs.current.set(entryId, node);
    },
  } as const;

  return (
    <Card variant="shell" data-testid="pronunciation-lexicon-card">
      <div className="flex flex-col gap-gutter-sm">
        <div className="flex flex-col gap-0.5 px-1.5 py-1">
          <div className="flex items-center gap-1.5 min-w-0 self-start">
            <Button
              size="unstyled"
              variant="utility"
              type="button"
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => void handleToggleOpen()}
              className="self-start rounded-default px-1.5 py-1 -ml-1.5 flex items-center gap-1.5 text-left hover:bg-surface-container transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary min-w-0"
            >
              <Icon icon={Languages} size="xs" className="shrink-0 text-on-surface-variant" />
              <Text as="h2" variant="label-lg" className="truncate text-on-surface">
                Pronunciation Lexicon
              </Text>
              <Icon
                icon={ChevronRight}
                size="xs"
                className={cn(
                  "text-on-surface-variant transition-transform duration-state-change ease-state-change",
                  isOpen && "rotate-90",
                )}
              />
            </Button>
            <InfoTooltip label="About pronunciation respellings">
              <span>{PRONUNCIATION_LEXICON_INFO_COPY}</span>
            </InfoTooltip>
          </div>
          <Text variant="ui-sm" tone="muted">
            {PRONUNCIATION_LEXICON_DESCRIPTION}
          </Text>
        </div>

        <section
          id={panelId}
          hidden={!isOpen}
          aria-label="Pronunciation Lexicon"
          className="flex flex-col gap-2.5 pt-1"
        >
          <Tabs
            value={activeScope}
            onValueChange={handleScopeChange}
            className="flex flex-col gap-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-label text-label-md font-medium text-on-surface-variant">
                Scope
              </span>
              <TabList
                aria-label="Pronunciation scope"
                className="inline-grid grid-cols-2 gap-0.5 p-0.5 rounded-default bg-surface-container border border-outline-variant/70"
              >
                <Tab
                  value="global"
                  className="px-2.5 py-0.5 rounded-sm font-label text-label-md font-medium"
                >
                  Global
                </Tab>
                <Tab
                  value="book"
                  className="px-2.5 py-0.5 rounded-sm font-label text-label-md font-medium"
                >
                  Per-book
                </Tab>
              </TabList>
            </div>

            <TabPanel value="global" className="flex flex-col gap-2.5">
              <PronunciationLexiconManager {...managerProps} />
            </TabPanel>

            <TabPanel value="book" className="flex flex-col gap-2.5">
              <Select
                id={bookSelectId}
                aria-label="Book"
                className="py-1.5"
                value={activeBookId ?? ""}
                disabled={books.length === 0}
                onChange={(event) => handleBookChange(event.target.value)}
              >
                <option value="">Choose a book</option>
                {books.map((book) => (
                  <option key={book.id} value={book.id}>
                    {book.author ? `${book.title} — ${book.author}` : book.title}
                  </option>
                ))}
              </Select>
              <PronunciationLexiconManager {...managerProps} />
            </TabPanel>
          </Tabs>
        </section>
      </div>
    </Card>
  );
}
