import {
  AudioLines,
  Button,
  Card,
  Icon,
  LoaderCircle,
  Power,
  Text,
  Zap,
  cn,
} from "@tranquility/design-system";
import {
  type ActiveSlotStatus,
  type AppSettings,
  type JsonSchemaProperty,
  type ModelDescriptor,
  type ModelDownloadProgressEvent,
  type ModelLifecycleState,
  NARRATION_ENGINE_LABELS,
  type OverlayPhase,
  type PartialAppSettings,
  type ProviderDescriptor,
  formatNarrationEngineLabel,
  makeNarrationEngineKey,
  narrationEngineSupportsExpressiveness,
} from "@tranquility/shared";
import { useEffect, useState } from "react";
import {
  PronunciationLexiconCard,
  type PronunciationLexiconCardProps,
} from "./PronunciationLexiconCard.js";
import { ReadAloudProviderVoicePanel } from "./ReadAloudProviderVoicePanel.js";
import { ReadAloudStatusBadge } from "./ReadAloudStatusBadge.js";
import { ReadAloudTunePanel } from "./ReadAloudTunePanel.js";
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
  pronunciationLexicon: PronunciationLexiconCardProps;
}

const QWEN3_1_7B_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit";

const PROVIDER_SUBSECTION_TITLE = "Provider & Voice";
const TUNE_SUBSECTION_TITLE = "Tune your model";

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

/**
 * Flat Read-Aloud Settings section with collapsed Provider & Voice, Tune your model, and its own Pronunciation Lexicon card.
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
  pronunciationLexicon,
}: ReadAloudSectionProps) {
  const [testText, setTestText] = useState("Tranquility reads aloud with calm local precision.");
  const [providerExpanded, setProviderExpanded] = useState(false);
  const [tuneExpanded, setTuneExpanded] = useState(false);

  useEffect(() => {
    if (deepLinkToken === null) {
      return;
    }
    setProviderExpanded(true);
  }, [deepLinkToken]);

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
  const showPronunciationLexicon = shouldShowRow(
    searchQuery,
    sectionMatches,
    ...PRONUNCIATION_LEXICON_SEARCH_TERMS,
  );
  const providerBodyOpen = providerExpanded || (isSearching && showProviderSubsection);
  const tuneBodyOpen = tuneExpanded || (isSearching && showTuneSubsection);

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
              <ReadAloudStatusBadge slotState={slotState} />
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
              <ReadAloudProviderVoicePanel
                expanded={providerBodyOpen}
                panelId="provider-voice-panel"
                onToggle={() => setProviderExpanded((expanded) => !expanded)}
                showEngineSelect={showEngineSelect}
                showVoiceSelect={showVoiceSelect}
                showDownloadProgress={showDownloadProgress}
                showCacheRow={showCacheRow}
                showStyleRow={showStyleRow}
                engineOptions={engineOptions}
                selectedEngineKey={selectedEngineKey}
                selectedEngineFallbackLabel={
                  NARRATION_ENGINE_LABELS[selectedEngineKey] ??
                  (settings.tts.modelId || settings.tts.providerId)
                }
                onEngineChange={handleEngineChange}
                voiceId={settings.tts.voiceId}
                voices={voices}
                onVoiceChange={(voiceId) => void onUpdateSettings({ tts: { voiceId } })}
                downloadPercent={downloadPercent}
                downloadDisplayValue={
                  downloadProgress?.total_bytes
                    ? `${formatBytes(downloadProgress.downloaded_bytes)} / ${formatBytes(downloadProgress.total_bytes)}`
                    : undefined
                }
                hasBridge={hasBridge}
                onCancelDownload={onCancelDownload}
                cachedSizeBytes={cachedSizeBytes}
                canDeleteCache={canDeleteCache}
                cacheBusy={cacheBusy}
                onDeleteCache={onDeleteCache}
                providerConfig={providerConfig}
                onStyleChange={(value) => handleSchemaChange("instruct", value)}
              />
            ) : null}

            {showTuneSubsection ? (
              <ReadAloudTunePanel
                expanded={tuneBodyOpen}
                panelId="tune-model-panel"
                onToggle={() => setTuneExpanded((expanded) => !expanded)}
                showSpeed={showSpeed}
                showPitchRow={showPitchRow}
                showVolume={showVolume}
                showExpressivenessRow={showExpressivenessRow}
                showPause={showPause}
                showTestPlayback={showTestPlayback}
                tts={settings.tts}
                onUpdateSettings={onUpdateSettings}
                remainingProperties={remainingProperties}
                providerConfig={providerConfig}
                onSchemaChange={handleSchemaChange}
                searchQuery={searchQuery}
                providerTitleMatches={providerTitleMatches}
                testText={testText}
                onTestTextChange={setTestText}
                hasBridge={hasBridge}
                playbackBusy={playbackBusy}
                isPlayingOrPaused={isPlayingOrPaused}
                onSpeak={onSpeak}
                onStop={onStop}
              />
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
