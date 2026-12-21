import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import { cn } from "../utils/cn.js";

export type FabPillOpenWidth = "default" | "wide" | "wider" | "widest";

const FAB_PILL_OPEN_WIDTH_VARS: Record<Exclude<FabPillOpenWidth, "default">, string> = {
  wide: "var(--tq-fab-open-width-wide)",
  wider: "var(--tq-fab-open-width-wider)",
  widest: "var(--tq-fab-open-width-widest)",
};

export interface FabPillProps extends HTMLAttributes<HTMLDivElement> {
  rest: ReactNode;
  expanded?: boolean;
  openWidth?: FabPillOpenWidth;
  children: ReactNode;
}

/**
 * Morphing glass FAB capsule (46px circle at rest -> token-sized x 50px pill on hover or focus-within;
 * default 304px wide with wider token variants for denser control sets, clamped to the viewport).
 */
export function FabPill({
  rest,
  expanded,
  openWidth = "default",
  role = "region",
  tabIndex = 0,
  className,
  style,
  children,
  ...props
}: FabPillProps) {
  const resolvedStyle =
    openWidth === "default"
      ? style
      : ({
          "--tq-fab-open-width": FAB_PILL_OPEN_WIDTH_VARS[openWidth],
          ...style,
        } as CSSProperties);

  return (
    <div
      role={role}
      tabIndex={tabIndex}
      data-expanded={expanded ? "true" : undefined}
      style={resolvedStyle}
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
