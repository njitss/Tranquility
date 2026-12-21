import { forwardRef } from "react";
import type {
  HTMLAttributes,
  InputHTMLAttributes,
  LabelHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { cn } from "../utils/cn.js";

const controlSurfaceClasses = [
  "w-full rounded-default border border-outline-variant bg-surface-container-low",
  "px-3 py-2 font-ui text-ui-md text-on-surface placeholder:text-outline",
  "transition-colors duration-state-change ease-state-change",
  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
  "disabled:opacity-55 disabled:cursor-not-allowed",
].join(" ");

export function Field({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-gutter-xs", className)} {...props} />;
}

export interface FieldLabelProps extends LabelHTMLAttributes<HTMLLabelElement> {
  htmlFor: string;
}

export function FieldLabel({ className, htmlFor, children, ...props }: FieldLabelProps) {
  return (
    <label
      htmlFor={htmlFor}
      className={cn("font-label text-label-md text-on-surface-variant", className)}
      {...props}
    >
      {children}
    </label>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={cn(controlSurfaceClasses, className)} {...props} />;
  },
);

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(controlSurfaceClasses, "resize-y", className)} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(controlSurfaceClasses, "cursor-pointer", className)} {...props}>
      {children}
    </select>
  );
}

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: string;
}

export function Checkbox({ className, label, children, id, ...props }: CheckboxProps) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "inline-flex items-center gap-gutter-sm font-ui text-ui-md text-on-surface cursor-pointer select-none",
        props.disabled && "opacity-55 cursor-not-allowed",
        className,
      )}
    >
      <input
        id={id}
        type="checkbox"
        className="h-4 w-4 rounded-sm border border-outline-variant accent-primary cursor-pointer disabled:cursor-not-allowed"
        {...props}
      />
      {label ? <span>{label}</span> : children}
    </label>
  );
}
