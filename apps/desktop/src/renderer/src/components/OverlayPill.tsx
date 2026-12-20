import { AlertCircle, Icon, Mic, Pause, Play, Square, Text, cn } from "@tranquility/design-system";
import {
  DICTATION_RECORDING_SUBTITLE,
  DICTATION_TRANSCRIBING_SUBTITLE,
  type OverlayPhase,
  type OverlayViewState,
  dictationErrorCopy,
} from "@tranquility/shared";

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
  const isDictationOverlay =
    !hasSession &&
    (overlay.phase === "recording" ||
      overlay.phase === "transcribing" ||
      (overlay.phase === "error" && overlay.source === "dictation"));
  const showPlayPause = hasSession && (isSpeaking || isPaused);
  const showStop = isReadAloudError || showPlayPause;

  if (isDictationOverlay) {
    const isRecording = overlay.phase === "recording";
    const isTranscribing = overlay.phase === "transcribing";
    const isError = overlay.phase === "error";
    const dictationCopy = isRecording
      ? DICTATION_RECORDING_SUBTITLE
      : isTranscribing
        ? DICTATION_TRANSCRIBING_SUBTITLE
        : (overlay.errorMessage ?? dictationErrorCopy("recognition-failed"));

    return (
      <div className="w-screen h-screen flex items-center justify-center p-1.5">
        {/* biome-ignore lint/a11y/useSemanticElements: Stitch Overlay Pill status capsule uses role="status" */}
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "pointer-events-none select-none tq-glass border rounded-full px-4 py-2 inline-flex items-center gap-2.5 max-w-full text-on-surface",
            isError ? "border-error/35" : "border-outline-variant/85",
          )}
          data-testid="overlay-pill"
        >
          {isRecording ? (
            <span
              className="relative inline-flex items-center justify-center w-4 h-4 shrink-0"
              aria-hidden="true"
            >
              <span className="absolute inset-0 rounded-full bg-primary/25 animate-pulse" />
              <Icon icon={Mic} size="sm" fill="currentColor" className="relative text-primary" />
            </span>
          ) : null}
          {isTranscribing ? (
            <svg
              className="w-4 h-4 animate-spin text-primary shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="9"
                stroke="currentColor"
                strokeWidth="2.5"
              />
              <path
                className="opacity-95"
                fill="currentColor"
                d="M12 3a9 9 0 0 1 9 9h-2.5A6.5 6.5 0 0 0 12 5.5V3z"
              />
            </svg>
          ) : null}
          {isError ? (
            <Icon icon={AlertCircle} size="sm" className="text-error shrink-0" aria-hidden="true" />
          ) : null}
          <Text
            as="span"
            variant={isError ? "label-md" : "label-lg"}
            className={cn(
              "text-on-surface whitespace-nowrap",
              isError && "font-medium leading-tight",
            )}
            data-testid="overlay-subtitle"
          >
            {dictationCopy}
          </Text>
        </div>
      </div>
    );
  }

  return (
    <div className="w-screen h-screen flex items-center justify-center p-1.5">
      <div
        className="tq-pill-glass flex items-center gap-2.5 w-full max-w-[368px] min-h-[54px] px-gutter-md py-2 rounded-full border border-outline-variant text-on-surface"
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
