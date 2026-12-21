import { type KeyboardEvent, type ReactNode, useId, useRef } from "react";
import { cn } from "../utils/cn.js";
import { findRovingIndex, keyToRovingStep } from "../utils/roving.js";

export interface SegmentedControlOption<T extends string = string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  "aria-label"?: string;
}

export interface SegmentedControlProps<T extends string = string> {
  options: ReadonlyArray<SegmentedControlOption<T>>;
  value: T;
  onChange: (value: T) => void;
  label?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  size?: "sm" | "md";
  disabled?: boolean;
  className?: string;
}

/**
 * Stadium-pill segmented radiogroup for discrete reader and settings options.
 */
export function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  label,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  size = "md",
  disabled = false,
  className,
}: SegmentedControlProps<T>) {
  const groupName = useId();
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const isEnabled = (idx: number) => !disabled && !options[idx]?.disabled;
  const firstEnabledIndex = options.findIndex((_, idx) => isEnabled(idx));

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    const step = keyToRovingStep(event, "both");
    if (step === null) {
      return;
    }
    event.preventDefault();
    const targetIndex = findRovingIndex(options.length, index, step, isEnabled);
    const targetOption = targetIndex !== -1 ? options[targetIndex] : undefined;
    if (targetOption) {
      onChange(targetOption.value);
      inputRefs.current[targetIndex]?.focus();
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel ?? label}
      aria-labelledby={ariaLabelledBy}
      className={cn(
        "inline-flex items-center gap-1 rounded-full bg-surface-container-high p-1 border border-outline-variant",
        disabled && "opacity-55",
        className,
      )}
    >
      {options.map((option, index) => {
        const isSelected = option.value === value;
        const isOptionDisabled = disabled || Boolean(option.disabled);
        const isFocusable =
          !isOptionDisabled &&
          (isSelected ||
            (options.every((o) => o.value !== value || o.disabled) && index === firstEnabledIndex));

        return (
          <label
            key={option.value}
            className={cn(
              "relative inline-flex items-center justify-center rounded-full font-label select-none transition-[background-color,color,box-shadow,transform] duration-state-change ease-state-change",
              "focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary",
              isOptionDisabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
              size === "sm" ? "px-3 py-1 text-label-md" : "px-gutter-md py-1.5 text-label-lg",
              isSelected
                ? "bg-surface-bright text-on-surface shadow-control"
                : "text-on-surface-variant hover:text-on-surface",
            )}
          >
            <input
              ref={(node) => {
                inputRefs.current[index] = node;
              }}
              type="radio"
              name={groupName}
              value={option.value}
              checked={isSelected}
              aria-checked={isSelected}
              aria-label={option["aria-label"]}
              disabled={isOptionDisabled}
              tabIndex={isFocusable ? 0 : -1}
              onChange={() => {
                if (!isOptionDisabled) {
                  onChange(option.value);
                }
              }}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className="sr-only"
            />
            <span>{option.label}</span>
          </label>
        );
      })}
    </div>
  );
}
