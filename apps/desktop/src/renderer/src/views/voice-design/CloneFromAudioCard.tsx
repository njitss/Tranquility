import {
  Button,
  FileAudio,
  FileText,
  Icon,
  Input,
  Mic,
  Square,
  Textarea,
  Upload,
  cn,
} from "@tranquility/design-system";
import type { ChangeEvent, DragEvent, RefObject } from "react";
import { VoiceCollapsibleCard, formatDurationClock } from "./VoiceUiHelpers.js";
import type { ActiveVoiceTake } from "./types.js";

export interface CloneFromAudioCardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recording: boolean;
  recordElapsedSec: number;
  activeTake: ActiveVoiceTake | null;
  dragActive: boolean;
  onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onDragLeave: () => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  fileInputRef: RefObject<HTMLInputElement>;
  onUploadFile: (event: ChangeEvent<HTMLInputElement>) => void;
  onToggleRecording: () => void;
  cloneTranscript: string;
  onCloneTranscriptChange: (value: string) => void;
}

export function CloneFromAudioCard({
  open,
  onOpenChange,
  recording,
  recordElapsedSec,
  activeTake,
  dragActive,
  onDragOver,
  onDragLeave,
  onDrop,
  fileInputRef,
  onUploadFile,
  onToggleRecording,
  cloneTranscript,
  onCloneTranscriptChange,
}: CloneFromAudioCardProps) {
  return (
    <VoiceCollapsibleCard
      title="Clone from Audio"
      icon={Mic}
      open={open}
      onOpenChange={onOpenChange}
      testId="clone-from-audio-section"
    >
      <div className="flex flex-col gap-1">
        <span className="inline-flex items-center gap-1 font-label text-label-md leading-tight font-semibold text-on-surface">
          <Icon icon={FileAudio} size="xs" className="text-on-surface-variant" />
          <span>Reference Audio</span>
        </span>
        <div
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          className={cn(
            "rounded-control bg-transparent border border-dashed px-3 py-2 flex flex-wrap items-center justify-between gap-2 transition-colors duration-state-change",
            dragActive ? "border-primary bg-primary/5" : "border-outline-variant/80",
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            {recording ? (
              <>
                <span className="font-ui text-ui-sm leading-snug text-on-surface">
                  Recording sample…
                </span>
                <span className="font-mono text-mono-sm leading-none tabular-nums text-primary">
                  {formatDurationClock(recordElapsedSec)}
                </span>
              </>
            ) : activeTake?.source === "cloned" ? (
              <>
                <span className="font-ui text-ui-sm leading-snug text-on-surface truncate">
                  {activeTake.originLabel}
                </span>
                <span className="font-mono text-mono-sm leading-none tabular-nums text-on-surface-variant">
                  {formatDurationClock(activeTake.durationSec)}
                </span>
              </>
            ) : (
              <>
                <span className="font-ui text-ui-sm leading-snug text-on-surface-variant">
                  Drop audio or record a sample
                </span>
                <span className="font-mono text-mono-sm leading-none tabular-nums text-on-surface-variant">
                  Max 10MB
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Input
              ref={fileInputRef}
              type="file"
              accept=".wav,.mp3,.m4a,.flac,.ogg,.webm,audio/*"
              aria-label="Upload audio clip"
              className="hidden"
              onChange={onUploadFile}
            />
            <Button
              size="unstyled"
              variant="tertiary"
              type="button"
              disabled={recording}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-control bg-transparent border-0 hover:bg-surface-container font-label text-label-md leading-tight font-medium text-on-surface hover:text-primary transition-colors duration-state-change cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={Upload} size="xs" />
              <span>Upload</span>
            </Button>
            <Button
              size="unstyled"
              variant="utility"
              type="button"
              onClick={onToggleRecording}
              className={cn(
                "inline-flex items-center gap-1 px-2 py-1 rounded-control bg-transparent border-0 hover:bg-surface-container font-label text-label-md leading-tight font-medium transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
                recording ? "text-error" : "text-on-surface hover:text-primary",
              )}
            >
              <Icon icon={recording ? Square : Mic} size="xs" />
              <span>{recording ? `Stop (${recordElapsedSec} s)` : "Record"}</span>
            </Button>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label
          htmlFor="clone-voice-transcript"
          className="inline-flex items-center gap-1 font-label text-label-md leading-tight font-semibold text-on-surface"
        >
          <Icon icon={FileText} size="xs" className="text-on-surface-variant" />
          <span>Spoken Transcript</span>
        </label>
        <div className="w-full rounded-control bg-surface-container-low border border-outline-variant/80 focus-within:border-primary px-3 py-2 transition-colors duration-state-change">
          <Textarea
            id="clone-voice-transcript"
            rows={2}
            value={cloneTranscript}
            placeholder="Optional: exact words spoken in the reference recording..."
            onChange={(event) => onCloneTranscriptChange(event.target.value)}
            className="w-full border-0 bg-transparent p-0 font-ui text-ui-sm leading-snug text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none resize-none"
          />
        </div>
      </div>
    </VoiceCollapsibleCard>
  );
}
