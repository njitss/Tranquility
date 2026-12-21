import {
  BookOpen,
  Button,
  Copy,
  FilePen,
  Icon,
  IconButton,
  PenLine,
  Trash2,
  Volume2,
} from "@tranquility/design-system";
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import type { TooltipHandlers } from "./types.js";

export interface SelectionActionRowProps {
  annotateButtonRef: RefObject<HTMLButtonElement>;
  targetColor: string | null;
  displayedColorLabel: string;
  swatchColor: string;
  paletteOpen: boolean;
  onAnnotateMouseEnter: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onAnnotateMouseLeave: () => void;
  onAnnotateFocus: (event: React.FocusEvent<HTMLButtonElement>) => void;
  onAnnotateBlur: (event: React.FocusEvent<HTMLButtonElement>) => void;
  onAnnotateMouseDown: () => void;
  onAnnotateKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onClickAnnotate: () => void;
  tooltipHandlers: TooltipHandlers;
  noteComposerOpen: boolean;
  onToggleNoteComposer: () => void;
  definitionLoading: boolean;
  onLookupDefinition: () => void;
  onCopyPassage: () => void;
  onReadAloudFromHere?: () => void;
  highlightPresent: boolean;
  onRemoveHighlight: () => void;
}

export function SelectionActionRow({
  annotateButtonRef,
  targetColor,
  displayedColorLabel,
  swatchColor,
  paletteOpen,
  onAnnotateMouseEnter,
  onAnnotateMouseLeave,
  onAnnotateFocus,
  onAnnotateBlur,
  onAnnotateMouseDown,
  onAnnotateKeyDown,
  onClickAnnotate,
  tooltipHandlers,
  noteComposerOpen,
  onToggleNoteComposer,
  definitionLoading,
  onLookupDefinition,
  onCopyPassage,
  onReadAloudFromHere,
  highlightPresent,
  onRemoveHighlight,
}: SelectionActionRowProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-1">
      <Button
        size="unstyled"
        variant="tertiary"
        ref={annotateButtonRef}
        type="button"
        aria-label={`Annotate with ${displayedColorLabel} highlight`}
        disabled={!targetColor}
        aria-expanded={paletteOpen}
        className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border-0 bg-transparent px-2 text-primary hover:bg-surface-container hover:text-primary cursor-pointer transition-colors duration-state-change ease-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed disabled:pointer-events-none"
        onMouseEnter={onAnnotateMouseEnter}
        onMouseLeave={onAnnotateMouseLeave}
        onFocus={onAnnotateFocus}
        onBlur={onAnnotateBlur}
        onMouseDown={onAnnotateMouseDown}
        onKeyDown={onAnnotateKeyDown}
        onClick={onClickAnnotate}
      >
        <Icon icon={PenLine} size="xs" />
        <span
          aria-hidden="true"
          data-testid="annotate-latest-color"
          data-color={targetColor ?? "unavailable"}
          className="h-2.5 w-2.5 rounded-full border border-outline-variant shrink-0"
          style={{ backgroundColor: swatchColor }}
        />
      </Button>
      <IconButton
        variant="ghost"
        size="lg"
        type="button"
        aria-label="Note"
        aria-expanded={noteComposerOpen}
        className="inline-flex items-center justify-center border-0 bg-transparent p-0 text-primary hover:bg-surface-container hover:text-primary cursor-pointer transition-colors duration-state-change ease-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        {...tooltipHandlers("Note")}
        onClick={onToggleNoteComposer}
      >
        <Icon icon={FilePen} size="sm" />
      </IconButton>
      <IconButton
        variant="ghost"
        size="lg"
        type="button"
        aria-label="Define"
        disabled={definitionLoading}
        className="inline-flex items-center justify-center border-0 bg-transparent p-0 text-primary hover:bg-surface-container hover:text-primary cursor-pointer transition-colors duration-state-change ease-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed disabled:pointer-events-none"
        {...tooltipHandlers("Define")}
        onClick={onLookupDefinition}
      >
        <Icon icon={BookOpen} size="sm" />
      </IconButton>
      <IconButton
        variant="ghost"
        size="lg"
        type="button"
        aria-label="Copy passage"
        className="inline-flex items-center justify-center border-0 bg-transparent p-0 text-primary hover:bg-surface-container hover:text-primary cursor-pointer transition-colors duration-state-change ease-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        {...tooltipHandlers("Copy")}
        onClick={onCopyPassage}
      >
        <Icon icon={Copy} size="sm" />
      </IconButton>
      {onReadAloudFromHere ? (
        <IconButton
          variant="ghost"
          size="lg"
          type="button"
          aria-label="Start dictation from here"
          className="inline-flex items-center justify-center border-0 bg-transparent p-0 text-primary hover:bg-surface-container hover:text-primary cursor-pointer transition-colors duration-state-change ease-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          {...tooltipHandlers("Start dictation from here")}
          onClick={onReadAloudFromHere}
        >
          <Icon icon={Volume2} size="sm" />
        </IconButton>
      ) : null}
      {highlightPresent ? (
        <IconButton
          variant="danger"
          size="lg"
          type="button"
          aria-label="Remove highlight"
          className="inline-flex items-center justify-center border-0 bg-transparent p-0 text-error hover:bg-error-container/40 cursor-pointer transition-colors duration-state-change ease-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          {...tooltipHandlers("Remove")}
          onClick={onRemoveHighlight}
        >
          <Icon icon={Trash2} size="sm" />
        </IconButton>
      ) : null}
    </div>
  );
}
