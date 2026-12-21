import {
  Button,
  Card,
  ChevronDown,
  ChevronRight,
  Globe,
  Icon,
  type LucideIcon,
  cn,
} from "@tranquility/design-system";
import { type ReactNode, useId } from "react";

export const VOICE_LANGUAGE_OPTIONS = [
  { value: "en", label: "English" },
  { value: "de", label: "German" },
  { value: "fr", label: "French" },
  { value: "es", label: "Spanish" },
  { value: "it", label: "Italian" },
  { value: "pt", label: "Portuguese" },
  { value: "zh", label: "Chinese" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "ru", label: "Russian" },
] as const;

const LANGUAGE_LABELS: Record<string, string> = Object.fromEntries(
  VOICE_LANGUAGE_OPTIONS.map((opt) => [opt.value, opt.label]),
);

const WAVEFORM_12 = [
  { id: "b1", cls: "h-1.5 bg-outline-variant" },
  { id: "b2", cls: "h-2.5 bg-on-surface-variant/45" },
  { id: "b3", cls: "h-3.5 bg-primary/75" },
  { id: "b4", cls: "h-2 bg-on-surface-variant/45" },
  { id: "b5", cls: "h-3 bg-primary/70" },
  { id: "b6", cls: "h-3.5 bg-primary/80" },
  { id: "b7", cls: "h-2.5 bg-on-surface-variant/45" },
  { id: "b8", cls: "h-3 bg-primary/70" },
  { id: "b9", cls: "h-1.5 bg-outline-variant" },
  { id: "b10", cls: "h-3 bg-primary/70" },
  { id: "b11", cls: "h-2.5 bg-on-surface-variant/45" },
  { id: "b12", cls: "h-1.5 bg-outline-variant" },
] as const;

const WAVEFORM_9 = WAVEFORM_12.slice(0, 9);

/**
 * Returns full display label for an ISO 639-1 voice language code.
 */
export function getLanguageLabel(code: string): string {
  const normalized = code.trim().toLowerCase().split("-")[0] ?? "";
  return LANGUAGE_LABELS[normalized] ?? code.toUpperCase();
}

/**
 * Formats a non-negative duration in seconds as MM:SS.
 */
export function formatDurationClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export interface LanguageFlagProps {
  language: string;
  className?: string;
}

/**
 * Crisp circular flag emblem matching the Stitch Voice Design cards and language picker.
 */
export function LanguageFlag({ language, className }: LanguageFlagProps) {
  const code = language.trim().toLowerCase().split("-")[0] ?? "";
  const svgClass = cn("w-3 h-3 rounded-full shrink-0 ring-1 ring-outline-variant/60", className);

  switch (code) {
    case "en":
      return (
        <svg className={svgClass} viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="24" fill="#012169" />
          <path d="M0 0L24 24M24 0L0 24" stroke="#FFF" strokeWidth="4" />
          <path d="M0 0L24 24M24 0L0 24" stroke="#C8102E" strokeWidth="2" />
          <path d="M12 0V24M0 12H24" stroke="#FFF" strokeWidth="6" />
          <path d="M12 0V24M0 12H24" stroke="#C8102E" strokeWidth="3.5" />
        </svg>
      );
    case "de":
      return (
        <svg className={svgClass} viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="8" y="0" fill="#1D1D1F" />
          <rect width="24" height="8" y="8" fill="#C8102E" />
          <rect width="24" height="8" y="16" fill="#F0C05A" />
        </svg>
      );
    case "fr":
      return (
        <svg className={svgClass} viewBox="0 0 24 24" aria-hidden="true">
          <rect width="8" height="24" x="0" fill="#002395" />
          <rect width="8" height="24" x="8" fill="#FFFFFF" />
          <rect width="8" height="24" x="16" fill="#ED2939" />
        </svg>
      );
    case "es":
      return (
        <svg className={svgClass} viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="6" y="0" fill="#AA151B" />
          <rect width="24" height="12" y="6" fill="#F1BF00" />
          <rect width="24" height="6" y="18" fill="#AA151B" />
        </svg>
      );
    case "it":
      return (
        <svg className={svgClass} viewBox="0 0 24 24" aria-hidden="true">
          <rect width="8" height="24" x="0" fill="#009246" />
          <rect width="8" height="24" x="8" fill="#FFFFFF" />
          <rect width="8" height="24" x="16" fill="#CE2B37" />
        </svg>
      );
    case "pt":
      return (
        <svg className={svgClass} viewBox="0 0 24 24" aria-hidden="true">
          <rect width="10" height="24" x="0" fill="#006600" />
          <rect width="14" height="24" x="10" fill="#FF0000" />
          <circle cx="10" cy="12" r="3.5" fill="#FFCC00" />
        </svg>
      );
    case "zh":
      return (
        <svg className={svgClass} viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="24" fill="#DE2910" />
          <circle cx="7" cy="7.5" r="2.6" fill="#FFDE00" />
        </svg>
      );
    case "ja":
      return (
        <svg className={svgClass} viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="24" fill="#FFFFFF" />
          <circle cx="12" cy="12" r="5.5" fill="#BC002D" />
        </svg>
      );
    case "ko":
      return (
        <svg className={svgClass} viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="24" fill="#FFFFFF" />
          <path d="M7 12 A5 5 0 0 1 17 12 Z" fill="#CD2E3A" />
          <path d="M7 12 A5 5 0 0 0 17 12 Z" fill="#0047A0" />
        </svg>
      );
    case "ru":
      return (
        <svg className={svgClass} viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="8" y="0" fill="#FFFFFF" />
          <rect width="24" height="8" y="8" fill="#0039A6" />
          <rect width="24" height="8" y="16" fill="#D52B1E" />
        </svg>
      );
    default:
      return <Icon icon={Globe} size="xs" className="text-on-surface-variant" />;
  }
}

export interface WaveformBarsProps {
  count?: 9 | 12;
  playing?: boolean;
  muted?: boolean;
}

/**
 * Minimalist vertical hairline waveform strip for audition take playback rows.
 */
export function WaveformBars({ count = 12, playing = false, muted = false }: WaveformBarsProps) {
  const bars = count === 9 ? WAVEFORM_9 : WAVEFORM_12;
  return (
    <div
      className={cn(
        "flex items-center gap-1 h-3.5 flex-1 min-w-0",
        playing && "animate-pulse",
        muted && "opacity-45",
      )}
      aria-hidden="true"
    >
      {bars.map((bar) => (
        <span key={bar.id} className={cn("w-0.5 rounded-full", bar.cls)} />
      ))}
    </div>
  );
}

export interface VoiceCollapsibleCardProps {
  title: string;
  icon: LucideIcon;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  testId?: string;
  children: ReactNode;
}

/**
 * Stitch Voice Design shell card with right-aligned chevron and icon-led 13px disclosure trigger.
 */
export function VoiceCollapsibleCard({
  title,
  icon,
  open,
  onOpenChange,
  testId,
  children,
}: VoiceCollapsibleCardProps) {
  const baseId = useId();
  const triggerId = `${baseId}-trigger`;
  const panelId = `${baseId}-panel`;

  return (
    <Card
      as="section"
      variant="shell"
      aria-label={title}
      data-testid={testId}
      className="p-gutter-md flex flex-col gap-gutter-sm"
    >
      <Button
        size="unstyled"
        variant="utility"
        id={triggerId}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => onOpenChange(!open)}
        className="w-full rounded-control px-1.5 py-1 flex items-center justify-between gap-2 hover:bg-surface-container transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary group"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Icon
            icon={icon}
            size="md"
            className="text-on-surface-variant group-hover:text-primary transition-colors duration-state-change shrink-0"
          />
          <span className="font-label text-label-lg leading-snug font-semibold text-on-surface truncate">
            {title}
          </span>
        </span>
        <Icon
          icon={open ? ChevronDown : ChevronRight}
          size="sm"
          className="text-on-surface-variant shrink-0"
        />
      </Button>

      <div
        id={panelId}
        aria-labelledby={triggerId}
        hidden={!open}
        className="flex flex-col gap-gutter-sm px-0.5 pt-1"
      >
        {children}
      </div>
    </Card>
  );
}
