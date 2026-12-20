import { AlertCircle, Icon, PenLine, Trash2 } from "@tranquility/design-system";
import type { HighlightPaletteEntry } from "@tranquility/shared";
import type { FormEvent, RefObject } from "react";
import { HighlightColorEditForm } from "./HighlightColorForm.js";
import type { HighlightColorFormError } from "./HighlightColorForm.js";
import {
  highlightColorDeleteButtonClass,
  highlightColorIconButtonClass,
} from "./highlightColorClasses.js";
import { getLowContrastWarningLines } from "./highlightColorContrast.js";

export interface HighlightColorRowProps {
  entry: HighlightPaletteEntry;
  baseId: string;
  activeCount: number;
  editing: boolean;
  deletingRowId: string | null;
  editName: string;
  editHexInput: string;
  normalizedEditHex: string | null;
  editingSaving: boolean;
  editError: HighlightColorFormError | null;
  editWarningLines: readonly string[];
  editNameRef: RefObject<HTMLInputElement>;
  editHexRef: RefObject<HTMLInputElement>;
  onEditNameChange: (value: string) => void;
  onEditHexChange: (value: string) => void;
  onClearEditError: () => void;
  onCancelEditing: () => void;
  onEditSubmit: (event: FormEvent<HTMLFormElement>, entry: HighlightPaletteEntry) => void;
  onStartEditing: (entry: HighlightPaletteEntry) => void;
  onDeleteClick: (entry: HighlightPaletteEntry) => void;
  registerEditButton: (id: string, node: HTMLButtonElement | null) => void;
  registerDeleteButton: (id: string, node: HTMLButtonElement | null) => void;
}

export function HighlightColorRow({
  entry,
  baseId,
  activeCount,
  editing,
  deletingRowId,
  editName,
  editHexInput,
  normalizedEditHex,
  editingSaving,
  editError,
  editWarningLines,
  editNameRef,
  editHexRef,
  onEditNameChange,
  onEditHexChange,
  onClearEditError,
  onCancelEditing,
  onEditSubmit,
  onStartEditing,
  onDeleteClick,
  registerEditButton,
  registerDeleteButton,
}: HighlightColorRowProps) {
  if (editing) {
    const editNameErrorId = `${baseId}-edit-name-error-${entry.id}`;
    const editHexErrorId = `${baseId}-edit-hex-error-${entry.id}`;
    return (
      <li data-testid={`highlight-color-row-${entry.id}`} className="px-2.5 py-1.5">
        <HighlightColorEditForm
          entryName={entry.name}
          entryColor={entry.color}
          editName={editName}
          editHexInput={editHexInput}
          normalizedEditHex={normalizedEditHex}
          editingSaving={editingSaving}
          editError={editError}
          editWarningLines={editWarningLines}
          editNameErrorId={editNameErrorId}
          editHexErrorId={editHexErrorId}
          formTestId={`highlight-color-edit-form-${entry.id}`}
          warningTestId={`edit-color-contrast-warnings-${entry.id}`}
          editNameRef={editNameRef}
          editHexRef={editHexRef}
          onEditNameChange={onEditNameChange}
          onEditHexChange={onEditHexChange}
          onClearError={onClearEditError}
          onCancel={onCancelEditing}
          onSubmit={(event) => onEditSubmit(event, entry)}
        />
      </li>
    );
  }

  const warnings = getLowContrastWarningLines(entry.color);
  const warningText = warnings.join(" ");
  return (
    <li
      data-testid={`highlight-color-row-${entry.id}`}
      className="px-2.5 py-1.5 flex items-center justify-between gap-2"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          className="w-3.5 h-3.5 rounded-full shrink-0 border border-outline-variant/60"
          style={{ backgroundColor: entry.color }}
          aria-hidden="true"
        />
        <span className="font-label text-label-md font-medium text-on-surface truncate">
          {entry.name}
        </span>
        <span className="font-mono text-mono-sm text-on-surface-variant">
          {entry.color.toLowerCase()}
        </span>
        {warnings.length > 0 ? (
          <output
            aria-live="polite"
            aria-label={warningText}
            title={warningText}
            data-testid={`highlight-color-warning-${entry.id}`}
            className="inline-flex items-center text-status-warn cursor-help shrink-0"
          >
            <Icon icon={AlertCircle} size="xs" />
            <span className="sr-only">{warningText}</span>
          </output>
        ) : null}
      </div>
      <div className="flex items-center gap-0.5 shrink-0">
        <button
          ref={(node) => registerEditButton(entry.id, node)}
          type="button"
          title="Edit color"
          aria-label={`Edit ${entry.name}`}
          onClick={() => onStartEditing(entry)}
          className={highlightColorIconButtonClass}
        >
          <Icon icon={PenLine} size="xs" />
        </button>
        <button
          ref={(node) => registerDeleteButton(entry.id, node)}
          type="button"
          title="Delete color"
          aria-label={`Delete ${entry.name}`}
          disabled={activeCount <= 1 || deletingRowId === entry.id}
          onClick={() => onDeleteClick(entry)}
          className={highlightColorDeleteButtonClass}
        >
          <Icon icon={Trash2} size="xs" />
        </button>
      </div>
    </li>
  );
}
