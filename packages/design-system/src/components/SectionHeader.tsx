import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../utils/cn.js";
import { Icon, type LucideIcon } from "./Icon.js";
import { Text } from "./Typography.js";

export interface SectionHeaderProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  title: ReactNode;
  icon?: LucideIcon;
  trailing?: ReactNode;
}

/**
 * Settings and panel section heading with optional leading icon and trailing slot.
 */
export function SectionHeader({ title, icon, trailing, className, ...props }: SectionHeaderProps) {
  return (
    <div className={cn("flex min-w-0 items-center gap-gutter-sm", className)} {...props}>
      {icon ? <Icon icon={icon} size="sm" className="text-on-surface-variant" /> : null}
      <Text as="h2" variant="label-lg" className="truncate text-on-surface">
        {title}
      </Text>
      {trailing ? <div className="min-w-0 shrink-0">{trailing}</div> : null}
    </div>
  );
}
