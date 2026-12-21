import {
  AudioLines,
  Button,
  Headphones,
  Icon,
  IconButton,
  Input,
  Pause,
  Play,
  ProgressBar,
  Save,
  Tag,
} from "@tranquility/design-system";
import { VoiceCollapsibleCard, WaveformBars, formatDurationClock } from "./VoiceUiHelpers.js";
import type { ActiveVoiceTake } from "./types.js";

export interface PreviewSaveCardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeTake: ActiveVoiceTake | null;
  takePlaying: boolean;
  onToggleTakePlayback: () => void;
  designBusy: boolean;
  canPreview: boolean;
  onGeneratePreview: () => void;
  showDownloadBar: boolean;
  downloadPercent: number;
  downloadLoading: boolean;
  onCancelDownload: () => void;
  canCancelDownload: boolean;
  voiceName: string;
  onVoiceNameChange: (value: string) => void;
  canSaveVoice: boolean;
  saving: boolean;
  savedFlash: boolean;
  onSave: () => void;
  workspaceError: string | null;
}

export function PreviewSaveCard({
  open,
  onOpenChange,
  activeTake,
  takePlaying,
  onToggleTakePlayback,
  designBusy,
  canPreview,
  onGeneratePreview,
  showDownloadBar,
  downloadPercent,
  downloadLoading,
  onCancelDownload,
  canCancelDownload,
  voiceName,
  onVoiceNameChange,
  canSaveVoice,
  saving,
  savedFlash,
  onSave,
  workspaceError,
}: PreviewSaveCardProps) {
  return (
    <VoiceCollapsibleCard
      title="Preview & Save"
      icon={Headphones}
      open={open}
      onOpenChange={onOpenChange}
      testId="preview-save-section"
    >
      <div className="rounded-control bg-transparent border border-outline-variant/80 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <IconButton
            variant="ghost"
            size="md"
            type="button"
            disabled={!activeTake}
            onClick={onToggleTakePlayback}
            aria-label={takePlaying ? "Pause audition take" : "Play audition take"}
            className="bg-transparent border-0 text-on-surface-variant hover:text-primary inline-flex items-center justify-center shrink-0 transition-colors duration-state-change cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Icon icon={takePlaying ? Pause : Play} size="sm" />
          </IconButton>

          <WaveformBars count={12} playing={takePlaying} muted={!activeTake} />

          <span className="font-mono text-mono-sm leading-none tabular-nums text-on-surface-variant shrink-0">
            {formatDurationClock(activeTake?.durationSec ?? 0)}
          </span>
        </div>

        <Button
          size="unstyled"
          variant="tertiary"
          type="button"
          disabled={!canPreview || designBusy}
          onClick={onGeneratePreview}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-control bg-transparent border-0 hover:bg-surface-container font-label text-label-md leading-tight font-medium text-on-surface hover:text-primary transition-colors duration-state-change shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={AudioLines} size="xs" />
          <span>{designBusy ? "Synthesizing…" : "Generate Preview"}</span>
        </Button>
      </div>

      {showDownloadBar ? (
        <div className="rounded-control border border-outline-variant bg-surface-container/60 px-3 py-2 flex items-center gap-gutter-sm">
          <ProgressBar
            value={downloadPercent}
            max={100}
            aria-label="Voice Design model download progress"
            label={
              downloadLoading
                ? "Loading VoiceDesign…"
                : `Downloading VoiceDesign… ${downloadPercent}%`
            }
            className="flex-1 min-w-0"
          />
          <Button
            variant="utility"
            size="sm"
            disabled={!canCancelDownload}
            onClick={onCancelDownload}
            className="rounded-control"
          >
            Cancel
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        <label
          htmlFor="voice-name-input"
          className="inline-flex items-center gap-1 font-label text-label-md leading-tight font-semibold text-on-surface"
        >
          <Icon icon={Tag} size="xs" className="text-on-surface-variant" />
          <span>Voice Name</span>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex-1 min-w-0 rounded-control bg-surface-container-low border border-outline-variant/80 focus-within:border-primary px-3 py-2 transition-colors duration-state-change">
            <Input
              id="voice-name-input"
              type="text"
              value={voiceName}
              placeholder="What should the voice be called?"
              onChange={(event) => onVoiceNameChange(event.target.value)}
              className="w-full border-0 bg-transparent p-0 font-ui text-ui-sm leading-snug text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none"
            />
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={!canSaveVoice}
            onClick={onSave}
            className="rounded-control px-3 py-2 text-ui-sm leading-tight font-semibold shrink-0"
          >
            <Icon icon={Save} size="xs" />
            <span>{saving ? "Saving…" : savedFlash ? "Saved" : "Save"}</span>
          </Button>
        </div>
      </div>

      {workspaceError ? (
        <p role="alert" className="font-ui text-ui-sm leading-snug text-error m-0">
          {workspaceError}
        </p>
      ) : null}
    </VoiceCollapsibleCard>
  );
}
