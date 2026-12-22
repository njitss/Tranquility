import {
  type AppSettings,
  CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  CUSTOM_VOICE_DESIGN_MODEL_ID,
  CUSTOM_VOICE_DESIGN_PROVIDER_ID,
  CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
  CUSTOM_VOICE_IMPORT_FAILED_MESSAGE,
  type CustomVoice,
  type CustomVoiceImportOutcome,
  type DesktopAppState,
  type ModelDownloadProgressEvent,
  type PartialAppSettings,
  type TranquilityBridge,
  customVoiceImportApplied,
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
import { CloneFromAudioCard } from "./voice-design/CloneFromAudioCard.js";
import { PreviewSaveCard } from "./voice-design/PreviewSaveCard.js";
import { SavedVoiceModal } from "./voice-design/SavedVoiceModal.js";
import { SavedVoicesSection } from "./voice-design/SavedVoicesSection.js";
import { VoicePromptCard } from "./voice-design/VoicePromptCard.js";
import type { VoiceTransferFeedback } from "./voice-design/VoiceTransferFeedbackNotice.js";
import type { ActiveVoiceTake } from "./voice-design/types.js";

const VOICE_DESIGN_DOWNLOAD_KEY = `${CUSTOM_VOICE_DESIGN_PROVIDER_ID}:${CUSTOM_VOICE_DESIGN_MODEL_ID}`;

const DEFAULT_PREVIEW_SENTENCE =
  "In a quiet library, every well-turned phrase settles clearly on the ear.";

function formatImportOutcomeMessage(outcome: CustomVoiceImportOutcome): string {
  switch (outcome.status) {
    case "imported":
      return `“${outcome.voiceName}” was imported from “${outcome.fileName}”.`;
    case "imported-copy":
      return `“${outcome.voiceName}” was imported as a new copy from “${outcome.fileName}”.`;
    case "skipped-identical":
      return `“${outcome.voiceName}” is already saved; “${outcome.fileName}” was skipped.`;
    case "rejected":
      return `“${outcome.fileName}” couldn't be imported: ${outcome.message}`;
  }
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
  const [voiceFeedback, setVoiceFeedback] = useState<VoiceTransferFeedback | null>(null);
  const [importingVoices, setImportingVoices] = useState(false);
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
    const unsubLibrary =
      typeof bridge.onLibraryChanged === "function"
        ? bridge.onLibraryChanged((event) => {
            if (event.kind === "library") {
              void refreshVoices();
            }
          })
        : undefined;
    return () => {
      active = false;
      unsubState?.();
      unsubLibrary?.();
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
        (settings.tts.providerId === CUSTOM_VOICE_BASE_PROVIDER_ID ||
          settings.tts.providerId === "mock-tts") &&
        settings.tts.voiceId === voice.id,
    );

  const activateCustomVoice = async (voice: CustomVoice) => {
    const hasBaseEngine = desktopState?.providers.tts.some(
      (provider) => provider.id === CUSTOM_VOICE_BASE_PROVIDER_ID,
    );
    const useMockEngine = Boolean(desktopState?.workerHealth?.mock_mode && !hasBaseEngine);
    const preservedBaseModelId =
      settings?.tts.providerId === CUSTOM_VOICE_BASE_PROVIDER_ID && settings.tts.modelId
        ? settings.tts.modelId
        : CUSTOM_VOICE_BASE_1_7B_MODEL_ID;
    await onUpdateSettings({
      tts: useMockEngine
        ? {
            providerId: "mock-tts",
            modelId: "mock-tts-qwen-warm",
            voiceId: voice.id,
          }
        : {
            providerId: CUSTOM_VOICE_BASE_PROVIDER_ID,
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
        provider_id: CUSTOM_VOICE_DESIGN_PROVIDER_ID,
        model_id: CUSTOM_VOICE_DESIGN_MODEL_ID,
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

  const handleExportVoice = async (voice: CustomVoice) => {
    if (!bridge?.exportCustomVoice) {
      setVoiceFeedback({ tone: "error", messages: ["Export is unavailable."] });
      return;
    }
    setVoiceFeedback(null);
    try {
      const result = await bridge.exportCustomVoice(voice.id);
      if (!mountedRef.current) {
        return;
      }
      if (result.status === "exported") {
        setVoiceFeedback({ tone: "status", messages: [`“${voice.name}” was exported.`] });
      } else if (result.status === "cancelled") {
        setVoiceFeedback({ tone: "status", messages: ["Export cancelled."] });
      } else {
        setVoiceFeedback({ tone: "error", messages: [result.message] });
      }
    } catch {
      if (mountedRef.current) {
        setVoiceFeedback({
          tone: "error",
          messages: [CUSTOM_VOICE_EXPORT_FAILED_MESSAGE],
        });
      }
    }
  };

  const handleImportVoices = async () => {
    if (!bridge?.importCustomVoices) {
      setVoiceFeedback({ tone: "error", messages: ["Import is unavailable."] });
      return;
    }
    if (importingVoices) {
      return;
    }
    setVoiceFeedback(null);
    setImportingVoices(true);
    try {
      const result = await bridge.importCustomVoices();
      if (!mountedRef.current) {
        return;
      }
      if (result.status === "cancelled") {
        setVoiceFeedback({ tone: "status", messages: ["Import cancelled."] });
        return;
      }
      if (result.status === "error") {
        setVoiceFeedback({ tone: "error", messages: [result.message] });
        return;
      }
      if (result.outcomes.length === 0) {
        setVoiceFeedback({
          tone: "status",
          messages: ["No Custom Voices were imported."],
        });
        return;
      }
      const hasRejected = result.outcomes.some((outcome) => outcome.status === "rejected");
      setVoiceFeedback({
        tone: hasRejected ? "error" : "status",
        messages: result.outcomes.map(formatImportOutcomeMessage),
      });
      if (customVoiceImportApplied(result)) {
        await refreshVoices();
      }
    } catch {
      if (mountedRef.current) {
        setVoiceFeedback({
          tone: "error",
          messages: [CUSTOM_VOICE_IMPORT_FAILED_MESSAGE],
        });
      }
    } finally {
      if (mountedRef.current) {
        setImportingVoices(false);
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
  const modelAvailability =
    desktopState?.workerConnected === true
      ? {
          providers: desktopState.providers.tts,
          voiceDesignModelInstalled: desktopState.workerHealth?.voice_design_model_installed,
          mockMode: desktopState.workerHealth?.mock_mode === true,
        }
      : null;

  return (
    <section
      aria-label="Voice Design"
      className="w-full max-w-(--tq-layout-voice-design-max-width) mx-auto flex flex-col gap-gutter-md pb-10"
    >
      <header className="flex items-center justify-between gap-gutter-sm">
        <h1 className="font-headline text-headline-md leading-tight font-bold text-on-surface text-balance m-0">
          Voice Design
        </h1>
        {activeVoice ? (
          <span className="sr-only font-label text-label-md">Read-Aloud · {activeVoice.name}</span>
        ) : null}
      </header>

      <SavedVoicesSection
        voices={voices}
        modelAvailability={modelAvailability}
        open={savedOpen}
        onToggle={() => setSavedOpen((prev) => !prev)}
        isVoiceActive={isVoiceActive}
        onSelectVoice={(voice) => {
          setSelectedVoice(voice);
          setVoiceFeedback(null);
        }}
        onImportVoice={() => void handleImportVoices()}
        importing={importingVoices}
        feedback={selectedVoice ? null : voiceFeedback}
      />

      <CloneFromAudioCard
        open={cloneOpen}
        onOpenChange={setCloneOpen}
        recording={recording}
        recordElapsedSec={recordElapsedSec}
        activeTake={activeTake}
        dragActive={dragActive}
        onDragOver={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDropAudio}
        fileInputRef={fileInputRef}
        onUploadFile={(event) => void handleUploadFile(event)}
        onToggleRecording={() => void handleToggleRecording()}
        cloneTranscript={cloneTranscript}
        onCloneTranscriptChange={setCloneTranscript}
      />

      <VoicePromptCard
        open={designOpen}
        onOpenChange={setDesignOpen}
        designDescription={designDescription}
        onDesignDescriptionChange={setDesignDescription}
        onApplyPreset={(preset) => {
          setDesignDescription(preset.prompt);
          if (!voiceName.trim()) {
            setVoiceName(preset.label);
          }
        }}
        previewSentence={previewSentence}
        onPreviewSentenceChange={setPreviewSentence}
        voiceLanguage={voiceLanguage}
        onVoiceLanguageChange={setVoiceLanguage}
      />

      <PreviewSaveCard
        open={previewSaveOpen}
        onOpenChange={setPreviewSaveOpen}
        activeTake={activeTake}
        takePlaying={takePlaying}
        onToggleTakePlayback={() => void handleToggleTakePlayback()}
        designBusy={designBusy}
        canPreview={Boolean(bridge?.previewVoiceDesign)}
        onGeneratePreview={() => void handleGeneratePreview()}
        showDownloadBar={showDownloadBar}
        downloadPercent={downloadPercent}
        downloadLoading={voiceDesignDownload?.state === "loading"}
        onCancelDownload={() => void handleCancelVoiceDesignDownload()}
        canCancelDownload={Boolean(bridge?.cancelModelDownload)}
        voiceName={voiceName}
        onVoiceNameChange={setVoiceName}
        canSaveVoice={canSaveVoice}
        saving={saving}
        savedFlash={savedFlash}
        onSave={() => void handleSaveVoice()}
        workspaceError={workspaceError}
      />

      <SavedVoiceModal
        voice={selectedVoice}
        modelAvailability={modelAvailability}
        feedback={selectedVoice ? voiceFeedback : null}
        open={selectedVoice !== null}
        isActive={selectedVoice ? isVoiceActive(selectedVoice) : false}
        onClose={() => setSelectedVoice(null)}
        onActivate={async (voice) => {
          await activateCustomVoice(voice);
        }}
        onExport={(voice) => void handleExportVoice(voice)}
        onUpdate={async (patch) => {
          if (!bridge?.updateCustomVoice) {
            throw new Error("Custom Voice update bridge is unavailable.");
          }
          const updated = await bridge.updateCustomVoice(patch);
          setSelectedVoice(updated);
          await refreshVoices();
        }}
        onDelete={async (voiceId) => {
          if (!bridge?.deleteCustomVoice) {
            throw new Error("Custom Voice delete bridge is unavailable.");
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
