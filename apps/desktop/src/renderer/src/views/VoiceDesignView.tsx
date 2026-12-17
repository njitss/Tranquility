import {
  AudioLines,
  BookOpen,
  Button,
  ChevronDown,
  ChevronRight,
  FileAudio,
  FileText,
  Film,
  Globe,
  Headphones,
  Icon,
  Mic,
  Pause,
  PenLine,
  Play,
  ProgressBar,
  Save,
  Square,
  Tag,
  Type,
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
import { type ChangeEvent, type DragEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  type MicRecorderSession,
  VOICE_MAX_DURATION_SEC,
  VOICE_MIN_DURATION_SEC,
  base64ToUint8Array,
  decodeAudioBlobTo24kMonoWav,
  playWavBytes,
  startMicRecording,
} from "../lib/wav-encoder.js";
import { SavedVoiceModal } from "./voice-design/SavedVoiceModal.js";
import {
  LanguageFlag,
  VOICE_LANGUAGE_OPTIONS,
  VoiceCollapsibleCard,
  WaveformBars,
  formatDurationClock,
  getLanguageLabel,
} from "./voice-design/VoiceUiHelpers.js";

const VOICE_DESIGN_PROVIDER_ID = "qwen3-tts-voice-design";
const VOICE_DESIGN_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit";
const VOICE_DESIGN_DOWNLOAD_KEY = `${VOICE_DESIGN_PROVIDER_ID}:${VOICE_DESIGN_MODEL_ID}`;

const QWEN3_BASE_PROVIDER_ID = "qwen3-tts-base";
const QWEN3_BASE_DEFAULT_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit";

const VOICE_PROMPT_PRESETS = [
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

const DEFAULT_PREVIEW_SENTENCE =
  "In a quiet library, every well-turned phrase settles clearly on the ear.";

interface ActiveVoiceTake {
  source: "cloned" | "designed";
  wavBytes: Uint8Array;
  durationSec: number;
  description?: string;
  refText?: string;
  language: string;
  originLabel: string;
}

export interface VoiceDesignViewProps {
  bridge?: TranquilityBridge;
  settings: AppSettings | null;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
}

/**
 * Custom Voice workspace matching Stitch Voice Design — B across Saved Voices, Clone from Audio, Voice Design, and Preview & Save.
 */
export function VoiceDesignView({ bridge, settings, onUpdateSettings }: VoiceDesignViewProps) {
  const [voices, setVoices] = useState<CustomVoice[]>([]);
  const [desktopState, setDesktopState] = useState<DesktopAppState | null>(null);
  const [savedOpen, setSavedOpen] = useState(true);
  const [cloneOpen, setCloneOpen] = useState(true);
  const [designOpen, setDesignOpen] = useState(true);
  const [previewSaveOpen, setPreviewSaveOpen] = useState(true);
  const [selectedVoice, setSelectedVoice] = useState<CustomVoice | null>(null);

  // Clone from Audio & Mic state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<MicRecorderSession | null>(null);
  const recordingStartRef = useRef(false);
  const mountedRef = useRef(true);
  const [recording, setRecording] = useState(false);
  const [recordElapsedSec, setRecordElapsedSec] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [cloneTranscript, setCloneTranscript] = useState("");

  // Design from Prompt & Shared Preview/Save state
  const [designDescription, setDesignDescription] = useState("");
  const [previewSentence, setPreviewSentence] = useState(DEFAULT_PREVIEW_SENTENCE);
  const [voiceLanguage, setVoiceLanguage] = useState("en");
  const [designBusy, setDesignBusy] = useState(false);
  const [activeTake, setActiveTake] = useState<ActiveVoiceTake | null>(null);
  const [takePlaying, setTakePlaying] = useState(false);
  const [voiceName, setVoiceName] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const playStopRef = useRef<(() => void) | null>(null);
  const playSeqRef = useRef(0);
  const savedFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTakePlayback = useCallback(() => {
    playSeqRef.current += 1;
    playStopRef.current?.();
    playStopRef.current = null;
    if (mountedRef.current) {
      setTakePlaying(false);
    }
  }, []);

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
      playSeqRef.current += 1;
      recorderRef.current?.cancel();
      playStopRef.current?.();
      if (savedFlashTimerRef.current) {
        clearTimeout(savedFlashTimerRef.current);
      }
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
    const preservedBaseModelId =
      settings?.tts.providerId === QWEN3_BASE_PROVIDER_ID && settings.tts.modelId
        ? settings.tts.modelId
        : QWEN3_BASE_DEFAULT_MODEL_ID;
    await onUpdateSettings({
      tts: useMockEngine
        ? {
            providerId: "mock-tts",
            modelId: "mock-tts-qwen-warm",
            voiceId: voice.id,
          }
        : {
            providerId: QWEN3_BASE_PROVIDER_ID,
            modelId: preservedBaseModelId,
            voiceId: voice.id,
          },
    });
  };

  const ingestAudioFile = async (file: File) => {
    setWorkspaceError(null);
    stopTakePlayback();
    try {
      const encoded = await decodeAudioBlobTo24kMonoWav(file);
      if (!mountedRef.current) {
        return;
      }
      setActiveTake({
        source: "cloned",
        wavBytes: encoded.wavBytes,
        durationSec: encoded.durationSec,
        language: voiceLanguage,
        originLabel: file.name,
      });
      if (!voiceName.trim()) {
        setVoiceName(file.name.replace(/\.[^.]+$/, ""));
      }
    } catch (err) {
      if (mountedRef.current) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Unable to process selected audio file.",
        );
      }
    }
  };

  const handleUploadFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    await ingestAudioFile(file);
  };

  const handleDropAudio = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (recording) {
      return;
    }
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void ingestAudioFile(file);
    }
  };

  const handleToggleRecording = async () => {
    setWorkspaceError(null);
    if (recording && recorderRef.current) {
      const session = recorderRef.current;
      recorderRef.current = null;
      setRecording(false);
      try {
        const encoded = await session.stop();
        if (mountedRef.current) {
          setActiveTake({
            source: "cloned",
            wavBytes: encoded.wavBytes,
            durationSec: encoded.durationSec,
            language: voiceLanguage,
            originLabel: "Recorded sample",
          });
        }
      } catch (err) {
        if (mountedRef.current) {
          setWorkspaceError(err instanceof Error ? err.message : "Recorded sample was invalid.");
        }
      }
      return;
    }

    if (recordingStartRef.current) {
      return;
    }
    recordingStartRef.current = true;
    stopTakePlayback();
    try {
      if (bridge?.requestMicrophonePermission) {
        const status = await bridge.requestMicrophonePermission();
        if (!mountedRef.current) {
          return;
        }
        if (status !== "granted") {
          setWorkspaceError(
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
        setWorkspaceError(
          err instanceof Error ? err.message : "Unable to start microphone recording.",
        );
      }
    } finally {
      recordingStartRef.current = false;
    }
  };

  const handleGeneratePreview = async () => {
    if (!bridge?.previewVoiceDesign || designBusy) {
      return;
    }
    const instruct = designDescription.trim();
    const text = previewSentence.trim();
    if (!instruct || !text) {
      setWorkspaceError("Enter both a Voice Description and a Preview Sentence.");
      return;
    }
    stopTakePlayback();
    setDesignBusy(true);
    setWorkspaceError(null);
    try {
      const response = await bridge.previewVoiceDesign({
        text,
        instruct,
        language: voiceLanguage,
        expressiveness: settings?.tts.expressiveness,
      });
      if (!mountedRef.current) {
        return;
      }
      const wavBytes = base64ToUint8Array(response.audio_base64);
      setActiveTake({
        source: "designed",
        wavBytes,
        durationSec: response.duration_sec,
        description: instruct,
        refText: text,
        language: voiceLanguage,
        originLabel: "Designed preview",
      });
      if (
        response.duration_sec < VOICE_MIN_DURATION_SEC ||
        response.duration_sec > VOICE_MAX_DURATION_SEC
      ) {
        setWorkspaceError(
          `Preview is ${response.duration_sec.toFixed(1)} s. Use a slightly longer Preview Sentence (${VOICE_MIN_DURATION_SEC}–${VOICE_MAX_DURATION_SEC} s) before saving.`,
        );
      }
    } catch (err) {
      if (mountedRef.current) {
        setWorkspaceError(err instanceof Error ? err.message : "Voice Design preview failed.");
      }
    } finally {
      if (mountedRef.current) {
        setDesignBusy(false);
      }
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

  const handleToggleTakePlayback = async () => {
    if (!activeTake) {
      return;
    }
    if (takePlaying) {
      stopTakePlayback();
      return;
    }
    const seq = ++playSeqRef.current;
    setWorkspaceError(null);
    setTakePlaying(true);
    try {
      const stop = await playWavBytes(activeTake.wavBytes, () => {
        if (playSeqRef.current === seq) {
          playStopRef.current = null;
          if (mountedRef.current) {
            setTakePlaying(false);
          }
        }
      });
      if (!mountedRef.current || playSeqRef.current !== seq) {
        stop();
        return;
      }
      playStopRef.current = stop;
    } catch (err) {
      if (mountedRef.current && playSeqRef.current === seq) {
        setTakePlaying(false);
        setWorkspaceError(err instanceof Error ? err.message : "Unable to play preview audio.");
      }
    }
  };

  const handleSaveVoice = async () => {
    if (!bridge?.createCustomVoice || !activeTake || !voiceName.trim() || saving) {
      return;
    }
    if (
      activeTake.durationSec < VOICE_MIN_DURATION_SEC ||
      activeTake.durationSec > VOICE_MAX_DURATION_SEC
    ) {
      setWorkspaceError(
        `Audio clip must be between ${VOICE_MIN_DURATION_SEC} and ${VOICE_MAX_DURATION_SEC} seconds to save.`,
      );
      return;
    }
    setSaving(true);
    setWorkspaceError(null);
    try {
      const transcript = cloneTranscript.trim();
      const refText =
        activeTake.source === "designed"
          ? activeTake.refText
          : transcript.length > 0
            ? transcript
            : undefined;
      await bridge.createCustomVoice({
        name: voiceName.trim(),
        language: voiceLanguage,
        source: activeTake.source,
        ...(activeTake.source === "designed" && activeTake.description
          ? { description: activeTake.description }
          : {}),
        ...(refText ? { refText } : {}),
        wavBytes: activeTake.wavBytes,
      });
      stopTakePlayback();
      if (!mountedRef.current) {
        return;
      }
      setActiveTake(null);
      setVoiceName("");
      if (activeTake.source === "cloned") {
        setCloneTranscript("");
      }
      setSavedFlash(true);
      if (savedFlashTimerRef.current) {
        clearTimeout(savedFlashTimerRef.current);
      }
      savedFlashTimerRef.current = setTimeout(() => {
        if (mountedRef.current) {
          setSavedFlash(false);
        }
      }, 1500);
      await refreshVoices();
    } catch (err) {
      if (mountedRef.current) {
        setWorkspaceError(err instanceof Error ? err.message : "Failed to save Custom Voice.");
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  const downloadPercent = Math.min(100, Math.max(0, Math.round(voiceDesignDownload?.percent ?? 0)));
  const showDownloadBar =
    voiceDesignDownload?.state === "downloading" || voiceDesignDownload?.state === "loading";
  const takeDurationValid =
    activeTake !== null &&
    activeTake.durationSec >= VOICE_MIN_DURATION_SEC &&
    activeTake.durationSec <= VOICE_MAX_DURATION_SEC;
  const canSaveVoice = Boolean(
    bridge?.createCustomVoice && takeDurationValid && voiceName.trim() && !saving,
  );
  const activeVoice = voices.find((voice) => isVoiceActive(voice)) ?? null;

  return (
    <section
      aria-label="Voice Design"
      className="w-full max-w-[660px] mx-auto flex flex-col gap-gutter-md pb-10"
    >
      <header className="flex items-center justify-between gap-gutter-sm">
        <h1 className="font-headline text-[24px] leading-tight font-bold text-on-surface text-balance m-0">
          Voice Design
        </h1>
        {activeVoice ? (
          <span className="sr-only font-label text-label-md">Read-Aloud · {activeVoice.name}</span>
        ) : null}
      </header>

      {/* Borderless SAVED VOICES grid matching Stitch Voice Design — B */}
      <section
        aria-label="Saved Voices"
        data-testid="saved-voices-section"
        className="flex flex-col gap-1.5"
      >
        <button
          type="button"
          onClick={() => setSavedOpen((prev) => !prev)}
          aria-expanded={savedOpen}
          aria-controls="saved-voices-grid"
          className="w-full px-1 py-0.5 flex items-center justify-between gap-gutter-sm text-left cursor-pointer group focus-visible:outline-2 focus-visible:outline-primary rounded-sm"
        >
          <span className="font-label text-[11px] leading-none tracking-wider font-semibold uppercase text-on-surface-variant group-hover:text-on-surface transition-colors duration-state-change">
            SAVED VOICES
          </span>
          <Icon
            icon={savedOpen ? ChevronDown : ChevronRight}
            size="sm"
            className="text-on-surface-variant group-hover:text-on-surface transition-colors duration-state-change"
          />
        </button>

        <div id="saved-voices-grid" hidden={!savedOpen}>
          {voices.length === 0 ? (
            <div className="rounded-control border border-dashed border-outline-variant/80 px-3 py-2.5 font-ui text-[12px] text-on-surface-variant">
              No saved Custom Voices yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {voices.map((voice) => {
                const active = isVoiceActive(voice);
                return (
                  <button
                    key={voice.id}
                    type="button"
                    onClick={() => setSelectedVoice(voice)}
                    className="tq-voice-card w-full text-left p-2 flex items-center gap-2 group cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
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
                        <span className="font-title text-[13px] leading-snug font-semibold text-on-surface truncate">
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
                        <span className="font-ui text-[12px] leading-tight truncate">
                          {getLanguageLabel(voice.language)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Card 1: Clone from Audio */}
      <VoiceCollapsibleCard
        title="Clone from Audio"
        icon={Mic}
        open={cloneOpen}
        onOpenChange={setCloneOpen}
        testId="clone-from-audio-section"
      >
        <div className="flex flex-col gap-1">
          <span className="inline-flex items-center gap-1 font-label text-[12px] leading-tight font-semibold text-on-surface">
            <Icon icon={FileAudio} size="xs" className="text-on-surface-variant" />
            <span>Reference Audio</span>
          </span>
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDropAudio}
            className={cn(
              "rounded-control bg-transparent border border-dashed px-3 py-2 flex flex-wrap items-center justify-between gap-2 transition-colors duration-state-change",
              dragActive ? "border-primary bg-primary/5" : "border-outline-variant/80",
            )}
          >
            <div className="flex items-center gap-2 min-w-0">
              {recording ? (
                <>
                  <span className="font-ui text-[13px] leading-snug text-on-surface">
                    Recording sample…
                  </span>
                  <span className="font-mono text-[11px] leading-none tabular-nums text-primary">
                    {formatDurationClock(recordElapsedSec)}
                  </span>
                </>
              ) : activeTake?.source === "cloned" ? (
                <>
                  <span className="font-ui text-[13px] leading-snug text-on-surface truncate">
                    {activeTake.originLabel}
                  </span>
                  <span className="font-mono text-[11px] leading-none tabular-nums text-on-surface-variant">
                    {formatDurationClock(activeTake.durationSec)}
                  </span>
                </>
              ) : (
                <>
                  <span className="font-ui text-[13px] leading-snug text-on-surface-variant">
                    Drop audio or record a sample
                  </span>
                  <span className="font-mono text-[11px] leading-none tabular-nums text-on-surface-variant">
                    Max 10MB
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept=".wav,.mp3,.m4a,.flac,.ogg,.webm,audio/*"
                aria-label="Upload audio clip"
                className="hidden"
                onChange={(event) => void handleUploadFile(event)}
              />
              <button
                type="button"
                disabled={recording}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-control bg-transparent border-0 hover:bg-surface-low/70 dark:hover:bg-surface-container/70 font-label text-[12px] leading-tight font-medium text-on-surface hover:text-primary transition-colors duration-state-change cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
              >
                <Icon icon={Upload} size="xs" />
                <span>Upload</span>
              </button>
              <button
                type="button"
                onClick={() => void handleToggleRecording()}
                className={cn(
                  "inline-flex items-center gap-1 px-2 py-1 rounded-control bg-transparent border-0 hover:bg-surface-low/70 dark:hover:bg-surface-container/70 font-label text-[12px] leading-tight font-medium transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
                  recording ? "text-error" : "text-on-surface hover:text-primary",
                )}
              >
                <Icon icon={recording ? Square : Mic} size="xs" />
                <span>{recording ? `Stop (${recordElapsedSec} s)` : "Record"}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="clone-voice-transcript"
            className="inline-flex items-center gap-1 font-label text-[12px] leading-tight font-semibold text-on-surface"
          >
            <Icon icon={FileText} size="xs" className="text-on-surface-variant" />
            <span>Spoken Transcript</span>
          </label>
          <div className="w-full rounded-control bg-surface-card dark:bg-surface-container border border-outline-variant/80 focus-within:border-primary px-3 py-2 transition-colors duration-state-change">
            <textarea
              id="clone-voice-transcript"
              rows={2}
              value={cloneTranscript}
              placeholder="Optional: exact words spoken in the reference recording..."
              onChange={(event) => setCloneTranscript(event.target.value)}
              className="w-full border-0 bg-transparent p-0 font-ui text-[13px] leading-snug text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none resize-none"
            />
          </div>
        </div>
      </VoiceCollapsibleCard>

      {/* Card 2: Voice Design */}
      <VoiceCollapsibleCard
        title="Voice Design"
        icon={AudioLines}
        open={designOpen}
        onOpenChange={setDesignOpen}
        testId="design-from-prompt-section"
      >
        <div className="flex flex-col gap-1">
          <label
            htmlFor="design-voice-description"
            className="inline-flex items-center gap-1 font-label text-[12px] leading-tight font-semibold text-on-surface"
          >
            <Icon icon={Mic} size="xs" className="text-on-surface-variant" />
            <span>Voice Description</span>
          </label>
          <div className="w-full rounded-control bg-surface-card dark:bg-surface-container border border-outline-variant/80 focus-within:border-primary px-3 py-2 flex flex-col gap-2 transition-colors duration-state-change">
            <textarea
              id="design-voice-description"
              rows={2}
              value={designDescription}
              placeholder="What should the voice sound like?"
              onChange={(event) => setDesignDescription(event.target.value)}
              className="w-full border-0 bg-transparent p-0 font-ui text-[13px] leading-snug text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none resize-none"
            />

            {designDescription.trim().length === 0 ? (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                {VOICE_PROMPT_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setDesignDescription(preset.prompt);
                      if (!voiceName.trim()) {
                        setVoiceName(preset.label);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-transparent border border-dotted border-outline-variant font-label text-[11px] leading-tight font-medium text-on-surface-variant hover:text-on-surface hover:border-outline transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <Icon icon={preset.icon} size={13} />
                    <span>{preset.label}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-gutter-sm items-start">
          <div className="sm:col-span-8 flex flex-col gap-1">
            <label
              htmlFor="design-preview-sentence"
              className="inline-flex items-center gap-1 font-label text-[12px] leading-tight font-semibold text-on-surface"
            >
              <Icon icon={Type} size="xs" className="text-on-surface-variant" />
              <span>Preview Sentence</span>
            </label>
            <input
              id="design-preview-sentence"
              type="text"
              value={previewSentence}
              onChange={(event) => setPreviewSentence(event.target.value)}
              className="w-full rounded-control bg-surface-card dark:bg-surface-container border border-outline-variant/80 focus:border-primary px-2.5 py-1.5 font-ui text-[13px] leading-snug text-on-surface focus:outline-none transition-colors duration-state-change"
            />
          </div>

          <div className="sm:col-span-4 flex flex-col gap-1">
            <label
              htmlFor="design-voice-language"
              className="inline-flex items-center gap-1 font-label text-[12px] leading-tight font-semibold text-on-surface"
            >
              <Icon icon={Globe} size="xs" className="text-on-surface-variant" />
              <span>Language</span>
            </label>
            <div className="relative flex items-center rounded-control bg-surface-card dark:bg-surface-container border border-outline-variant/80 focus-within:border-primary transition-colors duration-state-change">
              <span className="pl-2 flex items-center shrink-0 pointer-events-none">
                <LanguageFlag language={voiceLanguage} className="w-3.5 h-3.5" />
              </span>
              <select
                id="design-voice-language"
                value={voiceLanguage}
                onChange={(event) => setVoiceLanguage(event.target.value)}
                className="w-full border-0 bg-transparent pl-1.5 pr-2 py-1.5 font-ui text-[13px] leading-snug text-on-surface focus:outline-none cursor-pointer"
              >
                {VOICE_LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </VoiceCollapsibleCard>

      {/* Card 3: Preview & Save */}
      <VoiceCollapsibleCard
        title="Preview & Save"
        icon={Headphones}
        open={previewSaveOpen}
        onOpenChange={setPreviewSaveOpen}
        testId="preview-save-section"
      >
        <div className="rounded-control bg-transparent border border-outline-variant/80 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <button
              type="button"
              disabled={!activeTake}
              onClick={() => void handleToggleTakePlayback()}
              aria-label={takePlaying ? "Pause audition take" : "Play audition take"}
              className="w-7 h-7 bg-transparent border-0 text-on-surface-variant hover:text-primary inline-flex items-center justify-center shrink-0 transition-colors duration-state-change cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary rounded-sm"
            >
              <Icon icon={takePlaying ? Pause : Play} size="sm" />
            </button>

            <WaveformBars count={12} playing={takePlaying} muted={!activeTake} />

            <span className="font-mono text-[11px] leading-none tabular-nums text-on-surface-variant shrink-0">
              {formatDurationClock(activeTake?.durationSec ?? 0)}
            </span>
          </div>

          <button
            type="button"
            disabled={!bridge?.previewVoiceDesign || designBusy}
            onClick={() => void handleGeneratePreview()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-control bg-transparent border-0 hover:bg-surface-low/70 dark:hover:bg-surface-container/70 font-label text-[12px] leading-tight font-medium text-on-surface hover:text-primary transition-colors duration-state-change shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Icon icon={AudioLines} size="xs" />
            <span>{designBusy ? "Synthesizing…" : "Generate Preview"}</span>
          </button>
        </div>

        {showDownloadBar ? (
          <div className="rounded-control border border-outline-variant bg-surface-container/60 px-3 py-2 flex items-center gap-gutter-sm">
            <ProgressBar
              value={downloadPercent}
              max={100}
              aria-label="Voice Design model download progress"
              label={
                voiceDesignDownload?.state === "loading"
                  ? "Loading VoiceDesign…"
                  : `Downloading VoiceDesign… ${downloadPercent}%`
              }
              className="flex-1 min-w-0"
            />
            <Button
              variant="utility"
              size="sm"
              disabled={!bridge?.cancelModelDownload}
              onClick={() => void handleCancelVoiceDesignDownload()}
              className="rounded-control"
            >
              Cancel
            </Button>
          </div>
        ) : null}

        <div className="flex flex-col gap-1">
          <label
            htmlFor="voice-name-input"
            className="inline-flex items-center gap-1 font-label text-[12px] leading-tight font-semibold text-on-surface"
          >
            <Icon icon={Tag} size="xs" className="text-on-surface-variant" />
            <span>Voice Name</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-0 rounded-control bg-surface-card dark:bg-surface-container border border-outline-variant/80 focus-within:border-primary px-3 py-2 transition-colors duration-state-change">
              <input
                id="voice-name-input"
                type="text"
                value={voiceName}
                placeholder="What should the voice be called?"
                onChange={(event) => setVoiceName(event.target.value)}
                className="w-full border-0 bg-transparent p-0 font-ui text-[13px] leading-snug text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none"
              />
            </div>
            <Button
              variant="primary"
              size="sm"
              disabled={!canSaveVoice}
              onClick={() => void handleSaveVoice()}
              className="rounded-control px-3 py-2 text-[12px] leading-tight font-semibold shrink-0"
            >
              <Icon icon={Save} size="xs" />
              <span>{saving ? "Saving…" : savedFlash ? "Saved" : "Save"}</span>
            </Button>
          </div>
        </div>

        {workspaceError ? (
          <p role="alert" className="font-ui text-[13px] leading-snug text-error m-0">
            {workspaceError}
          </p>
        ) : null}
      </VoiceCollapsibleCard>

      <SavedVoiceModal
        voice={selectedVoice}
        open={selectedVoice !== null}
        isActive={selectedVoice ? isVoiceActive(selectedVoice) : false}
        onClose={() => setSelectedVoice(null)}
        onActivate={async (voice) => {
          await activateCustomVoice(voice);
        }}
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
            throw new Error("Audio playback bridge is unavailable.");
          }
          return bridge.getCustomVoiceAudio(voiceId);
        }}
      />
    </section>
  );
}
