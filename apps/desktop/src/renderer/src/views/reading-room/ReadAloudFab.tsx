import {
  Button,
  Clock,
  FabPill,
  Headphones,
  Icon,
  MoreHorizontal,
  Pause,
  PilcrowLeft,
  PilcrowRight,
  Play,
  Settings,
  Square,
  Text,
  Volume2,
  X,
  cn,
} from "@tranquility/design-system";
import {
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type ReadAloudSleepTimerSnapshot,
  formatReadAloudSleepTimerRemaining,
} from "@tranquility/shared";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { NARRATION_SPEED_PRESETS, formatNarrationSpeed } from "./narration-speed.js";
import type { ReadAloudStatus } from "./read-aloud-controller.js";

export const READ_ALOUD_SPEEDS = NARRATION_SPEED_PRESETS;

function nextSpeed(current: number): number {
  let closestIdx = 0;
  let smallestDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < READ_ALOUD_SPEEDS.length; i += 1) {
    const candidate = READ_ALOUD_SPEEDS[i] ?? 1.0;
    const diff = Math.abs(candidate - current);
    if (diff < smallestDiff) {
      smallestDiff = diff;
      closestIdx = i;
    }
  }
  return READ_ALOUD_SPEEDS[(closestIdx + 1) % READ_ALOUD_SPEEDS.length] ?? 1.0;
}

export interface ReadAloudFabProps {
  status: ReadAloudStatus;
  autoFollow: boolean;
  speed: number;
  errorMessage: string | null;
  isUnsupportedLanguage: boolean;
  inactivityDimMs?: number;
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  onPrev: () => void;
  onNext: () => void;
  onPrevParagraph: () => void;
  onNextParagraph: () => void;
  onSpeedChange: (nextSpeed: number) => void;
  onReturnToAudio: () => void;
  onOpenSettings: () => void;
  onDismissError: () => void;
  hasSpokenPlace?: boolean;
  sleepTimer?: ReadAloudSleepTimerSnapshot;
  narrationSettingsOpen: boolean;
  onOpenNarrationSettings: () => void;
  onOpenSleepTimer?: () => void;
  narrationTriggerRef?: RefObject<HTMLButtonElement>;
  children?: ReactNode;
}

/**
 * Floating bottom-right Read-Aloud morphing glass FAB pill with inactivity dimming,
 * detached auto-follow recovery, and language-mismatch error toast.
 */
export function ReadAloudFab({
  status,
  autoFollow,
  speed,
  errorMessage,
  isUnsupportedLanguage,
  inactivityDimMs = 4000,
  onPlay,
  onPause,
  onStop,
  onPrev,
  onNext,
  onPrevParagraph,
  onNextParagraph,
  onSpeedChange,
  onReturnToAudio,
  onOpenSettings,
  onDismissError,
  hasSpokenPlace = false,
  sleepTimer = DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  narrationSettingsOpen,
  onOpenNarrationSettings,
  onOpenSleepTimer,
  narrationTriggerRef,
  children,
}: ReadAloudFabProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dimmed, setDimmed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isInteractive = hovered || focused || status === "error";

  useEffect(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (isInteractive) {
      setDimmed(false);
      return;
    }
    timerRef.current = setTimeout(() => {
      setDimmed(true);
    }, inactivityDimMs);
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [isInteractive, inactivityDimMs]);

  const isPlaying = status === "playing";
  const isLoading = status === "loading";
  const isActive = status === "playing" || status === "paused";
  const expanded = hovered || focused || narrationSettingsOpen;
  const playButtonLabel = isLoading
    ? "Loading Read-Aloud speech model"
    : isPlaying
      ? "Pause Read-Aloud"
      : hasSpokenPlace
        ? "Resume Read-Aloud"
        : "Play Read-Aloud";
  const playButtonTitle = isLoading
    ? "Loading Read-Aloud speech model"
    : isPlaying
      ? "Pause Read-Aloud"
      : hasSpokenPlace
        ? "Resume from last spoken sentence"
        : "Play Read-Aloud";
  const timerArmed = sleepTimer.mode !== "off";
  const timerReadout =
    sleepTimer.mode === "end-of-chapter"
      ? null
      : formatReadAloudSleepTimerRemaining(sleepTimer.remainingMs);
  const timerLabel =
    sleepTimer.mode === "end-of-chapter"
      ? "Sleep timer: stops at the end of this chapter"
      : sleepTimer.mode !== "off"
        ? `Sleep timer: ${timerReadout} remaining`
        : "Sleep timer off";
  // Keep Stitch pill padding/gap while widening for the extra narration and active timer controls.
  const pillStyle = {
    "--tq-fab-open-width": !timerArmed
      ? "340px"
      : sleepTimer.mode === "end-of-chapter"
        ? "368px"
        : "404px",
  } as CSSProperties;

  const renderSpinner = (className?: string) => (
    <svg
      className={cn("w-5 h-5 animate-spin", className)}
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
  );

  const restIcon = (
    <>
      {isPlaying ? (
        <span className="absolute inset-1.5 rounded-full border border-primary/45 animate-pulse" />
      ) : null}
      {isLoading ? (
        renderSpinner("text-primary")
      ) : (
        <Icon icon={isPlaying ? Volume2 : Headphones} size="md" className="text-primary" />
      )}
    </>
  );

  return (
    <div
      data-testid="read-aloud-fab"
      data-status={status}
      data-dimmed={dimmed ? "true" : "false"}
      onMouseEnter={() => {
        setHovered(true);
        setDimmed(false);
      }}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => {
        setFocused(true);
        setDimmed(false);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocused(false);
        }
      }}
      className={cn(
        "absolute bottom-5 right-5 z-30 flex flex-col items-end gap-2 transition-opacity duration-surface-enter",
        dimmed ? "opacity-40" : "opacity-100",
      )}
    >
      {status === "error" && errorMessage ? (
        <div
          role="alert"
          className="tq-glass max-w-[360px] px-3 py-2 rounded-default border border-error/40 flex items-center gap-2"
        >
          <Text as="span" variant="label-md" className="font-normal text-on-surface leading-snug">
            {errorMessage}
          </Text>
          {isUnsupportedLanguage ? (
            <Button
              variant="utility"
              size="sm"
              onClick={onOpenSettings}
              className="shrink-0 whitespace-nowrap text-primary"
            >
              <Icon icon={Settings} size="xs" />
              <span>Open Settings</span>
            </Button>
          ) : null}
          <button
            type="button"
            aria-label="Dismiss Read-Aloud error"
            onClick={onDismissError}
            className="inline-flex items-center justify-center w-6 h-6 rounded-full text-on-surface-variant hover:bg-surface-container-high shrink-0 cursor-pointer transition-colors duration-state-change"
          >
            <Icon icon={X} size="xs" />
          </button>
        </div>
      ) : null}

      {isActive && !autoFollow ? (
        <Button
          variant="secondary"
          size="sm"
          onClick={onReturnToAudio}
          className="tq-pill-glass rounded-full border-outline-variant/85"
        >
          <Icon icon={Volume2} size="xs" />
          <span>Return to audio</span>
        </Button>
      ) : null}

      <FabPill
        aria-label="Read-Aloud playback controls"
        expanded={expanded}
        rest={restIcon}
        className="border-outline-variant/85"
        style={pillStyle}
      >
        <button
          type="button"
          disabled={!isActive}
          aria-label="Previous paragraph"
          title="Previous paragraph"
          onClick={onPrevParagraph}
          className="inline-flex shrink-0 items-center justify-center w-8 h-8 rounded-full text-on-surface-variant hover:bg-surface-container-high active:scale-90 transition-all duration-state-change cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <Icon icon={PilcrowLeft} size="sm" />
        </button>

        <button
          type="button"
          aria-label="Previous sentence"
          title="Previous sentence"
          onClick={onPrev}
          className="inline-flex shrink-0 items-center justify-center w-8 h-8 rounded-full text-on-surface-variant hover:bg-surface-container-high active:scale-90 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <svg
            className="w-[18px] h-[18px]"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>

        <button
          type="button"
          disabled={isLoading}
          aria-label={playButtonLabel}
          title={playButtonTitle}
          onClick={isPlaying ? onPause : onPlay}
          className="inline-flex shrink-0 items-center justify-center w-9 h-9 rounded-full bg-primary text-on-primary shadow-sm hover:brightness-105 active:scale-95 transition-all duration-state-change cursor-pointer disabled:opacity-75 disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {isLoading ? renderSpinner() : <Icon icon={isPlaying ? Pause : Play} size="lg" />}
        </button>

        <button
          type="button"
          aria-label="Next sentence"
          title="Next sentence"
          onClick={onNext}
          className="inline-flex shrink-0 items-center justify-center w-8 h-8 rounded-full text-on-surface-variant hover:bg-surface-container-high active:scale-90 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <svg
            className="w-[18px] h-[18px]"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
        </button>

        <button
          type="button"
          disabled={!isActive}
          aria-label="Next paragraph"
          title="Next paragraph"
          onClick={onNextParagraph}
          className="inline-flex shrink-0 items-center justify-center w-8 h-8 rounded-full text-on-surface-variant hover:bg-surface-container-high active:scale-90 transition-all duration-state-change cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <Icon icon={PilcrowRight} size="sm" />
        </button>

        <button
          type="button"
          aria-label="Stop Read-Aloud"
          onClick={onStop}
          className="inline-flex shrink-0 items-center justify-center w-8 h-8 rounded-full text-on-surface-variant hover:bg-surface-container-high hover:text-error active:scale-95 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <Icon icon={Square} size="md" />
        </button>

        <span aria-hidden="true" className="w-px h-4 bg-outline-variant/80 shrink-0" />

        <button
          type="button"
          aria-label="Read-Aloud playback speed"
          onClick={() => onSpeedChange(nextSpeed(speed))}
          className="shrink-0 whitespace-nowrap px-2 py-1 rounded-full font-mono text-[11px] font-medium tabular-nums text-primary hover:bg-surface-container-high active:scale-95 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {formatNarrationSpeed(speed)}
        </button>

        {timerArmed ? (
          <button
            type="button"
            aria-label={timerLabel}
            title={timerLabel}
            aria-haspopup="dialog"
            onClick={onOpenSleepTimer ?? onOpenNarrationSettings}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full bg-primary/10 px-2 font-mono text-[11px] font-medium tabular-nums text-on-surface transition-colors duration-state-change hover:bg-primary/18 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <Icon icon={Clock} size="xs" />
            {timerReadout !== null ? <span>{timerReadout}</span> : null}
          </button>
        ) : null}

        <button
          ref={narrationTriggerRef}
          type="button"
          aria-label="Narration settings"
          title="Narration settings"
          aria-haspopup="dialog"
          aria-expanded={narrationSettingsOpen}
          onClick={onOpenNarrationSettings}
          className="inline-flex shrink-0 items-center justify-center w-8 h-8 rounded-full text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface active:scale-95 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <Icon icon={MoreHorizontal} size="md" />
        </button>
      </FabPill>
      {children}
    </div>
  );
}
