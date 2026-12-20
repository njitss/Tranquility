import { Button, SegmentedControl } from "@tranquility/design-system";
import type { ThemeBaseMode } from "@tranquility/shared";
import type { FormEvent, RefObject } from "react";
import { themeGhostButtonClass } from "./themeEditorClasses.js";

const THEME_BASE_OPTIONS: ReadonlyArray<{ value: ThemeBaseMode; label: string }> = [
  { value: "standard", label: "Standard" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export interface CreateThemeFormProps {
  kindLabel: "App" | "Reader";
  createName: string;
  createBase: ThemeBaseMode;
  createError: string | null;
  createErrorId: string;
  createBusy: boolean;
  createNameRef: RefObject<HTMLInputElement>;
  onNameChange: (value: string) => void;
  onBaseChange: (base: ThemeBaseMode) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
}

export function CreateThemeForm({
  kindLabel,
  createName,
  createBase,
  createError,
  createErrorId,
  createBusy,
  createNameRef,
  onNameChange,
  onBaseChange,
  onCancel,
  onSubmit,
}: CreateThemeFormProps) {
  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      className="rounded-default bg-surface-container-low border border-outline-variant p-2.5 flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={createNameRef}
          type="text"
          placeholder="Theme name"
          aria-label={`New ${kindLabel} Theme name`}
          aria-invalid={createError ? true : undefined}
          aria-describedby={createError ? createErrorId : undefined}
          value={createName}
          onChange={(event) => onNameChange(event.target.value)}
          className="flex-1 min-w-[140px] rounded-default border border-outline-variant bg-surface-container-low px-2.5 py-1 font-ui text-label-md text-on-surface placeholder:text-outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
        />
        <SegmentedControl
          aria-label={`New ${kindLabel} Theme base`}
          size="sm"
          options={THEME_BASE_OPTIONS}
          value={createBase}
          onChange={onBaseChange}
          className="rounded-default"
        />
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            disabled={createBusy}
            className={themeGhostButtonClass}
          >
            Cancel
          </button>
          <Button type="submit" variant="primary" size="sm" disabled={createBusy}>
            Create
          </Button>
        </div>
      </div>
      {createError ? (
        <p id={createErrorId} role="alert" className="m-0 font-ui text-label-md text-error">
          {createError}
        </p>
      ) : null}
    </form>
  );
}
