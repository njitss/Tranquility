import { type ButtonHTMLAttributes, useId, useState } from "react";
import { cn } from "../utils/cn.js";

export interface SwitchProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "role" | "aria-checked" | "onChange"> {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  label?: string;
  description?: string;
}

/**
 * Accessible binary toggle switch with optional editorial label and description.
 */
export function Switch({
  checked,
  defaultChecked = false,
  onCheckedChange,
  label,
  description,
  disabled = false,
  id,
  className,
  onClick,
  "aria-describedby": ariaDescribedBy,
  ...props
}: SwitchProps) {
  const [internalChecked, setInternalChecked] = useState(defaultChecked);
  const generatedId = useId();
  const switchId = id ?? generatedId;
  const descriptionId = description ? `${switchId}-description` : undefined;
  const isControlled = checked !== undefined;
  const isChecked = isControlled ? checked : internalChecked;

  const handleClick: ButtonHTMLAttributes<HTMLButtonElement>["onClick"] = (event) => {
    if (disabled) {
      return;
    }
    const next = !isChecked;
    if (!isControlled) {
      setInternalChecked(next);
    }
    onCheckedChange?.(next);
    onClick?.(event);
  };

  return (
    <div className={cn("flex items-center justify-between gap-gutter-md", className)}>
      {label || description ? (
        <div className="flex flex-col gap-0.5">
          {label ? (
            <label
              htmlFor={switchId}
              className={cn(
                "font-ui text-ui-md text-on-surface select-none",
                disabled ? "opacity-55 cursor-not-allowed" : "cursor-pointer",
              )}
            >
              {label}
            </label>
          ) : null}
          {description ? (
            <span
              id={descriptionId}
              className="font-ui text-label-md text-on-surface-variant select-none"
            >
              {description}
            </span>
          ) : null}
        </div>
      ) : null}
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={isChecked}
        aria-describedby={ariaDescribedBy ?? descriptionId}
        disabled={disabled}
        onClick={handleClick}
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-state-change ease-state-change",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
          "disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer",
          isChecked
            ? "bg-primary border-primary"
            : "bg-surface-container-highest border-outline-variant",
        )}
        {...props}
      >
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none inline-block h-4 w-4 rounded-full bg-on-primary shadow-sm transition-transform duration-state-change ease-state-change",
            isChecked ? "translate-x-5.5" : "translate-x-1",
            !isChecked && "bg-on-surface-variant",
          )}
        />
      </button>
    </div>
  );
}
