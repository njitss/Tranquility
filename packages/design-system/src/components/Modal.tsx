import { type HTMLAttributes, type ReactNode, useEffect } from "react";
import { cn } from "../utils/cn.js";

export interface ModalProps extends HTMLAttributes<HTMLDivElement> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  closeOnEscape?: boolean;
  closeOnBackdropClick?: boolean;
  role?: "dialog" | "alertdialog";
  backdropClassName?: string;
  children: ReactNode;
}

/**
 * Centered Tranquility dialog shell with scrim backdrop, Escape, and backdrop dismissal.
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
  children,
  ...props
}: ModalProps) {
  useEffect(() => {
    if (!open || !closeOnEscape) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onOpenChange(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, closeOnEscape, onOpenChange]);

  if (!open) {
    return null;
  }

  return (
    <div
      className={cn(
        "fixed inset-0 z-50 flex items-center justify-center bg-scrim/20 dark:bg-scrim/45 p-gutter-md",
        backdropClassName,
      )}
      onClick={(event) => {
        if (closeOnBackdropClick && event.target === event.currentTarget) {
          onOpenChange(false);
        }
      }}
      onKeyDown={(event) => {
        if (closeOnEscape && event.key === "Escape") {
          event.stopPropagation();
          onOpenChange(false);
        }
      }}
    >
      <div
        role={role}
        aria-modal="true"
        tabIndex={tabIndex}
        className={cn(
          "w-full max-w-sm rounded-shell bg-surface-card border border-outline-variant p-panel-padding shadow-card text-on-surface",
          "flex flex-col gap-gutter-md focus:outline-none",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </div>
  );
}
