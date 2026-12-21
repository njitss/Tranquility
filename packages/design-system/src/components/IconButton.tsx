import { type VariantProps, cva } from "class-variance-authority";
import { type ButtonHTMLAttributes, forwardRef } from "react";
import { cn } from "../utils/cn.js";

export const iconButtonVariants = cva(
  [
    "inline-flex items-center justify-center shrink-0 border-0 bg-transparent cursor-pointer",
    "text-on-surface-variant transition-colors duration-state-change ease-state-change",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
    "disabled:opacity-55 disabled:cursor-not-allowed disabled:pointer-events-none",
  ].join(" "),
  {
    variants: {
      variant: {
        ghost: "hover:bg-surface-container hover:text-on-surface",
        danger: "text-error hover:bg-error-container/40 hover:text-error",
        soft: "bg-surface-container-high border border-outline-variant text-on-surface hover:bg-surface-container-highest",
        primary: "bg-primary text-on-primary hover:opacity-90",
        selected: "bg-surface-container text-on-surface",
      },
      size: {
        xs: "h-(--tq-layout-control-icon-xs) w-(--tq-layout-control-icon-xs) rounded-full",
        sm: "h-(--tq-layout-control-icon-sm) w-(--tq-layout-control-icon-sm) rounded-full",
        md: "h-(--tq-layout-control-icon-md) w-(--tq-layout-control-icon-md) rounded-full",
        lg: "h-(--tq-layout-control-icon-lg) w-(--tq-layout-control-icon-lg) rounded-full",
        xl: "h-(--tq-layout-control-icon-xl) w-(--tq-layout-control-icon-xl) rounded-full",
      },
    },
    defaultVariants: {
      variant: "ghost",
      size: "md",
    },
  },
);

export type IconButtonVariantProps = VariantProps<typeof iconButtonVariants>;

export interface IconButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    IconButtonVariantProps {}

/**
 * Compact icon-only action button with tokenized control geometry and semantic variants.
 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { className, variant = "ghost", size = "md", type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(iconButtonVariants({ variant, size }), className)}
      {...props}
    />
  );
});
