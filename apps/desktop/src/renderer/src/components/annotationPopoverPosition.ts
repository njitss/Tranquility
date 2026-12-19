export interface AnnotationPopoverRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface AnnotationPopoverPosition {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  placement: "above" | "below";
}

export interface ComputeAnnotationPopoverPositionArgs {
  anchor: AnnotationPopoverRect;
  bounds: AnnotationPopoverRect;
  popupHeight: number;
  preferredWidth?: number;
  gap?: number;
  inset?: number;
}

export const DEFAULT_ANNOTATION_POPOVER_WIDTH = 256;
export const DEFAULT_ANNOTATION_PALETTE_HEIGHT = 46;
export const DEFAULT_POPOVER_GAP = 8;
const DEFAULT_BOUNDS_INSET = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function isUsableRect(rect: AnnotationPopoverRect | DOMRect | null | undefined): boolean {
  return Boolean(rect && rect.width > 0 && rect.height > 0);
}

export function toAnnotationPopoverRect(
  rect: DOMRect | AnnotationPopoverRect,
): AnnotationPopoverRect {
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;
  return {
    top: rect.top,
    left: rect.left,
    right,
    bottom,
    width: rect.width,
    height: rect.height,
  };
}

function unionRects(rects: readonly AnnotationPopoverRect[]): AnnotationPopoverRect | null {
  if (rects.length === 0) {
    return null;
  }
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  return {
    top,
    left,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

export function getRangeAnchorRect(range: Range | null | undefined): AnnotationPopoverRect | null {
  if (!range) {
    return null;
  }
  try {
    const clientRects =
      typeof range.getClientRects === "function"
        ? Array.from(range.getClientRects())
            .map((rect) => toAnnotationPopoverRect(rect))
            .filter((rect) => isUsableRect(rect))
        : [];
    let anchor = unionRects(clientRects);
    if (!anchor && typeof range.getBoundingClientRect === "function") {
      const rawRect = range.getBoundingClientRect();
      if (isUsableRect(rawRect)) {
        anchor = toAnnotationPopoverRect(rawRect);
      }
    }
    if (!anchor) {
      return null;
    }

    const startContainer = range.startContainer as Node | undefined;
    const frameElement = startContainer?.ownerDocument?.defaultView?.frameElement;
    if (frameElement) {
      const frameRect = frameElement.getBoundingClientRect();
      if (isUsableRect(frameRect)) {
        anchor = {
          top: anchor.top + frameRect.top,
          left: anchor.left + frameRect.left,
          right: anchor.right + frameRect.left,
          bottom: anchor.bottom + frameRect.top,
          width: anchor.width,
          height: anchor.height,
        };
      }
    }
    return anchor;
  } catch {
    return null;
  }
}

export interface ComputeAnnotationColorPalettePlacementArgs {
  popupTop: number;
  popupHeight: number;
  bounds: AnnotationPopoverRect;
  paletteHeight?: number;
  gap?: number;
  inset?: number;
}

export function computeAnnotationColorPalettePlacement({
  popupTop,
  popupHeight,
  bounds,
  paletteHeight = DEFAULT_ANNOTATION_PALETTE_HEIGHT,
  gap = DEFAULT_POPOVER_GAP,
  inset = DEFAULT_BOUNDS_INSET,
}: ComputeAnnotationColorPalettePlacementArgs): "above" | "below" {
  const normalizedBounds = toAnnotationPopoverRect(bounds);
  const minTop = normalizedBounds.top + inset;
  const maxBottom = normalizedBounds.bottom - inset;
  const spaceAbove = Math.max(0, popupTop - gap - minTop);
  const popupBottom = popupTop + Math.max(0, popupHeight);
  const spaceBelow = Math.max(0, maxBottom - (popupBottom + gap));

  if (spaceAbove >= paletteHeight) {
    return "above";
  }
  if (spaceBelow >= paletteHeight) {
    return "below";
  }
  return spaceAbove >= spaceBelow ? "above" : "below";
}

export function computeAnnotationPopoverPosition({
  anchor,
  bounds,
  popupHeight,
  preferredWidth = DEFAULT_ANNOTATION_POPOVER_WIDTH,
  gap = DEFAULT_POPOVER_GAP,
  inset = DEFAULT_BOUNDS_INSET,
}: ComputeAnnotationPopoverPositionArgs): AnnotationPopoverPosition {
  const normalizedBounds = toAnnotationPopoverRect(bounds);
  const availableWidth = Math.max(0, normalizedBounds.width - inset * 2);
  const width = Math.min(preferredWidth, availableWidth);
  const minLeft = normalizedBounds.left + inset;
  const maxLeft = Math.max(minLeft, normalizedBounds.right - inset - width);
  const anchorCenter = anchor.left + anchor.width / 2;
  const left = clamp(anchorCenter - width / 2, minLeft, maxLeft);

  const minTop = normalizedBounds.top + inset;
  const maxBottom = normalizedBounds.bottom - inset;
  const maxAvailableHeight = Math.max(0, maxBottom - minTop);
  const clampedAnchorTop = clamp(anchor.top, minTop, maxBottom);
  const clampedAnchorBottom = clamp(anchor.bottom, clampedAnchorTop, maxBottom);
  const aboveSpace = Math.max(0, clampedAnchorTop - gap - minTop);
  const belowSpace = Math.max(0, maxBottom - (clampedAnchorBottom + gap));
  const desiredHeight = Math.max(0, popupHeight);

  let placement: "above" | "below";
  if (desiredHeight <= aboveSpace) {
    placement = "above";
  } else if (desiredHeight <= belowSpace) {
    placement = "below";
  } else {
    placement = aboveSpace >= belowSpace ? "above" : "below";
  }

  const maxHeight = Math.min(placement === "above" ? aboveSpace : belowSpace, maxAvailableHeight);
  const renderedHeight = Math.min(desiredHeight, maxHeight);
  const rawTop =
    placement === "above" ? clampedAnchorTop - gap - renderedHeight : clampedAnchorBottom + gap;
  const top = clamp(rawTop, minTop, Math.max(minTop, maxBottom - renderedHeight));

  return {
    left,
    top,
    width,
    maxHeight,
    placement,
  };
}
