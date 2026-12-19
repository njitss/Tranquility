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
  Textarea,
  Trash2,
  Volume2,
  X,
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
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import {
  type AnnotationPopoverPosition,
  type AnnotationPopoverRect,
  computeAnnotationPopoverPosition,
  getRangeAnchorRect,
  isUsableRect,
  toAnnotationPopoverRect,
} from "./annotationPopoverPosition.js";

export interface HighlightColorMeta {
  label: string;
  swatchColor: string;
  highlightBg: string;
  highlightBorder: string;
}

function withAlpha(hexColor: string, alpha: number): string {
  const normalized = hexColor.replace("#", "");
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
}

const SAGE_SWATCH = tokens.palette.greens["sage-green"];
const TEAL_SWATCH = tokens.palette.greens.eucalyptus;
const CERULEAN_SWATCH = tokens.palette.blues["cerulean-blue"];
const IRIS_SWATCH = tokens.palette.purples["muted-lavender"];
const IRIS_BORDER = tokens.palette.purples["dusty-plum"];
const CORAL_SWATCH = tokens.palette.pinks["rose-pink"];

export const HIGHLIGHT_COLOR_META: Record<HighlightColor, HighlightColorMeta> = {
  "botanical-sage": {
    label: "Botanical Sage",
    swatchColor: SAGE_SWATCH,
    highlightBg: withAlpha(SAGE_SWATCH, 0.24),
    highlightBorder: withAlpha(SAGE_SWATCH, 0.65),
  },
  "seafoam-teal": {
    label: "Seafoam Teal",
    swatchColor: TEAL_SWATCH,
    highlightBg: withAlpha(TEAL_SWATCH, 0.26),
    highlightBorder: withAlpha(TEAL_SWATCH, 0.65),
  },
  cerulean: {
    label: "Cerulean",
    swatchColor: CERULEAN_SWATCH,
    highlightBg: withAlpha(CERULEAN_SWATCH, 0.26),
    highlightBorder: withAlpha(CERULEAN_SWATCH, 0.65),
  },
  "iris-plum": {
    label: "Iris Plum",
    swatchColor: IRIS_SWATCH,
    highlightBg: withAlpha(IRIS_SWATCH, 0.3),
    highlightBorder: withAlpha(IRIS_BORDER, 0.55),
  },
  "coral-rose": {
    label: "Coral Rose",
    swatchColor: CORAL_SWATCH,
    highlightBg: withAlpha(CORAL_SWATCH, 0.24),
    highlightBorder: withAlpha(CORAL_SWATCH, 0.65),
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
  highlight: Highlight | null;
  note: Note | null;
  anchorRange?: Range | null;
  boundaryElement?: HTMLElement | null;
  onSelectColor: (color: HighlightColor) => Promise<void> | void;
  onSaveNote: (body: string) => Promise<void> | void;
  onRemoveHighlight: () => Promise<void> | void;
  onReadAloudFromHere?: () => void;
  onLookupDefinition?: (term: string) => Promise<DefinitionLookupResult> | DefinitionLookupResult;
}

type DefinitionLookupState =
  | { status: "loading"; term: string }
  | { status: "found"; term: string; definition: string }
  | { status: "not-found"; term: string }
  | { status: "error" };

function getViewportBounds(): AnnotationPopoverRect {
  return {
    top: 0,
    left: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

function positionsEqual(
  previous: AnnotationPopoverPosition | null,
  next: AnnotationPopoverPosition,
): boolean {
  return Boolean(
    previous &&
      previous.left === next.left &&
      previous.top === next.top &&
      previous.width === next.width &&
      previous.maxHeight === next.maxHeight &&
      previous.placement === next.placement,
  );
}

/**
 * Floating glass popover for creating, recoloring, and annotating a Passage or Highlight.
 */
export function TextSelectionPopover({
  open,
  onOpenChange,
  anchorRef,
  passageQuote,
  highlight,
  note,
  anchorRange = null,
  boundaryElement = null,
  onSelectColor,
  onSaveNote,
  onRemoveHighlight,
  onReadAloudFromHere,
  onLookupDefinition,
}: TextSelectionPopoverProps) {
  const activeColor = highlight?.color ?? null;
  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState(note?.body ?? "");
  const [savingNote, setSavingNote] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [definitionLookup, setDefinitionLookup] = useState<DefinitionLookupState | null>(null);
  const [popoverPosition, setPopoverPosition] = useState<AnnotationPopoverPosition | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPopoverPosition(null);
      return;
    }

    const updatePosition = () => {
      const anchor = getRangeAnchorRect(anchorRange);
      if (!anchor) {
        // Keep the last known placement if a transiently detached Range cannot be measured.
        return;
      }
      const boundaryRect = boundaryElement?.getBoundingClientRect();
      const bounds =
        boundaryRect && isUsableRect(boundaryRect)
          ? toAnnotationPopoverRect(boundaryRect)
          : getViewportBounds();
      const contentRect = contentRef.current?.getBoundingClientRect();
      let popupHeight = 0;
      if (contentRect && isUsableRect(contentRect)) {
        const panel = contentRef.current?.parentElement;
        const panelStyle = panel ? window.getComputedStyle(panel) : null;
        const verticalChrome = [
          panelStyle?.paddingTop,
          panelStyle?.paddingBottom,
          panelStyle?.borderTopWidth,
          panelStyle?.borderBottomWidth,
        ].reduce((total, value) => total + (Number.parseFloat(value ?? "") || 0), 0);
        popupHeight = contentRect.height + verticalChrome;
      }
      const nextPosition = computeAnnotationPopoverPosition({
        anchor,
        bounds,
        popupHeight,
      });
      setPopoverPosition((prev) => (positionsEqual(prev, nextPosition) ? prev : nextPosition));
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    const anchorWindow = (anchorRange?.startContainer as Node | undefined)?.ownerDocument
      ?.defaultView;
    if (anchorWindow && anchorWindow !== window) {
      anchorWindow.addEventListener("scroll", updatePosition, true);
    }
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(updatePosition) : null;
    if (resizeObserver) {
      if (contentRef.current) {
        resizeObserver.observe(contentRef.current);
      }
      if (boundaryElement) {
        resizeObserver.observe(boundaryElement);
      }
    }

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      if (anchorWindow && anchorWindow !== window) {
        anchorWindow.removeEventListener("scroll", updatePosition, true);
      }
    };
  }, [open, anchorRange, boundaryElement]);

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
    if (definitionLookup?.status === "loading") {
      return;
    }
    if (!onLookupDefinition) {
      setDefinitionLookup({ status: "error" });
      return;
    }
    setFeedback(null);
    setDefinitionLookup({ status: "loading", term: passageQuote.trim() });
    try {
      const result = await onLookupDefinition(passageQuote);
      if (result.status === "found") {
        setDefinitionLookup({
          status: "found",
          term: result.term,
          definition: result.definition,
        });
      } else {
        setDefinitionLookup({ status: "not-found", term: result.term });
      }
    } catch {
      setDefinitionLookup({ status: "error" });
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
    <div
      data-placement={popoverPosition?.placement}
      style={
        popoverPosition
          ? {
              left: popoverPosition.left,
              top: popoverPosition.top,
              width: popoverPosition.width,
            }
          : undefined
      }
      className={cn(
        "fixed z-40",
        !popoverPosition && "left-1/2 top-24 -translate-x-1/2 w-[30rem] max-w-[calc(100vw-2rem)]",
      )}
    >
      <Popover
        open={open}
        onOpenChange={onOpenChange}
        anchorRef={anchorRef}
        aria-label="Text selection actions"
        className="w-full max-w-full"
        style={
          popoverPosition
            ? { maxHeight: popoverPosition.maxHeight, overflowY: "auto" }
            : { maxHeight: "calc(100vh - 2rem)", overflowY: "auto" }
        }
      >
        <div ref={contentRef} className="flex flex-col gap-gutter-sm">
          <fieldset
            aria-label="Highlight colors"
            className="m-0 p-0 border-0 flex items-center justify-center gap-gutter-md"
          >
            {HIGHLIGHT_COLORS.map((color) => {
              const meta = HIGHLIGHT_COLOR_META[color];
              const isSelected = activeColor === color;
              return (
                <button
                  key={color}
                  type="button"
                  aria-label={`${meta.label} highlight`}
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

          <div className="flex flex-wrap items-center justify-between gap-gutter-xs pt-gutter-sm border-t border-outline-variant/60">
            <Button
              variant="utility"
              size="sm"
              className="gap-1 px-1 py-1.5 whitespace-nowrap text-primary hover:text-primary"
              aria-expanded={noteComposerOpen}
              onClick={handleToggleNoteComposer}
            >
              <Icon icon={StickyNote} size="xs" />
              <span>Note</span>
            </Button>
            <Button
              variant="utility"
              size="sm"
              className="gap-1 px-1 py-1.5 whitespace-nowrap text-primary hover:text-primary"
              title="Look up definition"
              disabled={definitionLookup?.status === "loading"}
              onClick={() => void handleLookupDefinition()}
            >
              <Icon icon={BookOpen} size="xs" />
              <span>Define</span>
            </Button>
            <Button
              variant="utility"
              size="sm"
              className="gap-1 px-1 py-1.5 whitespace-nowrap text-primary hover:text-primary"
              aria-label="Copy passage"
              title="Copy passage"
              onClick={() => void handleCopyPassage()}
            >
              <Icon icon={Copy} size="xs" />
              <span>Copy</span>
            </Button>
            {onReadAloudFromHere ? (
              <Button
                variant="utility"
                size="sm"
                className="gap-1 px-1 py-1.5 whitespace-nowrap text-primary hover:text-primary"
                title="Read aloud from here"
                onClick={onReadAloudFromHere}
              >
                <Icon icon={Volume2} size="xs" />
                <span>Read from here</span>
              </Button>
            ) : null}
            {highlight ? (
              <Button
                variant="utility"
                size="sm"
                className="gap-1 px-1 py-1.5 whitespace-nowrap text-error hover:bg-error-container/40"
                aria-label="Remove highlight"
                title="Remove highlight"
                onClick={() => void handleRemoveHighlight()}
              >
                <Icon icon={Trash2} size="xs" />
                <span>Remove</span>
              </Button>
            ) : null}
          </div>

          {definitionLookup ? (
            <div aria-live="polite">
              {definitionLookup.status === "loading" ? (
                <Text as="output" variant="label-md" tone="muted">
                  Looking up definition…
                </Text>
              ) : null}
              {definitionLookup.status === "found" ? (
                <Card
                  as="div"
                  variant="nested"
                  className="p-0 bg-transparent flex flex-col gap-0 overflow-hidden"
                >
                  <div className="flex items-center gap-1.5 px-3 py-2">
                    <Icon icon={BookOpen} size="xs" className="text-primary" />
                    <Text as="span" variant="label-md" className="font-semibold">
                      {definitionLookup.term}
                    </Text>
                  </div>
                  <div className="p-2.5 bg-surface-container-low/70 border-t border-outline-variant/60">
                    <Text as="p" variant="ui-md">
                      {definitionLookup.definition}
                    </Text>
                  </div>
                </Card>
              ) : null}
              {definitionLookup.status === "not-found" ? (
                <Text as="output" variant="label-md" tone="muted">
                  No definition found for “{definitionLookup.term}”.
                </Text>
              ) : null}
              {definitionLookup.status === "error" ? (
                <Text as="output" variant="label-md" tone="error">
                  Unable to look up definition.
                </Text>
              ) : null}
            </div>
          ) : null}

          {noteComposerOpen ? (
            <Card
              as="div"
              variant="nested"
              className="p-0 bg-transparent flex flex-col gap-0 overflow-hidden"
            >
              <div className="flex items-center gap-1.5 px-3 py-2">
                <Icon icon={StickyNote} size="xs" className="text-primary" />
                <Text as="span" variant="label-md" className="font-semibold">
                  Note
                </Text>
              </div>
              <div className="p-2.5 bg-surface-container-low/70 border-t border-outline-variant/60 flex flex-col gap-1.5">
                <Textarea
                  aria-label="Note"
                  rows={2}
                  value={noteDraft}
                  onChange={(event) => setNoteDraft(event.target.value)}
                  placeholder="Add a note..."
                  className="border-0 bg-transparent p-0 resize-none"
                />
                <div className="flex items-center justify-end gap-1">
                  <Button
                    variant="utility"
                    size="sm"
                    className="w-7 h-7 px-0 py-0 rounded-sm"
                    aria-label="Cancel note"
                    title="Cancel note"
                    onClick={handleCancelNote}
                  >
                    <Icon icon={X} size="sm" />
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    className="w-7 h-7 px-0 py-0 rounded-sm"
                    aria-label="Save note"
                    title="Save note"
                    disabled={!noteDraft.trim() || savingNote}
                    onClick={() => void handleSubmitNote()}
                  >
                    <Icon icon={Check} size="sm" />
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
        </div>
      </Popover>
    </div>
  );
}
