import { Popover, Text, cn } from "@tranquility/design-system";
import {
  type DefinitionLookupResult,
  HIGHLIGHT_PALETTE_FALLBACK_LABEL,
  type Highlight,
  type HighlightColor,
  type HighlightPaletteEntry,
  type Note,
  createDefaultHighlightPaletteEntries,
  resolveHighlightPaletteEntry,
} from "@tranquility/shared";
import {
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { copyTextToClipboard } from "../lib/clipboard.js";
import {
  type AnnotationPopoverPosition,
  type AnnotationPopoverRect,
  computeAnnotationColorPalettePlacement,
  computeAnnotationPopoverPosition,
  getRangeAnchorRect,
  isUsableRect,
  toAnnotationPopoverRect,
} from "./annotationPopoverPosition.js";
import { DefinitionLookupCard } from "./selection/DefinitionLookupCard.js";
import { HighlightPalettePopover } from "./selection/HighlightPalettePopover.js";
import { NoteComposer } from "./selection/NoteComposer.js";
import { SelectionActionRow } from "./selection/SelectionActionRow.js";
import type { DefinitionLookupState, TooltipHandlers } from "./selection/types.js";

export { copyTextToClipboard } from "../lib/clipboard.js";

const DEFAULT_HIGHLIGHT_PALETTE_ENTRIES = createDefaultHighlightPaletteEntries();

function isActivePaletteEntry(entry: HighlightPaletteEntry): boolean {
  return (entry as { deletedAt?: string | null }).deletedAt == null;
}

function resolvePopupPaletteEntries(
  palette: readonly HighlightPaletteEntry[] | undefined,
  colorOrder: readonly HighlightColor[] | undefined,
): readonly HighlightPaletteEntry[] {
  if (palette) {
    return palette.filter(isActivePaletteEntry);
  }
  if (colorOrder && colorOrder.length > 0) {
    const byId = new Map(DEFAULT_HIGHLIGHT_PALETTE_ENTRIES.map((entry) => [entry.id, entry]));
    return colorOrder.flatMap((id) => {
      const entry = byId.get(id);
      return entry ? [entry] : [];
    });
  }
  return DEFAULT_HIGHLIGHT_PALETTE_ENTRIES;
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
  palette?: readonly HighlightPaletteEntry[];
  colorOrder?: readonly HighlightColor[];
  onSelectColor: (color: HighlightColor) => Promise<void> | void;
  onSaveNote: (body: string) => Promise<void> | void;
  onRemoveHighlight: () => Promise<void> | void;
  onReadAloudFromHere?: () => void;
  onLookupDefinition?: (term: string) => Promise<DefinitionLookupResult> | DefinitionLookupResult;
}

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
  palette,
  colorOrder,
  onSelectColor,
  onSaveNote,
  onRemoveHighlight,
  onReadAloudFromHere,
  onLookupDefinition,
}: TextSelectionPopoverProps) {
  const activePaletteEntries = resolvePopupPaletteEntries(palette, colorOrder);
  const activePaletteById = new Map(
    activePaletteEntries.map((entry) => [entry.id, entry] as const),
  );
  const requestedHighlightColor =
    highlight && activePaletteById.has(highlight.color) ? highlight.color : null;
  const targetColor: HighlightColor | null =
    requestedHighlightColor ?? activePaletteEntries[0]?.id ?? null;
  const displayedColorMeta = targetColor
    ? resolveHighlightPaletteEntry(activePaletteEntries, targetColor)
    : resolveHighlightPaletteEntry([], "unavailable");
  const displayedColorLabel = targetColor
    ? displayedColorMeta.label
    : HIGHLIGHT_PALETTE_FALLBACK_LABEL;
  const paletteSwatches = activePaletteEntries
    .filter((entry) => entry.id !== targetColor)
    .map((entry) => ({
      id: entry.id,
      resolved: resolveHighlightPaletteEntry(activePaletteEntries, entry.id),
    }));
  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState(note?.body ?? "");
  const [savingNote, setSavingNote] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [definitionLookup, setDefinitionLookup] = useState<DefinitionLookupState | null>(null);
  const [popoverPosition, setPopoverPosition] = useState<AnnotationPopoverPosition | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [activeSwatchIndex, setActiveSwatchIndex] = useState(0);
  const [palettePlacement, setPalettePlacement] = useState<"above" | "below">("above");
  const [paletteAnchorLeft, setPaletteAnchorLeft] = useState<number | null>(null);
  const rovingSwatchIndex = Math.min(activeSwatchIndex, Math.max(paletteSwatches.length - 1, 0));
  const [hoverTooltip, setHoverTooltip] = useState<{
    label: string;
    left: number;
    top: number;
    placement: "above" | "below";
  } | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const annotateButtonRef = useRef<HTMLButtonElement | null>(null);
  const paletteRef = useRef<HTMLFieldSetElement | null>(null);
  const paletteSwatchRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingPaletteFocusRef = useRef(false);
  const suppressAnnotateFocusOpenRef = useRef(false);
  const paletteCloseTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (paletteCloseTimerRef.current !== null) {
        window.clearTimeout(paletteCloseTimerRef.current);
      }
    },
    [],
  );

  const cancelPaletteClose = () => {
    if (paletteCloseTimerRef.current !== null) {
      window.clearTimeout(paletteCloseTimerRef.current);
      paletteCloseTimerRef.current = null;
    }
  };

  const openPalette = () => {
    cancelPaletteClose();
    setActiveSwatchIndex(0);
    setPaletteOpen(true);
  };

  const schedulePaletteClose = () => {
    const activeElement = document.activeElement;
    if (
      annotateButtonRef.current?.contains(activeElement) ||
      paletteRef.current?.contains(activeElement)
    ) {
      return;
    }
    cancelPaletteClose();
    paletteCloseTimerRef.current = window.setTimeout(() => {
      paletteCloseTimerRef.current = null;
      setPaletteOpen(false);
    }, 300);
  };

  useEffect(() => {
    if (!paletteOpen || !pendingPaletteFocusRef.current) {
      return;
    }
    pendingPaletteFocusRef.current = false;
    paletteSwatchRefs.current[0]?.focus();
  }, [paletteOpen]);

  const hideTooltip = () => {
    setHoverTooltip((prev) => (prev === null ? prev : null));
  };

  const showTooltip = (
    target: HTMLElement,
    label: string,
    preferredPlacement: "above" | "below",
  ) => {
    const rect = target.getBoundingClientRect();
    const boundaryRect = boundaryElement?.getBoundingClientRect();
    const bounds =
      boundaryRect && isUsableRect(boundaryRect)
        ? toAnnotationPopoverRect(boundaryRect)
        : getViewportBounds();
    const tooltipHeight = 32;
    const gap = 8;
    const spaceAbove = rect.top - gap - (bounds.top + 8);
    const spaceBelow = bounds.bottom - 8 - (rect.bottom + gap);
    let placement = preferredPlacement;
    if (placement === "above" && spaceAbove < tooltipHeight && spaceBelow >= tooltipHeight) {
      placement = "below";
    } else if (placement === "below" && spaceBelow < tooltipHeight && spaceAbove >= tooltipHeight) {
      placement = "above";
    }
    const halfWidth = 96;
    const minLeft = bounds.left + 8 + halfWidth;
    const maxLeft = bounds.right - 8 - halfWidth;
    const rawLeft = rect.left + rect.width / 2;
    const left =
      maxLeft < minLeft
        ? (bounds.left + bounds.right) / 2
        : Math.min(maxLeft, Math.max(minLeft, rawLeft));
    setHoverTooltip({
      label,
      left,
      top: placement === "above" ? rect.top - gap : rect.bottom + gap,
      placement,
    });
  };

  const tooltipHandlers: TooltipHandlers = (label, preferredPlacement = "below") => ({
    onMouseEnter: (event: ReactMouseEvent<HTMLElement>) =>
      showTooltip(event.currentTarget, label, preferredPlacement),
    onMouseLeave: hideTooltip,
    onFocus: (event: ReactFocusEvent<HTMLElement>) =>
      showTooltip(event.currentTarget, label, preferredPlacement),
    onBlur: hideTooltip,
    onMouseDown: hideTooltip,
  });

  useLayoutEffect(() => {
    if (!open) {
      if (paletteCloseTimerRef.current !== null) {
        window.clearTimeout(paletteCloseTimerRef.current);
        paletteCloseTimerRef.current = null;
      }
      setPaletteOpen(false);
      setHoverTooltip(null);
      setPaletteAnchorLeft(null);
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
      const renderedPopupHeight = Math.min(popupHeight, nextPosition.maxHeight);
      const nextPalettePlacement = computeAnnotationColorPalettePlacement({
        popupTop: nextPosition.top,
        popupHeight: renderedPopupHeight,
        bounds,
      });
      setPalettePlacement((prev) => (prev === nextPalettePlacement ? prev : nextPalettePlacement));
      const wrapperRect = wrapperRef.current?.getBoundingClientRect();
      const annotateRect = annotateButtonRef.current?.getBoundingClientRect();
      if (paletteOpen && wrapperRect && isUsableRect(wrapperRect) && annotateRect) {
        const paletteWidth = paletteRef.current?.offsetWidth || 162;
        const annotateCenterRelative =
          annotateRect.left + annotateRect.width / 2 - wrapperRect.left;
        const viewportCenter = nextPosition.left + annotateCenterRelative;
        const minCenter = bounds.left + 8 + paletteWidth / 2;
        const maxCenter = bounds.right - 8 - paletteWidth / 2;
        const clampedCenter =
          maxCenter < minCenter
            ? (bounds.left + bounds.right) / 2
            : Math.min(maxCenter, Math.max(minCenter, viewportCenter));
        const nextCenter = clampedCenter - nextPosition.left;
        setPaletteAnchorLeft((prev) =>
          prev !== null && Math.abs(prev - nextCenter) < 0.5 ? prev : nextCenter,
        );
      } else {
        setPaletteAnchorLeft((prev) => (prev === null ? prev : null));
      }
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
  }, [open, anchorRange, boundaryElement, paletteOpen]);

  const handleSelectColor = async (color: HighlightColor) => {
    cancelPaletteClose();
    setActiveSwatchIndex(0);
    setPaletteOpen(false);
    hideTooltip();
    try {
      await onSelectColor(color);
      onOpenChange(false);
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

  const handlePaletteSwatchFocus = (index: number, event: ReactFocusEvent<HTMLButtonElement>) => {
    setActiveSwatchIndex(index);
    showTooltip(
      event.currentTarget,
      paletteSwatches[index]?.resolved.label ?? "",
      palettePlacement === "above" ? "above" : "below",
    );
  };

  const handlePaletteSwatchKeyDown = (
    index: number,
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ) => {
    const count = paletteSwatches.length;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      const nextIndex = (index + 1) % count;
      setActiveSwatchIndex(nextIndex);
      paletteSwatchRefs.current[nextIndex]?.focus();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      const nextIndex = (index - 1 + count) % count;
      setActiveSwatchIndex(nextIndex);
      paletteSwatchRefs.current[nextIndex]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancelPaletteClose();
      setActiveSwatchIndex(0);
      setPaletteOpen(false);
      hideTooltip();
      suppressAnnotateFocusOpenRef.current = true;
      annotateButtonRef.current?.focus();
    }
  };

  return (
    <div
      ref={wrapperRef}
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
        !popoverPosition &&
          "left-1/2 top-24 -translate-x-1/2 w-(--tq-layout-popover-selection-width) max-w-(--tq-layout-popover-max-width-viewport)",
      )}
    >
      <Popover
        open={open}
        onOpenChange={onOpenChange}
        anchorRef={anchorRef}
        extraInsideRef={paletteRef}
        aria-label="Text selection actions"
        className="w-full max-w-full p-3"
        style={
          popoverPosition
            ? { maxHeight: popoverPosition.maxHeight, overflowY: "auto" }
            : { maxHeight: "calc(100dvh - 2rem)", overflowY: "auto" }
        }
      >
        <div ref={contentRef} className="flex flex-col gap-gutter-sm">
          <SelectionActionRow
            annotateButtonRef={annotateButtonRef}
            targetColor={targetColor}
            displayedColorLabel={displayedColorLabel}
            swatchColor={displayedColorMeta.swatchColor}
            paletteOpen={paletteOpen}
            onAnnotateMouseEnter={(event) => {
              openPalette();
              showTooltip(event.currentTarget, "Annotate", "below");
            }}
            onAnnotateMouseLeave={() => {
              schedulePaletteClose();
              hideTooltip();
            }}
            onAnnotateFocus={(event) => {
              if (suppressAnnotateFocusOpenRef.current) {
                suppressAnnotateFocusOpenRef.current = false;
              } else {
                openPalette();
              }
              showTooltip(event.currentTarget, "Annotate", "below");
            }}
            onAnnotateBlur={(event) => {
              if (!paletteRef.current?.contains(event.relatedTarget)) {
                schedulePaletteClose();
              }
              hideTooltip();
            }}
            onAnnotateMouseDown={hideTooltip}
            onAnnotateKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowRight") {
                event.preventDefault();
                if (paletteOpen) {
                  paletteSwatchRefs.current[0]?.focus();
                } else {
                  pendingPaletteFocusRef.current = true;
                  openPalette();
                }
              }
            }}
            onClickAnnotate={() => {
              if (targetColor) {
                void handleSelectColor(targetColor);
              }
            }}
            tooltipHandlers={tooltipHandlers}
            noteComposerOpen={noteComposerOpen}
            onToggleNoteComposer={handleToggleNoteComposer}
            definitionLoading={definitionLookup?.status === "loading"}
            onLookupDefinition={() => void handleLookupDefinition()}
            onCopyPassage={() => void handleCopyPassage()}
            onReadAloudFromHere={onReadAloudFromHere}
            highlightPresent={highlight !== null}
            onRemoveHighlight={() => void handleRemoveHighlight()}
          />

          {definitionLookup ? <DefinitionLookupCard definitionLookup={definitionLookup} /> : null}

          {noteComposerOpen ? (
            <NoteComposer
              noteDraft={noteDraft}
              savingNote={savingNote}
              onNoteDraftChange={setNoteDraft}
              onCancel={handleCancelNote}
              onSubmit={() => void handleSubmitNote()}
              tooltipHandlers={tooltipHandlers}
            />
          ) : null}

          {feedback ? (
            <Text as="output" aria-live="polite" variant="label-md" tone="primary">
              {feedback}
            </Text>
          ) : null}
        </div>
      </Popover>

      {open && paletteOpen ? (
        <HighlightPalettePopover
          paletteRef={paletteRef}
          paletteSwatches={paletteSwatches}
          palettePlacement={palettePlacement}
          paletteAnchorLeft={paletteAnchorLeft}
          rovingSwatchIndex={rovingSwatchIndex}
          paletteSwatchRefs={paletteSwatchRefs}
          onMouseEnter={cancelPaletteClose}
          onMouseLeave={schedulePaletteClose}
          onFocus={cancelPaletteClose}
          onBlur={(event) => {
            if (
              !event.currentTarget.contains(event.relatedTarget) &&
              !annotateButtonRef.current?.contains(event.relatedTarget)
            ) {
              schedulePaletteClose();
            }
          }}
          onSelectColor={(color) => void handleSelectColor(color)}
          onSwatchFocus={handlePaletteSwatchFocus}
          onSwatchKeyDown={handlePaletteSwatchKeyDown}
          tooltipHandlers={tooltipHandlers}
        />
      ) : null}

      {open && hoverTooltip ? (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-50 max-w-(--tq-layout-popover-selection-tooltip-max-width) whitespace-nowrap rounded-control bg-on-surface px-2 py-1 font-ui text-label-md text-background shadow-card"
          style={{
            left: hoverTooltip.left,
            top: hoverTooltip.top,
            transform:
              hoverTooltip.placement === "above" ? "translate(-50%, -100%)" : "translate(-50%, 0)",
          }}
        >
          {hoverTooltip.label}
        </div>
      ) : null}
    </div>
  );
}
