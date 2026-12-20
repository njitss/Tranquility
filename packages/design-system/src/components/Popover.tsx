import { type HTMLAttributes, type ReactNode, type RefObject, useEffect, useRef } from "react";
import { cn } from "../utils/cn.js";

export interface PopoverProps extends HTMLAttributes<HTMLDivElement> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef?: RefObject<HTMLElement | null>;
  extraInsideRef?: RefObject<Element | null>;
  closeOnEscape?: boolean;
  closeOnOutsideClick?: boolean;
  bare?: boolean;
  children: ReactNode;
}

/**
 * Translucent glass popover dialog with Escape and outside-click dismissal.
 */
export function Popover({
  open,
  onOpenChange,
  anchorRef,
  extraInsideRef,
  closeOnEscape = true,
  closeOnOutsideClick = true,
  bare = false,
  role = "dialog",
  tabIndex = -1,
  className,
  children,
  ...props
}: PopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const pointerDownInsideRef = useRef(false);
  const dismissedOnPointerDownRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => {
    pointerDownInsideRef.current = false;
    dismissedOnPointerDownRef.current = false;
    if (!open) {
      return;
    }

    const isInside = (target: EventTarget | null) => {
      if (!(target instanceof Node)) {
        return false;
      }
      if (panelRef.current?.contains(target)) {
        return true;
      }
      if (anchorRef?.current?.contains(target)) {
        return true;
      }
      if (extraInsideRef?.current?.contains(target)) {
        return true;
      }
      return false;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (closeOnEscape && event.key === "Escape") {
        event.stopPropagation();
        onOpenChangeRef.current(false);
      }
    };

    const handleMouseDown = (event: MouseEvent) => {
      if (!closeOnOutsideClick) {
        return;
      }
      if (isInside(event.target)) {
        pointerDownInsideRef.current = true;
        dismissedOnPointerDownRef.current = false;
      } else {
        pointerDownInsideRef.current = false;
        dismissedOnPointerDownRef.current = true;
        onOpenChangeRef.current(false);
      }
    };

    const handleClickCapture = (event: MouseEvent) => {
      if (!closeOnOutsideClick) {
        return;
      }
      if (isInside(event.target)) {
        pointerDownInsideRef.current = true;
        dismissedOnPointerDownRef.current = false;
      }
    };

    const handleClick = (event: MouseEvent) => {
      if (!closeOnOutsideClick) {
        return;
      }
      const wasInside = pointerDownInsideRef.current;
      const alreadyDismissed = dismissedOnPointerDownRef.current;
      pointerDownInsideRef.current = false;
      dismissedOnPointerDownRef.current = false;
      if (wasInside || alreadyDismissed || isInside(event.target)) {
        return;
      }
      onOpenChangeRef.current(false);
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("click", handleClickCapture, true);
    document.addEventListener("click", handleClick);

    return () => {
      pointerDownInsideRef.current = false;
      dismissedOnPointerDownRef.current = false;
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("click", handleClickCapture, true);
      document.removeEventListener("click", handleClick);
    };
  }, [open, anchorRef, extraInsideRef, closeOnEscape, closeOnOutsideClick]);

  if (!open) {
    return null;
  }

  return (
    <div
      ref={panelRef}
      role={role}
      tabIndex={tabIndex}
      className={cn(
        !bare &&
          "tq-glass rounded-lg border border-outline-variant/80 p-panel-padding text-on-surface",
        !bare && "focus-visible:outline-2 focus-visible:outline-primary",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
