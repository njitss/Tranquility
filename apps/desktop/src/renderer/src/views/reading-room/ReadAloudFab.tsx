import {
  Button,
  Headphones,
  Icon,
  Pause,
  Play,
  Settings,
  Square,
  Text,
  Volume2,
  X,
  cn,
} from "@tranquility/design-system";
import { useEffect, useRef, useState } from "react";
import type { ReadAloudStatus } from "./read-aloud-controller.js";

export const READ_ALOUD_SPEEDS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0] as const;

function formatSpeed(speed: number): string {
  const formatted = Number.isInteger(speed) ? speed.toFixed(1) : String(speed);
  return `${formatted}×`;
}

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
  onSpeedChange: (nextSpeed: number) => void;
  onReturnToAudio: () => void;
  onOpenSettings: () => void;
  onDismissError: () => void;
}

/**
 * Floating bottom-right Read-Aloud horizontal pill FAB with inactivity dimming,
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
  onSpeedChange,
  onReturnToAudio,
  onOpenSettings,
  onDismissError,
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
  const expanded = hovered || focused;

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
          className="max-w-[360px] px-3 py-2 rounded-md backdrop-blur-2xl bg-surface-container-low/95 border border-error/40 shadow-lg flex items-center gap-2"
        >
          <Text as="span" variant="label-md" className="font-normal text-on-surface leading-snug">
            {errorMessage}
          </Text>
          {isUnsupportedLanguage ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={onOpenSettings}
              className="shrink-0 whitespace-nowrap"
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
          className="rounded-full backdrop-blur-2xl bg-surface-container-low/90 border border-outline-variant shadow-md"
        >
          <Icon icon={Volume2} size="xs" />
          <span>Return to audio</span>
        </Button>
      ) : null}

      <section
        aria-label="Read-Aloud playback controls"
        className={cn(
          "relative flex items-center justify-center overflow-hidden rounded-full backdrop-blur-2xl",
          "bg-surface-container-low/85 border border-outline-variant/90 shadow-lg",
          "transition-all duration-surface-enter ease-surface-enter",
          expanded ? "w-[272px] h-14 px-2.5 bg-surface/95" : "w-[50px] h-[50px] p-0",
        )}
      >
        {/* Resting 50px circle icon */}
        <div
          aria-hidden={expanded}
          className={cn(
            "absolute inset-0 flex items-center justify-center transition-all duration-state-change",
            expanded ? "opacity-0 scale-75 pointer-events-none" : "opacity-100 scale-100",
          )}
        >
          {isPlaying ? (
            <span className="absolute inset-1.5 rounded-full border border-primary/45 animate-pulse" />
          ) : null}
          {isLoading ? (
            <svg
              className="w-5 h-5 animate-spin text-primary"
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
          ) : (
            <Icon icon={isPlaying ? Volume2 : Headphones} size="md" className="text-primary" />
          )}
        </div>

        {/* Expanded horizontal pill bar */}
        <div
          className={cn(
            "w-full flex items-center justify-between gap-1.5 transition-all duration-state-change",
            expanded
              ? "opacity-100 translate-x-0 pointer-events-auto"
              : "opacity-0 translate-x-1.5 pointer-events-none",
          )}
        >
          <button
            type="button"
            aria-label="Previous sentence"
            onClick={onPrev}
            className="inline-flex items-center justify-center w-9 h-9 rounded-full text-on-surface hover:bg-surface-container-high active:scale-90 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <svg
              className="w-5 h-5"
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
            aria-label={
              isLoading
                ? "Loading Read-Aloud speech model"
                : isPlaying
                  ? "Pause Read-Aloud"
                  : "Play Read-Aloud"
            }
            onClick={isPlaying ? onPause : onPlay}
            className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-primary text-on-primary shadow-sm ring-1 ring-inset ring-white/25 hover:brightness-105 active:scale-95 transition-all duration-state-change cursor-pointer disabled:opacity-75 disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {isLoading ? (
              <svg
                className="w-5 h-5 animate-spin"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <circle
                  className="opacity-30"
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
            ) : (
              <Icon icon={isPlaying ? Pause : Play} size="sm" />
            )}
          </button>

          <button
            type="button"
            aria-label="Next sentence"
            onClick={onNext}
            className="inline-flex items-center justify-center w-9 h-9 rounded-full text-on-surface hover:bg-surface-container-high active:scale-90 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <svg
              className="w-5 h-5"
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
            aria-label="Stop Read-Aloud"
            onClick={onStop}
            className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-surface-container-high border border-outline-variant text-on-surface hover:border-error/60 hover:text-error active:scale-95 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <Icon icon={Square} size="xs" />
          </button>

          <div className="pl-1.5 ml-0.5 border-l border-outline-variant/80 shrink-0">
            <button
              type="button"
              aria-label="Read-Aloud playback speed"
              onClick={() => onSpeedChange(nextSpeed(speed))}
              className="px-2.5 py-1 rounded-full bg-surface-container border border-outline-variant/80 font-mono text-mono-sm font-medium tabular-nums text-primary hover:bg-surface-container-high active:scale-95 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {formatSpeed(speed)}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
