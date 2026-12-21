import { Button, Icon, Plus, Text } from "@tranquility/design-system";
import type { PronunciationEntry, PronunciationValidationErrors } from "@tranquility/shared";
import type { FormEvent, RefObject } from "react";
import { PronunciationEntryForm } from "./PronunciationEntryForm.js";
import { PronunciationEntryRow } from "./PronunciationEntryRow.js";
import {
  PRONUNCIATION_LEXICON_CHOOSE_BOOK_COPY,
  PRONUNCIATION_LEXICON_LIMIT_COPY,
  PRONUNCIATION_LEXICON_LOADING_COPY,
  PRONUNCIATION_LEXICON_LOAD_ERROR_COPY,
  PRONUNCIATION_LEXICON_MOCK_NOTE,
  PRONUNCIATION_LEXICON_NO_BOOKS_COPY,
} from "./pronunciationCopy.js";

export interface PronunciationLexiconManagerProps {
  loading: boolean;
  loadError: boolean;
  onRetryLoad: () => void;
  activeScope: "global" | "book";
  activeBook: { title: string } | null;
  activeBookTitle: string;
  booksCount: number;
  draft: { phrase: string; respelling: string };
  errors: PronunciationValidationErrors;
  formOpen: boolean;
  editingId: string | null;
  busy: boolean;
  disabled: boolean;
  previewingDraft: boolean;
  previewBusy: boolean;
  previewingEntryId: string | null;
  deleteInFlight: boolean;
  saving: boolean;
  saveError: string | null;
  previewError: string | null;
  deleteError: string | null;
  showMockNote: boolean;
  confirmingId: string | null;
  deletingId: string | null;
  showDeleteConfirmation: boolean;
  paginationLocked: boolean;
  atLimit: boolean;
  supportsEntries: boolean;
  isEmpty: boolean;
  emptyCopy: string;
  listLabel: string;
  pagedEntries: readonly PronunciationEntry[];
  currentPage: number;
  totalPages: number;
  hasGlobalMatch: (phrase: string) => boolean;
  showReplaceHint: boolean;
  phraseInputId: string;
  respellingInputId: string;
  phraseErrorId: string;
  respellingErrorId: string;
  helperId: string;
  phraseInputRef: RefObject<HTMLInputElement>;
  listHeadingRef: RefObject<HTMLDivElement>;
  addButtonRef: RefObject<HTMLButtonElement>;
  cancelRef: RefObject<HTMLButtonElement>;
  onPhraseChange: (value: string) => void;
  onRespellingChange: (value: string) => void;
  onClearSaveError: () => void;
  onClearPreviewError: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
  onPreviewDraft: () => void;
  onCancelForm: () => void;
  onOpenAdd: () => void;
  onPreviewEntry: (entry: PronunciationEntry) => void;
  onOpenEdit: (entry: PronunciationEntry) => void;
  onStartDelete: (entry: PronunciationEntry) => void;
  onCancelDelete: (entryId: string) => void;
  onConfirmDelete: (entryId: string) => void;
  onSetPage: (page: number) => void;
  registerDeleteButton: (entryId: string, node: HTMLButtonElement | null) => void;
}

export function PronunciationLexiconManager({
  loading,
  loadError,
  onRetryLoad,
  activeScope,
  activeBook,
  activeBookTitle,
  booksCount,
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
  isEmpty,
  emptyCopy,
  listLabel,
  pagedEntries,
  currentPage,
  totalPages,
  hasGlobalMatch,
  showReplaceHint,
  phraseInputId,
  respellingInputId,
  phraseErrorId,
  respellingErrorId,
  helperId,
  phraseInputRef,
  listHeadingRef,
  addButtonRef,
  cancelRef,
  onPhraseChange,
  onRespellingChange,
  onClearSaveError,
  onClearPreviewError,
  onSubmit,
  onPreviewDraft,
  onCancelForm,
  onOpenAdd,
  onPreviewEntry,
  onOpenEdit,
  onStartDelete,
  onCancelDelete,
  onConfirmDelete,
  onSetPage,
  registerDeleteButton,
}: PronunciationLexiconManagerProps) {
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

  return (
    <>
      {formOpen ? (
        <PronunciationEntryForm
          editing={Boolean(editingId)}
          phraseInputId={phraseInputId}
          respellingInputId={respellingInputId}
          phraseErrorId={phraseErrorId}
          respellingErrorId={respellingErrorId}
          helperId={helperId}
          phraseInputRef={phraseInputRef}
          phrase={draft.phrase}
          respelling={draft.respelling}
          errors={errors}
          busy={busy}
          disabled={disabled}
          previewBusy={previewBusy}
          previewingDraft={previewingDraft}
          previewError={previewError}
          saveError={saveError}
          showReplaceHint={showReplaceHint}
          showMockNote={showMockNote}
          onPhraseChange={onPhraseChange}
          onRespellingChange={onRespellingChange}
          onClearSaveError={onClearSaveError}
          onClearPreviewError={onClearPreviewError}
          onSubmit={onSubmit}
          onPreviewDraft={onPreviewDraft}
          onCancel={onCancelForm}
        />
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

      {activeScope === "book" && booksCount === 0 ? (
        <p className="font-ui text-ui-md text-on-surface-variant m-0">
          {PRONUNCIATION_LEXICON_NO_BOOKS_COPY}
        </p>
      ) : activeScope === "book" && activeBook === null ? (
        <p className="font-ui text-ui-md text-on-surface-variant m-0">
          {PRONUNCIATION_LEXICON_CHOOSE_BOOK_COPY}
        </p>
      ) : isEmpty ? (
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
                    className="px-2.5 py-1.5 font-label text-label-md font-semibold text-on-surface-variant"
                  >
                    Phrase
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-1.5 font-label text-label-md font-semibold text-on-surface-variant"
                  >
                    Respelling
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-1.5 font-label text-label-md font-semibold text-on-surface-variant"
                  >
                    Scope
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-1.5 text-right font-label text-label-md font-semibold text-on-surface-variant"
                  >
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/50">
                {pagedEntries.map((entry) => (
                  <PronunciationEntryRow
                    key={entry.id}
                    entry={entry}
                    activeScope={activeScope}
                    activeBookTitle={activeBookTitle}
                    hasGlobalMatch={hasGlobalMatch}
                    isConfirming={showDeleteConfirmation && confirmingId === entry.id}
                    isPreviewing={previewingEntryId === entry.id}
                    isDeleting={deletingId === entry.id}
                    disabled={disabled}
                    busy={busy}
                    previewBusy={previewBusy}
                    saving={saving}
                    deleteInFlight={deleteInFlight}
                    formOpen={formOpen}
                    deleteError={deleteError}
                    cancelRef={cancelRef}
                    onPreviewEntry={onPreviewEntry}
                    onOpenEdit={onOpenEdit}
                    onStartDelete={onStartDelete}
                    onCancelDelete={onCancelDelete}
                    onConfirmDelete={onConfirmDelete}
                    registerDeleteButton={registerDeleteButton}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 ? (
            <nav
              aria-label="Pronunciation Lexicon pagination"
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <output aria-live="polite" className="m-0 font-ui text-ui-sm text-on-surface-variant">
                {`Page ${currentPage} of ${totalPages}`}
              </output>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="utility"
                  size="sm"
                  disabled={paginationLocked || currentPage <= 1}
                  onClick={() => onSetPage(currentPage - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="utility"
                  size="sm"
                  disabled={paginationLocked || currentPage >= totalPages}
                  onClick={() => onSetPage(currentPage + 1)}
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
          <Button
            size="unstyled"
            variant="secondary"
            ref={addButtonRef}
            type="button"
            disabled={disabled || atLimit || busy || deleteInFlight}
            onClick={onOpenAdd}
            className="inline-flex items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-high px-2.5 py-1 font-label text-label-md text-on-surface hover:bg-surface-container-highest disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <Icon icon={Plus} size="xs" />
            <span>Add pronunciation</span>
          </Button>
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
}
