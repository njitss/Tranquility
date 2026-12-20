import type { FocusEvent as ReactFocusEvent, MouseEvent as ReactMouseEvent } from "react";

export type DefinitionLookupState =
  | { status: "loading"; term: string }
  | { status: "found"; term: string; definition: string }
  | { status: "not-found"; term: string }
  | { status: "error" };

export type TooltipHandlers = (
  label: string,
  preferredPlacement?: "above" | "below",
) => {
  onMouseEnter: (event: ReactMouseEvent<HTMLElement>) => void;
  onMouseLeave: () => void;
  onFocus: (event: ReactFocusEvent<HTMLElement>) => void;
  onBlur: () => void;
  onMouseDown: () => void;
};
