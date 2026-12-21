import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../utils/cn.js";
import { Icon, type LucideIcon } from "./Icon.js";
import { Text } from "./Typography.js";

export interface SectionHeaderProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  title: ReactNode;
  icon?: LucideIcon;
  description?: ReactNode;
  trailing?: ReactNode;
  size?: "section" | "subsection";
  headingLevel?: "h2" | "h3";
  titleId?: string;
}

/**
 * Settings and panel section heading with optional leading icon, description, and trailing slot.
 */
export function SectionHeader({
  title,
  icon,
  description,
  trailing,
  size = "section",
  headingLevel = "h2",
  titleId,
  className,
  ...props
}: SectionHeaderProps) {
  const Heading = headingLevel;
  return (
    <div className={cn("flex flex-col gap-0.5", className)} {...props}>
      <div className="flex min-w-0 items-center gap-gutter-sm">
        {icon ? <Icon icon={icon} size="sm" className="text-on-surface-variant" /> : null}
        <Text
          as={Heading}
          id={titleId}
          variant={size === "section" ? "label-lg" : "label-md"}
          className={cn("truncate text-on-surface", size === "subsection" && "leading-tight")}
        >
          {title}
        </Text>
        {trailing ? <div className="min-w-0 shrink-0">{trailing}</div> : null}
      </div>
      {description ? (
        <Text variant="ui-sm" tone="muted" className="text-on-surface-variant">
          {description}
        </Text>
      ) : null}
    </div>
  );
}
