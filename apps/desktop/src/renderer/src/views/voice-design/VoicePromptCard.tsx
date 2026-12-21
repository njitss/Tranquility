import {
  AudioLines,
  BookOpen,
  Button,
  Film,
  Globe,
  Icon,
  Input,
  Mic,
  PenLine,
  Select,
  Textarea,
  Type,
} from "@tranquility/design-system";
import { LanguageFlag, VOICE_LANGUAGE_OPTIONS, VoiceCollapsibleCard } from "./VoiceUiHelpers.js";

export const VOICE_PROMPT_PRESETS = [
  {
    label: "Warm Literary Baritone",
    icon: BookOpen,
    prompt:
      "Calm, articulate British narrator, warm low-mid resonance, measured literary pacing, clear diction without theatricality.",
  },
  {
    label: "Calm Documentary Narrator",
    icon: Film,
    prompt:
      "Steady, unhurried documentary narrator with grounded neutral warmth, crisp consonants, and natural breath pauses.",
  },
  {
    label: "Crisp Studio Essayist",
    icon: PenLine,
    prompt:
      "Clean, intimate studio essayist voice, light mid-range clarity, poised editorial cadence for long-form nonfiction.",
  },
] as const;

export interface VoicePromptCardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  designDescription: string;
  onDesignDescriptionChange: (value: string) => void;
  onApplyPreset: (preset: (typeof VOICE_PROMPT_PRESETS)[number]) => void;
  previewSentence: string;
  onPreviewSentenceChange: (value: string) => void;
  voiceLanguage: string;
  onVoiceLanguageChange: (value: string) => void;
}

export function VoicePromptCard({
  open,
  onOpenChange,
  designDescription,
  onDesignDescriptionChange,
  onApplyPreset,
  previewSentence,
  onPreviewSentenceChange,
  voiceLanguage,
  onVoiceLanguageChange,
}: VoicePromptCardProps) {
  return (
    <VoiceCollapsibleCard
      title="Voice Design"
      icon={AudioLines}
      open={open}
      onOpenChange={onOpenChange}
      testId="design-from-prompt-section"
    >
      <div className="flex flex-col gap-1">
        <label
          htmlFor="design-voice-description"
          className="inline-flex items-center gap-1 font-label text-label-md leading-tight font-semibold text-on-surface"
        >
          <Icon icon={Mic} size="xs" className="text-on-surface-variant" />
          <span>Voice Description</span>
        </label>
        <div className="w-full rounded-control bg-surface-container-low border border-outline-variant/80 focus-within:border-primary px-3 py-2 flex flex-col gap-2 transition-colors duration-state-change">
          <Textarea
            id="design-voice-description"
            rows={2}
            value={designDescription}
            placeholder="What should the voice sound like?"
            onChange={(event) => onDesignDescriptionChange(event.target.value)}
            className="w-full border-0 bg-transparent p-0 font-ui text-ui-sm leading-snug text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none resize-none"
          />

          {designDescription.trim().length === 0 ? (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              {VOICE_PROMPT_PRESETS.map((preset) => (
                <Button
                  size="unstyled"
                  variant="utility"
                  key={preset.label}
                  type="button"
                  onClick={() => onApplyPreset(preset)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-transparent border border-dotted border-outline-variant font-label text-label-md leading-tight font-medium text-on-surface-variant hover:text-on-surface hover:border-outline transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <Icon icon={preset.icon} size="xs" />
                  <span>{preset.label}</span>
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-gutter-sm items-start">
        <div className="sm:col-span-8 flex flex-col gap-1">
          <label
            htmlFor="design-preview-sentence"
            className="inline-flex items-center gap-1 font-label text-label-md leading-tight font-semibold text-on-surface"
          >
            <Icon icon={Type} size="xs" className="text-on-surface-variant" />
            <span>Preview Sentence</span>
          </label>
          <Input
            id="design-preview-sentence"
            type="text"
            value={previewSentence}
            onChange={(event) => onPreviewSentenceChange(event.target.value)}
            className="w-full rounded-control bg-surface-container-low border border-outline-variant/80 focus:border-primary px-2.5 py-1.5 font-ui text-ui-sm leading-snug text-on-surface focus:outline-none transition-colors duration-state-change"
          />
        </div>

        <div className="sm:col-span-4 flex flex-col gap-1">
          <label
            htmlFor="design-voice-language"
            className="inline-flex items-center gap-1 font-label text-label-md leading-tight font-semibold text-on-surface"
          >
            <Icon icon={Globe} size="xs" className="text-on-surface-variant" />
            <span>Language</span>
          </label>
          <div className="relative flex items-center rounded-control bg-surface-container-low border border-outline-variant/80 focus-within:border-primary transition-colors duration-state-change">
            <span className="pl-2 flex items-center shrink-0 pointer-events-none">
              <LanguageFlag language={voiceLanguage} className="w-3.5 h-3.5" />
            </span>
            <Select
              id="design-voice-language"
              value={voiceLanguage}
              onChange={(event) => onVoiceLanguageChange(event.target.value)}
              className="w-full border-0 bg-transparent pl-1.5 pr-2 py-1.5 font-ui text-ui-sm leading-snug text-on-surface focus:outline-none cursor-pointer"
            >
              {VOICE_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>
    </VoiceCollapsibleCard>
  );
}
