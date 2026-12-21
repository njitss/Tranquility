import {
  Button,
  Icon,
  IconButton,
  PenLine,
  Play,
  Square,
  Trash2,
} from "@tranquility/design-system";
import type { PronunciationEntry } from "@tranquility/shared";
import type { RefObject } from "react";
import {
  PRONUNCIATION_LEXICON_OVERRIDES_GLOBAL_COPY,
  globalRemovalCopy,
  perBookRemovalCopy,
} from "./pronunciationCopy.js";

export interface PronunciationEntryRowProps {
  entry: PronunciationEntry;
  activeScope: "global" | "book";
  activeBookTitle: string;
  hasGlobalMatch: (phrase: string) => boolean;
  isConfirming: boolean;
  isPreviewing: boolean;
  isDeleting: boolean;
  disabled: boolean;
  busy: boolean;
  previewBusy: boolean;
  saving: boolean;
  deleteInFlight: boolean;
  formOpen: boolean;
  deleteError: string | null;
  cancelRef: RefObject<HTMLButtonElement>;
  onPreviewEntry: (entry: PronunciationEntry) => void;
  onOpenEdit: (entry: PronunciationEntry) => void;
  onStartDelete: (entry: PronunciationEntry) => void;
  onCancelDelete: (entryId: string) => void;
  onConfirmDelete: (entryId: string) => void;
  registerDeleteButton: (entryId: string, node: HTMLButtonElement | null) => void;
}

function scopeLabelFor(activeScope: "global" | "book", overridesGlobal: boolean): string {
  if (overridesGlobal) {
    return PRONUNCIATION_LEXICON_OVERRIDES_GLOBAL_COPY;
  }
  return activeScope === "global" ? "Global" : "Per-book";
}

export function PronunciationEntryRow({
  entry,
  activeScope,
  activeBookTitle,
  hasGlobalMatch,
  isConfirming,
  isPreviewing,
  isDeleting,
  disabled,
  busy,
  previewBusy,
  saving,
  deleteInFlight,
  formOpen,
  deleteError,
  cancelRef,
  onPreviewEntry,
  onOpenEdit,
  onStartDelete,
  onCancelDelete,
  onConfirmDelete,
  registerDeleteButton,
}: PronunciationEntryRowProps) {
  const entryHasGlobalMatch = hasGlobalMatch(entry.phrase);
  const overridesGlobal = activeScope === "book" && entryHasGlobalMatch;
  const removalCopy =
    activeScope === "book"
      ? perBookRemovalCopy(entry.phrase, activeBookTitle, entryHasGlobalMatch)
      : globalRemovalCopy(entry.phrase);
  const scopeLabel = scopeLabelFor(activeScope, overridesGlobal);

  return (
    <>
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
            <IconButton
              variant="ghost"
              size="md"
              type="button"
              aria-label={isPreviewing ? `Stop “${entry.phrase}”` : `Preview “${entry.phrase}”`}
              title={isPreviewing ? `Stop “${entry.phrase}”` : `Preview “${entry.phrase}”`}
              aria-busy={isPreviewing && previewBusy ? true : undefined}
              disabled={
                disabled || busy || previewBusy || deleteInFlight || (saving && !isPreviewing)
              }
              onClick={() => onPreviewEntry(entry)}
              className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={isPreviewing ? Square : Play} size="xs" />
            </IconButton>
            <IconButton
              variant="ghost"
              size="md"
              type="button"
              aria-label={`Edit “${entry.phrase}”`}
              title={`Edit “${entry.phrase}”`}
              disabled={disabled || busy || deleteInFlight}
              onClick={() => onOpenEdit(entry)}
              className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={PenLine} size="xs" />
            </IconButton>
            <IconButton
              variant="ghost"
              size="md"
              ref={(node) => registerDeleteButton(entry.id, node)}
              type="button"
              aria-label={`Delete “${entry.phrase}”`}
              title={`Delete “${entry.phrase}”`}
              disabled={disabled || busy || deleteInFlight || formOpen}
              onClick={() => onStartDelete(entry)}
              className="inline-flex items-center justify-center text-status-err hover:bg-surface-container disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={Trash2} size="xs" />
            </IconButton>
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
              <p className="font-ui text-ui-sm text-on-surface m-0">{removalCopy}</p>
              {deleteError ? (
                <p role="alert" className="font-ui text-ui-sm text-status-err m-0">
                  {deleteError}
                </p>
              ) : null}
              <div className="flex items-center gap-1.5">
                <Button
                  size="unstyled"
                  variant="utility"
                  ref={cancelRef}
                  type="button"
                  disabled={busy || isDeleting}
                  onClick={() => onCancelDelete(entry.id)}
                  className="inline-flex items-center justify-center rounded-full px-2.5 py-1 font-label text-label-md text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                >
                  Cancel
                </Button>
                <Button
                  size="unstyled"
                  variant="utility"
                  type="button"
                  aria-busy={isDeleting || undefined}
                  disabled={busy || isDeleting}
                  onClick={() => onConfirmDelete(entry.id)}
                  className="inline-flex items-center justify-center rounded-full px-2.5 py-1 font-label text-label-md text-status-err hover:bg-surface-container disabled:opacity-55 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                >
                  {isDeleting ? "Removing…" : "Remove"}
                </Button>
              </div>
            </fieldset>
          </td>
        </tr>
      ) : null}
    </>
  );
}
