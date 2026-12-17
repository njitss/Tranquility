import {
  AudioLines,
  Button,
  Card,
  Check,
  Field,
  FieldLabel,
  Icon,
  Input,
  Modal,
  Play,
  Select,
  Square,
  Text,
  Textarea,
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
import { useEffect, useId, useRef, useState } from "react";
import { playWavBytes } from "../../lib/wav-encoder.js";

export const VOICE_LANGUAGE_OPTIONS = [
  { value: "en", label: "English (EN)" },
  { value: "de", label: "German (DE)" },
  { value: "fr", label: "French (FR)" },
  { value: "es", label: "Spanish (ES)" },
  { value: "it", label: "Italian (IT)" },
  { value: "pt", label: "Portuguese (PT)" },
  { value: "zh", label: "Chinese (ZH)" },
  { value: "ja", label: "Japanese (JA)" },
  { value: "ko", label: "Korean (KO)" },
  { value: "ru", label: "Russian (RU)" },
] as const;

export interface SavedVoiceModalProps {
  voice: CustomVoice | null;
  open: boolean;
  isActive: boolean;
  onClose: () => void;
  onActivate: (voice: CustomVoice) => Promise<void> | void;
  onUpdate: (patch: UpdateCustomVoiceRequest) => Promise<void>;
  onDelete: (voiceId: string) => Promise<void>;
  onLoadAudio: (voiceId: string) => Promise<Uint8Array>;
}

/**
 * Detail and edit dialog for an existing Custom Voice bundle.
 */
export function SavedVoiceModal({
  voice,
  open,
  isActive,
  onClose,
  onActivate,
  onUpdate,
  onDelete,
  onLoadAudio,
}: SavedVoiceModalProps) {
  const titleId = useId();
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

  useEffect(() => {
    playSeqRef.current += 1;
    stopAudioRef.current?.();
    stopAudioRef.current = null;
    setPlaying(false);
    setConfirmDelete(false);
    setErrorMessage(null);
    if (!voice || !open) {
      return;
    }
    setName(voice.name);
    setLanguage(voice.language);
    setDescription(voice.description ?? "");
    setRefText(voice.refText ?? "");
    setOrbPalette(voice.orbPalette);
  }, [voice, open]);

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
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to save Custom Voice.");
    } finally {
      setSaving(false);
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
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to delete Custom Voice.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(next) => !next && onClose()}
      aria-labelledby={titleId}
      className="max-w-md"
    >
      <div className="flex items-start justify-between gap-gutter-sm">
        <div className="flex items-center gap-gutter-md min-w-0">
          <VoiceOrb
            palette={orbPalette}
            seed={voice.orbSeed}
            resolution={240}
            animate={playing}
            className="w-16 h-16 shrink-0"
          />
          <div className="min-w-0">
            <Text as="h2" id={titleId} variant="title-md" className="truncate">
              {voice.name}
            </Text>
            <Text variant="mono-sm" tone="muted">
              {voice.source === "designed" ? "Designed" : "Cloned"} · {voice.durationSec.toFixed(1)}{" "}
              s · {voice.language.toUpperCase()}
            </Text>
          </div>
        </div>
        <Button variant="utility" size="icon" aria-label="Close voice details" onClick={onClose}>
          <Icon icon={X} size="sm" />
        </Button>
      </div>

      <Card as="div" variant="nested" className="flex items-center justify-between gap-gutter-sm">
        <Button
          variant="utility"
          size="sm"
          onClick={() => void handleTogglePlay()}
          aria-label={playing ? "Stop sample" : "Play sample"}
        >
          <Icon icon={playing ? Square : Play} size="xs" />
          <span>{playing ? "Stop" : "Play"}</span>
        </Button>
        <Button
          variant={isActive ? "secondary" : "primary"}
          size="sm"
          disabled={isActive}
          onClick={() => void onActivate(voice)}
        >
          <Icon icon={isActive ? Check : AudioLines} size="xs" />
          <span>{isActive ? "Active in Read-Aloud" : "Use in Read-Aloud"}</span>
        </Button>
      </Card>

      <Card as="div" variant="nested" className="flex flex-col gap-gutter-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
          <Field>
            <FieldLabel htmlFor="modal-voice-name">Name</FieldLabel>
            <Input
              id="modal-voice-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="modal-voice-lang">Language</FieldLabel>
            <Select
              id="modal-voice-lang"
              value={language}
              onChange={(event) => setLanguage(event.target.value)}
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
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="modal-voice-ref-text">Spoken Transcript</FieldLabel>
          <Textarea
            id="modal-voice-ref-text"
            rows={2}
            value={refText}
            placeholder="Optional reference transcript for ICL cloning"
            onChange={(event) => setRefText(event.target.value)}
          />
        </Field>

        <div className="flex items-center justify-between gap-gutter-sm pt-1">
          <Text as="span" variant="label-md" tone="muted">
            Orb Palette
          </Text>
          <fieldset className="flex items-center gap-1.5 border-0 m-0 p-0" aria-label="Orb Palette">
            {ORB_PALETTES.map((palette) => (
              <button
                key={palette}
                type="button"
                aria-pressed={orbPalette === palette}
                aria-label={`Orb palette ${palette}`}
                onClick={() => setOrbPalette(palette)}
                className={cn(
                  "rounded-full p-0.5 transition-all duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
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
              </button>
            ))}
          </fieldset>
        </div>
      </Card>

      {errorMessage ? (
        <Text variant="ui-md" className="text-error">
          {errorMessage}
        </Text>
      ) : null}

      <div className="flex items-center justify-between gap-gutter-sm">
        {confirmDelete ? (
          <div className="flex items-center gap-gutter-xs">
            <Button
              variant="danger"
              size="sm"
              disabled={deleting}
              onClick={() => void handleDelete()}
            >
              Confirm Delete
            </Button>
            <Button
              variant="utility"
              size="sm"
              disabled={deleting}
              onClick={() => setConfirmDelete(false)}
            >
              Cancel
            </Button>
          </div>
        ) : (
          <Button variant="utility" size="sm" onClick={() => setConfirmDelete(true)}>
            <Icon icon={Trash2} size="xs" />
            <span>Delete</span>
          </Button>
        )}

        <Button
          variant="primary"
          size="sm"
          disabled={saving || !name.trim()}
          onClick={() => void handleSave()}
        >
          {saving ? "Saving..." : "Save Changes"}
        </Button>
      </div>
    </Modal>
  );
}
