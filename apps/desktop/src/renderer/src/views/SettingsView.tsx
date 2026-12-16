import {
  Badge,
  Card,
  Cpu,
  Icon,
  Input,
  Mic,
  Search,
  Settings,
  SlidersHorizontal,
  Text,
  Volume2,
  cn,
} from "@tranquility/design-system";
import type {
  AppSettings,
  DesktopAppState,
  ModelStateResponse,
  OverlayPhase,
  PartialAppSettings,
  PlaybackStatus,
  ProviderKind,
  TTSControlAction,
  TranquilityBridge,
} from "@tranquility/shared";
import { useEffect, useState } from "react";
import { DictationSection } from "./settings/DictationSection.js";
import { GeneralSection } from "./settings/GeneralSection.js";
import { ReadAloudSection } from "./settings/ReadAloudSection.js";
import { WorkerStatusSection } from "./settings/WorkerStatusSection.js";
import { collectSchemaSearchTerms, matchesSearch } from "./settings/search.js";
import { permissionTone } from "./settings/status.js";

export interface SettingsViewProps {
  bridge?: TranquilityBridge;
  settings: AppSettings;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
}

type SettingsCategoryId = "all" | "worker" | "general" | "stt" | "tts";

const CATEGORIES: ReadonlyArray<{
  id: SettingsCategoryId;
  label: string;
  icon: typeof Settings;
}> = [
  { id: "all", label: "All Settings", icon: SlidersHorizontal },
  { id: "worker", label: "Worker & Status", icon: Cpu },
  { id: "general", label: "General", icon: Settings },
  { id: "stt", label: "Dictation (STT)", icon: Mic },
  { id: "tts", label: "Read-Aloud (TTS)", icon: Volume2 },
];

const DEFAULT_DESKTOP_STATE: DesktopAppState = {
  workerConnected: false,
  workerHealth: null,
  providers: { stt: [], tts: [] },
  overlay: {
    phase: "idle",
    subtitle: null,
    sessionId: null,
    sentenceIndex: null,
    totalSentences: null,
    activeWord: null,
    errorMessage: null,
  },
  permissions: {
    microphone: "prompt",
    accessibility: "prompt",
  },
};

function playbackStatusToPhase(status: PlaybackStatus): OverlayPhase {
  if (status === "speaking" || status === "paused" || status === "error") {
    return status;
  }
  return "idle";
}

/**
 * Settings workspace for worker telemetry, general preferences, Dictation, and Read-Aloud.
 */
export function SettingsView({ bridge, settings, onUpdateSettings }: SettingsViewProps) {
  const [desktopState, setDesktopState] = useState<DesktopAppState>(DEFAULT_DESKTOP_STATE);
  const [refreshingWorker, setRefreshingWorker] = useState(false);
  const [busyModels, setBusyModels] = useState<Record<ProviderKind, boolean>>({
    stt: false,
    tts: false,
  });
  const [cacheBusy, setCacheBusy] = useState(false);
  const [playbackBusy, setPlaybackBusy] = useState(false);
  const [localPlayback, setLocalPlayback] = useState<{
    phase: OverlayPhase;
    sessionId: string | null;
  } | null>(null);
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [openSections, setOpenSections] = useState<
    Record<Exclude<SettingsCategoryId, "all">, boolean>
  >({
    worker: true,
    general: true,
    stt: true,
    tts: true,
  });

  useEffect(() => {
    if (!bridge) {
      return;
    }

    let active = true;
    if (typeof bridge.getState === "function") {
      void bridge
        .getState()
        .then((nextState) => {
          if (active && nextState) {
            setDesktopState(nextState);
          }
        })
        .catch(() => {});
    }

    const unsubscribe =
      typeof bridge.onStateChanged === "function"
        ? bridge.onStateChanged((nextState) => {
            if (active && nextState) {
              setDesktopState(nextState);
              setLocalPlayback(null);
            }
          })
        : undefined;

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [bridge]);

  const normalizedQuery = searchQuery.trim();
  const isSearching = normalizedQuery.length > 0;

  const workerTitleMatch = matchesSearch(
    searchQuery,
    "Inference Worker & System Status",
    "Worker & Status",
  );
  const generalTitleMatch = matchesSearch(searchQuery, "General Preferences", "General");
  const sttTitleMatch = matchesSearch(searchQuery, "Dictation (Speech-to-Text)", "Dictation (STT)");
  const ttsTitleMatch = matchesSearch(
    searchQuery,
    "Read-Aloud (Text-to-Speech)",
    "Read-Aloud (TTS)",
  );

  const workerMatches =
    workerTitleMatch ||
    matchesSearch(
      searchQuery,
      "Refresh Worker",
      "Worker PID",
      "Runtime Mode",
      "Active STT",
      "Active TTS",
      "Permissions",
      "Microphone",
      "Accessibility",
    );

  const generalRowTerms = {
    dockMode: ["Dock / Taskbar Visibility", "dock mode", "menu bar"],
    theme: ["Appearance Theme", "light", "dark", "system"],
    startMinimized: ["Start minimized to menu bar", "tray"],
    showOverlay: ["Show floating status overlay", "Overlay Pill"],
    launchAtLogin: ["Launch at login"],
  } as const;

  const generalMatches =
    generalTitleMatch ||
    Object.values(generalRowTerms).some((terms) => matchesSearch(searchQuery, ...terms));

  const sttProvider = desktopState.providers.stt.find((p) => p.id === settings.stt.providerId);
  const sttModel = sttProvider?.models.find((m) => m.id === settings.stt.modelId);
  const sttSchemaTerms = collectSchemaSearchTerms(sttProvider, sttModel);
  const sttMatches =
    sttTitleMatch ||
    matchesSearch(
      searchQuery,
      "Load STT Model",
      "Unload",
      "Provider",
      "Model",
      "Language",
      "Activation Mode",
      "Hold to talk",
      "Toggle",
      "Mock Transcript Override",
      ...sttSchemaTerms,
    );

  const ttsProvider = desktopState.providers.tts.find((p) => p.id === settings.tts.providerId);
  const ttsModel = ttsProvider?.models.find((m) => m.id === settings.tts.modelId);
  const ttsSchemaTerms = collectSchemaSearchTerms(ttsProvider, ttsModel);
  const ttsMatches =
    ttsTitleMatch ||
    matchesSearch(
      searchQuery,
      "Load TTS Model",
      "Unload",
      "Speech Engine",
      "Provider",
      "Model",
      "Voice",
      "Delete Cache",
      "Cancel Download",
      "Style Instruction",
      "Speed",
      "Pitch",
      "Volume",
      "Sentence Pause",
      "Test Streaming Playback Queue",
      "Speak",
      "Pause",
      "Resume",
      "Skip",
      "Cancel",
      ...ttsSchemaTerms,
    );

  const sectionVisible = {
    worker: (activeCategory === "all" || activeCategory === "worker") && workerMatches,
    general: (activeCategory === "all" || activeCategory === "general") && generalMatches,
    stt: (activeCategory === "all" || activeCategory === "stt") && sttMatches,
    tts: (activeCategory === "all" || activeCategory === "tts") && ttsMatches,
  };

  const anySectionVisible =
    sectionVisible.worker || sectionVisible.general || sectionVisible.stt || sectionVisible.tts;

  const setSectionOpen = (section: Exclude<SettingsCategoryId, "all">, open: boolean) => {
    setOpenSections((prev) => ({ ...prev, [section]: open }));
  };

  const handleRefreshWorker = async () => {
    if (!bridge || typeof bridge.refreshWorker !== "function" || refreshingWorker) {
      return;
    }
    setRefreshingWorker(true);
    try {
      const nextState = await bridge.refreshWorker();
      if (nextState) {
        setDesktopState(nextState);
      }
    } catch {
      // Preserve last known state if worker refresh fails.
    } finally {
      setRefreshingWorker(false);
    }
  };

  const applyModelState = (response: ModelStateResponse) => {
    setDesktopState((prev) => {
      const slot = {
        provider_id: response.provider_id,
        model_id: response.model_id,
        state: response.state,
        error_message: response.error_message,
      };
      const nextHealth = prev.workerHealth
        ? {
            ...prev.workerHealth,
            active_stt: response.kind === "stt" ? slot : prev.workerHealth.active_stt,
            active_tts: response.kind === "tts" ? slot : prev.workerHealth.active_tts,
          }
        : null;
      return {
        ...prev,
        workerHealth: nextHealth,
      };
    });
  };

  const handleLoadModel = async (kind: ProviderKind) => {
    if (!bridge || typeof bridge.loadModel !== "function" || busyModels[kind]) {
      return;
    }
    setBusyModels((prev) => ({ ...prev, [kind]: true }));
    try {
      const request =
        kind === "stt"
          ? {
              kind,
              provider_id: settings.stt.providerId,
              model_id: settings.stt.modelId,
              config: settings.stt.providerConfig[settings.stt.providerId] ?? {},
            }
          : {
              kind,
              provider_id: settings.tts.providerId,
              model_id: settings.tts.modelId,
              config: settings.tts.providerConfig[settings.tts.providerId] ?? {},
            };
      const result = await bridge.loadModel(request);
      if (result) {
        applyModelState(result);
      }
    } catch {
      // Main process remains authoritative via onStateChanged.
    } finally {
      setBusyModels((prev) => ({ ...prev, [kind]: false }));
    }
  };

  const handleUnloadModel = async (kind: ProviderKind) => {
    if (!bridge || typeof bridge.unloadModel !== "function" || busyModels[kind]) {
      return;
    }
    setBusyModels((prev) => ({ ...prev, [kind]: true }));
    try {
      const result = await bridge.unloadModel({ kind });
      if (result) {
        applyModelState(result);
      }
    } catch {
      // Main process remains authoritative via onStateChanged.
    } finally {
      setBusyModels((prev) => ({ ...prev, [kind]: false }));
    }
  };

  const handleCancelDownload = async () => {
    if (!bridge || typeof bridge.cancelModelDownload !== "function") {
      return;
    }
    try {
      await bridge.cancelModelDownload({
        provider_id: settings.tts.providerId,
        model_id: settings.tts.modelId,
      });
    } catch {
      // Main process remains authoritative via onStateChanged.
    }
  };

  const handleDeleteCache = async () => {
    if (!bridge || typeof bridge.deleteModelCache !== "function" || cacheBusy) {
      return;
    }
    setCacheBusy(true);
    try {
      await bridge.deleteModelCache({
        provider_id: settings.tts.providerId,
        model_id: settings.tts.modelId,
      });
    } catch {
      // Main process remains authoritative via onStateChanged.
    } finally {
      setCacheBusy(false);
    }
  };

  const activePlaybackPhase = localPlayback?.phase ?? desktopState.overlay.phase;
  const activeSessionId = localPlayback?.sessionId ?? desktopState.overlay.sessionId;
  const ttsDownloadProgress =
    desktopState.modelDownloads?.[`${settings.tts.providerId}:${settings.tts.modelId}`] ?? null;

  const handleSpeak = async (text: string) => {
    if (!bridge || typeof bridge.speak !== "function" || playbackBusy) {
      return;
    }
    setPlaybackBusy(true);
    try {
      const providerConfig = settings.tts.providerConfig[settings.tts.providerId] ?? {};
      const rawInstruct = providerConfig.instruct;
      const instruct =
        typeof rawInstruct === "string" && rawInstruct.trim().length > 0
          ? rawInstruct.trim()
          : undefined;
      const response = await bridge.speak({
        text,
        voice_id: settings.tts.voiceId,
        speed: settings.tts.speed,
        pitch: settings.tts.pitch,
        volume: settings.tts.volume,
        sentence_pause_ms: settings.tts.sentencePauseMs,
        ...(instruct ? { instruct } : {}),
        options: providerConfig,
      });
      if (response) {
        setLocalPlayback({
          phase: "speaking",
          sessionId: response.session_id,
        });
      }
    } catch {
      // Main process remains authoritative via onStateChanged.
    } finally {
      setPlaybackBusy(false);
    }
  };

  const handleControlSpeech = async (action: TTSControlAction) => {
    if (!bridge || typeof bridge.controlSpeech !== "function" || playbackBusy) {
      return;
    }
    setPlaybackBusy(true);
    try {
      const response = await bridge.controlSpeech({
        action,
        ...(activeSessionId ? { session_id: activeSessionId } : {}),
      });
      if (response) {
        const nextPhase = playbackStatusToPhase(response.status);
        setLocalPlayback({
          phase: nextPhase,
          sessionId: nextPhase === "idle" ? null : response.session_id,
        });
      }
    } catch {
      // Main process remains authoritative via onStateChanged.
    } finally {
      setPlaybackBusy(false);
    }
  };

  return (
    <section aria-label="Settings" className="max-w-5xl flex flex-col gap-gutter-lg">
      <div>
        <Text as="h1" variant="headline-md">
          Settings
        </Text>
        <Text variant="ui-md" tone="muted">
          Worker telemetry, general preferences, Dictation, and Read-Aloud configuration.
        </Text>
      </div>

      <div className="flex flex-col md:flex-row gap-gutter-lg items-start">
        <aside className="w-full md:w-64 shrink-0 flex flex-col gap-gutter-md">
          <nav
            aria-label="Settings categories"
            className="rounded-lg border border-outline-variant bg-surface-container-low p-gutter-md flex flex-col gap-gutter-md"
          >
            <div className="relative flex items-center">
              <Icon
                icon={Search}
                size="sm"
                className="pointer-events-none absolute left-3 text-on-surface-variant"
              />
              <Input
                aria-label="Search settings"
                placeholder="Search settings…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="pl-9"
              />
            </div>

            <div className="flex flex-col gap-gutter-xs">
              {CATEGORIES.map((category) => {
                const isActive = activeCategory === category.id;
                return (
                  <button
                    key={category.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => {
                      setActiveCategory(category.id);
                      if (category.id !== "all") {
                        setSectionOpen(category.id, true);
                      }
                    }}
                    className={cn(
                      "w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-2 text-left",
                      "font-ui text-ui-md transition-colors duration-state-change ease-state-change cursor-pointer",
                      "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                      isActive
                        ? "bg-primary-container text-on-primary-container"
                        : "text-on-surface hover:bg-surface-container",
                    )}
                  >
                    <Icon icon={category.icon} size="sm" />
                    <span className="truncate">{category.label}</span>
                  </button>
                );
              })}
            </div>

            <section
              aria-label="Permissions"
              className="pt-gutter-sm border-t border-outline-variant flex flex-col gap-gutter-xs"
            >
              <Text as="h2" variant="label-md" tone="muted">
                Permissions
              </Text>
              <div className="flex items-center justify-between gap-gutter-sm">
                <Text as="span" variant="ui-md">
                  Microphone
                </Text>
                <Badge variant="status" tone={permissionTone(desktopState.permissions.microphone)}>
                  {desktopState.permissions.microphone}
                </Badge>
              </div>
              <div className="flex items-center justify-between gap-gutter-sm">
                <Text as="span" variant="ui-md">
                  Accessibility
                </Text>
                <Badge
                  variant="status"
                  tone={permissionTone(desktopState.permissions.accessibility)}
                >
                  {desktopState.permissions.accessibility}
                </Badge>
              </div>
            </section>
          </nav>
        </aside>

        <div className="flex-1 min-w-0 w-full flex flex-col gap-gutter-md">
          {!anySectionVisible ? (
            <Card>
              <Text variant="ui-md" tone="muted">
                No settings match &ldquo;{normalizedQuery}&rdquo;.
              </Text>
            </Card>
          ) : null}

          {sectionVisible.worker && (
            <WorkerStatusSection
              state={desktopState}
              open={isSearching ? true : openSections.worker}
              onOpenChange={(open) => setSectionOpen("worker", open)}
              searchQuery={searchQuery}
              sectionMatches={workerTitleMatch}
              refreshing={refreshingWorker}
              onRefreshWorker={() => void handleRefreshWorker()}
            />
          )}

          {sectionVisible.general && (
            <GeneralSection
              settings={settings}
              open={isSearching ? true : openSections.general}
              onOpenChange={(open) => setSectionOpen("general", open)}
              searchQuery={searchQuery}
              sectionMatches={generalTitleMatch}
              onUpdateSettings={onUpdateSettings}
            />
          )}

          {sectionVisible.stt && (
            <DictationSection
              settings={settings}
              providers={desktopState.providers.stt}
              activeSlot={desktopState.workerHealth?.active_stt ?? null}
              mockMode={Boolean(desktopState.workerHealth?.mock_mode)}
              open={isSearching ? true : openSections.stt}
              onOpenChange={(open) => setSectionOpen("stt", open)}
              searchQuery={searchQuery}
              sectionMatches={sttTitleMatch}
              modelBusy={busyModels.stt}
              onUpdateSettings={onUpdateSettings}
              onLoadModel={() => void handleLoadModel("stt")}
              onUnloadModel={() => void handleUnloadModel("stt")}
            />
          )}

          {sectionVisible.tts && (
            <ReadAloudSection
              settings={settings}
              providers={desktopState.providers.tts}
              activeSlot={desktopState.workerHealth?.active_tts ?? null}
              downloadProgress={ttsDownloadProgress}
              playbackPhase={activePlaybackPhase}
              hasBridge={Boolean(bridge)}
              open={isSearching ? true : openSections.tts}
              onOpenChange={(open) => setSectionOpen("tts", open)}
              searchQuery={searchQuery}
              sectionMatches={ttsTitleMatch}
              modelBusy={busyModels.tts}
              cacheBusy={cacheBusy}
              playbackBusy={playbackBusy}
              onUpdateSettings={onUpdateSettings}
              onLoadModel={() => void handleLoadModel("tts")}
              onUnloadModel={() => void handleUnloadModel("tts")}
              onCancelDownload={() => void handleCancelDownload()}
              onDeleteCache={() => void handleDeleteCache()}
              onSpeak={(text) => void handleSpeak(text)}
              onControlSpeech={(action) => void handleControlSpeech(action)}
            />
          )}
        </div>
      </div>
    </section>
  );
}
