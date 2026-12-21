import { type VariantProps, cva } from "class-variance-authority";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../utils/cn.js";

export const chipVariants = cva(
  [
    "inline-flex items-center gap-gutter-sm rounded-full font-label text-label-md",
    "transition-colors duration-state-change ease-state-change",
  ].join(" "),
  {
    variants: {
      variant: {
        action:
          "px-gutter-md py-1.5 bg-surface-container-high text-on-surface border border-outline-variant hover:bg-surface-container-highest cursor-pointer",
        filter:
          "px-gutter-md py-1.5 border border-outline-variant bg-surface-container-high text-on-surface hover:bg-surface-container-highest cursor-pointer",
        status:
          "px-2.5 py-0.5 bg-surface-container-high text-on-surface-variant border border-outline-variant",
        input:
          "pl-gutter-md pr-gutter-sm py-1.5 bg-surface-container text-on-surface border border-outline-variant",
        pill: "tq-pill-glass px-gutter-md py-2 text-on-surface border border-outline-variant",
      },
      tone: {
        neutral: "text-on-surface-variant",
        ok: "text-status-ok border-status-ok/40",
        warn: "text-status-warn border-status-warn/40",
        err: "text-status-err border-status-err/40",
      },
      selected: {
        true: "bg-primary text-on-primary border-primary hover:bg-primary",
        false: "",
      },
    },
    defaultVariants: {
      variant: "status",
      selected: false,
    },
  },
);

export type ChipVariantProps = VariantProps<typeof chipVariants>;

export interface ChipProps extends HTMLAttributes<HTMLElement>, ChipVariantProps {
  as?: "span" | "button";
  onDismiss?: () => void;
  dismissLabel?: string;
  children: ReactNode;
}

/**
 * Compact pill chip for status telemetry, filter toggles, input tokens, and floating pills.
 * Passing onClick without onDismiss renders a semantic button; dismissible and non-button
 * variants remain non-interactive and rely on the dismiss button for interaction.
 */
export function Chip({
  as,
  variant = "status",
  tone,
  selected = false,
  onDismiss,
  dismissLabel = "Remove",
  className,
  children,
  onClick,
  ...props
}: ChipProps) {
  const isButton =
    as === "button" ||
    (!as &&
      (variant === "action" ||
        variant === "filter" ||
        (onClick !== undefined && onDismiss === undefined)));
  const classes = cn(
    chipVariants({
      variant,
      tone,
      selected: Boolean(selected),
    }),
    className,
  );

  if (isButton) {
    return (
      <button
        type="button"
        aria-pressed={variant === "filter" ? Boolean(selected) : undefined}
        className={classes}
        onClick={onClick}
        {...(props as HTMLAttributes<HTMLButtonElement>)}
      >
        {children}
      </button>
    );
  }

  return (
    <span className={classes} {...props}>
      {children}
      {onDismiss ? (
        <button
          type="button"
          aria-label={dismissLabel}
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
          className="inline-flex items-center justify-center w-5 h-5 rounded-full text-on-surface-variant hover:bg-surface-container-highest transition-colors duration-state-change ease-state-change cursor-pointer"
        >
          ×
        </button>
      ) : null}
    </span>
  );
}
