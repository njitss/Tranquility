import {
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  useId,
  useState,
} from "react";
import { cn } from "../utils/cn.js";

function computeSliderPct(value: number, min: number, max: number): string {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return "0%";
  }
  const raw = ((value - min) / (max - min)) * 100;
  const clamped = Math.min(100, Math.max(0, raw));
  return `${Math.round(clamped * 100) / 100}%`;
}

export interface SliderTick {
  value: number;
  label?: string;
}

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: string;
  displayValue?: string;
  headerAction?: ReactNode;
  ticks?: SliderTick[];
}

/**
 * Continuous or discrete slider with editorial label and tabular-nums mono readout.
 */
export function Slider({
  label,
  displayValue,
  headerAction,
  ticks,
  className,
  id,
  disabled,
  min = 0,
  max = 100,
  value,
  defaultValue,
  style,
  onInput,
  onChange,
  ...props
}: SliderProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const datalistId = ticks && ticks.length > 0 ? `${inputId}-ticks` : undefined;
  const minNum = Number(min);
  const maxNum = Number(max);
  const [uncontrolledValue, setUncontrolledValue] = useState<number>(() =>
    defaultValue !== undefined ? Number(defaultValue) : (minNum + maxNum) / 2,
  );
  const isControlled = value !== undefined;
  const currentNum = isControlled ? Number(value) : uncontrolledValue;
  const pct = computeSliderPct(currentNum, minNum, maxNum);

  const syncPct = (target: HTMLInputElement) => {
    if (!isControlled) {
      setUncontrolledValue(Number(target.value));
    }
  };

  const labelElement = (
    <label htmlFor={inputId} className="font-label text-label-md text-on-surface">
      {label}
    </label>
  );
  const valueElement =
    displayValue !== undefined ? (
      <span
        className={cn(
          "font-mono text-mono-md tabular-nums",
          disabled ? "text-on-surface-variant" : "text-primary",
        )}
      >
        {displayValue}
      </span>
    ) : null;

  return (
    <div
      className={cn(
        "w-full flex flex-col gap-gutter-sm",
        disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer",
        className,
      )}
    >
      {headerAction ? (
        <div className="flex items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            {labelElement}
            {valueElement}
          </div>
          <div className="shrink-0">{headerAction}</div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-gutter-sm">
          {labelElement}
          {valueElement}
        </div>
      )}
      <input
        id={inputId}
        type="range"
        disabled={disabled}
        list={datalistId}
        min={min}
        max={max}
        value={value}
        defaultValue={defaultValue}
        style={{ ...style, "--pct": pct } as CSSProperties}
        onInput={(event) => {
          syncPct(event.currentTarget);
          onInput?.(event);
        }}
        onChange={(event) => {
          syncPct(event.currentTarget);
          onChange?.(event);
        }}
        className="tq-slider w-full rounded-pill cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        {...props}
      />
      {datalistId && ticks ? (
        <datalist id={datalistId}>
          {ticks.map((tick) => (
            <option key={tick.value} value={tick.value} label={tick.label} />
          ))}
        </datalist>
      ) : null}
    </div>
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
          style={{ "--pct": computeSliderPct(lowValue, min, max) } as CSSProperties}
          onChange={(e) => onLowChange(Math.min(Number(e.target.value), highValue))}
          className="tq-slider w-full rounded-pill cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={highValue}
          aria-label={highAriaLabel}
          style={{ "--pct": computeSliderPct(highValue, min, max) } as CSSProperties}
          onChange={(e) => onHighChange(Math.max(Number(e.target.value), lowValue))}
          className="tq-slider w-full rounded-pill cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        />
      </div>
    </fieldset>
  );
}
