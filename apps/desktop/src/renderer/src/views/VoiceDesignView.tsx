import {
  AudioLines,
  Button,
  Card,
  CollapsibleSection,
  Field,
  FieldLabel,
  Icon,
  Input,
  Mic,
  Play,
  ProgressBar,
  Select,
  Sparkles,
  Square,
  Text,
  Textarea,
  Upload,
  VoiceOrb,
  cn,
} from "@tranquility/design-system";
import type {
  AppSettings,
  CustomVoice,
  DesktopAppState,
  ModelDownloadProgressEvent,
  PartialAppSettings,
  TranquilityBridge,
} from "@tranquility/shared";
import { type ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  type EncodedCustomVoiceWav,
  type MicRecorderSession,
  base64ToUint8Array,
  decodeAudioBlobTo24kMonoWav,
  playWavBytes,
  startMicRecording,
} from "../lib/wav-encoder.js";
import { SavedVoiceModal, VOICE_LANGUAGE_OPTIONS } from "./voice-design/SavedVoiceModal.js";

const VOICE_DESIGN_PROVIDER_ID = "qwen3-tts-voice-design";
const VOICE_DESIGN_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit";
const VOICE_DESIGN_DOWNLOAD_KEY = `${VOICE_DESIGN_PROVIDER_ID}:${VOICE_DESIGN_MODEL_ID}`;

const QWEN3_BASE_PROVIDER_ID = "qwen3-tts-base";
const QWEN3_BASE_DEFAULT_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit";

const VOICE_PROMPT_PRESETS = [
  "Warm, composed British narrator with gentle studio resonance",
  "Calm late-night storyteller with crisp diction and steady pacing",
  "Clear conversational baritone with soft warmth",
] as const;

const DEFAULT_PREVIEW_SENTENCE = "Tranquility reads aloud with calm local precision.";

export interface VoiceDesignViewProps {
  bridge?: TranquilityBridge;
  settings: AppSettings | null;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
}

/**
 * Custom Voice management and authoring workspace for Clone from Audio and Design from Prompt.
 */
export function VoiceDesignView({ bridge, settings, onUpdateSettings }: VoiceDesignViewProps) {
  const [voices, setVoices] = useState<CustomVoice[]>([]);
  const [desktopState, setDesktopState] = useState<DesktopAppState | null>(null);
  const [savedOpen, setSavedOpen] = useState(true);
  const [cloneOpen, setCloneOpen] = useState(true);
  const [designOpen, setDesignOpen] = useState(true);
  const [selectedVoice, setSelectedVoice] = useState<CustomVoice | null>(null);

  // Clone from Audio state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<MicRecorderSession | null>(null);
  const recordingStartRef = useRef(false);
  const clonePlayStopRef = useRef<(() => void) | null>(null);
  const clonePlaySeqRef = useRef(0);
  const mountedRef = useRef(true);
  const [recording, setRecording] = useState(false);
  const [recordElapsedSec, setRecordElapsedSec] = useState(0);
  const [cloneSample, setCloneSample] = useState<EncodedCustomVoiceWav | null>(null);
  const [clonePlaying, setClonePlaying] = useState(false);
  const [cloneName, setCloneName] = useState("");
  const [cloneLanguage, setCloneLanguage] = useState("en");
  const [cloneTranscript, setCloneTranscript] = useState("");
  const [cloneSaving, setCloneSaving] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);

  // Design from Prompt state
  const designPlayStopRef = useRef<(() => void) | null>(null);
  const designPlaySeqRef = useRef(0);
  const [designDescription, setDesignDescription] = useState("");
  const [previewSentence, setPreviewSentence] = useState(DEFAULT_PREVIEW_SENTENCE);
  const [designLanguage, setDesignLanguage] = useState("en");
  const [designBusy, setDesignBusy] = useState(false);
  const [designTake, setDesignTake] = useState<{
    wavBytes: Uint8Array;
    durationSec: number;
    description: string;
    refText: string;
    language: string;
  } | null>(null);
  const [designPlaying, setDesignPlaying] = useState(false);
  const [designName, setDesignName] = useState("");
  const [designSaving, setDesignSaving] = useState(false);
  const [designError, setDesignError] = useState<string | null>(null);

  const refreshVoices = useCallback(async () => {
    if (!bridge?.listCustomVoices) {
      return;
    }
    try {
      const list = await bridge.listCustomVoices();
      if (mountedRef.current) {
        setVoices(list);
      }
    } catch {
      // Preserve last snapshot if bridge call fails.
    }
  }, [bridge]);

  useEffect(() => {
    void refreshVoices();
    if (!bridge) {
      return;
    }
    let active = true;
    if (typeof bridge.getState === "function") {
      void bridge
        .getState()
        .then((nextState) => {
          if (active && mountedRef.current) {
            setDesktopState(nextState);
          }
        })
        .catch(() => {});
    }
    const unsubState =
      typeof bridge.onStateChanged === "function"
        ? bridge.onStateChanged((nextState) => {
            if (active && mountedRef.current) {
              setDesktopState(nextState);
            }
          })
        : undefined;
    return () => {
      active = false;
      unsubState?.();
    };
  }, [bridge, refreshVoices]);

  useEffect(() => {
    if (!recording) {
      return;
    }
    setRecordElapsedSec(0);
    const timer = setInterval(() => {
      setRecordElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clonePlaySeqRef.current += 1;
      designPlaySeqRef.current += 1;
      recorderRef.current?.cancel();
      clonePlayStopRef.current?.();
      designPlayStopRef.current?.();
    };
  }, []);

  const voiceDesignDownload: ModelDownloadProgressEvent | null =
    desktopState?.modelDownloads?.[VOICE_DESIGN_DOWNLOAD_KEY] ?? null;

  const isVoiceActive = (voice: CustomVoice): boolean =>
    Boolean(
      settings &&
        (settings.tts.providerId === QWEN3_BASE_PROVIDER_ID ||
          settings.tts.providerId === "mock-tts") &&
        settings.tts.voiceId === voice.id,
    );

  const activateCustomVoice = async (voice: CustomVoice) => {
    const hasBaseEngine = desktopState?.providers.tts.some(
      (provider) => provider.id === QWEN3_BASE_PROVIDER_ID,
    );
    const useMockEngine = Boolean(desktopState?.workerHealth?.mock_mode && !hasBaseEngine);
    await onUpdateSettings({
      tts: useMockEngine
        ? {
            providerId: "mock-tts",
            modelId: "mock-tts-qwen-warm",
            voiceId: voice.id,
          }
        : {
            providerId: QWEN3_BASE_PROVIDER_ID,
            modelId: QWEN3_BASE_DEFAULT_MODEL_ID,
            voiceId: voice.id,
          },
    });
  };

  const handleUploadFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    setCloneError(null);
    clonePlayStopRef.current?.();
    setClonePlaying(false);
    try {
      const encoded = await decodeAudioBlobTo24kMonoWav(file);
      setCloneSample(encoded);
      if (!cloneName.trim()) {
        setCloneName(file.name.replace(/\.[^.]+$/, ""));
      }
    } catch (err) {
      setCloneSample(null);
      setCloneError(err instanceof Error ? err.message : "Unable to process selected audio file.");
    }
  };

  const handleToggleRecording = async () => {
    setCloneError(null);
    if (recording && recorderRef.current) {
      const session = recorderRef.current;
      recorderRef.current = null;
      setRecording(false);
      try {
        const encoded = await session.stop();
        if (mountedRef.current) {
          setCloneSample(encoded);
        }
      } catch (err) {
        if (mountedRef.current) {
          setCloneSample(null);
          setCloneError(err instanceof Error ? err.message : "Recorded sample was invalid.");
        }
      }
      return;
    }

    if (recordingStartRef.current) {
      return;
    }
    recordingStartRef.current = true;
    clonePlaySeqRef.current += 1;
    clonePlayStopRef.current?.();
    clonePlayStopRef.current = null;
    setClonePlaying(false);
    try {
      if (bridge?.requestMicrophonePermission) {
        const status = await bridge.requestMicrophonePermission();
        if (!mountedRef.current) {
          return;
        }
        if (status !== "granted") {
          setCloneError(
            "Microphone access is required to record. Grant access in System Settings or upload a clip.",
          );
          return;
        }
      }
      const session = await startMicRecording();
      if (!mountedRef.current) {
        session.cancel();
        return;
      }
      recorderRef.current = session;
      setRecording(true);
    } catch (err) {
      if (mountedRef.current) {
        setRecording(false);
        setCloneError(err instanceof Error ? err.message : "Unable to start microphone recording.");
      }
    } finally {
      recordingStartRef.current = false;
    }
  };

  const handleToggleClonePreview = async () => {
    if (!cloneSample) {
      return;
    }
    if (clonePlaying) {
      clonePlaySeqRef.current += 1;
      clonePlayStopRef.current?.();
      clonePlayStopRef.current = null;
      setClonePlaying(false);
      return;
    }
    const seq = ++clonePlaySeqRef.current;
    setClonePlaying(true);
    try {
      const stop = await playWavBytes(cloneSample.wavBytes, () => {
        if (clonePlaySeqRef.current === seq) {
          clonePlayStopRef.current = null;
          if (mountedRef.current) {
            setClonePlaying(false);
          }
        }
      });
      if (!mountedRef.current || clonePlaySeqRef.current !== seq) {
        stop();
        return;
      }
      clonePlayStopRef.current = stop;
    } catch (err) {
      if (mountedRef.current && clonePlaySeqRef.current === seq) {
        setClonePlaying(false);
        setCloneError(err instanceof Error ? err.message : "Unable to play recorded clip.");
      }
    }
  };

  const handleSaveClonedVoice = async () => {
    if (!bridge?.createCustomVoice || !cloneSample || !cloneName.trim() || cloneSaving) {
      return;
    }
    setCloneSaving(true);
    setCloneError(null);
    try {
      const refText = cloneTranscript.trim();
      await bridge.createCustomVoice({
        name: cloneName.trim(),
        language: cloneLanguage,
        source: "cloned",
        ...(refText ? { refText } : {}),
        wavBytes: cloneSample.wavBytes,
      });
      clonePlayStopRef.current?.();
      setClonePlaying(false);
      setCloneSample(null);
      setCloneName("");
      setCloneTranscript("");
      await refreshVoices();
    } catch (err) {
      setCloneError(err instanceof Error ? err.message : "Failed to save Custom Voice.");
    } finally {
      setCloneSaving(false);
    }
  };

  const handleGeneratePreview = async () => {
    if (!bridge?.previewVoiceDesign || designBusy) {
      return;
    }
    const instruct = designDescription.trim();
    const text = previewSentence.trim();
    if (!instruct || !text) {
      setDesignError("Enter both a Voice Description and a Preview Sentence.");
      return;
    }
    designPlayStopRef.current?.();
    setDesignPlaying(false);
    setDesignBusy(true);
    setDesignError(null);
    try {
      const response = await bridge.previewVoiceDesign({
        text,
        instruct,
        language: designLanguage,
        expressiveness: settings?.tts.expressiveness,
      });
      const wavBytes = base64ToUint8Array(response.audio_base64);
      setDesignTake({
        wavBytes,
        durationSec: response.duration_sec,
        description: instruct,
        refText: text,
        language: designLanguage,
      });
    } catch (err) {
      setDesignError(err instanceof Error ? err.message : "Voice Design preview failed.");
    } finally {
      setDesignBusy(false);
    }
  };

  const handleCancelVoiceDesignDownload = async () => {
    try {
      await bridge?.cancelModelDownload?.({
        provider_id: VOICE_DESIGN_PROVIDER_ID,
        model_id: VOICE_DESIGN_MODEL_ID,
      });
    } catch {
      // Download cancel state propagates cleanly via onStateChanged.
    }
  };

  const handleToggleDesignPreviewPlay = async () => {
    if (!designTake) {
      return;
    }
    if (designPlaying) {
      designPlaySeqRef.current += 1;
      designPlayStopRef.current?.();
      designPlayStopRef.current = null;
      setDesignPlaying(false);
      return;
    }
    const seq = ++designPlaySeqRef.current;
    setDesignPlaying(true);
    try {
      const stop = await playWavBytes(designTake.wavBytes, () => {
        if (designPlaySeqRef.current === seq) {
          designPlayStopRef.current = null;
          if (mountedRef.current) {
            setDesignPlaying(false);
          }
        }
      });
      if (!mountedRef.current || designPlaySeqRef.current !== seq) {
        stop();
        return;
      }
      designPlayStopRef.current = stop;
    } catch (err) {
      if (mountedRef.current && designPlaySeqRef.current === seq) {
        setDesignPlaying(false);
        setDesignError(err instanceof Error ? err.message : "Unable to play preview.");
      }
    }
  };

  const handleSaveDesignedVoice = async () => {
    if (!bridge?.createCustomVoice || !designTake || !designName.trim() || designSaving) {
      return;
    }
    setDesignSaving(true);
    setDesignError(null);
    try {
      await bridge.createCustomVoice({
        name: designName.trim(),
        language: designTake.language,
        source: "designed",
        description: designTake.description,
        refText: designTake.refText,
        wavBytes: designTake.wavBytes,
      });
      designPlayStopRef.current?.();
      setDesignPlaying(false);
      setDesignTake(null);
      setDesignName("");
      await refreshVoices();
    } catch (err) {
      setDesignError(err instanceof Error ? err.message : "Failed to save designed Custom Voice.");
    } finally {
      setDesignSaving(false);
    }
  };

  const downloadPercent = Math.min(100, Math.max(0, Math.round(voiceDesignDownload?.percent ?? 0)));
  const showDownloadBar =
    voiceDesignDownload?.state === "downloading" || voiceDesignDownload?.state === "loading";

  return (
    <section
      aria-label="Voice Design"
      className="max-w-[660px] mx-auto w-full flex flex-col gap-gutter-lg pb-gutter-xl"
    >
      <header className="flex flex-col gap-1">
        <Text as="h1" variant="headline-lg">
          Voice Design
        </Text>
        <Text variant="ui-md" tone="muted">
          Create local 24 kHz Custom Voices by cloning a sample or describing a voice.
        </Text>
      </header>

      <Card variant="shell" data-testid="saved-voices-section">
        <CollapsibleSection
          title="Saved Voices"
          icon={AudioLines}
          open={savedOpen}
          onOpenChange={setSavedOpen}
        >
          <div className="pt-gutter-xs">
            {voices.length === 0 ? (
              <Card as="div" variant="nested">
                <Text variant="ui-md" tone="muted">
                  No saved Custom Voices yet.
                </Text>
              </Card>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
                {voices.map((voice) => {
                  const active = isVoiceActive(voice);
                  return (
                    <button
                      key={voice.id}
                      type="button"
                      onClick={() => setSelectedVoice(voice)}
                      className={cn(
                        "rounded-card border bg-surface-card p-gutter-sm text-left flex items-center gap-gutter-sm transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
                        active
                          ? "border-primary"
                          : "border-outline-variant hover:bg-surface-container/60",
                      )}
                    >
                      <VoiceOrb
                        palette={voice.orbPalette}
                        seed={voice.orbSeed}
                        resolution={96}
                        animate={false}
                        className="w-10 h-10 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <Text as="span" variant="ui-md" className="truncate font-medium">
                            {voice.name}
                          </Text>
                          {active ? (
                            <span
                              aria-label="Active in Read-Aloud"
                              className="w-2 h-2 rounded-full bg-primary shrink-0"
                            />
                          ) : null}
                        </div>
                        <Text variant="mono-sm" tone="muted">
                          {voice.language.toUpperCase()} · {voice.durationSec.toFixed(1)} s
                        </Text>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </CollapsibleSection>
      </Card>

      <Card variant="shell" data-testid="clone-from-audio-section">
        <CollapsibleSection
          title="Clone from Audio"
          icon={Mic}
          open={cloneOpen}
          onOpenChange={setCloneOpen}
        >
          <div className="flex flex-col gap-gutter-sm pt-gutter-xs">
            <Card as="div" variant="nested" className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".wav,.mp3,.m4a,.flac,.ogg,.webm,audio/*"
                  aria-label="Upload audio clip"
                  className="hidden"
                  onChange={(event) => void handleUploadFile(event)}
                />
                <Button
                  variant="utility"
                  size="sm"
                  disabled={recording}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon icon={Upload} size="xs" />
                  <span>Upload</span>
                </Button>
                <Button variant="utility" size="sm" onClick={() => void handleToggleRecording()}>
                  <Icon icon={recording ? Square : Mic} size="xs" />
                  <span>{recording ? `Stop (${recordElapsedSec} s)` : "Record"}</span>
                </Button>
              </div>
              {cloneSample ? (
                <div className="flex items-center gap-2">
                  <Text variant="mono-sm" tone="muted">
                    {cloneSample.durationSec.toFixed(1)} s
                  </Text>
                  <Button
                    variant="utility"
                    size="sm"
                    onClick={() => void handleToggleClonePreview()}
                  >
                    <Icon icon={clonePlaying ? Square : Play} size="xs" />
                    <span>{clonePlaying ? "Stop" : "Play"}</span>
                  </Button>
                </div>
              ) : (
                <Text variant="mono-sm" tone="muted">
                  3–30 s · 24 kHz
                </Text>
              )}
            </Card>

            <Card as="div" variant="nested" className="flex flex-col gap-gutter-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                <Field>
                  <FieldLabel htmlFor="clone-voice-name">Voice Name</FieldLabel>
                  <Input
                    id="clone-voice-name"
                    value={cloneName}
                    placeholder="e.g. Evening Reader"
                    onChange={(event) => setCloneName(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="clone-voice-language">Language</FieldLabel>
                  <Select
                    id="clone-voice-language"
                    value={cloneLanguage}
                    onChange={(event) => setCloneLanguage(event.target.value)}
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
                <FieldLabel htmlFor="clone-voice-transcript">
                  Spoken Transcript (Optional)
                </FieldLabel>
                <Textarea
                  id="clone-voice-transcript"
                  rows={2}
                  value={cloneTranscript}
                  placeholder="Optional: exact words spoken in your clip for higher fidelity"
                  onChange={(event) => setCloneTranscript(event.target.value)}
                />
              </Field>

              {cloneError ? (
                <Text variant="ui-md" className="text-error">
                  {cloneError}
                </Text>
              ) : null}

              <div className="flex justify-end">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={
                    !bridge?.createCustomVoice || !cloneSample || !cloneName.trim() || cloneSaving
                  }
                  onClick={() => void handleSaveClonedVoice()}
                >
                  {cloneSaving ? "Saving..." : "Save Custom Voice"}
                </Button>
              </div>
            </Card>
          </div>
        </CollapsibleSection>
      </Card>

      <Card variant="shell" data-testid="design-from-prompt-section">
        <CollapsibleSection
          title="Design from Prompt"
          icon={Sparkles}
          open={designOpen}
          onOpenChange={setDesignOpen}
        >
          <div className="flex flex-col gap-gutter-sm pt-gutter-xs">
            <Card as="div" variant="nested" className="flex flex-col gap-gutter-sm">
              <div className="flex flex-wrap gap-1.5">
                {VOICE_PROMPT_PRESETS.map((preset) => (
                  <Button
                    key={preset}
                    variant="utility"
                    size="sm"
                    className="text-label-md"
                    onClick={() => setDesignDescription(preset)}
                  >
                    {preset}
                  </Button>
                ))}
              </div>

              <Field>
                <FieldLabel htmlFor="design-voice-description">Voice Description</FieldLabel>
                <Textarea
                  id="design-voice-description"
                  rows={2}
                  value={designDescription}
                  placeholder="Describe tone, accent, pace, and atmosphere"
                  onChange={(event) => setDesignDescription(event.target.value)}
                />
              </Field>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                <Field>
                  <FieldLabel htmlFor="design-preview-sentence">Preview Sentence</FieldLabel>
                  <Input
                    id="design-preview-sentence"
                    value={previewSentence}
                    onChange={(event) => setPreviewSentence(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="design-voice-language">Language</FieldLabel>
                  <Select
                    id="design-voice-language"
                    value={designLanguage}
                    onChange={(event) => setDesignLanguage(event.target.value)}
                  >
                    {VOICE_LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <div className="flex justify-end">
                <Button
                  variant="utility"
                  size="sm"
                  className="text-primary hover:text-primary"
                  disabled={!bridge?.previewVoiceDesign || designBusy}
                  onClick={() => void handleGeneratePreview()}
                >
                  <Icon icon={Sparkles} size="xs" />
                  <span>{designBusy ? "Generating..." : "Generate Preview"}</span>
                </Button>
              </div>

              {showDownloadBar ? (
                <div className="rounded-control border border-outline-variant bg-surface-container/60 p-gutter-sm flex items-center gap-gutter-sm">
                  <ProgressBar
                    value={downloadPercent}
                    max={100}
                    aria-label="Voice Design model download progress"
                    label={`Downloading VoiceDesign… ${downloadPercent}%`}
                    className="flex-1 min-w-0"
                  />
                  <Button
                    variant="utility"
                    size="sm"
                    disabled={!bridge?.cancelModelDownload}
                    onClick={() => void handleCancelVoiceDesignDownload()}
                  >
                    Cancel
                  </Button>
                </div>
              ) : null}
            </Card>

            {designTake ? (
              <Card as="div" variant="nested" className="flex flex-col gap-gutter-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Button
                      variant="utility"
                      size="sm"
                      onClick={() => void handleToggleDesignPreviewPlay()}
                    >
                      <Icon icon={designPlaying ? Square : Play} size="xs" />
                      <span>{designPlaying ? "Stop" : "Play Preview"}</span>
                    </Button>
                    <Text variant="mono-sm" tone="muted">
                      {designTake.durationSec.toFixed(1)} s
                    </Text>
                  </div>
                </div>

                <div className="flex items-end gap-gutter-sm">
                  <Field className="flex-1 min-w-0">
                    <FieldLabel htmlFor="design-voice-name">Voice Name</FieldLabel>
                    <Input
                      id="design-voice-name"
                      value={designName}
                      placeholder="Name this designed voice"
                      onChange={(event) => setDesignName(event.target.value)}
                    />
                  </Field>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!bridge?.createCustomVoice || !designName.trim() || designSaving}
                    onClick={() => void handleSaveDesignedVoice()}
                  >
                    {designSaving ? "Saving..." : "Save Custom Voice"}
                  </Button>
                </div>
              </Card>
            ) : null}

            {designError ? (
              <Text variant="ui-md" className="text-error">
                {designError}
              </Text>
            ) : null}
          </div>
        </CollapsibleSection>
      </Card>

      <SavedVoiceModal
        voice={selectedVoice}
        open={selectedVoice !== null}
        isActive={selectedVoice ? isVoiceActive(selectedVoice) : false}
        onClose={() => setSelectedVoice(null)}
        onActivate={activateCustomVoice}
        onUpdate={async (patch) => {
          if (!bridge?.updateCustomVoice) {
            return;
          }
          const updated = await bridge.updateCustomVoice(patch);
          setSelectedVoice(updated);
          await refreshVoices();
        }}
        onDelete={async (voiceId) => {
          if (!bridge?.deleteCustomVoice) {
            return;
          }
          await bridge.deleteCustomVoice(voiceId);
          setSelectedVoice(null);
          await refreshVoices();
        }}
        onLoadAudio={async (voiceId) => {
          if (!bridge?.getCustomVoiceAudio) {
            throw new Error("Audio playback bridge unavailable.");
          }
          return bridge.getCustomVoiceAudio(voiceId);
        }}
      />
    </section>
  );
}
