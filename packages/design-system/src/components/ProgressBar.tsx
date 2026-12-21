import { type HTMLAttributes, useId } from "react";
import { cn } from "../utils/cn.js";

export interface ProgressBarProps extends HTMLAttributes<HTMLDivElement> {
  value: number;
  min?: number;
  max?: number;
  label?: string;
  displayValue?: string;
  indeterminate?: boolean;
  size?: "sm" | "md";
}

/**
 * Linear progress indicator with accessible progressbar semantics and tabular readout.
 */
export function ProgressBar({
  value,
  min = 0,
  max = 100,
  label,
  displayValue,
  indeterminate = false,
  size = "sm",
  className,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  ...props
}: ProgressBarProps) {
  const labelId = useId();
  const safeMax = max > min ? max : min + 1;
  const clampedValue = Math.min(Math.max(value, min), safeMax);
  const percent = max > min ? ((clampedValue - min) / (max - min)) * 100 : 0;

  return (
    <div className={cn("w-full flex flex-col gap-gutter-xs", className)}>
      {label !== undefined || displayValue !== undefined ? (
        <div className="flex items-center justify-between gap-gutter-sm">
          {label !== undefined ? (
            <span id={labelId} className="font-label text-label-md text-on-surface">
              {label}
            </span>
          ) : (
            <span />
          )}
          {displayValue !== undefined ? (
            <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
              {displayValue}
            </span>
          ) : null}
        </div>
      ) : null}
      <div
        role="progressbar"
        tabIndex={-1}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={indeterminate ? undefined : clampedValue}
        aria-label={ariaLabel}
        aria-labelledby={
          ariaLabelledBy ?? (!ariaLabel && label !== undefined ? labelId : undefined)
        }
        className={cn(
          "w-full overflow-hidden rounded-full bg-surface-container-highest",
          size === "sm" ? "h-1.5" : "h-2.5",
        )}
        {...props}
      >
        <div
          className={cn(
            "h-full rounded-full bg-primary transition-[width,background-color] duration-state-change ease-state-change",
            indeterminate && "w-1/3 animate-pulse",
          )}
          style={indeterminate ? undefined : { width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
