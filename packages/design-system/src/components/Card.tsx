import { type VariantProps, cva } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "../utils/cn.js";

export const cardVariants = cva("border border-outline-variant text-on-surface", {
  variants: {
    variant: {
      default: "rounded-lg bg-surface-container-low p-panel-padding",
      elevated: "rounded-lg tq-glass p-panel-padding border-outline-variant/80",
      interactive: [
        "rounded-lg bg-surface-container-low p-panel-padding cursor-pointer",
        "hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary",
        "transition-colors duration-state-change ease-state-change",
      ].join(" "),
      shell: "rounded-shell bg-surface-card p-panel-padding shadow-card",
      nested: "rounded-control bg-transparent tq-nested-card p-3",
    },
  },
  defaultVariants: {
    variant: "default",
  },
});

export type CardVariantProps = VariantProps<typeof cardVariants>;

export interface CardProps extends HTMLAttributes<HTMLElement>, CardVariantProps {
  as?: "section" | "article" | "div";
}

/**
 * Tranquility squircle card container supporting standard, translucent glass, and interactive surfaces.
 */
export function Card({ as: Component = "section", variant, className, ...props }: CardProps) {
  return <Component className={cn(cardVariants({ variant }), className)} {...props} />;
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex items-center justify-between gap-gutter-sm mb-gutter-md", className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2 className={cn("font-title text-title-md text-on-surface m-0", className)} {...props} />
  );
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p className={cn("font-ui text-ui-md text-on-surface-variant m-0", className)} {...props} />
  );
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-gutter-md", className)} {...props} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "mt-gutter-md pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center gap-gutter-sm",
        className,
      )}
      {...props}
    />
  );
}
