import { type ButtonHTMLAttributes, type ReactNode, useId, useState } from "react";
import { cn } from "../utils/cn.js";

export interface SwitchProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "role" | "aria-checked" | "onChange"> {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  label?: string;
  labelAccessory?: ReactNode;
  description?: string;
}

/**
 * Accessible binary toggle switch with optional editorial label, label accessory, and description.
 */
export function Switch({
  checked,
  defaultChecked = false,
  onCheckedChange,
  label,
  labelAccessory,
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
            <span className="inline-flex items-center gap-1.5">
              <label
                htmlFor={switchId}
                className={cn(
                  "font-ui text-ui-md text-on-surface select-none",
                  disabled ? "opacity-55 cursor-not-allowed" : "cursor-pointer",
                )}
              >
                {label}
              </label>
              {labelAccessory}
            </span>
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
        data-checked={isChecked ? "true" : "false"}
        aria-describedby={ariaDescribedBy ?? descriptionId}
        disabled={disabled}
        onClick={handleClick}
        className={cn(
          "tq-switch relative inline-flex h-(--tq-layout-control-switch-height) w-(--tq-layout-control-switch-width) shrink-0 items-center rounded-pill border-0 p-0 transition-colors duration-state-change ease-state-change",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
          "disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer",
          isChecked ? "bg-primary" : "bg-switch-off",
        )}
        {...props}
      >
        <span
          aria-hidden="true"
          className={cn(
            "tq-switch-knob pointer-events-none inline-block h-(--tq-layout-control-switch-knob) w-(--tq-layout-control-switch-knob) rounded-pill bg-switch-knob shadow-control transition-transform duration-state-change ease-state-change",
            isChecked
              ? "translate-x-(--tq-layout-control-switch-offset-on)"
              : "translate-x-(--tq-layout-control-switch-offset-off)",
          )}
        />
      </button>
    </div>
  );
}
