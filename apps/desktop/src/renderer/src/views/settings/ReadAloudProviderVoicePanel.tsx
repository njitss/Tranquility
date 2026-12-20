import {
  AudioLines,
  Button,
  Cpu,
  Field,
  FieldLabel,
  Icon,
  Input,
  Network,
  ProgressBar,
  Select,
  Trash2,
} from "@tranquility/design-system";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { SettingsSubsectionHeader } from "./SettingsSubsectionHeader.js";

export interface ReadAloudProviderVoicePanelProps {
  expanded: boolean;
  panelId: string;
  onToggle: () => void;
  showEngineSelect: boolean;
  showVoiceSelect: boolean;
  showDownloadProgress: boolean;
  showCacheRow: boolean;
  showStyleRow: boolean;
  engineOptions: readonly { key: string; label: string }[];
  selectedEngineKey: string;
  selectedEngineFallbackLabel: string;
  onEngineChange: (value: string) => void;
  voiceId: string;
  voices: readonly { id: string; name: string }[];
  onVoiceChange: (voiceId: string) => void;
  downloadPercent: number;
  downloadDisplayValue: string | undefined;
  hasBridge: boolean;
  onCancelDownload: () => void;
  cachedSizeBytes: number | null;
  canDeleteCache: boolean;
  cacheBusy: boolean;
  onDeleteCache: () => void;
  providerConfig: Record<string, unknown>;
  onStyleChange: (value: string) => void;
}

export function ReadAloudProviderVoicePanel({
  expanded,
  panelId,
  onToggle,
  showEngineSelect,
  showVoiceSelect,
  showDownloadProgress,
  showCacheRow,
  showStyleRow,
  engineOptions,
  selectedEngineKey,
  selectedEngineFallbackLabel,
  onEngineChange,
  voiceId,
  voices,
  onVoiceChange,
  downloadPercent,
  downloadDisplayValue,
  hasBridge,
  onCancelDownload,
  cachedSizeBytes,
  canDeleteCache,
  cacheBusy,
  onDeleteCache,
  providerConfig,
  onStyleChange,
}: ReadAloudProviderVoicePanelProps) {
  return (
    <div data-testid="provider-voice-subsection" className="flex flex-col gap-2 px-2 py-1.5">
      <SettingsSubsectionHeader
        title="Provider & Voice"
        icon={Cpu}
        expanded={expanded}
        panelId={panelId}
        onToggle={onToggle}
        description="Select the speech model and narrator voice used for Read-Aloud."
        buttonTestId="provider-voice-disclosure"
        info={
          <InfoTooltip label="About Provider and Voice">
            <span>
              Choose the local text-to-speech engine and narrator voice used for Read-Aloud.
            </span>
          </InfoTooltip>
        }
      />

      <div
        id={panelId}
        hidden={!expanded}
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
                onChange={(e) => onEngineChange(e.target.value)}
              >
                {engineOptions.some((opt) => opt.key === selectedEngineKey) ? null : (
                  <option value={selectedEngineKey}>{selectedEngineFallbackLabel}</option>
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
                value={voiceId}
                onChange={(e) => onVoiceChange(e.target.value)}
              >
                {voices.length > 0 ? (
                  voices.map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voice.name}
                    </option>
                  ))
                ) : (
                  <option value={voiceId}>{voiceId}</option>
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
              displayValue={downloadDisplayValue}
              className="flex-1 min-w-0"
            />
            <Button variant="utility" size="sm" disabled={!hasBridge} onClick={onCancelDownload}>
              Cancel
            </Button>
          </div>
        ) : null}

        {showCacheRow ? (
          <div className="flex items-center justify-between gap-gutter-sm">
            <span className="font-mono text-mono-sm text-on-surface-variant">
              Cached {formatBytes(cachedSizeBytes ?? 0)}
            </span>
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
              value={typeof providerConfig.instruct === "string" ? providerConfig.instruct : ""}
              placeholder="Optional tone or pacing guidance."
              onChange={(e) => onStyleChange(e.target.value)}
            />
          </Field>
        ) : null}
      </div>
    </div>
  );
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
