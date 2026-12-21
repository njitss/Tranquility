import { type ReactElement, type ReactNode, cloneElement, useEffect, useId, useState } from "react";
import { cn } from "../utils/cn.js";

export interface TooltipProps {
  content: ReactNode;
  children: ReactElement<{ "aria-describedby"?: string }>;
  className?: string;
}

/**
 * Compact inverse-surface tooltip matching the Stitch Component Library specimen.
 * Supports hover and keyboard focus on an external trigger (including aria-disabled controls).
 */
export function Tooltip({ content, children, className }: TooltipProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const open = hovered || focused;
  const tooltipId = useId();
  const existingDescription = children.props["aria-describedby"];
  const describedBy = open
    ? [existingDescription, tooltipId].filter(Boolean).join(" ")
    : existingDescription;

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHovered(false);
        setFocused(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const trigger = cloneElement(children, {
    "aria-describedby": describedBy,
  });

  return (
    <span
      className={cn("relative inline-flex", className)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {trigger}
      {open ? (
        <span
          id={tooltipId}
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-gutter-sm -translate-x-1/2 rounded-sm bg-inverse-surface px-2.5 py-1 font-ui text-ui-sm text-inverse-on-surface whitespace-nowrap"
        >
          {content}
        </span>
      ) : null}
    </span>
  );
}
