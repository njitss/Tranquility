import { Icon, Text, X } from "@tranquility/design-system";

export interface SettingsContentHeaderProps {
  activeLabel: string;
  onClose: () => void;
}

export function SettingsContentHeader({ activeLabel, onClose }: SettingsContentHeaderProps) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-gutter-sm px-gutter-md pb-gutter-sm pt-gutter-md">
      <Text variant="label-md" tone="muted">
        Settings / {activeLabel}
      </Text>
      <button
        type="button"
        aria-label="Close Settings"
        title="Close Settings"
        onClick={onClose}
        className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-default text-on-surface-variant transition-colors duration-state-change hover:bg-surface-container hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon icon={X} size="sm" />
      </button>
    </div>
  );
}
