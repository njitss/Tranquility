import { Button } from "@tranquility/design-system";
import type { RefObject } from "react";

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
        <Button
          variant="utility"
          size="sm"
          ref={resetButtonRef}
          type="button"
          disabled={!canReset}
          onClick={onReset}
        >
          Reset
        </Button>
        <Button
          variant="utility"
          size="sm"
          ref={deleteButtonRef}
          type="button"
          disabled={!canDelete}
          onClick={onDelete}
          className="text-error hover:text-error"
        >
          Delete
        </Button>
      </div>
      <Button variant="primary" size="sm" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}
