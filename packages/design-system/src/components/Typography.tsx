import { type VariantProps, cva } from "class-variance-authority";
import type { ElementType, HTMLAttributes } from "react";
import { cn } from "../utils/cn.js";

export const textVariants = cva("m-0", {
  variants: {
    variant: {
      "display-lg": "font-display text-display-lg text-on-surface",
      "display-lg-mobile": "font-display text-display-lg-mobile text-on-surface",
      "headline-lg": "font-headline text-headline-lg text-on-surface",
      "headline-lg-mobile": "font-headline text-headline-lg-mobile text-on-surface",
      "headline-md": "font-headline text-headline-md text-on-surface",
      "title-lg": "font-title text-title-lg text-on-surface",
      "title-md": "font-title text-title-md text-on-surface",
      "body-lg": "font-body text-body-lg text-on-surface",
      "ui-md": "font-ui text-ui-md text-on-surface",
      "ui-sm": "font-ui text-ui-sm text-on-surface",
      "label-lg": "font-label text-label-lg text-on-surface",
      "label-md": "font-label text-label-md text-on-surface",
      "label-sm": "font-label text-label-sm uppercase text-on-surface-variant",
      "mono-md": "font-mono text-mono-md tabular-nums text-on-surface",
      "mono-sm": "font-mono text-mono-sm tabular-nums text-on-surface-variant",
    },
    tone: {
      default: "",
      muted: "text-on-surface-variant",
      primary: "text-primary",
      error: "text-error",
    },
  },
  defaultVariants: {
    variant: "ui-md",
    tone: "default",
  },
});

export type TextVariantProps = VariantProps<typeof textVariants>;

export interface TextProps extends HTMLAttributes<HTMLElement>, TextVariantProps {
  as?: ElementType;
  tabularNums?: boolean;
}

/**
 * Editorial typography primitive bound to the Gelasio, Commissioner, and Red Hat Mono scale.
 */
export function Text({
  as: Component = "p",
  variant = "ui-md",
  tone = "default",
  tabularNums,
  className,
  ...props
}: TextProps) {
  return (
    <Component
      className={cn(textVariants({ variant, tone }), tabularNums && "tabular-nums", className)}
      {...props}
    />
  );
}
