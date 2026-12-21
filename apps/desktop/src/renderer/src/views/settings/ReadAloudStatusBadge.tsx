import {
  AlertCircle,
  Badge,
  CircleCheck,
  Icon,
  LoaderCircle,
  Power,
  cn,
} from "@tranquility/design-system";
import type { ModelLifecycleState } from "@tranquility/shared";

export interface ReadAloudStatusBadgeProps {
  slotState: ModelLifecycleState;
}

export function ReadAloudStatusBadge({ slotState }: ReadAloudStatusBadgeProps) {
  const icon =
    slotState === "ready"
      ? CircleCheck
      : slotState === "error"
        ? AlertCircle
        : slotState === "loading" || slotState === "downloading"
          ? LoaderCircle
          : Power;
  return (
    <Badge
      data-testid="tts-status-badge"
      variant="status"
      tone="neutral"
      className="gap-1 px-2 py-0.5 font-mono text-mono-sm font-normal leading-tight text-on-surface"
    >
      <Icon
        icon={icon}
        size="xs"
        className={cn(
          slotState === "ready"
            ? "text-primary"
            : slotState === "error"
              ? "text-status-err"
              : "text-on-surface-variant",
          (slotState === "loading" || slotState === "downloading") && "animate-spin",
        )}
      />
      <span>{slotState}</span>
    </Badge>
  );
}
