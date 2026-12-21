import { Button, ChevronRight, Icon, type LucideIcon, Text, cn } from "@tranquility/design-system";
import type { ReactNode } from "react";

export interface SettingsSubsectionHeaderProps {
  title: string;
  icon: LucideIcon;
  expanded: boolean;
  panelId: string;
  onToggle: () => void;
  description?: string;
  info?: ReactNode;
  buttonTestId?: string;
  leading?: ReactNode;
  rowClassName?: string;
  hoverClassName?: string;
  focusVisibleClassName?: string;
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
  rowClassName = "flex min-w-0 items-center gap-0.5 self-start",
  hoverClassName = "hover:bg-surface-container",
  focusVisibleClassName = "focus-visible:outline-2 focus-visible:outline-primary",
}: SettingsSubsectionHeaderProps) {
  return (
    <div className="flex flex-col gap-0.5">
      <div className={rowClassName}>
        <Button
          size="unstyled"
          variant="utility"
          type="button"
          data-testid={buttonTestId}
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={onToggle}
          className={cn(
            "group -ml-1.5 inline-flex min-w-0 cursor-pointer items-center justify-start gap-1.5 rounded-default px-1.5 py-1 text-left transition-colors duration-state-change",
            hoverClassName,
            focusVisibleClassName,
          )}
        >
          <Icon
            icon={icon}
            size="xs"
            className="shrink-0 text-on-surface-variant transition-colors duration-state-change group-hover:text-primary"
          />
          <Text as="h3" variant="label-md" className="truncate text-on-surface">
            {title}
          </Text>
          {leading}
          <Icon
            icon={ChevronRight}
            size="xs"
            className={cn(
              "shrink-0 text-on-surface-variant transition-transform duration-state-change",
              expanded && "rotate-90",
            )}
          />
        </Button>
        {info}
      </div>
      {description ? (
        <Text variant="ui-sm" tone="muted">
          {description}
        </Text>
      ) : null}
    </div>
  );
}
