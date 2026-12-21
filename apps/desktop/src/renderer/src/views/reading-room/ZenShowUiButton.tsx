import { Button, Eye, Icon } from "@tranquility/design-system";

export interface ZenShowUiButtonProps {
  onExitZenMode: () => void;
}

export function ZenShowUiButton({ onExitZenMode }: ZenShowUiButtonProps) {
  return (
    <Button
      size="unstyled"
      variant="utility"
      type="button"
      onClick={onExitZenMode}
      className="fixed top-4 right-6 z-30 inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded-full bg-surface-container-low/80 text-on-surface-variant border border-outline-variant/70 backdrop-blur-md opacity-40 hover:opacity-100 font-label text-label-md transition-opacity duration-state-change cursor-pointer [-webkit-app-region:no-drag] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <Icon icon={Eye} size="xs" />
      <span>Show UI</span>
    </Button>
  );
}
