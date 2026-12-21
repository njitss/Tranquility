import { type ButtonHTMLAttributes, type ReactNode, forwardRef } from "react";
import { cn } from "../utils/cn.js";
import { Icon, type LucideIcon } from "./Icon.js";

export interface MenuItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: LucideIcon;
  tone?: "default" | "danger" | "primary";
  selected?: boolean;
  trailing?: ReactNode;
}

/**
 * Full-width dropdown/popover menu action row with optional icon, tone, selected state, and trailing slot.
 */
export const MenuItem = forwardRef<HTMLButtonElement, MenuItemProps>(function MenuItem(
  {
    icon,
    tone = "default",
    selected = false,
    trailing,
    className,
    type = "button",
    children,
    ...props
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-selected={selected || undefined}
      className={cn(
        "w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left",
        "font-ui text-ui-md transition-colors duration-state-change ease-state-change cursor-pointer",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        "disabled:opacity-55 disabled:cursor-not-allowed disabled:pointer-events-none",
        selected
          ? "bg-primary/10 text-on-surface"
          : tone === "danger"
            ? "text-error hover:bg-surface-container"
            : tone === "primary"
              ? "text-primary hover:bg-surface-container"
              : "text-on-surface hover:bg-surface-container",
        className,
      )}
      {...props}
    >
      {icon ? <Icon icon={icon} size="sm" className="shrink-0" /> : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing ? <span className="shrink-0">{trailing}</span> : null}
    </button>
  );
});
