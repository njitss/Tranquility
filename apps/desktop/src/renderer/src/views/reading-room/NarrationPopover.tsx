import {
  ArrowRight,
  Bookmark,
  Button,
  Icon,
  Info,
  Popover,
  Select,
  Slider,
  X,
  cn,
} from "@tranquility/design-system";
import {
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type NarrationSettings,
  type ProviderDescriptor,
  type ReadAloudSleepTimerMode,
  type ReadAloudSleepTimerSnapshot,
  type ResolvedNarrationSettings,
  SPOKEN_PLACE_RESUME_CAPTION,
  type TTSSettings,
  type UpdateNarrationSettingsInput,
  formatNarrationEngineKeyLabel,
  formatNarrationEngineLabel,
  formatReadAloudSleepTimerRemaining,
  getNarrationEngineVoices,
  hasNarrationOverrides,
  listNarrationEngineOptions,
  makeNarrationEngineKey,
  readAloudSleepTimerMinutes,
} from "@tranquility/shared";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import {
  NARRATION_SPEED_PRESETS,
  formatNarrationSpeed,
  isNarrationSpeedPresetActive,
} from "./narration-speed.js";

export type NarrationReadinessState = "downloading" | "load-failed" | "will-load-on-play" | null;

export interface NarrationPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  overrides: NarrationSettings | null;
  effective: ResolvedNarrationSettings;
  globalTts: Pick<TTSSettings, "providerId" | "modelId" | "voiceId" | "speed" | "expressiveness">;
  providers: readonly ProviderDescriptor[];
  customVoiceIds?: readonly string[];
  readiness?: NarrationReadinessState;
  hasSpokenPlace?: boolean;
  spokenPlaceNotice?: string | null;
  sleepTimer?: ReadAloudSleepTimerSnapshot;
  onSelectSleepTimer?: (mode: ReadAloudSleepTimerMode) => void;
  onUpdateOverrides: (patch: UpdateNarrationSettingsInput) => void;
  onResetOverrides: () => void;
  onOpenReadAloudSettings: () => void;
}

const SLEEP_TIMER_OPTIONS: ReadonlyArray<{
  mode: ReadAloudSleepTimerMode;
  label: string;
  ariaLabel?: string;
}> = [
  { mode: "off", label: "Off" },
  { mode: "end-of-chapter", label: "End of chapter" },
  { mode: "15m", label: "15m", ariaLabel: "15 minutes" },
  { mode: "30m", label: "30m", ariaLabel: "30 minutes" },
  { mode: "45m", label: "45m", ariaLabel: "45 minutes" },
  { mode: "60m", label: "60m", ariaLabel: "60 minutes" },
];

const NARRATION_POPOVER_CLASS = cn(
  "absolute bottom-full right-0 mb-3 z-40 w-[360px] max-w-[calc(100vw-2.5rem)]",
  "max-h-[min(32rem,calc(100vh-5rem))] overflow-y-auto overscroll-contain",
  "p-4 flex flex-col gap-3.5",
);

const NARRATION_ROW_CLASS = "px-3 py-2.5 flex items-center justify-between gap-3";

const NARRATION_SELECT_CLASS = "min-w-0 flex-1 max-w-[180px] py-1 pl-2 pr-6 font-ui text-[12px]";

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(value * 100)));
}

/**
 * Stitch-styled "Narration — For this book" popover with per-book Speech Engine, Voice,
 * capability-gated Expressiveness, quiet fallback/readiness copy, and Settings utility.
 */
export function NarrationPopover({
  open,
  onOpenChange,
  anchorRef,
  overrides,
  effective,
  globalTts,
  providers,
  customVoiceIds = [],
  readiness = null,
  hasSpokenPlace = false,
  spokenPlaceNotice = null,
  sleepTimer = DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  onSelectSleepTimer,
  onUpdateOverrides,
  onResetOverrides,
  onOpenReadAloudSettings,
}: NarrationPopoverProps) {
  const titleId = useId();
  const subtitleId = useId();
  const engineSelectId = useId();
  const voiceSelectId = useId();
  const speedInputId = useId();
  const expressivenessInputId = useId();
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);
  const previousSleepTimerRef = useRef<{
    mode: ReadAloudSleepTimerMode;
    available: boolean;
  }>({ mode: sleepTimer.mode, available: sleepTimer.available });
  const [sleepTimerAnnouncementText, setSleepTimerAnnouncementText] = useState("");
  const sleepTimerMode = sleepTimer.mode;
  const sleepTimerAvailable = sleepTimer.available;
  const sleepTimerLastChange = sleepTimer.lastChange;

  useEffect(() => {
    const previous = previousSleepTimerRef.current;
    if (previous.mode !== sleepTimerMode) {
      if (sleepTimerMode === "end-of-chapter") {
        setSleepTimerAnnouncementText("Sleep timer set to end of chapter.");
      } else {
        const minutes = readAloudSleepTimerMinutes(sleepTimerMode);
        if (minutes !== null) {
          setSleepTimerAnnouncementText(`Sleep timer set to ${minutes} minutes.`);
        } else {
          setSleepTimerAnnouncementText(
            sleepTimerLastChange === "expired" ? "Sleep timer ended." : "Sleep timer off.",
          );
        }
      }
    }
    previousSleepTimerRef.current = {
      mode: sleepTimerMode,
      available: sleepTimerAvailable,
    };
  }, [sleepTimerMode, sleepTimerAvailable, sleepTimerLastChange]);

  useEffect(() => {
    if (open) {
      closeButtonRef.current?.focus();
    } else if (wasOpenRef.current) {
      anchorRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open, anchorRef]);

  const engineOptions = listNarrationEngineOptions(providers);
  const globalProvider = providers.find((provider) => provider.id === globalTts.providerId);
  const globalModel = globalProvider?.models.find((model) => model.id === globalTts.modelId);
  const globalEngineLabel = globalProvider
    ? formatNarrationEngineLabel(globalProvider, globalModel)
    : formatNarrationEngineKeyLabel(globalTts.providerId, globalTts.modelId);

  const overrideEngineKey =
    overrides?.providerId && overrides.modelId
      ? makeNarrationEngineKey(overrides.providerId, overrides.modelId)
      : null;
  const engineValue = overrideEngineKey ?? "inherit";
  const engineSelectOptions = engineOptions.map((option) => ({
    value: option.key,
    label: option.label,
  }));
  if (
    overrideEngineKey &&
    overrides?.providerId &&
    overrides.modelId &&
    !engineSelectOptions.some((option) => option.value === overrideEngineKey)
  ) {
    engineSelectOptions.push({
      value: overrideEngineKey,
      label: `${formatNarrationEngineKeyLabel(overrides.providerId, overrides.modelId)} (unavailable)`,
    });
  }

  const effectiveEngineOption = engineOptions.find(
    (option) => option.providerId === effective.providerId && option.modelId === effective.modelId,
  );
  const effectiveProvider = providers.find((provider) => provider.id === effective.providerId);
  const effectiveModel = effectiveProvider?.models.find((model) => model.id === effective.modelId);
  const effectiveVoices =
    effectiveEngineOption?.voices ??
    (effectiveProvider ? getNarrationEngineVoices(effectiveProvider, effectiveModel) : []);
  const globalVoiceName =
    providers
      .flatMap((provider) => [
        ...provider.voices,
        ...provider.models.flatMap((model) => getNarrationEngineVoices(provider, model)),
      ])
      .find((voice) => voice.id === globalTts.voiceId)?.name ?? globalTts.voiceId;
  const voiceValue = overrides?.voiceId ?? "inherit";
  const voiceOptions = effectiveVoices.map((voice) => ({
    value: voice.id,
    label: voice.name,
    custom: customVoiceIds.includes(voice.id),
  }));
  if (overrides?.voiceId && !voiceOptions.some((option) => option.value === overrides.voiceId)) {
    voiceOptions.push({
      value: overrides.voiceId,
      label: `${overrides.voiceId} (unavailable)`,
      custom: false,
    });
  }
  const builtinVoiceOptions = voiceOptions.filter((option) => !option.custom);
  const customVoiceOptions = voiceOptions.filter((option) => option.custom);
  const hasExplicitOverrides = hasNarrationOverrides(overrides);
  const speedValue = effective.speed;
  const hasSpeedOverride = overrides?.speed != null;
  const globalSupportsExpressiveness = Boolean(globalProvider?.capabilities.expressiveness);
  const hasStoredExpressivenessOverride = overrides?.expressiveness != null;
  const showUnsupportedExpressivenessNote =
    !effective.supportsExpressiveness &&
    (globalSupportsExpressiveness || hasStoredExpressivenessOverride);

  const expressivenessValue = effective.supportsExpressiveness
    ? (overrides?.expressiveness ?? globalTts.expressiveness)
    : globalTts.expressiveness;
  const expressivenessPercent = clampPercent(expressivenessValue);

  const handleEngineChange = (nextValue: string) => {
    if (nextValue === "inherit") {
      const globalEngine = engineOptions.find(
        (option) =>
          option.providerId === globalTts.providerId && option.modelId === globalTts.modelId,
      );
      const nextVoices =
        globalEngine?.voices ??
        (globalProvider ? getNarrationEngineVoices(globalProvider, globalModel) : []);
      const storedVoiceId = overrides?.voiceId ?? null;
      const globalVoiceCompatible = nextVoices.some((voice) => voice.id === globalTts.voiceId);
      let nextVoicePatch: { voiceId?: string | null } = {};
      if (storedVoiceId) {
        if (!nextVoices.some((voice) => voice.id === storedVoiceId)) {
          nextVoicePatch = {
            voiceId: globalVoiceCompatible ? null : (nextVoices[0]?.id ?? null),
          };
        }
      } else if (nextVoices.length > 0 && !globalVoiceCompatible) {
        nextVoicePatch = { voiceId: nextVoices[0]?.id ?? null };
      }
      onUpdateOverrides({
        providerId: null,
        modelId: null,
        ...nextVoicePatch,
      });
      return;
    }
    const matched = engineOptions.find((option) => option.key === nextValue);
    if (!matched) {
      return;
    }
    const storedVoiceId = overrides?.voiceId ?? null;
    const globalVoiceCompatible = matched.voices.some((voice) => voice.id === globalTts.voiceId);
    let nextVoicePatch: { voiceId?: string | null } = {};
    if (storedVoiceId) {
      if (!matched.voices.some((voice) => voice.id === storedVoiceId)) {
        nextVoicePatch = {
          voiceId: globalVoiceCompatible ? null : (matched.voices[0]?.id ?? null),
        };
      }
    } else if (matched.voices.length > 0 && !globalVoiceCompatible) {
      nextVoicePatch = { voiceId: matched.voices[0]?.id ?? null };
    }
    onUpdateOverrides({
      providerId: matched.providerId,
      modelId: matched.modelId,
      ...nextVoicePatch,
    });
  };

  const noticeEntries: Array<{ key: string; text: string }> = [];
  if (effective.fallback) {
    noticeEntries.push({
      key: "fallback",
      text: `This book’s narration choice isn’t available on this Mac. Using ${effective.fallback.resolvedLabel} instead.`,
    });
  }
  if (readiness === "downloading") {
    noticeEntries.push({
      key: "downloading",
      text: "This book’s Speech Engine is downloading. Check Read-Aloud Settings.",
    });
  } else if (readiness === "load-failed") {
    noticeEntries.push({
      key: "load-failed",
      text: "This book’s Speech Engine couldn’t load. Check Read-Aloud Settings.",
    });
  } else if (readiness === "will-load-on-play") {
    noticeEntries.push({
      key: "will-load-on-play",
      text: "This book’s Speech Engine will load when you press Play.",
    });
  }

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      aria-labelledby={titleId}
      aria-describedby={subtitleId}
      className={NARRATION_POPOVER_CLASS}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h2
            id={titleId}
            className="m-0 font-title text-[15px] font-semibold leading-tight text-on-surface"
          >
            Narration
          </h2>
          <p
            id={subtitleId}
            className="m-0 font-ui text-[12px] leading-tight text-on-surface-variant"
          >
            For this book
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="utility"
            size="sm"
            className="px-2 py-0.5 text-primary hover:text-primary disabled:text-on-surface-variant"
            disabled={!hasExplicitOverrides}
            onClick={onResetOverrides}
          >
            Reset to global
          </Button>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close narration settings"
            title="Close narration settings"
            onClick={() => onOpenChange(false)}
            className="inline-flex items-center justify-center w-7 h-7 rounded-full text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface shrink-0 cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <Icon icon={X} size="sm" />
          </button>
        </div>
      </div>

      <div className="tq-nested-card bg-surface-container-lowest/90 divide-y divide-outline-variant/60 overflow-hidden">
        <div className={NARRATION_ROW_CLASS}>
          <label htmlFor={engineSelectId} className="font-ui text-[13px] text-on-surface shrink-0">
            Speech Engine
          </label>
          <Select
            id={engineSelectId}
            value={engineValue}
            onChange={(event) => handleEngineChange(event.target.value)}
            className={NARRATION_SELECT_CLASS}
          >
            <option value="inherit">Inherit global ({globalEngineLabel})</option>
            {engineSelectOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>

        <div className={NARRATION_ROW_CLASS}>
          <label htmlFor={voiceSelectId} className="font-ui text-[13px] text-on-surface shrink-0">
            Voice
          </label>
          <Select
            id={voiceSelectId}
            value={voiceValue}
            onChange={(event) =>
              onUpdateOverrides({
                voiceId: event.target.value === "inherit" ? null : event.target.value,
              })
            }
            className={NARRATION_SELECT_CLASS}
          >
            <option value="inherit">Inherit global ({globalVoiceName})</option>
            {customVoiceOptions.length > 0 ? (
              <>
                {builtinVoiceOptions.length > 0 ? (
                  <optgroup label="Built-in Voices">
                    {builtinVoiceOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                <optgroup label="Custom Voices">
                  {customVoiceOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </optgroup>
              </>
            ) : (
              voiceOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))
            )}
          </Select>
        </div>
      </div>

      <div className="tq-nested-card bg-surface-container-lowest/90 p-3 flex flex-col gap-2.5">
        <Slider
          id={speedInputId}
          label="Speed"
          aria-label="Book narration speed"
          className="gap-2.5"
          min={0.25}
          max={4.0}
          step={0.05}
          value={speedValue}
          displayValue={formatNarrationSpeed(speedValue)}
          headerAction={
            hasSpeedOverride ? (
              <Button
                variant="utility"
                size="sm"
                className="px-1.5 py-0.5 text-[11px] text-primary hover:text-primary"
                onClick={() => onUpdateOverrides({ speed: null })}
              >
                Use global
              </Button>
            ) : (
              <span className="font-label text-[11px] font-medium text-on-surface-variant">
                Using global
              </span>
            )
          }
          onChange={(event) => onUpdateOverrides({ speed: Number(event.target.value) })}
        />
        <div className="grid grid-cols-6 gap-1">
          {NARRATION_SPEED_PRESETS.map((preset) => {
            const active = isNarrationSpeedPresetActive(speedValue, preset);
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={active}
                onClick={() => onUpdateOverrides({ speed: preset })}
                className={cn(
                  "py-1 rounded-sm font-mono text-[11px] tabular-nums transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  active
                    ? "bg-primary text-on-primary"
                    : "bg-surface-container text-on-surface-variant hover:text-on-surface",
                )}
              >
                {formatNarrationSpeed(preset)}
              </button>
            );
          })}
        </div>
      </div>

      {effective.supportsExpressiveness ? (
        <div className="tq-nested-card bg-surface-container-lowest/90 p-3">
          <Slider
            id={expressivenessInputId}
            label="Expressiveness"
            aria-label="Narration expressiveness"
            min={0}
            max={100}
            step={5}
            value={expressivenessPercent}
            displayValue={`${expressivenessPercent}%`}
            headerAction={
              hasStoredExpressivenessOverride ? (
                <Button
                  variant="utility"
                  size="sm"
                  className="px-1.5 py-0.5 text-[11px] text-primary hover:text-primary"
                  onClick={() => onUpdateOverrides({ expressiveness: null })}
                >
                  Use global
                </Button>
              ) : (
                <span className="font-label text-[11px] font-medium text-on-surface-variant">
                  Using global
                </span>
              )
            }
            onChange={(event) =>
              onUpdateOverrides({ expressiveness: Number(event.target.value) / 100 })
            }
          />
        </div>
      ) : showUnsupportedExpressivenessNote ? (
        <p className="m-0 flex items-start gap-2 px-1 font-ui text-[12px] leading-snug text-on-surface-variant">
          <Icon icon={Info} size="xs" className="mt-0.5 shrink-0" />
          <span>Expressiveness isn’t supported by this Speech Engine.</span>
        </p>
      ) : null}

      {noticeEntries.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {noticeEntries.map((entry) => (
            <p
              key={entry.key}
              className="m-0 flex items-start gap-2 px-1 font-ui text-[12px] leading-snug text-on-surface-variant"
            >
              <Icon icon={Info} size="xs" className="mt-0.5 shrink-0" />
              <span>{entry.text}</span>
            </p>
          ))}
        </div>
      ) : null}

      <div className="tq-nested-card bg-surface-container-lowest/90 p-3 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-ui text-[13px] text-on-surface">Sleep timer</span>
          {sleepTimer.mode === "end-of-chapter" ? (
            <span
              role="timer"
              aria-live="off"
              className="font-mono text-[11px] tabular-nums text-primary text-right"
            >
              Stops at the end of this chapter.
            </span>
          ) : sleepTimer.mode !== "off" ? (
            <span
              role="timer"
              aria-live="off"
              className="font-mono text-[11px] tabular-nums text-primary text-right"
            >
              Stops in {formatReadAloudSleepTimerRemaining(sleepTimer.remainingMs)}.
            </span>
          ) : null}
        </div>
        <div className="grid grid-cols-3 gap-1">
          {SLEEP_TIMER_OPTIONS.map((option) => {
            const selected = sleepTimer.mode === option.mode;
            return (
              <button
                key={option.mode}
                type="button"
                aria-label={option.ariaLabel}
                aria-pressed={selected}
                disabled={!sleepTimer.available}
                onClick={() => onSelectSleepTimer?.(option.mode)}
                className={cn(
                  "py-1 rounded-sm font-label text-[11px] transition-colors duration-state-change cursor-pointer",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  "disabled:opacity-50 disabled:cursor-not-allowed",
                  selected
                    ? "bg-primary text-on-primary"
                    : "bg-surface-container text-on-surface-variant hover:text-on-surface",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <output aria-live="polite" className="sr-only m-0">
          {sleepTimerAnnouncementText}
        </output>
      </div>

      {hasSpokenPlace ? (
        <p className="m-0 flex items-start gap-2 px-1 font-ui text-[12px] leading-snug text-on-surface-variant">
          <Icon icon={Bookmark} size="xs" className="mt-0.5 shrink-0" />
          <span>{SPOKEN_PLACE_RESUME_CAPTION}</span>
        </p>
      ) : null}

      {spokenPlaceNotice ? (
        <output className="m-0 flex items-start gap-2 px-1 font-ui text-[12px] leading-snug text-on-surface-variant">
          <Icon icon={Info} size="xs" className="mt-0.5 shrink-0" />
          <span>{spokenPlaceNotice}</span>
        </output>
      ) : null}

      <div className="flex items-center justify-center pt-1 border-t border-outline-variant/60">
        <Button
          variant="utility"
          size="sm"
          className="gap-1 px-2 py-1 text-[12px] text-primary hover:text-primary"
          onClick={onOpenReadAloudSettings}
        >
          <span>Open Read-Aloud Settings</span>
          <Icon icon={ArrowRight} size="xs" />
        </Button>
      </div>
    </Popover>
  );
}
