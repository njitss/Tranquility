import {
  Badge,
  Button,
  Card,
  CollapsibleSection,
  Field,
  FieldLabel,
  Icon,
  Input,
  Pause,
  Play,
  Select,
  Slider,
  Square,
  Stepper,
  Text,
} from "@tranquility/design-system";
import type {
  ActiveSlotStatus,
  AppSettings,
  JsonSchemaProperty,
  ModelDownloadProgressEvent,
  ModelLifecycleState,
  OverlayPhase,
  PartialAppSettings,
  ProviderDescriptor,
  TTSControlAction,
} from "@tranquility/shared";
import { useState } from "react";
import { SchemaConfigFields } from "./SchemaConfigFields.js";
import { shouldShowRow } from "./search.js";
import { modelStateTone } from "./status.js";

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

const PHASE_LABELS: Record<OverlayPhase, string> = {
  idle: "Idle",
  recording: "Recording",
  transcribing: "Transcribing",
  speaking: "Speaking",
  paused: "Paused",
  error: "Error",
};

function phaseTone(phase: OverlayPhase): "neutral" | "ok" | "warn" | "err" {
  if (phase === "speaking") {
    return "ok";
  }
  if (phase === "paused" || phase === "recording" || phase === "transcribing") {
    return "warn";
  }
  if (phase === "error") {
    return "err";
  }
  return "neutral";
}

/**
 * Collapsible Read-Aloud (TTS) configuration, dynamic provider schema, and playback queue test panel.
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
}: ReadAloudSectionProps) {
  const [testText, setTestText] = useState("Tranquility reads aloud with calm local precision.");

  const selectedProvider = providers.find((p) => p.id === settings.tts.providerId);
  const models = selectedProvider?.models ?? [];
  const selectedModel = models.find((m) => m.id === settings.tts.modelId);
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

  const mergedProperties: Record<string, JsonSchemaProperty> = {
    ...(selectedProvider?.settings_schema.properties ?? {}),
    ...(selectedModel?.settings_schema.properties ?? {}),
  };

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

  return (
    <Card>
      <CollapsibleSection
        title="Read-Aloud (Text-to-Speech)"
        open={open}
        onOpenChange={onOpenChange}
        trailing={
          <Badge variant="status" tone={modelStateTone(slotState)}>
            {slotState}
          </Badge>
        }
      >
        <div className="flex flex-col gap-gutter-md pt-gutter-xs">
          {shouldShowRow(searchQuery, sectionMatches, "Load TTS Model", "Unload") && (
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <Text variant="ui-md" tone="muted">
                {selectedProvider?.description ??
                  "Select a Speech Engine, Model, Voice, and prosody defaults."}
              </Text>
              <div className="flex items-center gap-gutter-sm">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={modelBusy || slotState === "loading" || slotState === "downloading"}
                  onClick={onLoadModel}
                >
                  Load TTS Model
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={modelBusy || slotState === "unloaded"}
                  onClick={onUnloadModel}
                >
                  Unload
                </Button>
              </div>
            </div>
          )}

          {activeSlot?.error_message ? (
            <Text variant="ui-md" className="text-status-err">
              {activeSlot.error_message}
            </Text>
          ) : null}

          {isDownloading ? (
            <div className="rounded-default border border-outline-variant bg-surface-container p-gutter-sm flex flex-col gap-gutter-xs">
              <div className="flex items-center justify-between gap-gutter-sm">
                <Text variant="ui-md">
                  Downloading Model… {downloadPercent}%
                  {downloadProgress?.total_bytes
                    ? ` (${formatBytes(downloadProgress.downloaded_bytes)} / ${formatBytes(downloadProgress.total_bytes)})`
                    : ""}
                </Text>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasBridge}
                  onClick={onCancelDownload}
                >
                  Cancel Download
                </Button>
              </div>
              <progress
                aria-label="Model download progress"
                max={100}
                value={downloadPercent}
                className="h-2 w-full overflow-hidden rounded-full accent-primary"
              />
            </div>
          ) : null}

          {cachedSizeBytes !== null &&
            shouldShowRow(searchQuery, sectionMatches, "Delete Cache", "Cached") && (
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <Text variant="ui-md" tone="muted">
                  Cached Model size: {formatBytes(cachedSizeBytes)}
                </Text>
                {canDeleteCache ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!hasBridge || cacheBusy}
                    onClick={onDeleteCache}
                  >
                    Delete Cache
                  </Button>
                ) : null}
              </div>
            )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
            {shouldShowRow(searchQuery, sectionMatches, "Speech Engine", "Provider") && (
              <Field>
                <FieldLabel htmlFor="tts-provider">Speech Engine</FieldLabel>
                <Select
                  id="tts-provider"
                  value={settings.tts.providerId}
                  onChange={(e) => {
                    const nextProviderId = e.target.value;
                    const nextProvider = providers.find((p) => p.id === nextProviderId);
                    const nextModel = nextProvider?.models[0];
                    const nextVoices = nextModel?.voices.length
                      ? nextModel.voices
                      : (nextProvider?.voices ?? []);
                    const nextVoiceId = nextVoices.some((v) => v.id === settings.tts.voiceId)
                      ? settings.tts.voiceId
                      : (nextVoices[0]?.id ?? settings.tts.voiceId);
                    void onUpdateSettings({
                      tts: {
                        providerId: nextProviderId,
                        ...(nextModel ? { modelId: nextModel.id } : {}),
                        voiceId: nextVoiceId,
                      },
                    });
                  }}
                >
                  {providers.length > 0 ? (
                    providers.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {provider.name}
                      </option>
                    ))
                  ) : (
                    <option value={settings.tts.providerId}>{settings.tts.providerId}</option>
                  )}
                </Select>
              </Field>
            )}

            {shouldShowRow(searchQuery, sectionMatches, "Model") && (
              <Field>
                <FieldLabel htmlFor="tts-model">Model</FieldLabel>
                <Select
                  id="tts-model"
                  value={settings.tts.modelId}
                  onChange={(e) => {
                    const nextModelId = e.target.value;
                    const nextModel = models.find((m) => m.id === nextModelId);
                    const nextVoices = nextModel?.voices.length
                      ? nextModel.voices
                      : (selectedProvider?.voices ?? []);
                    const nextVoiceId = nextVoices.some((v) => v.id === settings.tts.voiceId)
                      ? settings.tts.voiceId
                      : (nextVoices[0]?.id ?? settings.tts.voiceId);
                    void onUpdateSettings({
                      tts: {
                        modelId: nextModelId,
                        voiceId: nextVoiceId,
                      },
                    });
                  }}
                >
                  {models.length > 0 ? (
                    models.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.name}
                      </option>
                    ))
                  ) : (
                    <option value={settings.tts.modelId}>{settings.tts.modelId}</option>
                  )}
                </Select>
              </Field>
            )}

            {shouldShowRow(searchQuery, sectionMatches, "Voice") && (
              <Field>
                <FieldLabel htmlFor="tts-voice">Voice</FieldLabel>
                <Select
                  id="tts-voice"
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
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
            {shouldShowRow(searchQuery, sectionMatches, "Speed") && (
              <Slider
                id="tts-speed"
                label="Speed"
                aria-label="Speed"
                min={0.25}
                max={4.0}
                step={0.05}
                value={settings.tts.speed}
                displayValue={`${settings.tts.speed.toFixed(2)}x`}
                onChange={(e) => void onUpdateSettings({ tts: { speed: Number(e.target.value) } })}
              />
            )}

            {shouldShowRow(searchQuery, sectionMatches, "Pitch") && (
              <Slider
                id="tts-pitch"
                label="Pitch"
                aria-label="Pitch"
                min={0.5}
                max={2.0}
                step={0.05}
                value={settings.tts.pitch}
                displayValue={`${settings.tts.pitch.toFixed(2)}x`}
                onChange={(e) => void onUpdateSettings({ tts: { pitch: Number(e.target.value) } })}
              />
            )}

            {shouldShowRow(searchQuery, sectionMatches, "Volume") && (
              <Slider
                id="tts-volume"
                label="Volume"
                aria-label="Volume"
                min={0.0}
                max={1.5}
                step={0.05}
                value={settings.tts.volume}
                displayValue={`${Math.round(settings.tts.volume * 100)}%`}
                onChange={(e) => void onUpdateSettings({ tts: { volume: Number(e.target.value) } })}
              />
            )}
          </div>

          {shouldShowRow(searchQuery, sectionMatches, "Sentence Pause") && (
            <Stepper
              label="Sentence Pause"
              value={settings.tts.sentencePauseMs}
              min={0}
              max={5000}
              step={50}
              formatValue={(value) => `${value} ms`}
              onChange={(sentencePauseMs) => void onUpdateSettings({ tts: { sentencePauseMs } })}
            />
          )}

          <SchemaConfigFields
            idPrefix="tts-schema"
            properties={mergedProperties}
            values={providerConfig}
            searchQuery={searchQuery}
            sectionMatches={sectionMatches}
            onChange={handleSchemaChange}
          />

          {shouldShowRow(
            searchQuery,
            sectionMatches,
            "Test Streaming Playback Queue",
            "Speak",
            "Pause",
            "Resume",
            "Skip",
            "Cancel",
          ) && (
            <section
              aria-label="Test Streaming Playback Queue"
              className="rounded-default border border-outline-variant bg-surface-container p-gutter-md flex flex-col gap-gutter-sm"
            >
              <div className="flex items-center justify-between gap-gutter-sm">
                <Text as="h3" variant="label-lg">
                  Test Streaming Playback Queue
                </Text>
                <Badge variant="status" tone={phaseTone(playbackPhase)}>
                  {PHASE_LABELS[playbackPhase]}
                </Badge>
              </div>

              <Field>
                <FieldLabel htmlFor="tts-test-text">Test speech text</FieldLabel>
                <Input
                  id="tts-test-text"
                  value={testText}
                  onChange={(e) => setTestText(e.target.value)}
                  placeholder="Enter sample text to test streaming playback…"
                />
              </Field>

              <div className="flex flex-wrap items-center gap-gutter-sm">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!hasBridge || playbackBusy || !testText.trim()}
                  onClick={() => onSpeak(testText.trim())}
                >
                  <Icon icon={Play} size="xs" />
                  <span>Speak</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasBridge || playbackBusy || !isPlayingOrPaused}
                  onClick={() => onControlSpeech(playbackPhase === "paused" ? "resume" : "pause")}
                >
                  <Icon icon={playbackPhase === "paused" ? Play : Pause} size="xs" />
                  <span>{playbackPhase === "paused" ? "Resume" : "Pause"}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasBridge || playbackBusy || !isPlayingOrPaused}
                  onClick={() => onControlSpeech("skip_next")}
                >
                  <span>Skip</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasBridge || playbackBusy || !isPlayingOrPaused}
                  onClick={() => onControlSpeech("cancel")}
                >
                  <Icon icon={Square} size="xs" />
                  <span>Cancel</span>
                </Button>
              </div>
            </section>
          )}
        </div>
      </CollapsibleSection>
    </Card>
  );
}
