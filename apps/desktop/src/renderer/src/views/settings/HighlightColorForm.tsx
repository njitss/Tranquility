import { Button, Input } from "@tranquility/design-system";
import type { FormEvent, RefObject } from "react";

export interface HighlightColorFormError {
  field: "name" | "hex" | "operation";
  message: string;
}

export interface HighlightColorAddFormProps {
  addName: string;
  addHexInput: string;
  normalizedAddHex: string | null;
  defaultAddColor: string;
  adding: boolean;
  addDisabled: boolean;
  addError: HighlightColorFormError | null;
  addWarningLines: readonly string[];
  addNameErrorId: string;
  addHexErrorId: string;
  addButtonId: string;
  addNameRef: RefObject<HTMLInputElement>;
  addHexRef: RefObject<HTMLInputElement>;
  onAddNameChange: (value: string) => void;
  onAddHexChange: (value: string) => void;
  onClearError: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
}

export function HighlightColorAddForm({
  addName,
  addHexInput,
  normalizedAddHex,
  defaultAddColor,
  adding,
  addDisabled,
  addError,
  addWarningLines,
  addNameErrorId,
  addHexErrorId,
  addButtonId,
  addNameRef,
  addHexRef,
  onAddNameChange,
  onAddHexChange,
  onClearError,
  onSubmit,
}: HighlightColorAddFormProps) {
  const addNameInvalid = addError?.field === "name";
  const addHexInvalid = addError?.field === "hex";
  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      aria-busy={adding || undefined}
      className="flex flex-wrap items-center gap-1.5"
    >
      <Input
        ref={addNameRef}
        type="text"
        aria-label="Color name"
        placeholder="e.g., Study Blue"
        maxLength={40}
        aria-invalid={addNameInvalid || undefined}
        aria-describedby={addNameInvalid ? addNameErrorId : undefined}
        value={addName}
        onChange={(event) => {
          onAddNameChange(event.target.value);
          onClearError();
        }}
        disabled={addDisabled}
        className="flex-1 min-w-(--tq-layout-dialog-highlight-color-name-min-width) py-1 font-ui text-label-md"
      />
      <label
        htmlFor={`${addButtonId}-color-picker`}
        className="relative w-6 h-6 rounded-full border border-outline-variant/80 shadow-control cursor-pointer overflow-hidden shrink-0 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary"
        style={{ backgroundColor: normalizedAddHex ?? defaultAddColor }}
      >
        <Input
          id={`${addButtonId}-color-picker`}
          type="color"
          aria-label="Choose highlight color"
          value={normalizedAddHex ?? defaultAddColor.toLowerCase()}
          onChange={(event) => {
            onAddHexChange(event.target.value.toUpperCase());
            onClearError();
          }}
          disabled={addDisabled}
          className="opacity-0 absolute inset-0 w-full h-full cursor-pointer disabled:cursor-not-allowed"
        />
      </label>
      <Input
        ref={addHexRef}
        type="text"
        aria-label="Hex color"
        placeholder="#RRGGBB"
        aria-invalid={addHexInvalid || undefined}
        aria-describedby={addHexInvalid ? addHexErrorId : undefined}
        value={addHexInput}
        onChange={(event) => {
          onAddHexChange(event.target.value);
          onClearError();
        }}
        disabled={addDisabled}
        className="w-20 py-1 font-mono text-mono-sm uppercase"
      />
      <Button
        id={addButtonId}
        type="submit"
        variant="primary"
        size="sm"
        disabled={addDisabled}
        className="shrink-0"
      >
        {adding ? "Adding…" : "Add color"}
      </Button>
      {addError ? (
        <p
          id={
            addError.field === "name"
              ? addNameErrorId
              : addError.field === "hex"
                ? addHexErrorId
                : undefined
          }
          role="alert"
          className="m-0 w-full font-ui text-label-md text-error"
        >
          {addError.message}
        </p>
      ) : null}
      {addWarningLines.length > 0 ? (
        <output
          aria-live="polite"
          aria-label={addWarningLines.join(" ")}
          data-testid="add-color-contrast-warnings"
          className="w-full flex flex-col gap-0.5 text-status-warn"
        >
          {addWarningLines.map((line) => (
            <span key={line} className="font-ui text-label-md">
              {line}
            </span>
          ))}
        </output>
      ) : null}
    </form>
  );
}

export interface HighlightColorEditFormProps {
  entryName: string;
  entryColor: string;
  editName: string;
  editHexInput: string;
  normalizedEditHex: string | null;
  editingSaving: boolean;
  editError: HighlightColorFormError | null;
  editWarningLines: readonly string[];
  editNameErrorId: string;
  editHexErrorId: string;
  formTestId: string;
  warningTestId: string;
  editNameRef: RefObject<HTMLInputElement>;
  editHexRef: RefObject<HTMLInputElement>;
  onEditNameChange: (value: string) => void;
  onEditHexChange: (value: string) => void;
  onClearError: () => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
}

export function HighlightColorEditForm({
  entryName,
  entryColor,
  editName,
  editHexInput,
  normalizedEditHex,
  editingSaving,
  editError,
  editWarningLines,
  editNameErrorId,
  editHexErrorId,
  formTestId,
  warningTestId,
  editNameRef,
  editHexRef,
  onEditNameChange,
  onEditHexChange,
  onClearError,
  onCancel,
  onSubmit,
}: HighlightColorEditFormProps) {
  const editNameInvalid = editError?.field === "name";
  const editHexInvalid = editError?.field === "hex";
  return (
    <form
      data-testid={formTestId}
      aria-busy={editingSaving || undefined}
      onSubmit={(event) => void onSubmit(event)}
      className="w-full"
    >
      <fieldset
        aria-label={`Edit ${entryName}`}
        className="border-0 p-0 m-0 min-w-0 flex flex-wrap items-center gap-1.5"
      >
        <Input
          ref={editNameRef}
          type="text"
          aria-label="Color name"
          placeholder="e.g., Study Blue"
          maxLength={40}
          aria-invalid={editNameInvalid || undefined}
          aria-describedby={editNameInvalid ? editNameErrorId : undefined}
          value={editName}
          onChange={(event) => {
            onEditNameChange(event.target.value);
            onClearError();
          }}
          disabled={editingSaving}
          className="flex-1 min-w-(--tq-layout-dialog-highlight-color-name-min-width) py-1 font-ui text-label-md"
        />
        <label
          htmlFor={`${formTestId}-color-picker`}
          className="relative w-6 h-6 rounded-full border border-outline-variant/80 shadow-control cursor-pointer overflow-hidden shrink-0 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary"
          style={{ backgroundColor: normalizedEditHex ?? entryColor }}
        >
          <Input
            id={`${formTestId}-color-picker`}
            type="color"
            aria-label="Choose highlight color"
            value={normalizedEditHex ?? entryColor.toLowerCase()}
            onChange={(event) => {
              onEditHexChange(event.target.value.toUpperCase());
              onClearError();
            }}
            disabled={editingSaving}
            className="opacity-0 absolute inset-0 w-full h-full cursor-pointer disabled:cursor-not-allowed"
          />
        </label>
        <Input
          ref={editHexRef}
          type="text"
          aria-label="Hex color"
          placeholder="#RRGGBB"
          aria-invalid={editHexInvalid || undefined}
          aria-describedby={editHexInvalid ? editHexErrorId : undefined}
          value={editHexInput}
          onChange={(event) => {
            onEditHexChange(event.target.value);
            onClearError();
          }}
          disabled={editingSaving}
          className="w-20 py-1 font-mono text-mono-sm uppercase"
        />
        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="utility"
            size="sm"
            type="button"
            onClick={onCancel}
            disabled={editingSaving}
          >
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={editingSaving}>
            {editingSaving ? "Saving…" : "Save"}
          </Button>
        </div>
        {editError ? (
          <p
            id={
              editError.field === "name"
                ? editNameErrorId
                : editError.field === "hex"
                  ? editHexErrorId
                  : undefined
            }
            role="alert"
            className="m-0 w-full font-ui text-label-md text-error"
          >
            {editError.message}
          </p>
        ) : null}
        {editWarningLines.length > 0 ? (
          <output
            aria-live="polite"
            aria-label={editWarningLines.join(" ")}
            data-testid={warningTestId}
            className="w-full flex flex-col gap-0.5 text-status-warn"
          >
            {editWarningLines.map((line) => (
              <span key={line} className="font-ui text-label-md">
                {line}
              </span>
            ))}
          </output>
        ) : null}
      </fieldset>
    </form>
  );
}
