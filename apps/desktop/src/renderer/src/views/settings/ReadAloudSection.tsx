import {
  AudioLines,
  Button,
  Card,
  CollapsibleSection,
  Cpu,
  Field,
  FieldLabel,
  Icon,
  Input,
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
} from "@tranquility/design-system";
import type {
  ActiveSlotStatus,
  AppSettings,
  JsonSchemaProperty,
  ModelDescriptor,
  ModelDownloadProgressEvent,
  ModelLifecycleState,
  OverlayPhase,
  PartialAppSettings,
  ProviderDescriptor,
  TTSControlAction,
} from "@tranquility/shared";
import { useState } from "react";
import {
  PronunciationLexiconCard,
  type PronunciationLexiconCardProps,
} from "./PronunciationLexiconCard.js";
import { SchemaConfigFields } from "./SchemaConfigFields.js";
import { shouldShowRow } from "./search.js";

export interface ReadAloudSectionProps {
  settings: AppSettings;
  providers: readonly ProviderDescriptor[];
  activeSlot: ActiveSlotStatus | null;
  downloadProgress: ModelDownloadProgressEvent | null;
  playbackPhase: OverlayPhase;
  hasBridge: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchQuery: string;
  sectionMatches: boolean;
  modelBusy: boolean;
  cacheBusy: boolean;
  playbackBusy: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  onLoadModel: () => void;
  onUnloadModel: () => void;
  onCancelDownload: () => void;
  onDeleteCache: () => void;
  onSpeak: (text: string) => void;
  onControlSpeech: (action: TTSControlAction) => void;
  pronunciationLexicon: PronunciationLexiconCardProps;
}

const ENGINE_KEY_SEP = "::";
const QWEN3_1_7B_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit";

const ENGINE_LABELS: Record<string, string> = {
  [`kokoro-tts${ENGINE_KEY_SEP}mlx-community/Kokoro-82M-bf16`]: "Kokoro 82M",
  [`qwen3-tts${ENGINE_KEY_SEP}mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit`]:
    "Qwen3-TTS 1.7B",
  [`qwen3-tts${ENGINE_KEY_SEP}mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit`]:
    "Qwen3-TTS 0.6B",
  [`qwen3-tts-base${ENGINE_KEY_SEP}mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit`]:
    "Custom Voices (1.7B)",
  [`qwen3-tts-base${ENGINE_KEY_SEP}mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit`]:
    "Custom Voices (0.6B)",
  [`apple-tts${ENGINE_KEY_SEP}apple-system-voices`]: "Apple Voices",
  [`mock-tts${ENGINE_KEY_SEP}mock-tts-qwen-warm`]: "Mock TTS (Qwen Warm)",
  [`mock-tts${ENGINE_KEY_SEP}mock-tts-light`]: "Mock TTS (Piper Light)",
};

function makeEngineKey(providerId: string, modelId: string): string {
  return `${providerId}${ENGINE_KEY_SEP}${modelId}`;
}

function formatEngineLabel(provider: ProviderDescriptor, model?: ModelDescriptor): string {
  if (model) {
    const mapped = ENGINE_LABELS[makeEngineKey(provider.id, model.id)];
    if (mapped) {
      return mapped;
    }
    return provider.models.length <= 1 ? provider.name : `${provider.name} · ${model.name}`;
  }
  return provider.name;
}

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
 * Collapsible Read-Aloud section with unified Speech Engine selector, capability-driven prosody grid, and Test Playback.
 */
export function ReadAloudSection({
  settings,
  providers,
  activeSlot,
  downloadProgress,
  playbackPhase,
  hasBridge,
  open,
  onOpenChange,
  searchQuery,
  sectionMatches,
  modelBusy,
  cacheBusy,
  playbackBusy,
  onUpdateSettings,
  onLoadModel,
  onUnloadModel,
  onCancelDownload,
  onDeleteCache,
  onSpeak,
  onControlSpeech,
  pronunciationLexicon,
}: ReadAloudSectionProps) {
  const [testText, setTestText] = useState("Tranquility reads aloud with calm local precision.");

  const engineOptions = providers.flatMap((provider) => {
    if (provider.models.length === 0) {
      return [
        {
          key: makeEngineKey(provider.id, ""),
          provider,
          model: undefined as ModelDescriptor | undefined,
          label: formatEngineLabel(provider),
        },
      ];
    }
    return provider.models.map((model) => ({
      key: makeEngineKey(provider.id, model.id),
      provider,
      model: model as ModelDescriptor | undefined,
      label: formatEngineLabel(provider, model),
    }));
  });

  const selectedEngineKey = makeEngineKey(settings.tts.providerId, settings.tts.modelId);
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
  const downloadPercent = Math.min(100, Math.max(0, Math.round(downloadProgress?.percent ?? 0)));
  const cachedSizeBytes = selectedModel?.size_bytes ?? null;
  const canDeleteCache =
    cachedSizeBytes !== null && (slotState === "unloaded" || slotState === "error");

  const showStyleInstruction =
    settings.tts.providerId === "qwen3-tts" && settings.tts.modelId === QWEN3_1_7B_MODEL_ID;

  const showNativePitch = Boolean(selectedProvider?.capabilities.native_pitch);
  const showExpressiveness = Boolean(selectedProvider?.capabilities.expressiveness);

  const remainingProperties: Record<string, JsonSchemaProperty> = Object.fromEntries(
    Object.entries({
      ...(selectedProvider?.settings_schema.properties ?? {}),
      ...(selectedModel?.settings_schema.properties ?? {}),
    }).filter(([key]) => key !== "expressiveness" && key !== "instruct"),
  );

  const providerConfig = settings.tts.providerConfig[settings.tts.providerId] ?? {};
  const isPlayingOrPaused = playbackPhase === "speaking" || playbackPhase === "paused";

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

  const showEngineCard = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Speech Engine & Voice",
    "Speech Engine",
    "Voice",
    "Load",
    "Unload",
    "Delete Cache",
    "Cancel",
    "Style Instruction",
  );
  const showSpeed = shouldShowRow(searchQuery, sectionMatches, "Prosody & Pacing", "Speed");
  const showPitchRow =
    showNativePitch && shouldShowRow(searchQuery, sectionMatches, "Prosody & Pacing", "Pitch");
  const showVolume = shouldShowRow(searchQuery, sectionMatches, "Prosody & Pacing", "Volume");
  const showExpressivenessRow =
    showExpressiveness &&
    shouldShowRow(searchQuery, sectionMatches, "Prosody & Pacing", "Expressiveness");
  const showPause = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Prosody & Pacing",
    "Sentence Pause",
  );
  const showProsodyCard =
    showSpeed ||
    showPitchRow ||
    showVolume ||
    showExpressivenessRow ||
    showPause ||
    Object.keys(remainingProperties).length > 0;

  const showTestPlayback = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Test Playback",
    "Play",
    "Stop",
  );
  const showPronunciationLexicon = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Pronunciation Lexicon",
    "Pronunciation",
    "Lexicon",
    "Pronounce",
    "Respelling",
    "Phonetic",
    "Word or phrase",
    "Preview",
  );

  return (
    <Card variant="shell" data-testid="read-aloud-section">
      <CollapsibleSection
        title="Read-Aloud"
        icon={AudioLines}
        open={open}
        onOpenChange={onOpenChange}
      >
        <div className="flex flex-col gap-gutter-sm pt-gutter-xs">
          {showEngineCard ? (
            <Card as="div" variant="nested" className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface">
                  <Icon icon={Cpu} size="xs" className="text-on-surface-variant" />
                  <span>Speech Engine &amp; Voice</span>
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    variant="utility"
                    size="sm"
                    className="text-primary hover:text-primary"
                    disabled={modelBusy || slotState === "loading" || slotState === "downloading"}
                    onClick={onLoadModel}
                  >
                    <Icon icon={Zap} size="xs" />
                    <span>Load</span>
                  </Button>
                  <Button
                    variant="utility"
                    size="sm"
                    disabled={modelBusy || slotState === "unloaded"}
                    onClick={onUnloadModel}
                  >
                    <Icon icon={Power} size="xs" />
                    <span>Unload</span>
                  </Button>
                </div>
              </div>

              {activeSlot?.error_message ? (
                <Text variant="ui-md" className="text-status-err">
                  {activeSlot.error_message}
                </Text>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {shouldShowRow(
                  searchQuery,
                  sectionMatches,
                  "Speech Engine & Voice",
                  "Speech Engine",
                ) ? (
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
                          {ENGINE_LABELS[selectedEngineKey] ??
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

                {shouldShowRow(searchQuery, sectionMatches, "Speech Engine & Voice", "Voice") ? (
                  <Field>
                    <FieldLabel htmlFor="tts-voice" className="inline-flex items-center gap-1">
                      <Icon icon={AudioLines} size="xs" />
                      <span>Voice</span>
                    </FieldLabel>
                    <Select
                      id="tts-voice"
                      className="py-1.5"
                      value={settings.tts.voiceId}
                      onChange={(e) => void onUpdateSettings({ tts: { voiceId: e.target.value } })}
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

              {isDownloading ? (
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

              {cachedSizeBytes !== null &&
              shouldShowRow(searchQuery, sectionMatches, "Delete Cache", "Cached") ? (
                <div className="flex items-center justify-between gap-gutter-sm">
                  <Text variant="mono-sm" tone="muted">
                    Cached {formatBytes(cachedSizeBytes)}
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

              {showStyleInstruction &&
              shouldShowRow(
                searchQuery,
                sectionMatches,
                "Speech Engine & Voice",
                "Style Instruction",
                "instruct",
              ) ? (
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
            </Card>
          ) : null}

          {showProsodyCard ? (
            <Card as="div" variant="nested" className="flex flex-col gap-2.5">
              <span className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface">
                <Icon icon={SlidersHorizontal} size="xs" className="text-on-surface-variant" />
                <span>Prosody &amp; Pacing</span>
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3">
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
                    sectionMatches={sectionMatches}
                    onChange={handleSchemaChange}
                  />
                </div>
              ) : null}
            </Card>
          ) : null}

          {showTestPlayback ? (
            <Card
              as="div"
              variant="nested"
              data-testid="test-playback-card"
              className="flex flex-col gap-2"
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
                    onClick={() => onControlSpeech("cancel")}
                  >
                    <Icon icon={Square} size="xs" />
                  </Button>
                </div>
              </div>
            </Card>
          ) : null}

          {showPronunciationLexicon ? <PronunciationLexiconCard {...pronunciationLexicon} /> : null}
        </div>
      </CollapsibleSection>
    </Card>
  );
}
