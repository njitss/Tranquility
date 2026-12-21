import {
  Badge,
  CircleCheck,
  Icon,
  LoaderCircle,
  MicOff,
  Sparkles,
  badgeVariants,
  cn,
} from "@tranquility/design-system";
import type { DictationStatus } from "@tranquility/shared";

export interface DictationStatusBadgeProps {
  dictation: DictationStatus;
}

export function DictationStatusBadge({ dictation }: DictationStatusBadgeProps) {
  if (dictation.state === "checking") {
    return (
      <output
        data-testid="dictation-status-badge"
        aria-live="polite"
        aria-busy="true"
        className={cn(
          badgeVariants({ variant: "status", tone: "neutral" }),
          "gap-1 px-2 py-0.5 font-mono text-mono-sm font-normal",
        )}
      >
        <Icon icon={LoaderCircle} size="xs" className="animate-spin text-primary" />
        <span>Checking on-device Dictation…</span>
      </output>
    );
  }
  if (dictation.state === "ready" && dictation.engine === "mock") {
    return (
      <Badge
        data-testid="dictation-status-badge"
        variant="status"
        tone="neutral"
        className="gap-1 px-2 py-0.5 font-mono text-mono-sm font-normal"
      >
        <Icon icon={Sparkles} size="xs" className="text-primary" />
        <span>Mock Dictation · Test mode</span>
      </Badge>
    );
  }
  if (dictation.state === "ready") {
    return (
      <Badge
        data-testid="dictation-status-badge"
        variant="status"
        tone="neutral"
        className="gap-1 px-2 py-0.5 font-mono text-mono-sm font-normal"
      >
        <Icon icon={CircleCheck} size="xs" className="text-primary" />
        <span>ready</span>
      </Badge>
    );
  }
  return (
    <Badge
      data-testid="dictation-status-badge"
      variant="status"
      tone="neutral"
      className="gap-1 px-2 py-0.5 font-mono text-mono-sm font-normal"
    >
      <Icon icon={MicOff} size="xs" className="text-on-surface-variant" />
      <span>unavailable</span>
    </Badge>
  );
}
