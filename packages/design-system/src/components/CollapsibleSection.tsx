import { type ReactNode, useId, useState } from "react";
import { cn } from "../utils/cn.js";
import { ChevronDown, Icon, type LucideIcon } from "./Icon.js";

export interface CollapsibleSectionProps {
  title: ReactNode;
  icon?: LucideIcon;
  trailing?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}

/**
 * Accessible disclosure section with trigger button, chevron state, and toggled region.
 */
export function CollapsibleSection({
  title,
  icon,
  trailing,
  open,
  defaultOpen = false,
  onOpenChange,
  disabled = false,
  className,
  contentClassName,
  children,
}: CollapsibleSectionProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const baseId = useId();
  const triggerId = `${baseId}-trigger`;
  const panelId = `${baseId}-panel`;
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : internalOpen;

  const handleToggle = () => {
    if (disabled) {
      return;
    }
    const next = !isOpen;
    if (!isControlled) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  };

  return (
    <div className={cn("flex flex-col", className)}>
      <button
        id={triggerId}
        type="button"
        aria-expanded={isOpen}
        aria-controls={panelId}
        disabled={disabled}
        onClick={handleToggle}
        className={cn(
          "w-full flex items-center justify-between gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left",
          "font-label text-label-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container",
          "transition-colors duration-state-change ease-state-change",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
          "disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer",
        )}
      >
        <span className="inline-flex items-center gap-gutter-xs min-w-0">
          <Icon
            icon={ChevronDown}
            size="sm"
            className={cn(
              "transition-transform duration-state-change ease-state-change",
              isOpen ? "rotate-0" : "-rotate-90",
            )}
          />
          {icon ? (
            <Icon icon={icon} size="sm" className="shrink-0 text-on-surface-variant" />
          ) : null}
          <span className="truncate">{title}</span>
        </span>
        {trailing ? <span className="shrink-0">{trailing}</span> : null}
      </button>
      <section
        id={panelId}
        aria-labelledby={triggerId}
        hidden={!isOpen}
        className={cn("pt-gutter-xs", contentClassName)}
      >
        {children}
      </section>
    </div>
  );
}
