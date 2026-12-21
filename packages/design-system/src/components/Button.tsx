import { type VariantProps, cva } from "class-variance-authority";
import { type ButtonHTMLAttributes, forwardRef } from "react";
import { cn } from "../utils/cn.js";

export const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-gutter-sm rounded-full font-label select-none cursor-pointer",
    "transition-[transform,background-color,color,border-color,box-shadow,filter] duration-state-change ease-state-change",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
    "active:scale-[0.98] disabled:opacity-55 disabled:cursor-not-allowed disabled:pointer-events-none",
  ].join(" "),
  {
    variants: {
      variant: {
        primary: "bg-primary text-on-primary hover:opacity-90",
        secondary:
          "bg-surface-container-high text-on-surface border border-outline-variant hover:bg-surface-container-highest",
        tertiary: "text-primary hover:bg-surface-container-high",
        utility:
          "bg-transparent border-0 text-on-surface-variant hover:text-on-surface hover:bg-surface-container",
        icon: "bg-surface-container-high text-on-surface border border-outline-variant hover:bg-surface-container-highest",
        danger: "bg-error text-on-error hover:opacity-90",
      },
      size: {
        unstyled: "",
        sm: "px-3 py-1.5 text-label-md",
        md: "px-gutter-md py-gutter-sm text-label-lg",
        lg: "px-gutter-lg py-2.5 text-label-lg",
        icon: "h-(--tq-layout-control-icon-xl) w-(--tq-layout-control-icon-xl) p-0 text-label-lg",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "md",
    },
  },
);

export type ButtonVariantProps = VariantProps<typeof buttonVariants>;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, ButtonVariantProps {}

/**
 * Tranquility stadium-pill push button matching Stitch primary, secondary, tertiary, and icon variants.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "secondary", size, type = "button", ...props },
  ref,
) {
  const resolvedSize = size ?? (variant === "icon" ? "icon" : "md");
  return (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size: resolvedSize }), className)}
      {...props}
    />
  );
});
