import { Slider, SlidersHorizontal } from "@tranquility/design-system";
import type { JsonSchemaProperty, PartialAppSettings, TTSSettings } from "@tranquility/shared";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { SchemaConfigFields } from "./SchemaConfigFields.js";
import { SettingsSubsectionHeader } from "./SettingsSubsectionHeader.js";
import { TestPlaybackCard } from "./TestPlaybackCard.js";

export interface ReadAloudTunePanelProps {
  expanded: boolean;
  panelId: string;
  onToggle: () => void;
  showSpeed: boolean;
  showPitchRow: boolean;
  showVolume: boolean;
  showExpressivenessRow: boolean;
  showPause: boolean;
  showTestPlayback: boolean;
  tts: TTSSettings;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  remainingProperties: Record<string, JsonSchemaProperty>;
  providerConfig: Record<string, unknown>;
  onSchemaChange: (key: string, value: unknown) => void;
  searchQuery: string;
  providerTitleMatches: boolean;
  testText: string;
  onTestTextChange: (value: string) => void;
  hasBridge: boolean;
  playbackBusy: boolean;
  isPlayingOrPaused: boolean;
  onSpeak: (text: string) => void;
  onStop: () => void;
}

export function ReadAloudTunePanel({
  expanded,
  panelId,
  onToggle,
  showSpeed,
  showPitchRow,
  showVolume,
  showExpressivenessRow,
  showPause,
  showTestPlayback,
  tts,
  onUpdateSettings,
  remainingProperties,
  providerConfig,
  onSchemaChange,
  searchQuery,
  providerTitleMatches,
  testText,
  onTestTextChange,
  hasBridge,
  playbackBusy,
  isPlayingOrPaused,
  onSpeak,
  onStop,
}: ReadAloudTunePanelProps) {
  return (
    <div
      data-testid="tune-model-subsection"
      className="flex flex-col gap-2 border-t border-outline-variant/60 px-2 py-1.5"
    >
      <SettingsSubsectionHeader
        title="Tune your model"
        icon={SlidersHorizontal}
        expanded={expanded}
        panelId={panelId}
        onToggle={onToggle}
        description="Adjust speed, pitch, expressiveness, sentence pauses, and background playback."
        buttonTestId="tune-model-disclosure"
        info={
          <InfoTooltip label="About model tuning">
            <span>
              Adjust speech speed, pitch, expressiveness, sentence pauses, and background playback
              for Read-Aloud.
            </span>
          </InfoTooltip>
        }
      />

      <div
        id={panelId}
        hidden={!expanded}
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
              value={tts.speed}
              displayValue={`${Math.round(tts.speed * 100)}%`}
              onChange={(e) => void onUpdateSettings({ tts: { speed: Number(e.target.value) } })}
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
              value={tts.pitch}
              displayValue={`${Math.round(tts.pitch * 100)}%`}
              onChange={(e) => void onUpdateSettings({ tts: { pitch: Number(e.target.value) } })}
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
              value={tts.volume}
              displayValue={`${Math.round(tts.volume * 100)}%`}
              onChange={(e) => void onUpdateSettings({ tts: { volume: Number(e.target.value) } })}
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
              value={tts.expressiveness}
              displayValue={`${Math.round(tts.expressiveness * 100)}%`}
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
              value={tts.sentencePauseMs}
              displayValue={`${(tts.sentencePauseMs / 1000).toFixed(1)} s`}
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
              onChange={onSchemaChange}
            />
          </div>
        ) : null}

        {showTestPlayback ? (
          <TestPlaybackCard
            testText={testText}
            hasBridge={hasBridge}
            playbackBusy={playbackBusy}
            isPlayingOrPaused={isPlayingOrPaused}
            onTestTextChange={onTestTextChange}
            onSpeak={onSpeak}
            onStop={onStop}
          />
        ) : null}
      </div>
    </div>
  );
}
