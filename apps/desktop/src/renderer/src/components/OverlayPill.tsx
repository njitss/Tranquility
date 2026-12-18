import { Icon, Pause, Play, Square, Text, cn } from "@tranquility/design-system";
import type { OverlayPhase, OverlayViewState } from "@tranquility/shared";

export interface OverlayPillProps {
  overlay: OverlayViewState;
  onPause?: () => void;
  onResume?: () => void;
  onStop?: () => void;
}

const PHASE_DOT_STYLES: Record<OverlayPhase, string> = {
  idle: "bg-outline",
  recording: "bg-primary animate-pulse",
  speaking: "bg-primary animate-pulse",
  transcribing: "bg-status-warn",
  paused: "bg-status-warn",
  error: "bg-error",
};

export function OverlayPill({ overlay, onPause, onResume, onStop }: OverlayPillProps) {
  const subtitleText =
    overlay.errorMessage ?? overlay.subtitle ?? (overlay.phase === "idle" ? "" : overlay.phase);
  const hasSession = overlay.sessionId !== null;
  const isSpeaking = overlay.phase === "speaking";
  const isPaused = overlay.phase === "paused";
  const isReadAloudError = overlay.phase === "error" && hasSession;
  const showPlayPause = hasSession && (isSpeaking || isPaused);
  const showStop = isReadAloudError || showPlayPause;

  return (
    <div className="w-screen h-screen flex items-center justify-center p-1.5">
      <div
        className="tq-pill-glass flex items-center gap-2.5 w-full min-h-[54px] px-gutter-md py-2 rounded-full border border-outline-variant text-on-surface"
        data-testid="overlay-pill"
      >
        <span
          className={cn(
            "w-2.5 h-2.5 rounded-full shrink-0 transition-colors duration-state-change ease-state-change",
            PHASE_DOT_STYLES[overlay.phase],
          )}
          aria-hidden="true"
        />
        <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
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
        {showPlayPause || showStop ? (
          <div className="flex items-center gap-1.5 shrink-0">
            {showPlayPause ? (
              <button
                type="button"
                aria-label={isSpeaking ? "Pause Read-Aloud" : "Play Read-Aloud"}
                onClick={isSpeaking ? onPause : onResume}
                className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-primary text-on-primary shadow-sm hover:brightness-105 active:scale-95 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <Icon icon={isSpeaking ? Pause : Play} size="xs" />
              </button>
            ) : null}
            {showStop ? (
              <button
                type="button"
                aria-label="Stop Read-Aloud"
                onClick={onStop}
                className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-surface-container-high border border-outline-variant text-on-surface hover:border-error/60 hover:text-error active:scale-95 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <Icon icon={Square} size="xs" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
