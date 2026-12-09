import { Text, cn } from "@tranquility/design-system";
import type { OverlayPhase, OverlayViewState } from "@tranquility/shared";

export interface OverlayPillProps {
  overlay: OverlayViewState;
}

const PHASE_DOT_STYLES: Record<OverlayPhase, string> = {
  idle: "bg-outline",
  recording: "bg-primary animate-pulse",
  speaking: "bg-primary animate-pulse",
  transcribing: "bg-status-warn",
  paused: "bg-status-warn",
  error: "bg-error",
};

export function OverlayPill({ overlay }: OverlayPillProps) {
  const subtitleText =
    overlay.errorMessage ??
    overlay.subtitle ??
    (overlay.phase === "idle" ? "Tranquility ready" : overlay.phase);

  return (
    <div className="w-screen h-screen flex items-center justify-center p-1.5">
      <div
        className="tq-pill-glass flex items-center gap-2.5 w-full min-h-[54px] px-gutter-md py-2.5 rounded-full border border-outline-variant text-on-surface"
        data-testid="overlay-pill"
      >
        <span
          className={cn(
            "w-2.5 h-2.5 rounded-full shrink-0 transition-colors duration-state-change ease-state-change",
            PHASE_DOT_STYLES[overlay.phase],
          )}
          aria-hidden="true"
        />
        <div className="flex flex-col min-w-0 overflow-hidden">
          <Text as="span" variant="label-sm" data-testid="overlay-phase">
            {overlay.phase}
          </Text>
          <Text
            as="span"
            variant="mono-sm"
            tone="muted"
            className="truncate"
            data-testid="overlay-subtitle"
          >
            {subtitleText}
          </Text>
        </div>
      </div>
    </div>
  );
}
