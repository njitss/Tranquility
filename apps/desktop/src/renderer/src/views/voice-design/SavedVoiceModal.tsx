import {
  Badge,
  Button,
  Check,
  Field,
  FieldLabel,
  Headphones,
  Icon,
  IconButton,
  Info,
  Input,
  Modal,
  Pause,
  PenLine,
  Play,
  Save,
  Select,
  Share2,
  Text,
  Textarea,
  Tooltip,
  Trash2,
  VoiceOrb,
  X,
  cn,
} from "@tranquility/design-system";
import {
  type CustomVoice,
  ORB_PALETTES,
  type OrbPalette,
  type UpdateCustomVoiceRequest,
} from "@tranquility/shared";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { playWavBytes } from "../../lib/wav-encoder.js";
import {
  type VoiceTransferFeedback,
  VoiceTransferFeedbackNotice,
} from "./VoiceTransferFeedbackNotice.js";
import {
  VOICE_LANGUAGE_OPTIONS,
  WaveformBars,
  formatDurationClock,
  getLanguageLabel,
} from "./VoiceUiHelpers.js";
import {
  type CustomVoiceModelAvailability,
  formatCustomVoiceProvenance,
  isCustomVoiceModelInstalled,
} from "./provenance.js";

export interface SavedVoiceModalProps {
  voice: CustomVoice | null;
  modelAvailability: CustomVoiceModelAvailability | null;
  feedback: VoiceTransferFeedback | null;
  open: boolean;
  isActive: boolean;
  onClose: () => void;
  onActivate: (voice: CustomVoice) => Promise<void> | void;
  onExport: (voice: CustomVoice) => void;
  onUpdate: (patch: UpdateCustomVoiceRequest) => Promise<void>;
  onDelete: (voiceId: string) => Promise<void>;
  onLoadAudio: (voiceId: string) => Promise<Uint8Array>;
}

/**
 * Compact detail and edit dialog for a saved Custom Voice matching Stitch Voice Design — B.
 */
export function SavedVoiceModal({
  voice,
  modelAvailability,
  feedback,
  open,
  isActive,
  onClose,
  onActivate,
  onExport,
  onUpdate,
  onDelete,
  onLoadAudio,
}: SavedVoiceModalProps) {
  const titleId = useId();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("en");
  const [description, setDescription] = useState("");
  const [refText, setRefText] = useState("");
  const [orbPalette, setOrbPalette] = useState<OrbPalette>("sage");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const stopAudioRef = useRef<(() => void) | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const mountedRef = useRef(true);
  const playSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      playSeqRef.current += 1;
      stopAudioRef.current?.();
      stopAudioRef.current = null;
    };
  }, []);

  const resetDraftFields = useCallback((sourceVoice: CustomVoice) => {
    setName(sourceVoice.name);
    setLanguage(sourceVoice.language);
    setDescription(sourceVoice.description ?? "");
    setRefText(sourceVoice.refText ?? "");
    setOrbPalette(sourceVoice.orbPalette);
  }, []);

  useEffect(() => {
    playSeqRef.current += 1;
    stopAudioRef.current?.();
    stopAudioRef.current = null;
    setPlaying(false);
    setConfirmDelete(false);
    setEditing(false);
    setErrorMessage(null);
    if (!voice || !open) {
      return;
    }
    resetDraftFields(voice);
  }, [voice, open, resetDraftFields]);

  if (!voice) {
    return null;
  }

  const handleTogglePlay = async () => {
    if (playing) {
      playSeqRef.current += 1;
      stopAudioRef.current?.();
      stopAudioRef.current = null;
      setPlaying(false);
      return;
    }
    const seq = ++playSeqRef.current;
    setErrorMessage(null);
    setPlaying(true);
    try {
      const bytes = await onLoadAudio(voice.id);
      if (!mountedRef.current || playSeqRef.current !== seq) {
        return;
      }
      const stop = await playWavBytes(bytes, () => {
        if (playSeqRef.current === seq) {
          stopAudioRef.current = null;
          if (mountedRef.current) {
            setPlaying(false);
          }
        }
      });
      if (!mountedRef.current || playSeqRef.current !== seq) {
        stop();
        return;
      }
      stopAudioRef.current = stop;
    } catch (err) {
      if (mountedRef.current && playSeqRef.current === seq) {
        setPlaying(false);
        setErrorMessage(err instanceof Error ? err.message : "Unable to play reference audio.");
      }
    }
  };

  const handleSave = async () => {
    const trimmedName = name.trim();
    if (!trimmedName || saving) {
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    try {
      await onUpdate({
        id: voice.id,
        name: trimmedName,
        language,
        description: description.trim() || null,
        refText: refText.trim() || null,
        orbPalette,
      });
      if (!mountedRef.current) {
        return;
      }
      setEditing(false);
      onClose();
    } catch (err) {
      if (mountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to save Custom Voice.");
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  const handleActivate = async () => {
    setErrorMessage(null);
    try {
      await onActivate(voice);
    } catch (err) {
      if (mountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to activate Custom Voice.");
      }
    }
  };

  const handleDelete = async () => {
    if (deleting) {
      return;
    }
    setDeleting(true);
    setErrorMessage(null);
    try {
      await onDelete(voice.id);
      if (!mountedRef.current) {
        return;
      }
      onClose();
    } catch (err) {
      if (mountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to delete Custom Voice.");
      }
    } finally {
      if (mountedRef.current) {
        setDeleting(false);
      }
    }
  };

  const snippet = voice.description ?? (voice.refText ? `“${voice.refText}”` : null);
  const sourceLabel = voice.source === "designed" ? "Designed" : "Cloned";
  const durationLabel = formatDurationClock(voice.durationSec);
  const modelMissing = isCustomVoiceModelInstalled(voice.createdWith, modelAvailability) === false;

  return (
    <Modal
      open={open}
      onOpenChange={(next) => !next && onClose()}
      aria-labelledby={titleId}
      initialFocusRef={closeButtonRef}
      className="max-w-(--tq-layout-voice-design-modal-max-width) p-gutter-md gap-gutter-sm"
    >
      {!editing ? (
        <>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-control bg-transparent flex items-center justify-center shrink-0">
                <VoiceOrb
                  palette={voice.orbPalette}
                  seed={voice.orbSeed}
                  resolution={96}
                  animate={playing}
                  className="w-8 h-8"
                  aria-hidden="true"
                />
              </div>
              <div className="flex flex-col gap-0.5 min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2
                    id={titleId}
                    className="font-title text-label-lg leading-snug font-semibold text-on-surface truncate m-0"
                  >
                    {voice.name}
                  </h2>
                  <Tooltip
                    content={`${sourceLabel} · 24 kHz · ${formatCustomVoiceProvenance(voice.createdWith)}`}
                  >
                    <IconButton
                      variant="ghost"
                      size="xs"
                      type="button"
                      aria-label="Voice details"
                      className="bg-transparent border-0 shrink-0"
                    >
                      <Icon icon={Info} size="xs" />
                    </IconButton>
                  </Tooltip>
                  {isActive ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-primary/10 text-primary font-label text-label-md leading-tight font-semibold shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-primary" aria-hidden="true" />
                      <span>Active</span>
                    </span>
                  ) : null}
                </div>
                <span className="font-mono text-mono-sm leading-tight tabular-nums text-on-surface-variant">
                  {getLanguageLabel(voice.language)} · {durationLabel}
                </span>
                {modelMissing ? (
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge variant="status" tone="warn">
                      Model not installed
                    </Badge>
                  </div>
                ) : null}
              </div>
            </div>

            <IconButton
              ref={closeButtonRef}
              variant="ghost"
              size="md"
              type="button"
              onClick={onClose}
              aria-label="Close voice details"
              className="bg-transparent border-0 inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={X} size="sm" />
            </IconButton>
          </div>

          {snippet ? (
            <p className="font-ui text-ui-sm leading-snug text-on-surface-variant text-pretty m-0">
              {snippet}
            </p>
          ) : null}

          <div className="rounded-control bg-transparent border border-outline-variant/80 px-2.5 py-1.5 flex items-center gap-2">
            <IconButton
              variant="ghost"
              size="md"
              type="button"
              onClick={() => void handleTogglePlay()}
              aria-label={playing ? "Pause voice preview" : "Play voice preview"}
              className="bg-transparent border-0 text-on-surface-variant hover:text-primary inline-flex items-center justify-center shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={playing ? Pause : Play} size="sm" />
            </IconButton>
            <WaveformBars count={9} playing={playing} />
            <span className="font-mono text-mono-sm leading-none tabular-nums text-on-surface-variant shrink-0">
              {durationLabel}
            </span>
          </div>

          {errorMessage ? (
            <Text role="alert" variant="ui-md" className="text-error">
              {errorMessage}
            </Text>
          ) : null}

          <VoiceTransferFeedbackNotice feedback={feedback} />

          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-outline-variant/60">
            <div className="flex items-center gap-1">
              <Button
                variant="utility"
                size="sm"
                disabled={isActive}
                onClick={() => void handleActivate()}
                className="gap-1 rounded-control px-2.5 py-1.5 text-ui-sm leading-tight font-semibold text-primary hover:bg-surface-container hover:text-primary whitespace-nowrap"
              >
                <Icon icon={isActive ? Check : Headphones} size="xs" />
                <span>{isActive ? "Voice in use" : "Use voice"}</span>
              </Button>
              {confirmDelete ? (
                <>
                  <Button
                    variant="utility"
                    size="sm"
                    disabled={deleting}
                    onClick={() => void handleDelete()}
                    className="gap-1 rounded-control px-2.5 py-1.5 text-ui-sm leading-tight font-medium text-error hover:bg-error/10 hover:text-error whitespace-nowrap"
                  >
                    <Icon icon={Trash2} size="xs" />
                    <span>{deleting ? "Discarding…" : "Confirm Discard"}</span>
                  </Button>
                  <Button
                    variant="utility"
                    size="sm"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                    className="gap-1 rounded-control px-2.5 py-1.5 text-ui-sm leading-tight font-medium whitespace-nowrap"
                  >
                    <Icon icon={X} size="xs" />
                    <span>Cancel</span>
                  </Button>
                </>
              ) : (
                <IconButton
                  variant="ghost"
                  size="md"
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(true)}
                  aria-label="Discard"
                  className="text-error hover:bg-error/10 hover:text-error"
                >
                  <Icon icon={Trash2} size="sm" />
                </IconButton>
              )}
            </div>

            <div className="flex items-center gap-1">
              <IconButton
                variant="ghost"
                size="md"
                type="button"
                onClick={() => onExport(voice)}
                aria-label={`Export “${voice.name}”`}
              >
                <Icon icon={Share2} size="sm" />
              </IconButton>
              <IconButton
                variant="ghost"
                size="md"
                type="button"
                aria-label="Edit voice"
                onClick={() => setEditing(true)}
                className="bg-transparent border-0 inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary shrink-0"
              >
                <Icon icon={PenLine} size="sm" />
              </IconButton>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <h2
              id={titleId}
              className="font-title text-label-lg leading-snug font-semibold text-on-surface m-0"
            >
              Edit Voice
            </h2>
            <IconButton
              ref={closeButtonRef}
              variant="ghost"
              size="md"
              type="button"
              onClick={onClose}
              aria-label="Close voice details"
              className="bg-transparent border-0 inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary shrink-0"
            >
              <Icon icon={X} size="sm" />
            </IconButton>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <Field>
              <FieldLabel htmlFor="modal-voice-name">Name</FieldLabel>
              <Input
                id="modal-voice-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="bg-surface-container-low"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="modal-voice-lang">Language</FieldLabel>
              <Select
                id="modal-voice-lang"
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                className="bg-surface-container-low"
              >
                {VOICE_LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="modal-voice-description">Description</FieldLabel>
            <Textarea
              id="modal-voice-description"
              rows={2}
              value={description}
              placeholder="Optional voice notes or timbre description"
              onChange={(event) => setDescription(event.target.value)}
              className="bg-surface-container-low resize-none"
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="modal-voice-ref-text">Spoken Transcript</FieldLabel>
            <Textarea
              id="modal-voice-ref-text"
              rows={2}
              value={refText}
              placeholder="Optional reference transcript for cloning"
              onChange={(event) => setRefText(event.target.value)}
              className="bg-surface-container-low resize-none"
            />
          </Field>

          <div className="flex items-center justify-between gap-gutter-sm pt-1">
            <Text as="span" variant="label-md" tone="muted">
              Orb Palette
            </Text>
            <fieldset
              className="flex items-center gap-1.5 border-0 m-0 p-0"
              aria-label="Orb Palette"
            >
              {ORB_PALETTES.map((palette) => (
                <Button
                  size="unstyled"
                  variant="utility"
                  key={palette}
                  type="button"
                  aria-pressed={orbPalette === palette}
                  aria-label={`Orb palette ${palette}`}
                  onClick={() => setOrbPalette(palette)}
                  className={cn(
                    "rounded-full p-0.5 transition-opacity duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
                    orbPalette === palette
                      ? "ring-2 ring-primary ring-offset-1 ring-offset-surface-card"
                      : "opacity-70 hover:opacity-100",
                  )}
                >
                  <VoiceOrb
                    palette={palette}
                    seed={voice.orbSeed}
                    resolution={96}
                    animate={false}
                    className="w-6 h-6 rounded-full"
                  />
                </Button>
              ))}
            </fieldset>
          </div>

          {errorMessage ? (
            <Text role="alert" variant="ui-md" className="text-error">
              {errorMessage}
            </Text>
          ) : null}

          <div className="flex items-center justify-end gap-1.5 pt-1.5 border-t border-outline-variant/60">
            <Button
              variant="utility"
              size="sm"
              disabled={saving}
              onClick={() => {
                resetDraftFields(voice);
                setEditing(false);
                setErrorMessage(null);
              }}
              className="gap-1 rounded-control px-2.5 py-1.5 text-ui-sm leading-tight font-medium"
            >
              <Icon icon={X} size="xs" />
              <span>Cancel</span>
            </Button>
            <Button
              variant="utility"
              size="sm"
              disabled={saving || !name.trim()}
              onClick={() => void handleSave()}
              className="gap-1 rounded-control px-2.5 py-1.5 text-ui-sm leading-tight font-semibold text-primary hover:bg-surface-container hover:text-primary"
            >
              <Icon icon={Save} size="xs" />
              <span>{saving ? "Saving…" : "Save Changes"}</span>
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}
