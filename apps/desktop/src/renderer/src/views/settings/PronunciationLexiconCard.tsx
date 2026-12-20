import {
  Button,
  Card,
  ChevronRight,
  Icon,
  Input,
  Languages,
  PenLine,
  Play,
  Plus,
  Select,
  Square,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Trash2,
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
import { type FormEvent, Fragment, useEffect, useId, useRef, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";

export const PRONUNCIATION_LEXICON_DESCRIPTION = "Change how the TTS reader pronounces words";
export const PRONUNCIATION_LEXICON_EMPTY_COPY = "No global pronunciations yet.";
export const PRONUNCIATION_LEXICON_CHOOSE_BOOK_COPY = "Choose a book to manage its overrides.";
export const PRONUNCIATION_LEXICON_NO_BOOKS_COPY = "No books in your Library yet.";
export const PRONUNCIATION_LEXICON_REPLACE_GLOBAL_HINT =
  "This will replace the global respelling for this book.";
export const PRONUNCIATION_LEXICON_OVERRIDES_GLOBAL_COPY = "Overrides global";
export const PRONUNCIATION_LEXICON_LOADING_COPY = "Loading Pronunciation Lexicon…";
export const PRONUNCIATION_LEXICON_LOAD_ERROR_COPY =
  "Couldn’t load the Pronunciation Lexicon. Try again.";
export const PRONUNCIATION_LEXICON_SAVE_ERROR_COPY = "Couldn’t save this entry. Try again.";
export const PRONUNCIATION_LEXICON_DELETE_ERROR_COPY = "Couldn’t remove this entry. Try again.";
export const PRONUNCIATION_LEXICON_LIMIT_COPY = "2,000 entry limit reached.";
export const PRONUNCIATION_LEXICON_MOCK_NOTE =
  "Mock TTS plays a tone instead of spoken pronunciation.";
export const PRONUNCIATION_LEXICON_MATCHING_HELPER =
  "Whole words and phrases match regardless of case; the longest matching phrase wins.";
export const PRONUNCIATION_LEXICON_INFO_COPY =
  "Add pronunciations to words. Pronunciation varies by engine voice and language.";
export const PRONUNCIATION_LEXICON_PAGE_SIZE = 10;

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

function globalRemovalCopy(phrase: string): string {
  return `Remove “${phrase}” from the global Pronunciation Lexicon? Per-book overrides for this phrase will stay.`;
}

function perBookRemovalCopy(phrase: string, bookTitle: string, hasGlobalMatch: boolean): string {
  return hasGlobalMatch
    ? `Remove “${phrase}” from ${bookTitle}? The global respelling will apply again.`
    : `Remove “${phrase}” from ${bookTitle}?`;
}

function perBookEmptyCopy(bookTitle: string): string {
  return `No overrides for ${bookTitle}. Global pronunciations still apply.`;
}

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

  const renderManager = () => {
    if (loading) {
      return (
        <output className="block font-ui text-ui-sm text-on-surface-variant m-0">
          {PRONUNCIATION_LEXICON_LOADING_COPY}
        </output>
      );
    }
    if (loadError) {
      return (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <Text variant="ui-md" className="text-status-err">
            {PRONUNCIATION_LEXICON_LOAD_ERROR_COPY}
          </Text>
          <Button variant="utility" size="sm" onClick={onRetryLoad}>
            Try again
          </Button>
        </div>
      );
    }

    const showReplaceHint =
      activeScope === "book" &&
      activeBook !== null &&
      draft.phrase.trim().length > 0 &&
      hasGlobalMatch(draft.phrase);

    return (
      <>
        {formOpen ? (
          <form
            aria-label={editingId ? "Edit pronunciation entry" : "Add pronunciation entry"}
            aria-busy={busy || undefined}
            onSubmit={(event) => void handleSave(event)}
            className="flex flex-col gap-2 rounded-default border border-outline-variant/80 bg-surface-container-low/60 p-2.5"
          >
            <div className="flex flex-col gap-1">
              <label
                htmlFor={phraseInputId}
                className="font-label text-label-md text-on-surface-variant"
              >
                Word or phrase
              </label>
              <Input
                ref={phraseInputRef}
                id={phraseInputId}
                className="py-1.5"
                value={draft.phrase}
                placeholder="e.g. Siobhan"
                aria-invalid={Boolean(errors.phrase) || undefined}
                aria-describedby={cn(helperId, errors.phrase ? phraseErrorId : undefined)}
                disabled={busy || disabled}
                onChange={(event) => {
                  onClearSaveError?.();
                  onClearPreviewError?.();
                  setDraft((prev) => ({ ...prev, phrase: event.target.value }));
                  if (errors.phrase) {
                    setErrors((prev) => ({ ...prev, phrase: undefined }));
                  }
                }}
              />
              {errors.phrase ? (
                <p
                  id={phraseErrorId}
                  role="alert"
                  className="font-ui text-ui-sm text-status-err m-0"
                >
                  {errors.phrase}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor={respellingInputId}
                className="font-label text-label-md text-on-surface-variant"
              >
                Phonetic respelling
              </label>
              <Input
                id={respellingInputId}
                className="py-1.5"
                value={draft.respelling}
                placeholder="e.g. Shiv-awn"
                aria-invalid={Boolean(errors.respelling) || undefined}
                aria-describedby={cn(helperId, errors.respelling ? respellingErrorId : undefined)}
                disabled={busy || disabled}
                onChange={(event) => {
                  onClearSaveError?.();
                  onClearPreviewError?.();
                  setDraft((prev) => ({ ...prev, respelling: event.target.value }));
                  if (errors.respelling) {
                    setErrors((prev) => ({ ...prev, respelling: undefined }));
                  }
                }}
              />
              {errors.respelling ? (
                <p
                  id={respellingErrorId}
                  role="alert"
                  className="font-ui text-ui-sm text-status-err m-0"
                >
                  {errors.respelling}
                </p>
              ) : null}
            </div>

            {showReplaceHint ? (
              <p className="font-ui text-ui-sm text-on-surface-variant m-0">
                {PRONUNCIATION_LEXICON_REPLACE_GLOBAL_HINT}
              </p>
            ) : null}

            <p id={helperId} className="font-ui text-ui-sm text-on-surface-variant m-0">
              {PRONUNCIATION_LEXICON_MATCHING_HELPER}
            </p>

            {saveError ? (
              <p role="alert" className="font-ui text-ui-sm text-status-err m-0">
                {saveError}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="utility"
                size="sm"
                aria-busy={previewBusy || undefined}
                disabled={disabled || busy || previewBusy}
                onClick={() => void handlePreviewDraft()}
              >
                <Icon icon={previewingDraft ? Square : Play} size="xs" />
                <span>{previewingDraft ? "Stop" : "Preview"}</span>
              </Button>
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                aria-busy={busy || undefined}
                disabled={disabled || busy}
              >
                {busy ? "Saving…" : "Save"}
              </Button>
              <Button
                variant="utility"
                size="sm"
                disabled={disabled || busy}
                onClick={() => void handleCancelForm()}
              >
                Cancel
              </Button>
            </div>

            {showMockNote ? (
              <p
                data-testid="mock-tts-note"
                className="font-ui text-ui-sm text-on-surface-variant m-0"
              >
                {PRONUNCIATION_LEXICON_MOCK_NOTE}
              </p>
            ) : null}
            {previewError ? (
              <p role="alert" className="font-ui text-ui-sm text-status-err m-0">
                {previewError}
              </p>
            ) : null}
          </form>
        ) : null}

        {previewError && !formOpen ? (
          <p role="alert" className="font-ui text-ui-sm text-status-err m-0">
            {previewError}
          </p>
        ) : null}

        {deleteError && !showDeleteConfirmation ? (
          <p role="alert" className="font-ui text-ui-sm text-status-err m-0">
            {deleteError}
          </p>
        ) : null}

        {activeScope === "book" && books.length === 0 ? (
          <p className="font-ui text-ui-md text-on-surface-variant m-0">
            {PRONUNCIATION_LEXICON_NO_BOOKS_COPY}
          </p>
        ) : activeScope === "book" && activeBook === null ? (
          <p className="font-ui text-ui-md text-on-surface-variant m-0">
            {PRONUNCIATION_LEXICON_CHOOSE_BOOK_COPY}
          </p>
        ) : visibleEntries.length === 0 ? (
          <p className="font-ui text-ui-md text-on-surface-variant m-0">{emptyCopy}</p>
        ) : (
          <>
            <div ref={listHeadingRef} tabIndex={-1} className="sr-only">
              {listLabel}
            </div>
            <div className="overflow-x-auto rounded-default border border-outline-variant/80 bg-surface-container-lowest">
              <table aria-label={listLabel} className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-outline-variant/70">
                    <th
                      scope="col"
                      className="px-2.5 py-1.5 font-label text-[11px] font-semibold text-on-surface-variant"
                    >
                      Phrase
                    </th>
                    <th
                      scope="col"
                      className="px-2.5 py-1.5 font-label text-[11px] font-semibold text-on-surface-variant"
                    >
                      Respelling
                    </th>
                    <th
                      scope="col"
                      className="px-2.5 py-1.5 font-label text-[11px] font-semibold text-on-surface-variant"
                    >
                      Scope
                    </th>
                    <th
                      scope="col"
                      className="px-2.5 py-1.5 text-right font-label text-[11px] font-semibold text-on-surface-variant"
                    >
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/50">
                  {pagedEntries.map((entry) => {
                    const isConfirming = showDeleteConfirmation && confirmingId === entry.id;
                    const isPreviewing = previewingEntryId === entry.id;
                    const isDeleting = deletingId === entry.id;
                    const overridesGlobal = activeScope === "book" && hasGlobalMatch(entry.phrase);
                    const removalCopy =
                      activeScope === "book"
                        ? perBookRemovalCopy(
                            entry.phrase,
                            activeBook?.title ?? "",
                            hasGlobalMatch(entry.phrase),
                          )
                        : globalRemovalCopy(entry.phrase);
                    const scopeLabel = overridesGlobal
                      ? PRONUNCIATION_LEXICON_OVERRIDES_GLOBAL_COPY
                      : activeScope === "global"
                        ? "Global"
                        : "Per-book";
                    return (
                      <Fragment key={entry.id}>
                        <tr
                          data-testid={`pronunciation-row-${entry.id}`}
                          className="transition-colors duration-state-change hover:bg-surface-container-low/60"
                        >
                          <td className="px-2.5 py-1.5 align-middle font-ui text-ui-md font-medium text-on-surface">
                            {entry.phrase}
                          </td>
                          <td className="px-2.5 py-1.5 align-middle font-mono text-label-md text-on-surface-variant">
                            {entry.respelling}
                          </td>
                          <td className="px-2.5 py-1.5 align-middle font-label text-label-md text-on-surface-variant">
                            {scopeLabel}
                          </td>
                          <td className="px-2.5 py-1.5 align-middle">
                            <div className="flex items-center justify-end gap-0.5">
                              <button
                                type="button"
                                aria-label={
                                  isPreviewing
                                    ? `Stop “${entry.phrase}”`
                                    : `Preview “${entry.phrase}”`
                                }
                                title={
                                  isPreviewing
                                    ? `Stop “${entry.phrase}”`
                                    : `Preview “${entry.phrase}”`
                                }
                                aria-busy={isPreviewing && previewBusy ? true : undefined}
                                disabled={
                                  disabled ||
                                  busy ||
                                  previewBusy ||
                                  deleteInFlight ||
                                  (saving && !isPreviewing)
                                }
                                onClick={() => void handlePreviewEntry(entry)}
                                className="w-7 h-7 rounded-default inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary"
                              >
                                <Icon icon={isPreviewing ? Square : Play} size="xs" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Edit “${entry.phrase}”`}
                                title={`Edit “${entry.phrase}”`}
                                disabled={disabled || busy || deleteInFlight}
                                onClick={() => handleOpenEdit(entry)}
                                className="w-7 h-7 rounded-default inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary"
                              >
                                <Icon icon={PenLine} size="xs" />
                              </button>
                              <button
                                ref={(node) => {
                                  deleteButtonRefs.current.set(entry.id, node);
                                }}
                                type="button"
                                aria-label={`Delete “${entry.phrase}”`}
                                title={`Delete “${entry.phrase}”`}
                                disabled={disabled || busy || deleteInFlight || formOpen}
                                onClick={() => handleStartDelete(entry)}
                                className="w-7 h-7 rounded-default inline-flex items-center justify-center text-status-err hover:bg-surface-container disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary"
                              >
                                <Icon icon={Trash2} size="xs" />
                              </button>
                            </div>
                          </td>
                        </tr>
                        {isConfirming ? (
                          <tr data-testid={`pronunciation-confirm-row-${entry.id}`}>
                            <td colSpan={4} className="px-2.5 pb-2.5 pt-0">
                              <fieldset
                                aria-label={`Confirm removal of “${entry.phrase}”`}
                                className="min-w-0 rounded-default border border-outline-variant/80 bg-surface-container-low p-2 flex flex-col gap-1.5"
                              >
                                <p className="font-ui text-ui-sm text-on-surface m-0">
                                  {removalCopy}
                                </p>
                                {deleteError ? (
                                  <p
                                    role="alert"
                                    className="font-ui text-ui-sm text-status-err m-0"
                                  >
                                    {deleteError}
                                  </p>
                                ) : null}
                                <div className="flex items-center gap-1.5">
                                  <button
                                    ref={cancelRef}
                                    type="button"
                                    disabled={busy || isDeleting}
                                    onClick={() => handleCancelDelete(entry.id)}
                                    className="inline-flex items-center justify-center rounded-full px-2.5 py-1 font-label text-label-md text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    aria-busy={isDeleting || undefined}
                                    disabled={busy || isDeleting}
                                    onClick={() => void handleConfirmDelete(entry.id)}
                                    className="inline-flex items-center justify-center rounded-full px-2.5 py-1 font-label text-label-md text-status-err hover:bg-surface-container disabled:opacity-55 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                                  >
                                    {isDeleting ? "Removing…" : "Remove"}
                                  </button>
                                </div>
                              </fieldset>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {totalPages > 1 ? (
              <nav
                aria-label="Pronunciation Lexicon pagination"
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <output
                  aria-live="polite"
                  className="m-0 font-ui text-ui-sm text-on-surface-variant"
                >
                  {`Page ${currentPage} of ${totalPages}`}
                </output>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="utility"
                    size="sm"
                    disabled={paginationLocked || currentPage <= 1}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="utility"
                    size="sm"
                    disabled={paginationLocked || currentPage >= totalPages}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    Next
                  </Button>
                </div>
              </nav>
            ) : null}
          </>
        )}

        {showMockNote && !formOpen ? (
          <p data-testid="mock-tts-note" className="font-ui text-ui-sm text-on-surface-variant m-0">
            {PRONUNCIATION_LEXICON_MOCK_NOTE}
          </p>
        ) : null}

        {!formOpen && supportsEntries ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              ref={addButtonRef}
              type="button"
              disabled={disabled || atLimit || busy || deleteInFlight}
              onClick={handleOpenAdd}
              className="inline-flex items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-high px-2.5 py-1 font-label text-label-md text-on-surface hover:bg-surface-container-highest disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <Icon icon={Plus} size="xs" />
              <span>Add pronunciation</span>
            </button>
            {atLimit ? (
              <p className="font-ui text-ui-sm text-on-surface-variant m-0">
                {PRONUNCIATION_LEXICON_LIMIT_COPY}
              </p>
            ) : null}
          </div>
        ) : !formOpen && atLimit ? (
          <p className="font-ui text-ui-sm text-on-surface-variant m-0">
            {PRONUNCIATION_LEXICON_LIMIT_COPY}
          </p>
        ) : formOpen && atLimit ? (
          <p className="font-ui text-ui-sm text-on-surface-variant m-0">
            {PRONUNCIATION_LEXICON_LIMIT_COPY}
          </p>
        ) : null}
      </>
    );
  };

  return (
    <Card variant="shell" data-testid="pronunciation-lexicon-card">
      <div className="flex flex-col gap-gutter-sm">
        <div className="flex flex-col gap-0.5 px-1.5 py-1">
          <div className="flex items-center gap-1.5 min-w-0 self-start">
            <button
              type="button"
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => void handleToggleOpen()}
              className="self-start rounded-default px-1.5 py-1 -ml-1.5 flex items-center gap-1.5 text-left hover:bg-surface-container transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary min-w-0"
            >
              <Icon icon={Languages} size="xs" className="shrink-0 text-on-surface-variant" />
              <h2 className="m-0 truncate font-label text-[13px] font-semibold leading-snug text-on-surface">
                Pronunciation Lexicon
              </h2>
              <Icon
                icon={ChevronRight}
                size="xs"
                className={cn(
                  "text-on-surface-variant transition-transform duration-state-change ease-state-change",
                  isOpen && "rotate-90",
                )}
              />
            </button>
            <InfoTooltip label="About pronunciation respellings">
              <span>{PRONUNCIATION_LEXICON_INFO_COPY}</span>
            </InfoTooltip>
          </div>
          <p className="m-0 font-ui text-[11px] text-on-surface-variant">
            {PRONUNCIATION_LEXICON_DESCRIPTION}
          </p>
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
              {renderManager()}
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
              {renderManager()}
            </TabPanel>
          </Tabs>
        </section>
      </div>
    </Card>
  );
}
