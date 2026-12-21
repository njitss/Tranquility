import {
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { cn } from "../utils/cn.js";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isElementHidden(el: HTMLElement): boolean {
  return el.closest('[hidden], [aria-hidden="true"]') !== null;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("disabled") && !isElementHidden(el),
  );
}

function hasNestedModal(container: HTMLElement): boolean {
  return Boolean(
    container.querySelector(
      '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]',
    ),
  );
}

export interface ModalProps extends HTMLAttributes<HTMLDivElement> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  closeOnEscape?: boolean;
  closeOnBackdropClick?: boolean;
  role?: "dialog" | "alertdialog";
  backdropClassName?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

/**
 * Centered Tranquility dialog shell with scrim backdrop, focus trap, Escape, and backdrop dismissal.
 */
export function Modal({
  open,
  onOpenChange,
  closeOnEscape = true,
  closeOnBackdropClick = true,
  role = "dialog",
  tabIndex = -1,
  className,
  backdropClassName,
  initialFocusRef,
  children,
  ...props
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pointerDownOnBackdropRef = useRef(false);
  const initialFocusRefLatest = useRef(initialFocusRef);
  initialFocusRefLatest.current = initialFocusRef;

  useLayoutEffect(() => {
    pointerDownOnBackdropRef.current = false;
    if (!open) {
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const container = dialogRef.current;
    if (container) {
      const preferred = initialFocusRefLatest.current?.current;
      if (
        preferred &&
        container.contains(preferred) &&
        !preferred.hasAttribute("disabled") &&
        !isElementHidden(preferred)
      ) {
        preferred.focus();
      } else {
        const focusables = getFocusableElements(container);
        (focusables[0] ?? container).focus();
      }
    }

    return () => {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const container = dialogRef.current;
      if (!container) {
        return;
      }
      if (hasNestedModal(container)) {
        return;
      }
      if (event.key === "Escape") {
        if (closeOnEscape && !event.defaultPrevented) {
          event.stopPropagation();
          onOpenChange(false);
        }
        return;
      }

      if (event.key === "Tab") {
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          event.preventDefault();
          container.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || active === container || !container.contains(active)) {
            event.preventDefault();
            last?.focus();
          }
        } else if (active === last || !container.contains(active)) {
          event.preventDefault();
          first?.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, closeOnEscape, onOpenChange]);

  if (!open) {
    return null;
  }

  return (
    // oxlint-disable-next-line tranquility/no-clickable-div -- modal backdrop dismisses only on pointer click; keyboard Escape is handled on the dialog
    <div
      className={cn(
        "fixed inset-0 z-50 flex items-center justify-center bg-scrim-overlay p-gutter-md",
        backdropClassName,
      )}
      onMouseDown={(event) => {
        pointerDownOnBackdropRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const startedOnBackdrop = pointerDownOnBackdropRef.current;
        pointerDownOnBackdropRef.current = false;
        if (
          closeOnBackdropClick &&
          startedOnBackdrop &&
          event.target === event.currentTarget &&
          !(dialogRef.current && hasNestedModal(dialogRef.current))
        ) {
          onOpenChange(false);
        }
      }}
    >
      <div
        ref={dialogRef}
        role={role}
        aria-modal="true"
        tabIndex={tabIndex}
        className={cn(
          "w-full max-w-sm rounded-shell bg-surface-card border border-outline-variant p-panel-padding shadow-card text-on-surface",
          "flex flex-col gap-gutter-md focus-visible:outline-2 focus-visible:outline-primary",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </div>
  );
}
