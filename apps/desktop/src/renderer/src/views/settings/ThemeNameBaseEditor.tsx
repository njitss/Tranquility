import { Input, SegmentedControl } from "@tranquility/design-system";
import type { ThemeBaseMode } from "@tranquility/shared";
import type { RefObject } from "react";

const THEME_BASE_OPTIONS: ReadonlyArray<{ value: ThemeBaseMode; label: string }> = [
  { value: "standard", label: "Standard" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export interface ThemeNameBaseEditorProps {
  editNameRef: RefObject<HTMLInputElement>;
  nameDraft: string;
  nameError: string | null;
  nameErrorId: string;
  baseMode: ThemeBaseMode;
  onNameChange: (value: string) => void;
  onNameBlur: () => void;
  onNameEnter: () => void;
  onBaseChange: (baseMode: ThemeBaseMode) => void;
}

export function ThemeNameBaseEditor({
  editNameRef,
  nameDraft,
  nameError,
  nameErrorId,
  baseMode,
  onNameChange,
  onNameBlur,
  onNameEnter,
  onBaseChange,
}: ThemeNameBaseEditorProps) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <Input
          ref={editNameRef}
          type="text"
          value={nameDraft}
          aria-label="Theme name"
          placeholder="Theme name"
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? nameErrorId : undefined}
          onChange={(event) => onNameChange(event.target.value)}
          onBlur={onNameBlur}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onNameEnter();
            }
          }}
          className="flex-1 min-w-(--tq-layout-dialog-theme-name-min-width) py-1.5 font-ui text-ui-md"
        />
        <SegmentedControl
          aria-label="Base"
          size="sm"
          options={THEME_BASE_OPTIONS}
          value={baseMode}
          onChange={onBaseChange}
        />
      </div>
      {nameError ? (
        <p id={nameErrorId} role="alert" className="m-0 font-ui text-label-md text-error">
          {nameError}
        </p>
      ) : null}
    </>
  );
}
