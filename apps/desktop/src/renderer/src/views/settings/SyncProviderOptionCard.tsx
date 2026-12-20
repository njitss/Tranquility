import { Icon, type LucideIcon, cn } from "@tranquility/design-system";
import type { ReactNode } from "react";

export interface SyncProviderOptionCardProps {
  ariaLabel: string;
  icon: LucideIcon;
  iconMuted?: boolean;
  title: string;
  description: string;
  action: ReactNode;
  children?: ReactNode;
}

export function SyncProviderOptionCard({
  ariaLabel,
  icon,
  iconMuted = false,
  title,
  description,
  action,
  children,
}: SyncProviderOptionCardProps) {
  return (
    <section
      aria-label={ariaLabel}
      className="flex flex-col gap-2 rounded-default bg-surface-container-low border border-outline-variant px-2.5 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-default bg-surface-container",
              iconMuted ? "text-on-surface-variant" : "text-on-surface",
            )}
          >
            <Icon icon={icon} size="md" />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="font-label text-label-md font-semibold text-on-surface">{title}</span>
            <span className="font-ui text-[11px] leading-snug text-on-surface-variant">
              {description}
            </span>
          </div>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
