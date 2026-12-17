import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../utils/cn.js";

export interface FabPillProps extends HTMLAttributes<HTMLDivElement> {
  rest: ReactNode;
  expanded?: boolean;
  children: ReactNode;
}

/**
 * Morphing glass FAB capsule (46px circle at rest -> 256px x 50px pill on hover or focus-within).
 */
export function FabPill({
  rest,
  expanded,
  role = "region",
  tabIndex = 0,
  className,
  children,
  ...props
}: FabPillProps) {
  return (
    <div
      role={role}
      tabIndex={tabIndex}
      data-expanded={expanded ? "true" : undefined}
      className={cn(
        "tq-fab-pill relative flex items-center justify-center overflow-hidden rounded-pill tq-glass border border-outline-variant/85",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        className,
      )}
      {...props}
    >
      <div
        aria-hidden="true"
        className="tq-fab-rest-icon absolute inset-0 flex items-center justify-center"
      >
        {rest}
      </div>
      <div className="tq-fab-expanded-bar w-full flex items-center justify-between gap-1">
        {children}
      </div>
    </div>
  );
}
