import { Button, Input, Modal, Text, cn } from "@tranquility/design-system";
import type { HighlightPaletteEntry } from "@tranquility/shared";
import type { RefObject } from "react";

export interface HighlightColorDeletePrompt {
  entry: HighlightPaletteEntry;
  highlightCount: number;
}

export interface DeleteHighlightColorDialogProps {
  deletePrompt: HighlightColorDeletePrompt | null;
  remainingDeleteEntries: readonly HighlightPaletteEntry[];
  reassignTargetId: string;
  reassignGroupName: string;
  deleteTitleId: string;
  deleteDescriptionId: string;
  deleteBusy: boolean;
  deleteError: string | null;
  deleteCancelRef: RefObject<HTMLButtonElement>;
  onReassignTargetChange: (entryId: string) => void;
  onClearDeleteError: () => void;
  onClose: () => void;
  onConfirm: () => void;
}

export function DeleteHighlightColorDialog({
  deletePrompt,
  remainingDeleteEntries,
  reassignTargetId,
  reassignGroupName,
  deleteTitleId,
  deleteDescriptionId,
  deleteBusy,
  deleteError,
  deleteCancelRef,
  onReassignTargetChange,
  onClearDeleteError,
  onClose,
  onConfirm,
}: DeleteHighlightColorDialogProps) {
  return (
    <Modal
      open={deletePrompt !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
      role="alertdialog"
      aria-labelledby={deleteTitleId}
      aria-describedby={deleteDescriptionId}
      aria-busy={deleteBusy || undefined}
      initialFocusRef={deleteCancelRef}
      closeOnEscape={!deleteBusy}
      closeOnBackdropClick={!deleteBusy}
      className="max-w-sm gap-gutter-sm"
    >
      {deletePrompt ? (
        <div className="flex flex-col gap-gutter-sm">
          <Text as="h2" id={deleteTitleId} variant="title-md">
            {`Delete “${deletePrompt.entry.name}”?`}
          </Text>
          <Text id={deleteDescriptionId} variant="ui-md" tone="muted">
            {deletePrompt.highlightCount === 1
              ? "1 Highlight uses this color across your Library. Choose a color to reassign it to before deleting it."
              : `${deletePrompt.highlightCount} Highlights use this color across your Library. Choose a color to reassign them to before deleting it.`}
          </Text>
          <fieldset
            role="radiogroup"
            aria-label="Reassign Highlights to"
            className="border-0 p-0 m-0 min-w-0 flex flex-col gap-1.5"
          >
            <legend className="font-label text-label-md text-on-surface-variant mb-1">
              Reassign Highlights to
            </legend>
            {remainingDeleteEntries.map((entry) => {
              const selected = reassignTargetId === entry.id;
              return (
                <label
                  key={entry.id}
                  htmlFor={`reassign-highlight-color-${entry.id}`}
                  className={cn(
                    "px-2.5 py-1.5 rounded-default bg-surface-container-low border flex items-center gap-2 cursor-pointer",
                    selected ? "border-primary/60" : "border-outline-variant",
                    deleteBusy && "cursor-not-allowed opacity-70",
                  )}
                >
                  <Input
                    id={`reassign-highlight-color-${entry.id}`}
                    type="radio"
                    name={reassignGroupName}
                    value={entry.id}
                    checked={selected}
                    disabled={deleteBusy}
                    onChange={() => {
                      onReassignTargetChange(entry.id);
                      onClearDeleteError();
                    }}
                    className="h-4 w-4 shrink-0 border-0 bg-transparent p-0 accent-primary"
                  />
                  <span
                    className="w-3.5 h-3.5 rounded-full shrink-0"
                    style={{ backgroundColor: entry.color }}
                    aria-hidden="true"
                  />
                  <span className="font-ui text-ui-md text-on-surface">{entry.name}</span>
                </label>
              );
            })}
          </fieldset>
          {deleteError ? (
            <p role="alert" className="m-0 font-ui text-label-md text-error">
              {deleteError}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              size="unstyled"
              variant="secondary"
              ref={deleteCancelRef}
              type="button"
              disabled={deleteBusy}
              onClick={onClose}
              className="inline-flex items-center justify-center rounded-full border border-outline-variant bg-surface-container-high px-3 py-1.5 font-label text-label-md text-on-surface hover:bg-surface-container-highest disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Cancel
            </Button>
            <Button variant="danger" size="sm" disabled={deleteBusy} onClick={onConfirm}>
              {deleteBusy ? "Reassigning…" : "Reassign and Delete"}
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
