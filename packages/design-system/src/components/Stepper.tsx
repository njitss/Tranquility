import { cn } from "../utils/cn.js";
import { Button } from "./Button.js";
import { Icon, Minus, Plus } from "./Icon.js";

export interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  formatValue?: (value: number) => string;
  displayValue?: string;
  decrementLabel?: string;
  incrementLabel?: string;
  disabled?: boolean;
  className?: string;
}

function decimalPrecision(n: number): number {
  const text = n.toString();
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

function stepAndClamp(value: number, delta: number, min: number, max: number): number {
  const precision = Math.max(
    decimalPrecision(value),
    decimalPrecision(delta),
    decimalPrecision(min),
    decimalPrecision(max),
  );
  const factor = 10 ** precision;
  const next = Math.round((value + delta) * factor) / factor;
  return Math.min(Math.max(next, min), max);
}

/**
 * Bounded numeric stepper with decrease/increase icon buttons and tabular-nums readout.
 */
export function Stepper({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  formatValue,
  displayValue,
  decrementLabel = `Decrease ${label}`,
  incrementLabel = `Increase ${label}`,
  disabled = false,
  className,
}: StepperProps) {
  const formatted = displayValue ?? (formatValue ? formatValue(value) : String(value));
  const atMin = disabled || value <= min;
  const atMax = disabled || value >= max;

  return (
    <fieldset
      className={cn("flex items-center justify-between gap-gutter-md border-0 m-0 p-0", className)}
    >
      <legend className="sr-only">{label}</legend>
      <span aria-hidden="true" className="font-label text-label-md text-on-surface">
        {label}
      </span>
      <div className="inline-flex items-center gap-gutter-sm">
        <Button
          variant="icon"
          aria-label={decrementLabel}
          disabled={atMin}
          onClick={() => onChange(stepAndClamp(value, -step, min, max))}
        >
          <Icon icon={Minus} size="sm" />
        </Button>
        <span className="min-w-12 text-center font-mono text-mono-md tabular-nums text-on-surface">
          {formatted}
        </span>
        <Button
          variant="icon"
          aria-label={incrementLabel}
          disabled={atMax}
          onClick={() => onChange(stepAndClamp(value, step, min, max))}
        >
          <Icon icon={Plus} size="sm" />
        </Button>
      </div>
    </fieldset>
  );
}
