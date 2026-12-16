import {
  BookOpen,
  Button,
  Card,
  Check,
  Copy,
  Icon,
  Popover,
  StickyNote,
  Text,
  Trash2,
  Volume2,
  cn,
  tokens,
} from "@tranquility/design-system";
import {
  type DefinitionLookupResult,
  HIGHLIGHT_COLORS,
  type Highlight,
  type HighlightColor,
  type Note,
} from "@tranquility/shared";
import { type RefObject, useState } from "react";

export interface HighlightColorMeta {
  label: string;
  swatchColor: string;
  highlightBg: string;
  highlightBorder: string;
}

export const HIGHLIGHT_COLOR_META: Record<HighlightColor, HighlightColorMeta> = {
  "botanical-sage": {
    label: "Botanical Sage",
    swatchColor: tokens.palette.greens["sage-green"],
    highlightBg: "rgba(113, 134, 109, 0.24)",
    highlightBorder: "rgba(113, 134, 109, 0.65)",
  },
  "seafoam-teal": {
    label: "Seafoam Teal",
    swatchColor: tokens.palette.greens.eucalyptus,
    highlightBg: "rgba(122, 161, 153, 0.26)",
    highlightBorder: "rgba(122, 161, 153, 0.65)",
  },
  cerulean: {
    label: "Cerulean",
    swatchColor: tokens.palette.blues["cerulean-blue"],
    highlightBg: "rgba(100, 183, 197, 0.26)",
    highlightBorder: "rgba(100, 183, 197, 0.65)",
  },
  "iris-plum": {
    label: "Iris Plum",
    swatchColor: tokens.palette.purples["muted-lavender"],
    highlightBg: "rgba(181, 166, 201, 0.30)",
    highlightBorder: "rgba(110, 80, 102, 0.55)",
  },
  "coral-rose": {
    label: "Coral Rose",
    swatchColor: tokens.palette.pinks["rose-pink"],
    highlightBg: "rgba(219, 126, 126, 0.24)",
    highlightBorder: "rgba(219, 126, 126, 0.65)",
  },
};

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document !== "undefined" && typeof document.execCommand === "function") {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      document.body.removeChild(textarea);
    }
  }
  return false;
}

export interface TextSelectionPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef?: RefObject<HTMLElement | null>;
  passageQuote: string;
  chapterTitle: string;
  pageNumber: number;
  highlight: Highlight | null;
  note: Note | null;
  onSelectColor: (color: HighlightColor) => Promise<void> | void;
  onSaveNote: (body: string) => Promise<void> | void;
  onLookupDefinition: (term: string) => Promise<DefinitionLookupResult>;
  onRemoveHighlight: () => Promise<void> | void;
  onReadAloudFromHere?: () => void;
}

/**
 * Floating glass popover for creating, recoloring, and annotating a Passage or Highlight.
 */
export function TextSelectionPopover({
  open,
  onOpenChange,
  anchorRef,
  passageQuote,
  chapterTitle,
  pageNumber,
  highlight,
  note,
  onSelectColor,
  onSaveNote,
  onLookupDefinition,
  onRemoveHighlight,
  onReadAloudFromHere,
}: TextSelectionPopoverProps) {
  const activeColor = highlight?.color ?? null;
  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState(note?.body ?? "");
  const [savingNote, setSavingNote] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleSelectColor = async (color: HighlightColor) => {
    try {
      await onSelectColor(color);
    } catch {
      setFeedback("Unable to update highlight.");
    }
  };

  const handleToggleNoteComposer = () => {
    setNoteDraft(note?.body ?? "");
    setNoteComposerOpen((prev) => !prev);
  };

  const handleCancelNote = () => {
    setNoteDraft(note?.body ?? "");
    setNoteComposerOpen(false);
  };

  const handleSubmitNote = async () => {
    const trimmed = noteDraft.trim();
    if (!trimmed || savingNote) {
      return;
    }
    setSavingNote(true);
    try {
      await onSaveNote(trimmed);
      setNoteComposerOpen(false);
      setFeedback("Note saved.");
    } catch {
      setFeedback("Unable to save note.");
    } finally {
      setSavingNote(false);
    }
  };

  const handleCopyPassage = async () => {
    const copied = await copyTextToClipboard(passageQuote);
    setFeedback(copied ? "Passage copied." : "Clipboard unavailable.");
  };

  const handleLookupDefinition = async () => {
    const term = passageQuote.trim();
    if (!term) {
      return;
    }
    try {
      const result = await onLookupDefinition(term);
      setFeedback(result.definition ?? result.message);
    } catch {
      setFeedback("Dictionary lookup unavailable.");
    }
  };

  const handleRemoveHighlight = async () => {
    if (!highlight) {
      return;
    }
    try {
      await onRemoveHighlight();
    } catch {
      setFeedback("Unable to remove highlight.");
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      aria-label="Text selection actions"
      className="fixed left-1/2 top-24 -translate-x-1/2 z-40 w-[23rem] max-w-[calc(100vw-2rem)] flex flex-col gap-gutter-sm"
    >
      <div className="flex items-center justify-between gap-gutter-sm">
        <Text as="span" variant="label-sm" tone="muted" className="truncate">
          {chapterTitle} · p. {pageNumber}
        </Text>
      </div>

      <fieldset
        aria-label="Highlight colors"
        className="m-0 p-0 border-0 flex items-center justify-between gap-gutter-xs"
      >
        {HIGHLIGHT_COLORS.map((color) => {
          const meta = HIGHLIGHT_COLOR_META[color];
          const isSelected = activeColor === color;
          return (
            <button
              key={color}
              type="button"
              aria-label={meta.label}
              aria-pressed={isSelected}
              title={meta.label}
              onClick={() => void handleSelectColor(color)}
              style={{ backgroundColor: meta.swatchColor }}
              className={cn(
                "h-8 w-8 rounded-full border-2 flex items-center justify-center text-white cursor-pointer",
                "transition-transform duration-state-change ease-state-change hover:scale-105",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                isSelected ? "border-on-surface ring-2 ring-primary/40" : "border-white/70",
              )}
            >
              {isSelected ? <Check size={14} strokeWidth={2.5} aria-hidden="true" /> : null}
            </button>
          );
        })}
      </fieldset>

      <div className="flex flex-wrap items-center gap-gutter-xs pt-gutter-xs border-t border-outline-variant/60">
        <Button
          variant={noteComposerOpen ? "primary" : "secondary"}
          size="sm"
          aria-expanded={noteComposerOpen}
          onClick={handleToggleNoteComposer}
        >
          <Icon icon={StickyNote} size="xs" />
          <span>Note</span>
        </Button>
        <Button variant="secondary" size="sm" onClick={() => void handleCopyPassage()}>
          <Icon icon={Copy} size="xs" />
          <span>Copy passage</span>
        </Button>
        <Button variant="secondary" size="sm" onClick={() => void handleLookupDefinition()}>
          <Icon icon={BookOpen} size="xs" />
          <span>Look up definition</span>
        </Button>
        {onReadAloudFromHere ? (
          <Button variant="secondary" size="sm" onClick={onReadAloudFromHere}>
            <Icon icon={Volume2} size="xs" />
            <span>Read aloud from here</span>
          </Button>
        ) : null}
        {highlight ? (
          <Button
            variant="tertiary"
            size="sm"
            onClick={() => void handleRemoveHighlight()}
            className="text-error hover:bg-error-container/40"
          >
            <Icon icon={Trash2} size="xs" />
            <span>Remove highlight</span>
          </Button>
        ) : null}
      </div>

      {noteComposerOpen ? (
        <Card
          as="div"
          className="p-gutter-sm bg-surface-container-low border-outline-variant flex flex-col gap-gutter-sm"
        >
          <Text
            variant="ui-md"
            tone="muted"
            className="italic line-clamp-3 border-l-2 border-primary pl-2"
          >
            “{passageQuote}”
          </Text>
          <textarea
            aria-label="Note"
            rows={3}
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
            placeholder="Write a note for this passage..."
            className="w-full rounded-default border border-outline-variant bg-surface-container-lowest px-3 py-2 font-ui text-ui-md text-on-surface placeholder:text-outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary resize-y"
          />
          <div className="flex items-center justify-between gap-gutter-sm">
            <Text as="span" variant="label-md" tone="muted" className="truncate">
              {chapterTitle} · p. {pageNumber}
            </Text>
            <div className="flex items-center gap-gutter-xs shrink-0">
              <Button variant="secondary" size="sm" onClick={handleCancelNote}>
                <span>Cancel</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!noteDraft.trim() || savingNote}
                onClick={() => void handleSubmitNote()}
              >
                <span>Save Note</span>
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {feedback ? (
        <Text as="output" aria-live="polite" variant="label-md" tone="primary">
          {feedback}
        </Text>
      ) : null}
    </Popover>
  );
}
