import { type InputHTMLAttributes, useId } from "react";
import { cn } from "../utils/cn.js";

export interface SliderTick {
  value: number;
  label?: string;
}

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: string;
  displayValue?: string;
  ticks?: SliderTick[];
}

/**
 * Continuous or discrete slider with editorial label and tabular-nums mono readout.
 */
export function Slider({
  label,
  displayValue,
  ticks,
  className,
  id,
  disabled,
  ...props
}: SliderProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const datalistId = ticks && ticks.length > 0 ? `${inputId}-ticks` : undefined;

  return (
    <label
      htmlFor={inputId}
      className={cn(
        "w-full flex flex-col gap-gutter-sm",
        disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-gutter-sm">
        <span className="font-label text-label-md text-on-surface">{label}</span>
        {displayValue !== undefined ? (
          <span
            className={cn(
              "font-mono text-mono-md tabular-nums",
              disabled ? "text-on-surface-variant" : "text-primary",
            )}
          >
            {displayValue}
          </span>
        ) : null}
      </div>
      <input
        id={inputId}
        type="range"
        disabled={disabled}
        list={datalistId}
        className="tq-slider w-full h-1.5 rounded-full bg-surface-container-highest cursor-pointer disabled:cursor-not-allowed"
        {...props}
      />
      {datalistId && ticks ? (
        <datalist id={datalistId}>
          {ticks.map((tick) => (
            <option key={tick.value} value={tick.value} label={tick.label} />
          ))}
        </datalist>
      ) : null}
    </label>
  );
}

export interface RangeSliderProps {
  label: string;
  displayValue?: string;
  min: number;
  max: number;
  step?: number;
  lowValue: number;
  highValue: number;
  onLowChange: (value: number) => void;
  onHighChange: (value: number) => void;
  lowAriaLabel?: string;
  highAriaLabel?: string;
  className?: string;
}

/**
 * Dual-bound range slider for minimum/maximum numeric intervals.
 */
export function RangeSlider({
  label,
  displayValue,
  min,
  max,
  step = 1,
  lowValue,
  highValue,
  onLowChange,
  onHighChange,
  lowAriaLabel = `${label} minimum`,
  highAriaLabel = `${label} maximum`,
  className,
}: RangeSliderProps) {
  return (
    <fieldset className={cn("w-full flex flex-col gap-gutter-sm border-0 m-0 p-0", className)}>
      <legend className="sr-only">{label}</legend>
      <div className="flex items-center justify-between gap-gutter-sm">
        <span aria-hidden="true" className="font-label text-label-md text-on-surface">
          {label}
        </span>
        {displayValue !== undefined ? (
          <span className="font-mono text-mono-sm tabular-nums text-primary">{displayValue}</span>
        ) : null}
      </div>
      <div className="flex items-center gap-gutter-sm">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={lowValue}
          aria-label={lowAriaLabel}
          onChange={(e) => onLowChange(Math.min(Number(e.target.value), highValue))}
          className="tq-slider w-full h-1.5 rounded-full bg-surface-container-highest cursor-pointer"
        />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={highValue}
          aria-label={highAriaLabel}
          onChange={(e) => onHighChange(Math.max(Number(e.target.value), lowValue))}
          className="tq-slider w-full h-1.5 rounded-full bg-surface-container-highest cursor-pointer"
        />
      </div>
    </fieldset>
  );
}
