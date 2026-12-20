import {
  AlertCircle,
  AudioLines,
  Badge,
  Button,
  Card,
  ChevronRight,
  CircleCheck,
  Clock,
  Cpu,
  Field,
  FieldLabel,
  Icon,
  Input,
  LoaderCircle,
  Network,
  Play,
  Power,
  ProgressBar,
  Select,
  Slider,
  SlidersHorizontal,
  Square,
  Text,
  Trash2,
  Volume2,
  Zap,
  cn,
} from "@tranquility/design-system";
import {
  type ActiveSlotStatus,
  type AppSettings,
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type JsonSchemaProperty,
  type ModelDescriptor,
  type ModelDownloadProgressEvent,
  type ModelLifecycleState,
  NARRATION_ENGINE_LABELS,
  type OverlayPhase,
  type PartialAppSettings,
  type ProviderDescriptor,
  type ReadAloudSleepTimerMode,
  type ReadAloudSleepTimerSnapshot,
  type SettingsFocus,
  formatNarrationEngineLabel,
  formatReadAloudSleepTimerRemaining,
  makeNarrationEngineKey,
  narrationEngineSupportsExpressiveness,
} from "@tranquility/shared";
import { useEffect, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import {
  PronunciationLexiconCard,
  type PronunciationLexiconCardProps,
} from "./PronunciationLexiconCard.js";
import { SchemaConfigFields } from "./SchemaConfigFields.js";
import { matchesSearch, shouldShowRow } from "./search.js";

export interface ReadAloudSectionProps {
  settings: AppSettings;
  providers: readonly ProviderDescriptor[];
  activeSlot: ActiveSlotStatus | null;
  downloadProgress: ModelDownloadProgressEvent | null;
  playbackPhase: OverlayPhase;
  hasBridge: boolean;
  searchQuery: string;
  sectionMatches: boolean;
  deepLinkToken?: number | null;
  deepLinkFocus?: SettingsFocus | null;
  modelBusy: boolean;
  cacheBusy: boolean;
  playbackBusy: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  onLoadModel: () => void;
  onUnloadModel: () => void;
  onCancelDownload: () => void;
  onDeleteCache: () => void;
  onSpeak: (text: string) => void;
  onStop: () => void;
  sleepTimer?: ReadAloudSleepTimerSnapshot;
  onSelectSleepTimer?: (mode: ReadAloudSleepTimerMode) => void;
  pronunciationLexicon: PronunciationLexiconCardProps;
}

const QWEN3_1_7B_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit";

const PROVIDER_SUBSECTION_TITLE = "Provider & Voice";
const TUNE_SUBSECTION_TITLE = "Tune your model";
const SLEEP_TIMER_SUBSECTION_TITLE = "Sleep timer";

const SLEEP_TIMER_OPTIONS: ReadonlyArray<{
  mode: ReadAloudSleepTimerMode;
  label: string;
  ariaLabel?: string;
}> = [
  { mode: "off", label: "Off" },
  { mode: "end-of-chapter", label: "End of chapter" },
  { mode: "15m", label: "15m", ariaLabel: "15m — 15 minutes" },
  { mode: "30m", label: "30m", ariaLabel: "30m — 30 minutes" },
  { mode: "45m", label: "45m", ariaLabel: "45m — 45 minutes" },
  { mode: "60m", label: "60m", ariaLabel: "60m — 60 minutes" },
];

export const PRONUNCIATION_LEXICON_SEARCH_TERMS = [
  "Pronunciation Lexicon",
  "Pronunciation",
  "Lexicon",
  "Pronounce",
  "Respelling",
  "Phonetic",
  "Word or phrase",
  "Per-book",
  "Book override",
  "Preview",
  "Change how the TTS reader pronounces words",
  "Add pronunciation",
] as const;

export const SLEEP_TIMER_SEARCH_TERMS = [
  "Sleep timer",
  "Sleep",
  "Timer",
  "Off",
  "End of chapter",
  "15m",
  "30m",
  "45m",
  "60m",
  "15 minutes",
  "30 minutes",
  "45 minutes",
  "60 minutes",
] as const;

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) {
    return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  }
  if (bytes >= 1024 ** 2) {
    return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

function statusBadge(slotState: ModelLifecycleState) {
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
      className="gap-1 px-2 py-0.5 font-mono text-[11px] font-normal leading-tight text-on-surface"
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

/**
 * Flat Read-Aloud Settings section with collapsed Provider & Voice, Tune your model, Sleep timer, and its own Pronunciation Lexicon card.
 */
export function ReadAloudSection({
  settings,
  providers,
  activeSlot,
  downloadProgress,
  playbackPhase,
  hasBridge,
  searchQuery,
  sectionMatches,
  deepLinkToken = null,
  deepLinkFocus = null,
  modelBusy,
  cacheBusy,
  playbackBusy,
  onUpdateSettings,
  onLoadModel,
  onUnloadModel,
  onCancelDownload,
  onDeleteCache,
  onSpeak,
  onStop,
  sleepTimer = DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  onSelectSleepTimer,
  pronunciationLexicon,
}: ReadAloudSectionProps) {
  const [testText, setTestText] = useState("Tranquility reads aloud with calm local precision.");
  const [providerExpanded, setProviderExpanded] = useState(false);
  const [tuneExpanded, setTuneExpanded] = useState(false);
  const [sleepTimerExpanded, setSleepTimerExpanded] = useState(false);

  useEffect(() => {
    if (deepLinkToken === null) {
      return;
    }
    if (deepLinkFocus === "sleep-timer") {
      setProviderExpanded(false);
      setTuneExpanded(false);
      setSleepTimerExpanded(true);
    } else {
      setSleepTimerExpanded(false);
      setProviderExpanded(true);
    }
  }, [deepLinkToken, deepLinkFocus]);

  const engineOptions = providers.flatMap((provider) => {
    if (provider.models.length === 0) {
      return [
        {
          key: makeNarrationEngineKey(provider.id, ""),
          provider,
          model: undefined as ModelDescriptor | undefined,
          label: formatNarrationEngineLabel(provider),
        },
      ];
    }
    return provider.models.map((model) => ({
      key: makeNarrationEngineKey(provider.id, model.id),
      provider,
      model: model as ModelDescriptor | undefined,
      label: formatNarrationEngineLabel(provider, model),
    }));
  });

  const selectedEngineKey = makeNarrationEngineKey(settings.tts.providerId, settings.tts.modelId);
  const selectedProvider = providers.find((p) => p.id === settings.tts.providerId);
  const selectedModel = selectedProvider?.models.find((m) => m.id === settings.tts.modelId);
  const voices = Array.from(
    new Map(
      [...(selectedModel?.voices ?? []), ...(selectedProvider?.voices ?? [])].map((voice) => [
        voice.id,
        voice,
      ]),
    ).values(),
  );

  const slotState: ModelLifecycleState =
    downloadProgress &&
    (downloadProgress.state === "downloading" || downloadProgress.state === "loading")
      ? downloadProgress.state
      : activeSlot &&
          activeSlot.provider_id === settings.tts.providerId &&
          activeSlot.model_id === settings.tts.modelId
        ? activeSlot.state
        : (selectedModel?.state ?? "unloaded");

  const isDownloading = slotState === "downloading" || downloadProgress?.state === "downloading";
  const isModelLoading = slotState === "loading" || slotState === "downloading";
  const loadBusy = modelBusy || isModelLoading;
  const downloadPercent = Math.min(100, Math.max(0, Math.round(downloadProgress?.percent ?? 0)));
  const cachedSizeBytes = selectedModel?.size_bytes ?? null;
  const canDeleteCache =
    cachedSizeBytes !== null && (slotState === "unloaded" || slotState === "error");

  const showStyleInstruction =
    settings.tts.providerId === "qwen3-tts" && settings.tts.modelId === QWEN3_1_7B_MODEL_ID;

  const showNativePitch = Boolean(selectedProvider?.capabilities.native_pitch);
  const showExpressiveness = narrationEngineSupportsExpressiveness(selectedProvider, selectedModel);

  const remainingProperties: Record<string, JsonSchemaProperty> = Object.fromEntries(
    Object.entries({
      ...(selectedProvider?.settings_schema.properties ?? {}),
      ...(selectedModel?.settings_schema.properties ?? {}),
    }).filter(([key]) => key !== "expressiveness" && key !== "instruct"),
  );

  const providerConfig = settings.tts.providerConfig[settings.tts.providerId] ?? {};
  const isPlayingOrPaused = playbackPhase === "speaking" || playbackPhase === "paused";
  const isSearching = searchQuery.trim().length > 0;

  const handleSchemaChange = (key: string, value: unknown) => {
    void onUpdateSettings({
      tts: {
        providerConfig: {
          ...settings.tts.providerConfig,
          [settings.tts.providerId]: {
            ...providerConfig,
            [key]: value,
          },
        },
      },
    });
  };

  const handleEngineChange = (nextKey: string) => {
    const matched = engineOptions.find((opt) => opt.key === nextKey);
    if (!matched) {
      return;
    }
    const nextVoices = matched.model?.voices.length
      ? matched.model.voices
      : matched.provider.voices;
    const nextVoiceId = nextVoices.some((v) => v.id === settings.tts.voiceId)
      ? settings.tts.voiceId
      : (nextVoices[0]?.id ?? settings.tts.voiceId);
    void onUpdateSettings({
      tts: {
        providerId: matched.provider.id,
        ...(matched.model ? { modelId: matched.model.id } : {}),
        voiceId: nextVoiceId,
      },
    });
  };

  const providerTitleMatches =
    sectionMatches ||
    matchesSearch(searchQuery, PROVIDER_SUBSECTION_TITLE, "Speech Engine & Voice");
  const tuneTitleMatches =
    sectionMatches ||
    matchesSearch(
      searchQuery,
      TUNE_SUBSECTION_TITLE,
      "Tune",
      "Prosody & Pacing",
      "background playback",
      "Adjust speed, pitch, expressiveness, sentence pauses, and background playback.",
    );
  const showProviderSubsection =
    providerTitleMatches ||
    shouldShowRow(
      searchQuery,
      false,
      "Speech Engine",
      "Voice",
      "Load",
      "Unload",
      "Delete Cache",
      "Cancel",
      "Style Instruction",
      "Select the speech model and narrator voice used for Read-Aloud.",
    );
  const showSpeed = shouldShowRow(searchQuery, tuneTitleMatches, "Speed");
  const showPitchRow = showNativePitch && shouldShowRow(searchQuery, tuneTitleMatches, "Pitch");
  const showVolume = shouldShowRow(searchQuery, tuneTitleMatches, "Volume");
  const showExpressivenessRow =
    showExpressiveness && shouldShowRow(searchQuery, tuneTitleMatches, "Expressiveness");
  const showPause = shouldShowRow(searchQuery, tuneTitleMatches, "Sentence Pause");
  const showTestPlayback = shouldShowRow(
    searchQuery,
    tuneTitleMatches,
    "Test Playback",
    "Play",
    "Stop",
    "Sample Playback",
  );
  const showTuneSubsection =
    tuneTitleMatches ||
    showSpeed ||
    showPitchRow ||
    showVolume ||
    showExpressivenessRow ||
    showPause ||
    showTestPlayback ||
    Object.keys(remainingProperties).length > 0;
  const sleepTimerTitleMatches =
    sectionMatches || matchesSearch(searchQuery, ...SLEEP_TIMER_SEARCH_TERMS);
  const showSleepTimerSubsection =
    sleepTimerTitleMatches || shouldShowRow(searchQuery, false, ...SLEEP_TIMER_SEARCH_TERMS);
  const showPronunciationLexicon = shouldShowRow(
    searchQuery,
    sectionMatches,
    ...PRONUNCIATION_LEXICON_SEARCH_TERMS,
  );
  const providerBodyOpen = providerExpanded || (isSearching && showProviderSubsection);
  const tuneBodyOpen = tuneExpanded || (isSearching && showTuneSubsection);
  const sleepTimerBodyOpen = sleepTimerExpanded || (isSearching && showSleepTimerSubsection);

  const showEngineSelect = shouldShowRow(searchQuery, providerTitleMatches, "Speech Engine");
  const showVoiceSelect = shouldShowRow(searchQuery, providerTitleMatches, "Voice");
  const showDownloadProgress =
    isDownloading && shouldShowRow(searchQuery, providerTitleMatches, "Downloading", "Cancel");
  const showCacheRow =
    cachedSizeBytes !== null &&
    shouldShowRow(searchQuery, providerTitleMatches, "Delete Cache", "Cached");
  const showStyleRow =
    showStyleInstruction &&
    shouldShowRow(searchQuery, providerTitleMatches, "Style Instruction", "instruct");

  return (
    <div className="flex flex-col gap-gutter-sm">
      <Card variant="shell" data-testid="read-aloud-section">
        <div className="flex flex-col gap-gutter-sm">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-1.5 py-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Icon icon={AudioLines} size="sm" className="shrink-0 text-on-surface-variant" />
              <h2 className="m-0 truncate font-label text-[13px] font-semibold leading-snug text-on-surface">
                Read-Aloud (TTS)
              </h2>
              {statusBadge(slotState)}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {slotState === "ready" ? (
                <Button
                  variant="utility"
                  size="sm"
                  className="min-w-24"
                  disabled={modelBusy}
                  aria-busy={modelBusy || undefined}
                  onClick={onUnloadModel}
                >
                  <Icon
                    icon={modelBusy ? LoaderCircle : Power}
                    size="xs"
                    className={cn(modelBusy && "animate-spin")}
                  />
                  <span>Unload</span>
                </Button>
              ) : (
                <Button
                  variant="utility"
                  size="sm"
                  className="min-w-24 text-primary hover:text-primary"
                  disabled={loadBusy}
                  aria-busy={loadBusy || undefined}
                  onClick={onLoadModel}
                >
                  <Icon
                    icon={loadBusy ? LoaderCircle : Zap}
                    size="xs"
                    className={cn(loadBusy && "animate-spin")}
                  />
                  <span>Load</span>
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            {activeSlot?.error_message ? (
              <Text variant="ui-md" className="px-2 text-status-err">
                {activeSlot.error_message}
              </Text>
            ) : null}

            {showProviderSubsection ? (
              <div
                data-testid="provider-voice-subsection"
                className="flex flex-col gap-2 px-2 py-1.5"
              >
                <div className="flex flex-col gap-0.5">
                  <div className="flex min-w-0 items-center gap-0.5 self-start">
                    <button
                      type="button"
                      data-testid="provider-voice-disclosure"
                      aria-expanded={providerBodyOpen}
                      aria-controls="provider-voice-panel"
                      onClick={() => setProviderExpanded((expanded) => !expanded)}
                      className="group -ml-1.5 inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-default px-1.5 py-1 text-left transition-colors duration-state-change hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Icon
                        icon={Cpu}
                        size="xs"
                        className="shrink-0 text-on-surface-variant transition-colors duration-state-change group-hover:text-primary"
                      />
                      <h3 className="m-0 truncate font-label text-[12px] font-semibold leading-tight text-on-surface">
                        {PROVIDER_SUBSECTION_TITLE}
                      </h3>
                      <Icon
                        icon={ChevronRight}
                        size="xs"
                        className={cn(
                          "shrink-0 text-on-surface-variant transition-transform duration-state-change",
                          providerBodyOpen && "rotate-90",
                        )}
                      />
                    </button>
                    <InfoTooltip label="About Provider and Voice">
                      <span>
                        Choose the local text-to-speech engine and narrator voice used for
                        Read-Aloud.
                      </span>
                    </InfoTooltip>
                  </div>
                  <p className="m-0 font-ui text-[11px] text-on-surface-variant">
                    Select the speech model and narrator voice used for Read-Aloud.
                  </p>
                </div>

                <div
                  id="provider-voice-panel"
                  hidden={!providerBodyOpen}
                  data-testid="provider-voice-panel"
                  className="flex flex-col gap-2.5 pt-1"
                >
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {showEngineSelect ? (
                      <Field>
                        <FieldLabel htmlFor="tts-engine" className="inline-flex items-center gap-1">
                          <Icon icon={Network} size="xs" />
                          <span>Speech Engine</span>
                        </FieldLabel>
                        <Select
                          id="tts-engine"
                          className="py-1.5"
                          value={selectedEngineKey}
                          onChange={(e) => handleEngineChange(e.target.value)}
                        >
                          {engineOptions.some((opt) => opt.key === selectedEngineKey) ? null : (
                            <option value={selectedEngineKey}>
                              {NARRATION_ENGINE_LABELS[selectedEngineKey] ??
                                (settings.tts.modelId || settings.tts.providerId)}
                            </option>
                          )}
                          {engineOptions.map((opt) => (
                            <option key={opt.key} value={opt.key}>
                              {opt.label}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    ) : null}

                    {showVoiceSelect ? (
                      <Field>
                        <FieldLabel htmlFor="tts-voice" className="inline-flex items-center gap-1">
                          <Icon icon={AudioLines} size="xs" />
                          <span>Voice</span>
                        </FieldLabel>
                        <Select
                          id="tts-voice"
                          className="py-1.5"
                          value={settings.tts.voiceId}
                          onChange={(e) =>
                            void onUpdateSettings({ tts: { voiceId: e.target.value } })
                          }
                        >
                          {voices.length > 0 ? (
                            voices.map((voice) => (
                              <option key={voice.id} value={voice.id}>
                                {voice.name}
                              </option>
                            ))
                          ) : (
                            <option value={settings.tts.voiceId}>{settings.tts.voiceId}</option>
                          )}
                        </Select>
                      </Field>
                    ) : null}
                  </div>

                  {showDownloadProgress ? (
                    <div className="rounded-default border border-outline-variant bg-surface-container-low p-gutter-sm flex items-center gap-gutter-sm">
                      <ProgressBar
                        value={downloadPercent}
                        max={100}
                        aria-label="Model download progress"
                        label={`Downloading… ${downloadPercent}%`}
                        displayValue={
                          downloadProgress?.total_bytes
                            ? `${formatBytes(downloadProgress.downloaded_bytes)} / ${formatBytes(downloadProgress.total_bytes)}`
                            : undefined
                        }
                        className="flex-1 min-w-0"
                      />
                      <Button
                        variant="utility"
                        size="sm"
                        disabled={!hasBridge}
                        onClick={onCancelDownload}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : null}

                  {showCacheRow ? (
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <Text variant="mono-sm" tone="muted">
                        Cached {formatBytes(cachedSizeBytes ?? 0)}
                      </Text>
                      {canDeleteCache ? (
                        <Button
                          variant="utility"
                          size="sm"
                          aria-label="Delete Cache"
                          title="Delete Cache"
                          disabled={!hasBridge || cacheBusy}
                          onClick={onDeleteCache}
                        >
                          <Icon icon={Trash2} size="xs" />
                        </Button>
                      ) : null}
                    </div>
                  ) : null}

                  {showStyleRow ? (
                    <Field>
                      <FieldLabel htmlFor="tts-style-instruction">Style Instruction</FieldLabel>
                      <Input
                        id="tts-style-instruction"
                        className="py-1.5"
                        value={
                          typeof providerConfig.instruct === "string" ? providerConfig.instruct : ""
                        }
                        placeholder="Optional tone or pacing guidance."
                        onChange={(e) => handleSchemaChange("instruct", e.target.value)}
                      />
                    </Field>
                  ) : null}
                </div>
              </div>
            ) : null}

            {showTuneSubsection ? (
              <div
                data-testid="tune-model-subsection"
                className="flex flex-col gap-2 border-t border-outline-variant/60 px-2 py-1.5"
              >
                <div className="flex flex-col gap-0.5">
                  <div className="flex min-w-0 items-center gap-0.5 self-start">
                    <button
                      type="button"
                      data-testid="tune-model-disclosure"
                      aria-expanded={tuneBodyOpen}
                      aria-controls="tune-model-panel"
                      onClick={() => setTuneExpanded((expanded) => !expanded)}
                      className="group -ml-1.5 inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-default px-1.5 py-1 text-left transition-colors duration-state-change hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Icon
                        icon={SlidersHorizontal}
                        size="xs"
                        className="shrink-0 text-on-surface-variant transition-colors duration-state-change group-hover:text-primary"
                      />
                      <h3 className="m-0 truncate font-label text-[12px] font-semibold leading-tight text-on-surface">
                        Tune your model
                      </h3>
                      <Icon
                        icon={ChevronRight}
                        size="xs"
                        className={cn(
                          "shrink-0 text-on-surface-variant transition-transform duration-state-change",
                          tuneBodyOpen && "rotate-90",
                        )}
                      />
                    </button>
                    <InfoTooltip label="About model tuning">
                      <span>
                        Adjust speech speed, pitch, expressiveness, sentence pauses, and background
                        playback for Read-Aloud.
                      </span>
                    </InfoTooltip>
                  </div>
                  <p className="m-0 font-ui text-[11px] text-on-surface-variant">
                    Adjust speed, pitch, expressiveness, sentence pauses, and background playback.
                  </p>
                </div>

                <div
                  id="tune-model-panel"
                  hidden={!tuneBodyOpen}
                  data-testid="tune-model-panel"
                  className="flex flex-col gap-2.5 pt-1"
                >
                  <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
                    {showSpeed ? (
                      <Slider
                        id="tts-speed"
                        label="Speed"
                        aria-label="Speed"
                        min={0.25}
                        max={4.0}
                        step={0.05}
                        value={settings.tts.speed}
                        displayValue={`${Math.round(settings.tts.speed * 100)}%`}
                        onChange={(e) =>
                          void onUpdateSettings({ tts: { speed: Number(e.target.value) } })
                        }
                      />
                    ) : null}

                    {showPitchRow ? (
                      <Slider
                        id="tts-pitch"
                        label="Pitch"
                        aria-label="Pitch"
                        min={0.5}
                        max={2.0}
                        step={0.05}
                        value={settings.tts.pitch}
                        displayValue={`${Math.round(settings.tts.pitch * 100)}%`}
                        onChange={(e) =>
                          void onUpdateSettings({ tts: { pitch: Number(e.target.value) } })
                        }
                      />
                    ) : null}

                    {showVolume ? (
                      <Slider
                        id="tts-volume"
                        label="Volume"
                        aria-label="Volume"
                        min={0.0}
                        max={1.5}
                        step={0.05}
                        value={settings.tts.volume}
                        displayValue={`${Math.round(settings.tts.volume * 100)}%`}
                        onChange={(e) =>
                          void onUpdateSettings({ tts: { volume: Number(e.target.value) } })
                        }
                      />
                    ) : null}

                    {showExpressivenessRow ? (
                      <Slider
                        id="tts-expressiveness"
                        label="Expressiveness"
                        aria-label="Expressiveness"
                        min={0.0}
                        max={1.0}
                        step={0.05}
                        value={settings.tts.expressiveness}
                        displayValue={`${Math.round(settings.tts.expressiveness * 100)}%`}
                        onChange={(e) =>
                          void onUpdateSettings({ tts: { expressiveness: Number(e.target.value) } })
                        }
                      />
                    ) : null}

                    {showPause ? (
                      <Slider
                        id="tts-sentence-pause"
                        label="Sentence Pause"
                        aria-label="Sentence Pause"
                        min={0}
                        max={5000}
                        step={100}
                        value={settings.tts.sentencePauseMs}
                        displayValue={`${(settings.tts.sentencePauseMs / 1000).toFixed(1)} s`}
                        onChange={(e) =>
                          void onUpdateSettings({
                            tts: { sentencePauseMs: Number(e.target.value) },
                          })
                        }
                      />
                    ) : null}
                  </div>

                  {Object.keys(remainingProperties).length > 0 ? (
                    <div className="border-t border-outline-variant/60 pt-2.5">
                      <SchemaConfigFields
                        idPrefix="tts-schema"
                        properties={remainingProperties}
                        values={providerConfig}
                        searchQuery={searchQuery}
                        sectionMatches={providerTitleMatches}
                        onChange={handleSchemaChange}
                      />
                    </div>
                  ) : null}

                  {showTestPlayback ? (
                    <div
                      data-testid="test-playback-card"
                      className="flex flex-col gap-2 border-t border-outline-variant/60 pt-2.5"
                    >
                      <label
                        htmlFor="tts-test-text"
                        className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface"
                      >
                        <Icon icon={Volume2} size="xs" className="text-on-surface-variant" />
                        <span>Test Playback</span>
                      </label>

                      <div className="rounded-default border border-outline-variant bg-transparent px-2.5 py-1 flex items-center gap-2">
                        <Input
                          id="tts-test-text"
                          value={testText}
                          onChange={(e) => setTestText(e.target.value)}
                          placeholder="Enter sample text to test playback…"
                          className="flex-1 min-w-0 border-0 bg-transparent px-0 py-1 text-on-surface-variant focus:text-on-surface focus-visible:outline-none"
                        />
                        <span className="w-px h-4 bg-outline-variant shrink-0" aria-hidden="true" />
                        <div className="flex items-center gap-0.5 shrink-0">
                          <Button
                            variant="utility"
                            size="sm"
                            aria-label="Play"
                            title="Play"
                            className="px-1.5 py-1 text-primary hover:text-primary"
                            disabled={!hasBridge || playbackBusy || !testText.trim()}
                            onClick={() => onSpeak(testText.trim())}
                          >
                            <Icon icon={Play} size="xs" />
                          </Button>
                          <Button
                            variant="utility"
                            size="sm"
                            aria-label="Stop"
                            title="Stop"
                            className="px-1.5 py-1"
                            disabled={!hasBridge || playbackBusy || !isPlayingOrPaused}
                            onClick={onStop}
                          >
                            <Icon icon={Square} size="xs" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {showSleepTimerSubsection ? (
              <div
                data-testid="sleep-timer-subsection"
                className="flex flex-col gap-2 border-t border-outline-variant/60 px-2 py-1.5"
              >
                <div className="flex flex-col gap-0.5">
                  <div className="flex min-w-0 items-center gap-0.5 self-start">
                    <button
                      type="button"
                      data-testid="sleep-timer-disclosure"
                      aria-expanded={sleepTimerBodyOpen}
                      aria-controls="sleep-timer-panel"
                      onClick={() => setSleepTimerExpanded((expanded) => !expanded)}
                      className="group -ml-1.5 inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-default px-1.5 py-1 text-left transition-colors duration-state-change hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Icon
                        icon={Clock}
                        size="xs"
                        className="shrink-0 text-on-surface-variant transition-colors duration-state-change group-hover:text-primary"
                      />
                      <h3 className="m-0 truncate font-label text-[12px] font-semibold leading-tight text-on-surface">
                        {SLEEP_TIMER_SUBSECTION_TITLE}
                      </h3>
                      <Icon
                        icon={ChevronRight}
                        size="xs"
                        className={cn(
                          "shrink-0 text-on-surface-variant transition-transform duration-state-change",
                          sleepTimerBodyOpen && "rotate-90",
                        )}
                      />
                    </button>
                    <InfoTooltip label="About Sleep timer">
                      <span>
                        Stop Read-Aloud automatically after a set time or at the end of the chapter.
                      </span>
                    </InfoTooltip>
                  </div>
                  <p className="m-0 font-ui text-[11px] text-on-surface-variant">
                    Stop Read-Aloud automatically after a set time or at the end of the chapter.
                  </p>
                </div>

                <div
                  id="sleep-timer-panel"
                  hidden={!sleepTimerBodyOpen}
                  data-testid="sleep-timer-panel"
                  className="flex flex-col gap-2.5 pt-1"
                >
                  {sleepTimer.mode !== "off" ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-ui text-[12px] text-on-surface-variant">
                        Active timer
                      </span>
                      <span
                        role="timer"
                        aria-live="off"
                        className="text-right font-mono text-[11px] tabular-nums text-primary"
                      >
                        {sleepTimer.mode === "end-of-chapter"
                          ? "Stops at the end of this chapter."
                          : `Stops in ${formatReadAloudSleepTimerRemaining(sleepTimer.remainingMs)}.`}
                      </span>
                    </div>
                  ) : null}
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
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </Card>
      {showPronunciationLexicon ? (
        <PronunciationLexiconCard {...pronunciationLexicon} searchActive={isSearching} />
      ) : null}
    </div>
  );
}
