import { Button, Check, Icon, IconButton, Input, X, cn } from "@tranquility/design-system";
import type { CollectionIcon } from "@tranquility/shared";
import type { FormEvent, KeyboardEvent, RefObject } from "react";
import { CollectionIconFormButton } from "../CollectionIconFormButton.js";

export interface InlineCollectionComposerProps {
  variant: "top-level" | "nested";
  value: string;
  submitting: boolean;
  icon: CollectionIcon | null;
  inputRef?: RefObject<HTMLInputElement>;
  className?: string;
  onChooseIcon: () => void;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
  onCancel: () => void;
}

export function InlineCollectionComposer({
  variant,
  value,
  submitting,
  icon,
  inputRef,
  className,
  onChooseIcon,
  onChange,
  onSubmit,
  onCancel,
}: InlineCollectionComposerProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      onCancel();
    }
  };

  if (variant === "top-level") {
    return (
      <form
        onSubmit={(event) => void onSubmit(event)}
        className="flex flex-col gap-gutter-xs pt-gutter-xs px-gutter-xs"
      >
        <div className="flex items-center gap-gutter-xs">
          <div className="min-w-0 flex-1">
            <Input
              aria-label="Collection name"
              placeholder="Collection name"
              value={value}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={handleKeyDown}
              autoFocus
              disabled={submitting}
            />
          </div>
          <CollectionIconFormButton icon={icon} disabled={submitting} onClick={onChooseIcon} />
        </div>
        <div className="flex items-center justify-end gap-gutter-xs">
          <Button variant="tertiary" size="sm" onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={submitting || !value.trim()}>
            Create
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      className={cn("flex items-center gap-gutter-xs pt-gutter-xs pb-gutter-xs", className)}
    >
      <Input
        ref={inputRef}
        aria-label="Collection name"
        placeholder="New Collection Inside…"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        disabled={submitting}
        className="min-w-0 flex-1 rounded-sm border border-outline-variant bg-surface-container-low px-2 py-0.5 font-ui text-ui-md text-on-surface placeholder:text-outline transition-colors duration-state-change ease-state-change focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed"
      />
      <CollectionIconFormButton icon={icon} disabled={submitting} onClick={onChooseIcon} />
      <IconButton
        variant="ghost"
        size="sm"
        type="button"
        aria-label="Cancel"
        title="Cancel"
        onClick={onCancel}
        disabled={submitting}
        className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon icon={X} size="xs" />
      </IconButton>
      <IconButton
        variant="primary"
        size="sm"
        type="submit"
        aria-label="Create"
        title="Create"
        disabled={submitting || !value.trim()}
        className="inline-flex items-center justify-center bg-primary text-on-primary shrink-0 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon icon={Check} size="xs" />
      </IconButton>
    </form>
  );
}
