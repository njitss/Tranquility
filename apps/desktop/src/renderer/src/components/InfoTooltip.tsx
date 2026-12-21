import { Icon, IconButton, Info, cn } from "@tranquility/design-system";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

export interface InfoTooltipProps {
  label: string;
  children: ReactNode;
  className?: string;
}

/**
 * Compact info button that reveals explanatory copy in an accessible tooltip.
 */
export function InfoTooltip({ label, children, className }: InfoTooltipProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const tooltipId = useId();
  const open = hovered || focused || pinned;

  useEffect(() => {
    if (!open) {
      return;
    }
    const close = () => {
      setPinned(false);
      setHovered(false);
      setFocused(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      event.stopPropagation();
      close();
    };
    const handleMouseDown = (event: MouseEvent) => {
      if (event.target instanceof Node && wrapperRef.current?.contains(event.target)) {
        return;
      }
      close();
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [open]);

  return (
    <span
      ref={wrapperRef}
      data-testid="info-tooltip"
      className={cn("relative inline-flex", className)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <IconButton
        variant="ghost"
        size="xs"
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        className="inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-on-surface-variant transition-colors duration-state-change ease-state-change hover:bg-surface-container hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onClick={() => {
          if (pinned) {
            setPinned(false);
            setFocused(false);
            setHovered(false);
            return;
          }
          setPinned(true);
        }}
      >
        <Icon icon={Info} size="xs" />
      </IconButton>
      {open ? (
        <span
          id={tooltipId}
          role="tooltip"
          className="absolute left-0 top-full z-30 mt-1.5 flex w-72 max-w-(--tq-layout-popover-max-width-viewport) flex-col gap-1.5 rounded-control border border-outline-variant bg-surface-container-high p-2.5 text-left font-ui text-label-md text-on-surface-variant shadow-card"
        >
          {children}
        </span>
      ) : null}
    </span>
  );
}
