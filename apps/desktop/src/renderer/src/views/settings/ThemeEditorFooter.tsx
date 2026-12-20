import { Button, cn } from "@tranquility/design-system";
import type { RefObject } from "react";
import { themeGhostButtonClass } from "./themeEditorClasses.js";

export interface ThemeEditorFooterProps {
  resetButtonRef: RefObject<HTMLButtonElement>;
  deleteButtonRef: RefObject<HTMLButtonElement>;
  canReset: boolean;
  canDelete: boolean;
  onReset: () => void;
  onDelete: () => void;
  onDone: () => void;
}

export function ThemeEditorFooter({
  resetButtonRef,
  deleteButtonRef,
  canReset,
  canDelete,
  onReset,
  onDelete,
  onDone,
}: ThemeEditorFooterProps) {
  return (
    <div className="flex items-center justify-between gap-2 pt-1">
      <div className="flex items-center gap-1">
        <button
          ref={resetButtonRef}
          type="button"
          disabled={!canReset}
          onClick={onReset}
          className={themeGhostButtonClass}
        >
          Reset
        </button>
        <button
          ref={deleteButtonRef}
          type="button"
          disabled={!canDelete}
          onClick={onDelete}
          className={cn(themeGhostButtonClass, "text-error hover:text-error")}
        >
          Delete
        </button>
      </div>
      <Button variant="primary" size="sm" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}
