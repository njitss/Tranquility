import {
  Badge,
  Button,
  ChevronDown,
  ChevronRight,
  Icon,
  Text,
  VoiceOrb,
} from "@tranquility/design-system";
import type { CustomVoice } from "@tranquility/shared";
import { LanguageFlag, getLanguageLabel } from "./VoiceUiHelpers.js";
import {
  type CustomVoiceModelAvailability,
  formatCustomVoiceProvenance,
  isCustomVoiceModelInstalled,
} from "./provenance.js";

export interface VoiceTransferFeedback {
  readonly tone: "status" | "error";
  readonly messages: readonly string[];
}

export interface SavedVoicesSectionProps {
  voices: readonly CustomVoice[];
  modelAvailability: CustomVoiceModelAvailability | null;
  open: boolean;
  onToggle: () => void;
  isVoiceActive: (voice: CustomVoice) => boolean;
  onSelectVoice: (voice: CustomVoice) => void;
  onExportVoice: (voice: CustomVoice) => void;
  onImportVoice: () => void;
  importing: boolean;
  feedback: VoiceTransferFeedback | null;
}

export function SavedVoicesSection({
  voices,
  modelAvailability,
  open,
  onToggle,
  isVoiceActive,
  onSelectVoice,
  onExportVoice,
  onImportVoice,
  importing,
  feedback,
}: SavedVoicesSectionProps) {
  return (
    <section
      aria-label="Saved Voices"
      data-testid="saved-voices-section"
      className="flex flex-col gap-1.5"
    >
      <div className="flex items-center justify-between gap-gutter-sm">
        <Button
          size="unstyled"
          variant="utility"
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls="saved-voices-grid"
          className="flex-1 px-1 py-0.5 flex items-center justify-between gap-gutter-sm text-left cursor-pointer group focus-visible:outline-2 focus-visible:outline-primary rounded-sm"
        >
          <span className="font-label text-label-md leading-none tracking-wider font-semibold uppercase text-on-surface-variant group-hover:text-on-surface transition-colors duration-state-change">
            SAVED VOICES
          </span>
          <Icon
            icon={open ? ChevronDown : ChevronRight}
            size="sm"
            className="text-on-surface-variant group-hover:text-on-surface transition-colors duration-state-change"
          />
        </Button>
        <Button
          size="unstyled"
          variant="utility"
          type="button"
          onClick={onImportVoice}
          disabled={importing}
          aria-label="Import Voice"
          className="shrink-0 rounded-control px-2 py-1 font-label text-label-md leading-tight"
        >
          Import Voice
        </Button>
      </div>

      <div id="saved-voices-grid" hidden={!open}>
        {feedback && feedback.messages.length > 0 ? (
          <div
            role={feedback.tone === "error" ? "alert" : "status"}
            className="mb-1.5 flex flex-col gap-1"
          >
            {feedback.messages.map((message, index) => (
              <Text
                key={`${index}-${message}`}
                variant="ui-sm"
                tone={feedback.tone === "error" ? "error" : "muted"}
              >
                {message}
              </Text>
            ))}
          </div>
        ) : null}
        {voices.length === 0 ? (
          <div className="rounded-control border border-dashed border-outline-variant/80 px-3 py-2.5 font-ui text-ui-sm text-on-surface-variant">
            No saved Custom Voices yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {voices.map((voice) => {
              const active = isVoiceActive(voice);
              return (
                <SavedVoiceCard
                  key={voice.id}
                  voice={voice}
                  modelAvailability={modelAvailability}
                  active={active}
                  onSelect={() => onSelectVoice(voice)}
                  onExport={() => onExportVoice(voice)}
                />
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export interface SavedVoiceCardProps {
  voice: CustomVoice;
  modelAvailability: CustomVoiceModelAvailability | null;
  active: boolean;
  onSelect: () => void;
  onExport: () => void;
}

export function SavedVoiceCard({
  voice,
  modelAvailability,
  active,
  onSelect,
  onExport,
}: SavedVoiceCardProps) {
  const modelMissing = isCustomVoiceModelInstalled(voice.createdWith, modelAvailability) === false;
  return (
    <div
      role="group"
      aria-label={`${voice.name} Custom Voice`}
      className="tq-voice-card w-full p-2 flex items-center gap-2 group"
    >
      <Button
        size="unstyled"
        variant="utility"
        type="button"
        onClick={onSelect}
        className="flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary rounded-control"
      >
        <div className="w-9 h-9 rounded-control bg-transparent border border-outline-variant/50 flex items-center justify-center shrink-0">
          <VoiceOrb
            palette={voice.orbPalette}
            seed={voice.orbSeed}
            resolution={96}
            animate
            className="w-8 h-8 block group-hover:scale-105 transition-transform duration-state-change"
            aria-hidden="true"
          />
        </div>
        <div className="flex flex-col gap-0 min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <span className="font-title text-label-lg leading-snug font-semibold text-on-surface truncate">
              {voice.name}
            </span>
            {active ? (
              <span
                aria-label="Active in Read-Aloud"
                className="w-1.5 h-1.5 rounded-full bg-primary shrink-0"
              />
            ) : null}
          </div>
          <div className="flex items-center gap-1 text-on-surface-variant">
            <LanguageFlag language={voice.language} className="w-3 h-3" />
            <span className="font-ui text-ui-sm leading-tight truncate">
              {getLanguageLabel(voice.language)}
            </span>
          </div>
          <span className="font-ui text-ui-sm leading-tight text-on-surface-variant truncate">
            {formatCustomVoiceProvenance(voice.createdWith)}
          </span>
          {modelMissing ? (
            <Badge variant="status" tone="warn" className="mt-1 self-start">
              Model not installed
            </Badge>
          ) : null}
        </div>
      </Button>
      <Button
        size="unstyled"
        variant="utility"
        type="button"
        onClick={onExport}
        aria-label={`Export “${voice.name}”`}
        className="shrink-0 rounded-control px-2 py-1 font-label text-label-md leading-tight"
      >
        Export
      </Button>
    </div>
  );
}
