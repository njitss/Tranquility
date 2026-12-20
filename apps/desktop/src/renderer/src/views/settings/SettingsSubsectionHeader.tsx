import { ChevronRight, Icon, type LucideIcon, cn } from "@tranquility/design-system";
import type { ReactNode } from "react";

export interface SettingsSubsectionHeaderProps {
  title: string;
  icon: LucideIcon;
  expanded: boolean;
  panelId: string;
  onToggle: () => void;
  description: string;
  info?: ReactNode;
  buttonTestId?: string;
  leading?: ReactNode;
}

export function SettingsSubsectionHeader({
  title,
  icon,
  expanded,
  panelId,
  onToggle,
  description,
  info,
  buttonTestId,
  leading,
}: SettingsSubsectionHeaderProps) {
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex min-w-0 items-center gap-0.5 self-start">
        <button
          type="button"
          data-testid={buttonTestId}
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={onToggle}
          className="group -ml-1.5 inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-default px-1.5 py-1 text-left transition-colors duration-state-change hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon
            icon={icon}
            size="xs"
            className="shrink-0 text-on-surface-variant transition-colors duration-state-change group-hover:text-primary"
          />
          <h3 className="m-0 truncate font-label text-[12px] font-semibold leading-tight text-on-surface">
            {title}
          </h3>
          {leading}
          <Icon
            icon={ChevronRight}
            size="xs"
            className={cn(
              "shrink-0 text-on-surface-variant transition-transform duration-state-change",
              expanded && "rotate-90",
            )}
          />
        </button>
        {info}
      </div>
      <p className="m-0 font-ui text-[11px] text-on-surface-variant">{description}</p>
    </div>
  );
}
