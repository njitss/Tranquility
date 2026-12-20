import { AlertCircle, Button, Card, Icon, Input, Search, Text } from "@tranquility/design-system";
import {
  type AppSettings,
  DEFAULT_DICTATION_STATUS,
  DEFAULT_READ_ALOUD_SHORTCUT_STATE,
  type DesktopAppState,
  type McpServerStatus,
  type ModelStateResponse,
  type OverlayPhase,
  type PartialAppSettings,
  STOPPED_MCP_SERVER_STATUS,
  type SyncConnectErrorReason,
  type SyncConnectResult,
  type SyncFolderCandidate,
  type SyncFolderPickResult,
  type SyncStateSnapshot,
  type TranquilityBridge,
  type UpdateStateSnapshot,
} from "@tranquility/shared";
import { useEffect, useState } from "react";
import { AppearanceSection } from "./settings/AppearanceSection.js";
import { DictationSection } from "./settings/DictationSection.js";
import { GeneralSection } from "./settings/GeneralSection.js";
import { ReadAloudSection } from "./settings/ReadAloudSection.js";
import { StorageSection } from "./settings/StorageSection.js";
import { collectSchemaSearchTerms, matchesSearch } from "./settings/search.js";

export interface SettingsViewProps {
  bridge?: TranquilityBridge;
  settings: AppSettings;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  updateState?: UpdateStateSnapshot;
  onCheckForUpdates?: () => Promise<void> | void;
  onOpenUpdateRelease?: () => Promise<void> | void;
}

type SettingsSectionKey = "general" | "appearance" | "storage" | "tts" | "stt";

const NOT_CONNECTED_SYNC_STATE: SyncStateSnapshot = {
  phase: "not-connected",
  connectedFolderPath: null,
  lastSyncedAt: null,
  pendingCount: 0,
  errorReason: null,
};

const STORAGE_SEARCH_TERMS = [
  "Storage",
  "Sync",
  "Syncing",
  "Synced",
  "Paused",
  "Pause",
  "Resume",
  "Disconnect",
  "Connect Folder",
  "Connected folder",
  "Sync folder",
  "iCloud",
  "iCloud Drive",
  "Google Drive",
  "CloudStorage",
  "OneDrive",
  "Dropbox",
  "Tranquility folder",
  "Folder",
  "Backup",
  "Back up",
  "Restore",
  "Library backup",
  "Export",
  "Import",
  "Last synced",
  "Downloading",
  "Pending",
] as const;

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
    speechRecognition: "prompt",
    inputMonitoring: "prompt",
    postEvent: "prompt",
  },
  readAloudShortcut: { ...DEFAULT_READ_ALOUD_SHORTCUT_STATE },
  dictation: { ...DEFAULT_DICTATION_STATUS },
};

/**
 * Single-column Zen Settings workspace for General, Read-Aloud, and Dictation preferences.
 */
export function SettingsView({
  bridge,
  settings,
  onUpdateSettings,
  updateState,
  onCheckForUpdates,
  onOpenUpdateRelease,
}: SettingsViewProps) {
  const [desktopState, setDesktopState] = useState<DesktopAppState>(DEFAULT_DESKTOP_STATE);
  const [refreshingWorker, setRefreshingWorker] = useState(false);
  const [ttsModelBusy, setTtsModelBusy] = useState(false);
  const [cacheBusy, setCacheBusy] = useState(false);
  const [playbackBusy, setPlaybackBusy] = useState(false);
  const [mcpServerStatus, setMcpServerStatus] =
    useState<McpServerStatus>(STOPPED_MCP_SERVER_STATUS);
  const [mcpServerRetrying, setMcpServerRetrying] = useState(false);
  const [mcpServerRegenerating, setMcpServerRegenerating] = useState(false);
  const [localPlayback, setLocalPlayback] = useState<{
    phase: OverlayPhase;
    sessionId: string | null;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [openSections, setOpenSections] = useState<Record<SettingsSectionKey, boolean>>({
    general: true,
    appearance: true,
    storage: true,
    tts: true,
    stt: true,
  });
  const [syncState, setSyncState] = useState<SyncStateSnapshot>(NOT_CONNECTED_SYNC_STATE);
  const [syncCandidates, setSyncCandidates] = useState<SyncFolderCandidate[]>([]);
  const [syncConnecting, setSyncConnecting] = useState(false);
  const [syncConnectError, setSyncConnectError] = useState<SyncConnectErrorReason | null>(null);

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

    const handleWindowFocus = () => {
      if (typeof bridge.refreshPermissions !== "function") {
        return;
      }
      void bridge
        .refreshPermissions()
        .then((nextState) => {
          if (active && nextState) {
            setDesktopState(nextState);
          }
        })
        .catch(() => {});
    };
    window.addEventListener("focus", handleWindowFocus);

    return () => {
      active = false;
      window.removeEventListener("focus", handleWindowFocus);
      unsubscribe?.();
    };
  }, [bridge]);

  useEffect(() => {
    if (!bridge) {
      return;
    }

    let active = true;
    if (typeof bridge.getSyncState === "function") {
      void bridge
        .getSyncState()
        .then((nextState) => {
          if (active && nextState) {
            setSyncState(nextState);
          }
        })
        .catch(() => {});
    }
    const unsubscribe =
      typeof bridge.onSyncStateChanged === "function"
        ? bridge.onSyncStateChanged((nextState) => {
            if (active && nextState) {
              setSyncState(nextState);
            }
          })
        : undefined;
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [bridge]);

  useEffect(() => {
    if (!bridge || typeof bridge.detectSyncFolders !== "function") {
      return;
    }
    let active = true;
    void bridge
      .detectSyncFolders()
      .then((candidates) => {
        if (active && candidates) {
          setSyncCandidates(candidates);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [bridge]);

  useEffect(() => {
    if (!bridge) {
      setMcpServerStatus(STOPPED_MCP_SERVER_STATUS);
      return;
    }

    let active = true;
    if (typeof bridge.getMcpServerStatus === "function") {
      void bridge
        .getMcpServerStatus()
        .then((status) => {
          if (active && status) {
            setMcpServerStatus(status);
          }
        })
        .catch(() => {});
    }
    const unsubscribe =
      typeof bridge.onMcpServerStatusChanged === "function"
        ? bridge.onMcpServerStatusChanged((status) => {
            if (active && status) {
              setMcpServerStatus(status);
            }
          })
        : undefined;
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [bridge]);

  const isWorkerConnected =
    desktopState.workerConnected && desktopState.workerHealth?.status === "ok";
  const normalizedQuery = searchQuery.trim();
  const isSearching = normalizedQuery.length > 0;

  const generalTitleMatch = matchesSearch(searchQuery, "General");
  const appearanceTitleMatch = matchesSearch(searchQuery, "Appearance");
  const storageTitleMatch = matchesSearch(searchQuery, "Storage");
  const ttsTitleMatch = matchesSearch(searchQuery, "Read-Aloud", "Text-to-Speech", "TTS");
  const sttTitleMatch = matchesSearch(searchQuery, "Dictation", "Speech-to-Text", "STT");

  const generalMatches =
    generalTitleMatch ||
    matchesSearch(
      searchQuery,
      "Window & Startup",
      "Dock & Menu Bar",
      "dock mode",
      "menu bar",
      "Launch at login",
      "Start minimized to menu bar",
      "tray",
      "Floating status overlay",
      "Overlay Pill",
      "Preload Read-Aloud Model",
      "preload",
      "Model",
      "memory",
      "Read-Aloud",
      "Speech Engine",
      "System Permissions",
      "Permissions",
      "Microphone",
      "Accessibility",
      "Read-Aloud Shortcut",
      "Read Aloud Shortcut",
      "Option+Fn",
      "Option+S",
      "Option S",
      "Globe/Fn",
      "Globe",
      "Fn",
      "Input Monitoring",
      "PostEvent",
      "Shortcut",
      "Capture",
      "Built-in MCP server",
      "MCP",
      "server",
      "Claude Code",
      "Cursor",
      "VS Code",
      "Copilot",
      "Codex",
      "Gemini",
      "Connect an AI client",
      "Streamable HTTP",
      "stdio",
      "tranquility-mcp",
      "token",
      "Updates",
      "Update",
      "Version",
      "Release notes",
      "GitHub",
      "Check for updates",
    );

  const appearanceMatches =
    appearanceTitleMatch ||
    matchesSearch(
      searchQuery,
      "App Appearance",
      "App Theme",
      "app theme",
      "theme",
      "color",
      "contrast",
      "preview",
      "custom theme",
      "palette",
      "swatch",
      "Light",
      "Dark",
      "System",
      "Custom",
    );

  const storageMatches = storageTitleMatch || matchesSearch(searchQuery, ...STORAGE_SEARCH_TERMS);

  const ttsProvider = desktopState.providers.tts.find((p) => p.id === settings.tts.providerId);
  const ttsModel = ttsProvider?.models.find((m) => m.id === settings.tts.modelId);
  const ttsSchemaTerms = collectSchemaSearchTerms(ttsProvider, ttsModel);
  const ttsMatches =
    ttsTitleMatch ||
    matchesSearch(
      searchQuery,
      "Speech Engine & Voice",
      "Load",
      "Unload",
      "Speech Engine",
      "Voice",
      "Delete Cache",
      "Cancel",
      "Style Instruction",
      "Prosody & Pacing",
      "Speed",
      "Pitch",
      "Volume",
      "Expressiveness",
      "Sentence Pause",
      "Test Playback",
      "Play",
      "Stop",
      ...ttsSchemaTerms,
    );

  const sttMatches =
    sttTitleMatch ||
    matchesSearch(searchQuery, "Coming soon", "On-device Dictation in development.");

  const anySectionVisible =
    generalMatches || appearanceMatches || storageMatches || ttsMatches || sttMatches;

  const setSectionOpen = (section: SettingsSectionKey, open: boolean) => {
    setOpenSections((prev) => ({ ...prev, [section]: open }));
  };

  const updateSettingsFireAndForget = (patch: PartialAppSettings) => {
    try {
      const result = onUpdateSettings(patch);
      if (result && typeof result.catch === "function") {
        void result.catch(() => {});
      }
    } catch {
      // Fire-and-forget settings rows stay non-blocking; modal editors surface inline failures.
    }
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

  const applyTtsModelState = (response: ModelStateResponse) => {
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
            active_tts: slot,
          }
        : null;
      return {
        ...prev,
        workerHealth: nextHealth,
      };
    });
  };

  const handleLoadTtsModel = async () => {
    if (!bridge || typeof bridge.loadModel !== "function" || ttsModelBusy) {
      return;
    }
    setTtsModelBusy(true);
    try {
      const providerConfig = settings.tts.providerConfig[settings.tts.providerId] ?? {};
      const result = await bridge.loadModel({
        kind: "tts",
        provider_id: settings.tts.providerId,
        model_id: settings.tts.modelId,
        config: {
          ...providerConfig,
          expressiveness: settings.tts.expressiveness,
        },
      });
      if (result) {
        applyTtsModelState(result);
      }
    } catch {
      // Main process remains authoritative via onStateChanged.
    } finally {
      setTtsModelBusy(false);
    }
  };

  const handleUnloadTtsModel = async () => {
    if (!bridge || typeof bridge.unloadModel !== "function" || ttsModelBusy) {
      return;
    }
    setTtsModelBusy(true);
    try {
      const result = await bridge.unloadModel({ kind: "tts" });
      if (result) {
        applyTtsModelState(result);
      }
    } catch {
      // Main process remains authoritative via onStateChanged.
    } finally {
      setTtsModelBusy(false);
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
      const response = await bridge.speak({
        text,
        voice_id: settings.tts.voiceId,
        speed: settings.tts.speed,
        pitch: settings.tts.pitch,
        volume: settings.tts.volume,
        sentence_pause_ms: settings.tts.sentencePauseMs,
        options: {
          ...providerConfig,
          expressiveness: settings.tts.expressiveness,
        },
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

  const handleStopSpeech = async () => {
    if (!bridge || typeof bridge.stopReadAloud !== "function" || playbackBusy) {
      return;
    }
    setPlaybackBusy(true);
    try {
      await bridge.stopReadAloud(activeSessionId ? { expectedSessionId: activeSessionId } : {});
      setLocalPlayback({ phase: "idle", sessionId: null });
    } catch {
      // Main process remains authoritative via onStateChanged.
    } finally {
      setPlaybackBusy(false);
    }
  };

  const handleRequestAccessibilityPermission = async () => {
    if (!bridge || typeof bridge.requestAccessibilityPermission !== "function") {
      return;
    }
    try {
      const accessibility = await bridge.requestAccessibilityPermission();
      if (accessibility) {
        setDesktopState((prev) => ({
          ...prev,
          permissions: { ...prev.permissions, accessibility },
        }));
      }
    } catch {
      // Main process remains authoritative via onStateChanged.
    }
  };

  const handleRequestInputMonitoringPermission = async () => {
    if (!bridge || typeof bridge.requestInputMonitoringPermission !== "function") {
      return;
    }
    try {
      const inputMonitoring = await bridge.requestInputMonitoringPermission();
      if (inputMonitoring) {
        setDesktopState((prev) => ({
          ...prev,
          permissions: { ...prev.permissions, inputMonitoring },
        }));
      }
    } catch {
      // Main process remains authoritative via onStateChanged.
    }
  };

  const handleRetryMcpServer = async () => {
    if (!bridge || typeof bridge.retryMcpServer !== "function" || mcpServerRetrying) {
      return;
    }
    setMcpServerRetrying(true);
    try {
      const nextStatus = await bridge.retryMcpServer();
      if (nextStatus) {
        setMcpServerStatus(nextStatus);
      }
    } catch {
      // Main process remains authoritative via onMcpServerStatusChanged.
    } finally {
      setMcpServerRetrying(false);
    }
  };

  const handleRegenerateMcpServerToken = async () => {
    if (!bridge || typeof bridge.regenerateMcpServerToken !== "function" || mcpServerRegenerating) {
      return;
    }
    setMcpServerRegenerating(true);
    try {
      const nextStatus = await bridge.regenerateMcpServerToken();
      if (nextStatus) {
        setMcpServerStatus(nextStatus);
      }
    } catch {
      // Main process remains authoritative via onMcpServerStatusChanged.
    } finally {
      setMcpServerRegenerating(false);
    }
  };

  const handleSyncNow = async () => {
    if (!bridge || typeof bridge.syncNow !== "function") {
      return;
    }
    try {
      const nextState = await bridge.syncNow();
      if (nextState) {
        setSyncState(nextState);
      }
    } catch {
      // Main process remains authoritative via onSyncStateChanged.
    }
  };

  const handlePauseSync = async () => {
    if (!bridge || typeof bridge.setSyncPaused !== "function") {
      return;
    }
    try {
      const nextState = await bridge.setSyncPaused(true);
      if (nextState) {
        setSyncState(nextState);
      }
    } catch {
      // Main process remains authoritative via onSyncStateChanged.
    }
  };

  const handleResumeSync = async () => {
    if (!bridge || typeof bridge.setSyncPaused !== "function") {
      return;
    }
    try {
      const nextState = await bridge.setSyncPaused(false);
      if (nextState) {
        setSyncState(nextState);
      }
    } catch {
      // Main process remains authoritative via onSyncStateChanged.
    }
  };

  const handleDisconnectSync = async () => {
    if (!bridge || typeof bridge.disconnectSyncFolder !== "function") {
      setSyncState(NOT_CONNECTED_SYNC_STATE);
      return;
    }
    try {
      const nextState = await bridge.disconnectSyncFolder();
      setSyncConnectError(null);
      if (nextState) {
        setSyncState(nextState);
      }
    } catch {
      // Main process remains authoritative via onSyncStateChanged.
    }
  };

  const handlePickSyncFolder = async (): Promise<SyncFolderPickResult> => {
    if (!bridge || typeof bridge.pickSyncFolder !== "function") {
      return { status: "cancelled" };
    }
    try {
      return await bridge.pickSyncFolder();
    } catch {
      setSyncConnectError("folder-unavailable");
      return { status: "cancelled" };
    }
  };

  const handleConnectSyncFolder = async (path: string): Promise<SyncConnectResult> => {
    setSyncConnecting(true);
    setSyncConnectError(null);
    try {
      const result: SyncConnectResult =
        bridge && typeof bridge.connectSyncFolder === "function"
          ? await bridge.connectSyncFolder(path)
          : { status: "error", reason: "folder-unavailable" };
      if (result.status === "error") {
        setSyncConnectError(result.reason);
      }
      return result;
    } catch {
      const failure: SyncConnectResult = { status: "error", reason: "folder-unavailable" };
      setSyncConnectError(failure.reason);
      return failure;
    } finally {
      setSyncConnecting(false);
    }
  };

  return (
    <section
      aria-label="Settings"
      className="w-full max-w-[660px] mx-auto flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <Text as="h1" variant="headline-md">
          Settings
        </Text>
        <div className="relative w-52">
          <Icon
            icon={Search}
            size="xs"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
          />
          <Input
            aria-label="Search settings"
            placeholder="Search settings…"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            className="pl-8 py-1.5"
          />
        </div>
      </div>

      {!isWorkerConnected ? (
        <output
          data-testid="worker-offline-banner"
          className="flex items-center justify-between gap-gutter-sm rounded-control border border-outline-variant bg-surface-container-low px-3 py-2"
        >
          <div className="flex items-center gap-gutter-sm min-w-0">
            <Icon icon={AlertCircle} size="xs" className="text-status-warn" />
            <Text variant="ui-md" tone="muted" className="truncate">
              Inference worker is unreachable.
            </Text>
          </div>
          {bridge?.refreshWorker ? (
            <Button
              variant="utility"
              size="sm"
              disabled={refreshingWorker}
              onClick={() => void handleRefreshWorker()}
            >
              {refreshingWorker ? "Refreshing…" : "Retry"}
            </Button>
          ) : null}
        </output>
      ) : null}

      {!anySectionVisible ? (
        <Card variant="shell">
          <Text variant="ui-md" tone="muted">
            No settings match &ldquo;{normalizedQuery}&rdquo;.
          </Text>
        </Card>
      ) : null}

      {generalMatches ? (
        <GeneralSection
          settings={settings}
          permissions={desktopState.permissions}
          readAloudShortcut={desktopState.readAloudShortcut}
          open={isSearching ? true : openSections.general}
          onOpenChange={(open) => setSectionOpen("general", open)}
          searchQuery={searchQuery}
          sectionMatches={generalTitleMatch}
          onUpdateSettings={updateSettingsFireAndForget}
          onRequestAccessibilityPermission={
            typeof bridge?.requestAccessibilityPermission === "function"
              ? () => void handleRequestAccessibilityPermission()
              : undefined
          }
          onRequestInputMonitoringPermission={
            typeof bridge?.requestInputMonitoringPermission === "function"
              ? () => void handleRequestInputMonitoringPermission()
              : undefined
          }
          mcpServerStatus={mcpServerStatus}
          mcpServerRetrying={mcpServerRetrying}
          mcpServerRegenerating={mcpServerRegenerating}
          onRetryMcpServer={() => void handleRetryMcpServer()}
          onRegenerateMcpServerToken={handleRegenerateMcpServerToken}
          updateState={updateState}
          onCheckForUpdates={onCheckForUpdates}
          onOpenUpdateRelease={onOpenUpdateRelease}
        />
      ) : null}

      {appearanceMatches ? (
        <AppearanceSection
          settings={settings}
          open={isSearching ? true : openSections.appearance}
          onOpenChange={(open) => setSectionOpen("appearance", open)}
          searchQuery={searchQuery}
          sectionMatches={appearanceTitleMatch}
          onUpdateSettings={onUpdateSettings}
        />
      ) : null}

      {storageMatches ? (
        <StorageSection
          open={isSearching ? true : openSections.storage}
          onOpenChange={(open) => setSectionOpen("storage", open)}
          searchQuery={searchQuery}
          sectionMatches={storageTitleMatch}
          syncState={syncState}
          candidates={syncCandidates}
          connecting={syncConnecting}
          connectError={syncConnectError}
          onClearConnectError={() => setSyncConnectError(null)}
          onPickFolder={handlePickSyncFolder}
          onConnectFolder={handleConnectSyncFolder}
          onSyncNow={() => void handleSyncNow()}
          onPause={() => void handlePauseSync()}
          onResume={() => void handleResumeSync()}
          onDisconnect={() => void handleDisconnectSync()}
        />
      ) : null}

      {ttsMatches ? (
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
          modelBusy={ttsModelBusy}
          cacheBusy={cacheBusy}
          playbackBusy={playbackBusy}
          onUpdateSettings={updateSettingsFireAndForget}
          onLoadModel={() => void handleLoadTtsModel()}
          onUnloadModel={() => void handleUnloadTtsModel()}
          onCancelDownload={() => void handleCancelDownload()}
          onDeleteCache={() => void handleDeleteCache()}
          onSpeak={(text) => void handleSpeak(text)}
          onStop={() => void handleStopSpeech()}
        />
      ) : null}

      {sttMatches ? (
        <DictationSection
          open={isSearching ? true : openSections.stt}
          onOpenChange={(open) => setSectionOpen("stt", open)}
        />
      ) : null}
    </section>
  );
}
