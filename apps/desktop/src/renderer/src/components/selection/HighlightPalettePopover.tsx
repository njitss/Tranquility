import { cn } from "@tranquility/design-system";
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  RefObject,
} from "react";
import type { TooltipHandlers } from "./types.js";

export interface HighlightPaletteSwatch {
  id: string;
  resolved: {
    label: string;
    swatchColor: string;
  };
}

export interface HighlightPalettePopoverProps {
  paletteRef: RefObject<HTMLFieldSetElement>;
  paletteSwatches: readonly HighlightPaletteSwatch[];
  palettePlacement: "above" | "below";
  paletteAnchorLeft: number | null;
  rovingSwatchIndex: number;
  paletteSwatchRefs: RefObject<Array<HTMLButtonElement | null>>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: (event: ReactFocusEvent<HTMLFieldSetElement>) => void;
  onSelectColor: (color: string) => void;
  onSwatchFocus: (index: number, event: ReactFocusEvent<HTMLButtonElement>) => void;
  onSwatchKeyDown: (index: number, event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  tooltipHandlers: TooltipHandlers;
}

export function HighlightPalettePopover({
  paletteRef,
  paletteSwatches,
  palettePlacement,
  paletteAnchorLeft,
  rovingSwatchIndex,
  paletteSwatchRefs,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  onSelectColor,
  onSwatchFocus,
  onSwatchKeyDown,
  tooltipHandlers,
}: HighlightPalettePopoverProps) {
  return (
    <fieldset
      ref={paletteRef}
      aria-label="Highlight colors"
      data-placement={palettePlacement}
      style={{
        ...(paletteAnchorLeft !== null ? { left: paletteAnchorLeft } : {}),
        gridTemplateColumns: `repeat(${Math.min(Math.max(paletteSwatches.length, 1), 5)}, 1.75rem)`,
        maxHeight: "min(10rem, 30vh)",
      }}
      className={cn(
        "tq-annotation-color-palette tq-glass m-0 min-w-0 border border-outline-variant/80 px-3 py-2 grid gap-gutter-sm overflow-y-auto",
        paletteSwatches.length > 5 ? "rounded-lg" : "rounded-pill",
      )}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      {paletteSwatches.map((swatch, index) => (
        <button
          key={swatch.id}
          ref={(node) => {
            if (paletteSwatchRefs.current) {
              paletteSwatchRefs.current[index] = node;
            }
          }}
          type="button"
          aria-label={`${swatch.resolved.label} highlight`}
          tabIndex={index === rovingSwatchIndex ? 0 : -1}
          onClick={() => onSelectColor(swatch.id)}
          {...tooltipHandlers(
            swatch.resolved.label,
            palettePlacement === "above" ? "above" : "below",
          )}
          onFocus={(event) => onSwatchFocus(index, event)}
          style={{ backgroundColor: swatch.resolved.swatchColor }}
          className={cn(
            "h-7 w-7 rounded-full border-2 border-white/70 flex items-center justify-center cursor-pointer",
            "transition-transform duration-state-change ease-state-change hover:scale-110",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
          )}
          onKeyDown={(event) => onSwatchKeyDown(index, event)}
        />
      ))}
    </fieldset>
  );
}
