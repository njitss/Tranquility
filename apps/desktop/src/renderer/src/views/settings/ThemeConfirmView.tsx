import { Button, Text } from "@tranquility/design-system";
import type { RefObject } from "react";

export interface ThemeConfirmViewProps {
  variant: "reset" | "delete";
  themeName: string;
  baseMode: string;
  description: string;
  error: string | null;
  busy: boolean;
  confirmLabel: string;
  confirmTitleId: string;
  confirmDescriptionId: string;
  confirmCancelRef: RefObject<HTMLButtonElement>;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ThemeConfirmView({
  variant,
  themeName,
  baseMode,
  description,
  error,
  busy,
  confirmLabel,
  confirmTitleId,
  confirmDescriptionId,
  confirmCancelRef,
  onCancel,
  onConfirm,
}: ThemeConfirmViewProps) {
  return (
    <div className="flex flex-col gap-gutter-sm">
      <Text as="h2" id={confirmTitleId} variant="title-md">
        {variant === "reset" ? `Reset “${themeName}” to base colors?` : `Delete “${themeName}”?`}
      </Text>
      <Text id={confirmDescriptionId} variant="ui-md" tone="muted">
        {variant === "reset"
          ? `This restores the default ${baseMode} palette for this theme.`
          : description}
      </Text>
      {error ? (
        <p role="alert" className="m-0 font-ui text-label-md text-error">
          {error}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2 pt-1">
        <Button
          size="unstyled"
          variant="secondary"
          ref={confirmCancelRef}
          type="button"
          disabled={busy}
          className="inline-flex items-center justify-center rounded-full border border-outline-variant bg-surface-container-high px-3 py-1.5 font-label text-label-md text-on-surface hover:bg-surface-container-highest disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          variant={variant === "reset" ? "primary" : "danger"}
          size="sm"
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
