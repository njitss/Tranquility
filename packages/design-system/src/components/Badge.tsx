import { type VariantProps, cva } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "../utils/cn.js";

export const badgeVariants = cva(
  "inline-flex items-center justify-center gap-gutter-xs rounded-full border font-label select-none whitespace-nowrap",
  {
    variants: {
      variant: {
        status: "px-2.5 py-0.5 text-label-md",
        count: "min-w-5 px-1.5 py-0.5 font-mono text-mono-sm tabular-nums",
        new: "px-2 py-0.5 text-label-sm uppercase tracking-wider",
      },
      tone: {
        neutral: "bg-surface-container-high text-on-surface-variant border-outline-variant",
        ok: "bg-surface-container-high text-status-ok border-status-ok/40",
        warn: "bg-surface-container-high text-status-warn border-status-warn/40",
        err: "bg-surface-container-high text-status-err border-status-err/40",
        primary: "bg-primary text-on-primary border-primary",
      },
    },
    defaultVariants: {
      variant: "status",
      tone: "neutral",
    },
  },
);

export type BadgeVariantProps = VariantProps<typeof badgeVariants>;

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, BadgeVariantProps {}

/**
 * Compact pill badge for status telemetry, numeric counts, and NEW indicators.
 */
export function Badge({ variant = "status", tone = "neutral", className, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant, tone }), className)} {...props} />;
}
