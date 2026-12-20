import {
  AlertCircle,
  AudioLines,
  Button,
  Card,
  CloudSync,
  Icon,
  Input,
  Mic,
  Modal,
  Network,
  Palette,
  Search,
  SlidersHorizontal,
  Text,
  X,
  cn,
} from "@tranquility/design-system";
import {
  type AppSettings,
  DEFAULT_DICTATION_STATUS,
  DEFAULT_READER_FORMATTING,
  DEFAULT_READ_ALOUD_SHORTCUT_STATE,
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type DesktopAppState,
  type GoogleDriveConnectPhase,
  type GoogleDriveConnectResult,
  InMemoryLibraryRepository,
  type LibraryBackupExportResult,
  type LibraryBackupRestoreConfirmResult,
  type LibraryBackupRestorePrepareResult,
  type LibraryRepository,
  type McpServerStatus,
  type ModelStateResponse,
  type NarrationSettings,
  type OverlayPhase,
  type PartialAppSettings,
  type PartialReaderFormatting,
  type PronunciationEntry,
  type ReadAloudSleepTimerMode,
  type ReaderFormatting,
  ReaderFormattingSchema,
  STOPPED_MCP_SERVER_STATUS,
  type SettingsFocus,
  type SettingsSection,
  type SyncConnectErrorReason,
  type SyncConnectResult,
  type SyncFolderCandidate,
  type SyncFolderPickResult,
  type SyncStateSnapshot,
  type TTSSpeakRequest,
  type TranquilityBridge,
  type UpdateStateSnapshot,
  resolveEffectiveNarrationSettings,
} from "@tranquility/shared";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSleepTimerAnnouncement } from "../hooks/use-sleep-timer-announcement.js";
import { createIpcLibraryRepository } from "../lib/ipc-library-repository.js";
import { AppearanceSection } from "./settings/AppearanceSection.js";
import { DictationSection } from "./settings/DictationSection.js";
import { GeneralSection } from "./settings/GeneralSection.js";
import { McpServerSection } from "./settings/McpServerSection.js";
import {
  PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
  PRONUNCIATION_LEXICON_SAVE_ERROR_COPY,
  type PronunciationBookOption,
  type PronunciationLexiconDraft,
  type PronunciationLexiconScope,
} from "./settings/PronunciationLexiconCard.js";
import {
  PRONUNCIATION_LEXICON_SEARCH_TERMS,
  ReadAloudSection,
  SLEEP_TIMER_SEARCH_TERMS,
} from "./settings/ReadAloudSection.js";
import { StorageSection } from "./settings/StorageSection.js";
import { collectSchemaSearchTerms, matchesSearch } from "./settings/search.js";

export interface SettingsViewProps {
  bridge?: TranquilityBridge;
  repository?: LibraryRepository;
  settings: AppSettings;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onClose?: () => void;
  focusRequest?: { section: SettingsSection; focus?: SettingsFocus; token: number } | null;
  updateState?: UpdateStateSnapshot;
  onCheckForUpdates?: () => Promise<void> | void;
  onOpenUpdateRelease?: () => Promise<void> | void;
}

const STORAGE_SEARCH_TERMS = [
  "Storage",
  "Sync",
  "Syncing",
  "Synced",
  "Paused",
  "Pause",
  "Resume",
  "Disconnect",
  "Connect Google Drive",
  "Google Drive sign-in",
  "Google Drive OAuth",
  "Google account",
  "app data folder",
  "OAuth",
  "Connected folder",
  "Sync folder",
  "Sync providers",
  "iCloud",
  "iCloud Drive",
  "Connect iCloud Drive",
  "Google Drive",
  "Choose Another Folder",
  "Another Folder",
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

interface SettingsNavSection {
  section: SettingsSection;
  label: string;
  titleTerms: readonly string[];
  contentTerms: readonly string[];
  icon: typeof SlidersHorizontal;
}

const SETTINGS_NAV_SECTIONS = [
  {
    section: "general",
    label: "General",
    titleTerms: ["General"],
    contentTerms: [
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
      "Permission",
      "Permissions",
      "Microphone",
      "Speech Recognition",
      "Accessibility",
      "Allow Microphone",
      "Open Microphone Settings",
      "Allow Speech Recognition",
      "Open Speech Recognition Settings",
      "Allow Accessibility",
      "Open Accessibility Settings",
      "About Dictation permissions",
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
      "Updates",
      "Update",
      "Version",
      "Release notes",
      "GitHub",
      "Check for updates",
    ],
    icon: SlidersHorizontal,
  },
  {
    section: "appearance",
    label: "Appearance",
    titleTerms: ["Appearance"],
    contentTerms: [
      "App Appearance",
      "App Theme",
      "app theme",
      "E-Reader Appearance",
      "E-Reader Themes",
      "Reader Theme",
      "Reader Themes",
      "Reader Formatting",
      "theme",
      "color",
      "contrast",
      "preview",
      "custom theme",
      "theme pair",
      "pair",
      "Light Theme",
      "Dark Theme",
      "Single Theme",
      "Light & Dark",
      "palette",
      "swatch",
      "swatches",
      "Highlight Colors",
      "Highlight Palette",
      "highlight",
      "Add color",
      "Edit color",
      "Recolor",
      "Delete color",
      "Reassign",
      "Reassignment",
      "EPUB Reader",
      "preset",
      "role",
      "page background",
      "page text",
      "muted text",
      "text selection",
      "EPUB",
      "Paper",
      "Warm",
      "Obsidian",
      "Match macOS",
      "Light",
      "Dark",
      "System",
      "Custom",
      "Default",
      "Default Theme",
      "Default Light",
      "Default Dark",
      "Built-in",
      "Built-in Theme",
    ],
    icon: Palette,
  },
  {
    section: "storage",
    label: "Storage",
    titleTerms: ["Storage"],
    contentTerms: [...STORAGE_SEARCH_TERMS, "Back Up Now", "Restore"],
    icon: CloudSync,
  },
  {
    section: "read-aloud",
    label: "Read-Aloud (TTS)",
    titleTerms: ["Read-Aloud", "Read-Aloud (TTS)", "Text-to-Speech", "TTS"],
    contentTerms: [
      "Provider & Voice",
      "Speech Engine & Voice",
      "Load",
      "Unload",
      "Speech Engine",
      "Voice",
      "Delete Cache",
      "Cancel",
      "Style Instruction",
      "Tune your model",
      "Tune",
      "Prosody & Pacing",
      "Speed",
      "Pitch",
      "Volume",
      "Expressiveness",
      "Sentence Pause",
      "background playback",
      "Test Playback",
      "Sample Playback",
      "Play",
      "Stop",
      ...PRONUNCIATION_LEXICON_SEARCH_TERMS,
      ...SLEEP_TIMER_SEARCH_TERMS,
    ],
    icon: AudioLines,
  },
  {
    section: "dictation",
    label: "Dictation (STT)",
    titleTerms: ["Dictation", "Dictation (STT)", "Speech-to-Text", "STT"],
    contentTerms: [
      "Apple Speech",
      "On-device",
      "Hold",
      "Toggle",
      "Language",
      "Auto-detect",
      "Alt+Space",
      "⌥ Space",
      "Shortcut",
      "Download Language",
      "Mock Dictation",
      "Test mode",
      "Unavailable",
      "Ready",
      "On-Device Speech Engine",
      "Configure the local speech recognition language and dictation shortcut.",
    ],
    icon: Mic,
  },
  {
    section: "mcp-server",
    label: "MCP Server",
    titleTerms: ["MCP Server", "MCP", "Built-in MCP server"],
    contentTerms: [
      "Built-in MCP server",
      "MCP",
      "server",
      "Claude Code",
      "Claude Desktop",
      "Cursor",
      "VS Code",
      "Copilot",
      "Codex",
      "Gemini",
      "Connect an AI client",
      "AI client",
      "Streamable HTTP",
      "stdio",
      "tranquility-mcp",
      "token",
      "Access token",
      "Regenerate token",
      "Reveal",
      "Copy",
      "Retry",
      "client snippets",
    ],
    icon: Network,
  },
] as const satisfies readonly SettingsNavSection[];

const NOT_CONNECTED_SYNC_STATE: SyncStateSnapshot = {
  phase: "not-connected",
  connectedFolderPath: null,
  lastSyncedAt: null,
  pendingCount: 0,
  errorReason: null,
};

type PreviewTarget = { kind: "draft" } | { kind: "entry"; entryId: string };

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
  readAloudTimer: { ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT },
};

function normalizeDesktopState(state: DesktopAppState): DesktopAppState {
  const dictation = state.dictation ?? DEFAULT_DICTATION_STATUS;
  return {
    ...DEFAULT_DESKTOP_STATE,
    ...state,
    permissions: {
      ...DEFAULT_DESKTOP_STATE.permissions,
      ...(state.permissions ?? {}),
    },
    dictation: {
      ...DEFAULT_DICTATION_STATUS,
      ...dictation,
      shortcut: {
        ...DEFAULT_DICTATION_STATUS.shortcut,
        ...(dictation.shortcut ?? {}),
      },
      downloadProgress: dictation.downloadProgress ?? null,
      downloadError: dictation.downloadError ?? false,
    },
  };
}

async function fetchPronunciationEntriesFromBridge(
  bridge: TranquilityBridge,
): Promise<PronunciationEntry[]> {
  if (typeof bridge.libraryCall !== "function") {
    return [];
  }
  const result = await bridge.libraryCall({ method: "listPronunciationEntries" });
  return Array.isArray(result) ? (result as PronunciationEntry[]) : [];
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.closest("input, textarea, select")) {
    return true;
  }
  const editable = target.closest("[contenteditable]");
  return editable !== null && editable.getAttribute("contenteditable") !== "false";
}

function hasOtherOpenDialog(settingsDialog: Element): boolean {
  for (const dialog of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
    if (dialog !== settingsDialog) {
      return true;
    }
  }
  return false;
}

/**
 * Settings modal with a left navigation rail, cross-section search, and a flat card for the selected section.
 */
export function SettingsView({
  bridge,
  repository,
  settings,
  onUpdateSettings,
  open = true,
  onOpenChange,
  onClose,
  focusRequest = null,
  updateState,
  onCheckForUpdates,
  onOpenUpdateRelease,
}: SettingsViewProps) {
  const [desktopState, setDesktopState] = useState<DesktopAppState>(DEFAULT_DESKTOP_STATE);
  const [desktopStateHydrated, setDesktopStateHydrated] = useState(!bridge);
  const sleepTimerAnnouncement = useSleepTimerAnnouncement(desktopState.readAloudTimer, {
    enabled: desktopStateHydrated,
  });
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
  const [pronunciationEntries, setPronunciationEntries] = useState<PronunciationEntry[]>([]);
  const [pronunciationLoading, setPronunciationLoading] = useState(false);
  const [pronunciationLoadError, setPronunciationLoadError] = useState(false);
  const [pronunciationSaving, setPronunciationSaving] = useState(false);
  const [pronunciationSaveError, setPronunciationSaveError] = useState<string | null>(null);
  const [pronunciationDeleteError, setPronunciationDeleteError] = useState<string | null>(null);
  const [pronunciationScope, setPronunciationScope] = useState<PronunciationLexiconScope>("global");
  const [pronunciationSelectedBookId, setPronunciationSelectedBookId] = useState<string | null>(
    null,
  );
  const [pronunciationBooks, setPronunciationBooks] = useState<PronunciationBookOption[]>([]);
  const [pronunciationBooksLoaded, setPronunciationBooksLoaded] = useState(false);
  const [pronunciationBookEntries, setPronunciationBookEntries] = useState<PronunciationEntry[]>(
    [],
  );
  const [pronunciationBookLoading, setPronunciationBookLoading] = useState(false);
  const [pronunciationBookLoadError, setPronunciationBookLoadError] = useState(false);
  const [selectedBookNarration, setSelectedBookNarration] = useState<NarrationSettings | null>(
    null,
  );
  const bookEntriesRequestSeq = useRef(0);
  const selectedBookIdRef = useRef<string | null>(null);
  const pronunciationScopeRef = useRef<PronunciationLexiconScope>("global");
  selectedBookIdRef.current = pronunciationSelectedBookId;
  pronunciationScopeRef.current = pronunciationScope;
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [previewSessionId, setPreviewSessionId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewRequestSeq = useRef(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const highlightRepository = useMemo<LibraryRepository>(() => {
    if (repository) {
      return repository;
    }
    if (bridge && typeof bridge.libraryCall === "function") {
      return createIpcLibraryRepository(
        bridge as TranquilityBridge & {
          libraryCall: NonNullable<TranquilityBridge["libraryCall"]>;
        },
      );
    }
    return new InMemoryLibraryRepository();
  }, [repository, bridge]);
  const [readerFormatting, setReaderFormatting] =
    useState<ReaderFormatting>(DEFAULT_READER_FORMATTING);
  const [activeSection, setActiveSection] = useState<SettingsSection>("general");
  const [pendingNavFocus, setPendingNavFocus] = useState<number | null>(null);
  const [syncState, setSyncState] = useState<SyncStateSnapshot>(NOT_CONNECTED_SYNC_STATE);
  const [syncCandidates, setSyncCandidates] = useState<SyncFolderCandidate[]>([]);
  const [syncConnecting, setSyncConnecting] = useState(false);
  const [syncConnectError, setSyncConnectError] = useState<SyncConnectErrorReason | null>(null);
  const wasOpenRef = useRef(false);
  const navButtonRefs = useRef(new Map<SettingsSection, HTMLButtonElement | null>());
  const titleId = useId();
  const [googleDriveConnectPhase, setGoogleDriveConnectPhase] =
    useState<GoogleDriveConnectPhase | null>(null);
  const [googleDriveAvailable, setGoogleDriveAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      setSearchFocused(false);
      return;
    }
    const opening = !wasOpenRef.current;
    wasOpenRef.current = true;
    if (focusRequest) {
      setSearchQuery("");
      setActiveSection(focusRequest.section);
      setPendingNavFocus(focusRequest.token);
      return;
    }
    if (opening) {
      setSearchQuery("");
      setActiveSection("general");
      setPendingNavFocus(null);
    }
  }, [open, focusRequest]);

  useEffect(() => {
    if (pendingNavFocus === null || !open) {
      return;
    }
    navButtonRefs.current.get(activeSection)?.focus();
    setPendingNavFocus(null);
  }, [pendingNavFocus, open, activeSection]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== "/" ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      const searchInput = searchInputRef.current;
      if (!searchInput) {
        return;
      }
      const settingsDialog = searchInput.closest('[role="dialog"], [role="alertdialog"]');
      if (!settingsDialog || hasOtherOpenDialog(settingsDialog)) {
        return;
      }
      if (isEditableElement(document.activeElement) || isEditableElement(event.target)) {
        return;
      }
      event.preventDefault();
      searchInput.focus();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  useEffect(() => {
    if (!bridge) {
      setDesktopStateHydrated(true);
      return;
    }

    let active = true;
    if (typeof bridge.getState === "function") {
      void bridge
        .getState()
        .then((nextState) => {
          if (active) {
            if (nextState) {
              setDesktopState(normalizeDesktopState(nextState));
            }
            setDesktopStateHydrated(true);
          }
        })
        .catch(() => {
          if (active) {
            setDesktopStateHydrated(true);
          }
        });
    } else {
      setDesktopStateHydrated(true);
    }

    const unsubscribe =
      typeof bridge.onStateChanged === "function"
        ? bridge.onStateChanged((nextState) => {
            if (active && nextState) {
              setDesktopState(normalizeDesktopState(nextState));
              setLocalPlayback(null);
              setDesktopStateHydrated(true);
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
            setDesktopState(normalizeDesktopState(nextState));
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
    if (!bridge || typeof bridge.libraryCall !== "function") {
      return;
    }
    const libraryCall = bridge.libraryCall;
    let active = true;
    const loadReaderFormatting = () => {
      void libraryCall({ method: "getReaderFormatting" })
        .then((raw) => {
          if (!active) {
            return;
          }
          const parsed = ReaderFormattingSchema.safeParse(raw);
          setReaderFormatting(parsed.success ? parsed.data : DEFAULT_READER_FORMATTING);
        })
        .catch(() => {
          if (active) {
            setReaderFormatting(DEFAULT_READER_FORMATTING);
          }
        });
    };
    loadReaderFormatting();
    const unsubscribe =
      typeof bridge.onLibraryChanged === "function"
        ? bridge.onLibraryChanged((event) => {
            if (event.kind === "formatting") {
              loadReaderFormatting();
            }
          })
        : undefined;
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [bridge]);

  const handleUpdateReaderFormatting = async (patch: PartialReaderFormatting) => {
    let optimistic: ReaderFormatting | null = null;
    setReaderFormatting((prev) => {
      const parsed = ReaderFormattingSchema.safeParse({ ...prev, ...patch });
      optimistic = parsed.success ? parsed.data : prev;
      return optimistic;
    });
    const libraryCall = bridge?.libraryCall;
    if (typeof libraryCall !== "function") {
      return optimistic ?? undefined;
    }
    try {
      const raw = await libraryCall({ method: "updateReaderFormatting", patch });
      const parsed = ReaderFormattingSchema.safeParse(raw);
      if (parsed.success) {
        setReaderFormatting(parsed.data);
        return parsed.data;
      }
      return optimistic ?? undefined;
    } catch {
      return undefined;
    }
  };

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
      setGoogleDriveAvailable(false);
      return;
    }
    let active = true;
    if (typeof bridge.getGoogleDriveAvailability === "function") {
      void bridge
        .getGoogleDriveAvailability()
        .then((available) => {
          if (active) {
            setGoogleDriveAvailable(Boolean(available));
          }
        })
        .catch(() => {
          if (active) {
            setGoogleDriveAvailable(false);
          }
        });
      return () => {
        active = false;
      };
    }
    setGoogleDriveAvailable(typeof bridge.connectGoogleDrive === "function");
    return () => {
      active = false;
    };
  }, [bridge]);

  useEffect(() => {
    if (!bridge || typeof bridge.onGoogleDriveConnectPhaseChanged !== "function") {
      return;
    }
    let active = true;
    const unsubscribe = bridge.onGoogleDriveConnectPhaseChanged((phase) => {
      if (active && phase) {
        setGoogleDriveConnectPhase(phase);
      }
    });
    return () => {
      active = false;
      unsubscribe();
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

  const refreshPronunciationEntries = async (showLoading = false): Promise<boolean> => {
    if (showLoading) {
      setPronunciationLoading(true);
    }
    try {
      const entries = bridge ? await fetchPronunciationEntriesFromBridge(bridge) : [];
      setPronunciationEntries(entries);
      setPronunciationLoadError(false);
      return true;
    } catch {
      setPronunciationLoadError(true);
      return false;
    } finally {
      if (showLoading) {
        setPronunciationLoading(false);
      }
    }
  };

  const loadPronunciationBooks = useCallback(async (): Promise<PronunciationBookOption[]> => {
    if (!bridge || typeof bridge.libraryCall !== "function") {
      setPronunciationBooks([]);
      setPronunciationBooksLoaded(true);
      return [];
    }
    try {
      const result = await bridge.libraryCall({ method: "listBooks" });
      const next = Array.isArray(result)
        ? (result as Array<{ id?: unknown; title?: unknown; author?: unknown }>).flatMap((book) =>
            typeof book?.id === "string" && typeof book?.title === "string"
              ? [
                  {
                    id: book.id,
                    title: book.title,
                    ...(typeof book.author === "string" ? { author: book.author } : {}),
                  },
                ]
              : [],
          )
        : [];
      setPronunciationBooks(next);
      setPronunciationBooksLoaded(true);
      setPronunciationSelectedBookId((previous) =>
        previous && !next.some((book) => book.id === previous) ? null : previous,
      );
      return next;
    } catch {
      setPronunciationBooks([]);
      setPronunciationBooksLoaded(true);
      return [];
    }
  }, [bridge]);

  const refreshPronunciationBookEntries = useCallback(
    async (bookId: string | null, showLoading = false): Promise<boolean> => {
      const seq = ++bookEntriesRequestSeq.current;
      if (!bookId) {
        setPronunciationBookEntries([]);
        setPronunciationBookLoading(false);
        setPronunciationBookLoadError(false);
        return true;
      }
      if (showLoading) {
        setPronunciationBookLoading(true);
      }
      try {
        if (!bridge || typeof bridge.libraryCall !== "function") {
          setPronunciationBookEntries([]);
          setPronunciationBookLoadError(false);
          return true;
        }
        const result = await bridge.libraryCall({
          method: "listPronunciationEntries",
          bookId,
        });
        if (seq !== bookEntriesRequestSeq.current) {
          return false;
        }
        setPronunciationBookEntries(Array.isArray(result) ? (result as PronunciationEntry[]) : []);
        setPronunciationBookLoadError(false);
        return true;
      } catch {
        if (seq !== bookEntriesRequestSeq.current) {
          return false;
        }
        setPronunciationBookLoadError(true);
        return false;
      } finally {
        if (seq === bookEntriesRequestSeq.current) {
          setPronunciationBookLoading(false);
        }
      }
    },
    [bridge],
  );

  useEffect(() => {
    if (!bridge || typeof bridge.libraryCall !== "function") {
      setPronunciationEntries([]);
      setPronunciationLoading(false);
      setPronunciationLoadError(false);
      return;
    }
    let active = true;
    setPronunciationLoading(true);
    void fetchPronunciationEntriesFromBridge(bridge)
      .then((entries) => {
        if (active) {
          setPronunciationEntries(entries);
          setPronunciationLoadError(false);
        }
      })
      .catch(() => {
        if (active) {
          setPronunciationLoadError(true);
        }
      })
      .finally(() => {
        if (active) {
          setPronunciationLoading(false);
        }
      });
    const unsubscribe =
      typeof bridge.onLibraryChanged === "function"
        ? bridge.onLibraryChanged((event) => {
            if (!active || !event) {
              return;
            }
            if (event.kind === "pronunciation") {
              void fetchPronunciationEntriesFromBridge(bridge)
                .then((entries) => {
                  if (active) {
                    setPronunciationEntries(entries);
                    setPronunciationLoadError(false);
                  }
                })
                .catch(() => {
                  if (active) {
                    setPronunciationLoadError(true);
                  }
                });
              const selectedBookId = selectedBookIdRef.current;
              if (pronunciationScopeRef.current === "book" && selectedBookId) {
                void refreshPronunciationBookEntries(selectedBookId);
              }
            } else if (event.kind === "library") {
              void loadPronunciationBooks();
            }
          })
        : undefined;
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [bridge, loadPronunciationBooks, refreshPronunciationBookEntries]);

  useEffect(() => {
    if (pronunciationScope !== "book" || !pronunciationSelectedBookId) {
      bookEntriesRequestSeq.current += 1;
      setPronunciationBookEntries([]);
      setPronunciationBookLoading(false);
      setPronunciationBookLoadError(false);
      return;
    }
    void refreshPronunciationBookEntries(pronunciationSelectedBookId, true);
  }, [refreshPronunciationBookEntries, pronunciationScope, pronunciationSelectedBookId]);

  useEffect(() => {
    setSelectedBookNarration(null);
    if (
      pronunciationScope !== "book" ||
      !pronunciationSelectedBookId ||
      !bridge ||
      typeof bridge.libraryCall !== "function"
    ) {
      return;
    }
    let active = true;
    void bridge
      .libraryCall({
        method: "getNarrationSettings",
        bookId: pronunciationSelectedBookId,
      })
      .then((result) => {
        if (active) {
          setSelectedBookNarration((result as NarrationSettings | null) ?? null);
        }
      })
      .catch(() => {
        if (active) {
          setSelectedBookNarration(null);
        }
      });
    return () => {
      active = false;
    };
  }, [bridge, pronunciationScope, pronunciationSelectedBookId]);

  const isWorkerConnected =
    desktopState.workerConnected && desktopState.workerHealth?.status === "ok";
  const normalizedQuery = searchQuery.trim();
  const isSearching = normalizedQuery.length > 0;

  const ttsProvider = desktopState.providers.tts.find((p) => p.id === settings.tts.providerId);
  const ttsModel = ttsProvider?.models.find((m) => m.id === settings.tts.modelId);
  const ttsSchemaTerms = collectSchemaSearchTerms(ttsProvider, ttsModel);

  const titleMatchesBySection = Object.fromEntries(
    SETTINGS_NAV_SECTIONS.map((entry) => [
      entry.section,
      matchesSearch(searchQuery, entry.label, ...entry.titleTerms),
    ]),
  ) as Record<SettingsSection, boolean>;
  const sectionMatchesBySection = Object.fromEntries(
    SETTINGS_NAV_SECTIONS.map((entry) => [
      entry.section,
      titleMatchesBySection[entry.section] ||
        matchesSearch(
          searchQuery,
          ...entry.contentTerms,
          ...(entry.section === "read-aloud" ? ttsSchemaTerms : []),
        ),
    ]),
  ) as Record<SettingsSection, boolean>;

  const visibleSections = isSearching
    ? SETTINGS_NAV_SECTIONS.filter((entry) => sectionMatchesBySection[entry.section])
    : SETTINGS_NAV_SECTIONS;
  const effectiveSection = activeSection;
  const activeNavEntry =
    SETTINGS_NAV_SECTIONS.find((entry) => entry.section === effectiveSection) ??
    SETTINGS_NAV_SECTIONS[0];
  const anySectionVisible = visibleSections.length > 0;

  const handleClose = () => {
    onOpenChange?.(false);
    onClose?.();
  };

  const handleSearchChange = (nextQuery: string) => {
    setSearchQuery(nextQuery);
    if (nextQuery.trim().length === 0) {
      return;
    }
    const titleMatch = SETTINGS_NAV_SECTIONS.find((entry) =>
      matchesSearch(nextQuery, entry.label, ...entry.titleTerms),
    );
    if (titleMatch) {
      setActiveSection(titleMatch.section);
      return;
    }
    const currentEntry = SETTINGS_NAV_SECTIONS.find((entry) => entry.section === activeSection);
    if (
      currentEntry &&
      matchesSearch(
        nextQuery,
        ...currentEntry.contentTerms,
        ...(currentEntry.section === "read-aloud" ? ttsSchemaTerms : []),
      )
    ) {
      return;
    }
    const firstMatch = SETTINGS_NAV_SECTIONS.find((entry) =>
      matchesSearch(
        nextQuery,
        ...entry.contentTerms,
        ...(entry.section === "read-aloud" ? ttsSchemaTerms : []),
      ),
    );
    if (firstMatch) {
      setActiveSection(firstMatch.section);
    }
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
        setDesktopState(normalizeDesktopState(nextState));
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

  useEffect(() => {
    if (playbackBusy || previewTarget === null) {
      return;
    }
    if (
      activePlaybackPhase === "idle" ||
      activePlaybackPhase === "error" ||
      activePlaybackPhase === "recording" ||
      activePlaybackPhase === "transcribing" ||
      (previewSessionId !== null &&
        activeSessionId !== null &&
        activeSessionId !== previewSessionId)
    ) {
      setPreviewTarget(null);
      setPreviewSessionId(null);
    }
  }, [activePlaybackPhase, activeSessionId, playbackBusy, previewSessionId, previewTarget]);

  const buildSpeakRequest = (
    text: string,
    pronunciationOverlay?: PronunciationLexiconDraft,
  ): TTSSpeakRequest => {
    const providerConfig = settings.tts.providerConfig[settings.tts.providerId] ?? {};
    return {
      text,
      ...(pronunciationOverlay
        ? {
            pronunciation_overlay: {
              phrase: pronunciationOverlay.phrase,
              respelling: pronunciationOverlay.respelling,
            },
          }
        : {}),
      voice_id: settings.tts.voiceId,
      speed: settings.tts.speed,
      pitch: settings.tts.pitch,
      volume: settings.tts.volume,
      sentence_pause_ms: settings.tts.sentencePauseMs,
      options: {
        ...providerConfig,
        expressiveness: settings.tts.expressiveness,
      },
    };
  };

  const currentPronunciationSelectionKey = (): string =>
    `${pronunciationScopeRef.current}:${
      pronunciationScopeRef.current === "book" ? (selectedBookIdRef.current ?? "") : ""
    }`;

  const isCurrentPreviewAttempt = (selectionKey: string, generation: number): boolean =>
    currentPronunciationSelectionKey() === selectionKey && previewRequestSeq.current === generation;

  const buildScopedPreviewRequest = async (
    text: string,
    pronunciationOverlay: PronunciationLexiconDraft | undefined,
    bookId: string | null,
  ): Promise<TTSSpeakRequest> => {
    if (!bookId) {
      return buildSpeakRequest(text, pronunciationOverlay);
    }
    const selectionKeyAtStart = currentPronunciationSelectionKey();
    const previewGenerationAtStart = previewRequestSeq.current;
    let override: NarrationSettings | null = null;
    if (bridge && typeof bridge.libraryCall === "function") {
      try {
        const result = await bridge.libraryCall({
          method: "getNarrationSettings",
          bookId,
        });
        override = (result as NarrationSettings | null) ?? null;
        if (isCurrentPreviewAttempt(selectionKeyAtStart, previewGenerationAtStart)) {
          setSelectedBookNarration(override);
        }
      } catch {
        override = null;
      }
    }
    const resolved = resolveEffectiveNarrationSettings({
      override,
      global: settings.tts,
      providers: desktopState.providers.tts,
    });
    const providerConfig = settings.tts.providerConfig[resolved.providerId] ?? {};
    return {
      text,
      preview_book_id: bookId,
      ...(pronunciationOverlay
        ? {
            pronunciation_overlay: {
              phrase: pronunciationOverlay.phrase,
              respelling: pronunciationOverlay.respelling,
            },
          }
        : {}),
      voice_id: resolved.voiceId,
      speed: resolved.speed,
      pitch: settings.tts.pitch,
      volume: settings.tts.volume,
      sentence_pause_ms: settings.tts.sentencePauseMs,
      options: {
        ...providerConfig,
        ...(resolved.supportsExpressiveness && resolved.expressiveness !== null
          ? { expressiveness: resolved.expressiveness }
          : {}),
      },
    };
  };

  const handleSpeak = async (text: string) => {
    if (!bridge || typeof bridge.speak !== "function" || playbackBusy) {
      return;
    }
    previewRequestSeq.current += 1;
    setPreviewTarget(null);
    setPreviewSessionId(null);
    setPreviewError(null);
    setPlaybackBusy(true);
    try {
      const response = await bridge.speak(buildSpeakRequest(text));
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

  const handleSavePronunciationEntry = async (
    entryId: string | null,
    draft: PronunciationLexiconDraft,
  ): Promise<boolean> => {
    if (!bridge || typeof bridge.libraryCall !== "function") {
      return false;
    }
    const scopeAtStart = pronunciationScopeRef.current;
    const scopeBookId = scopeAtStart === "book" ? selectedBookIdRef.current : null;
    if (scopeAtStart === "book" && !scopeBookId) {
      return false;
    }
    const selectionKeyAtStart = currentPronunciationSelectionKey();
    setPronunciationSaving(true);
    setPronunciationSaveError(null);
    try {
      if (entryId) {
        await bridge.libraryCall({
          method: "updatePronunciationEntry",
          entryId,
          patch: { phrase: draft.phrase, respelling: draft.respelling },
        });
      } else {
        await bridge.libraryCall({
          method: "createPronunciationEntry",
          input: {
            phrase: draft.phrase,
            respelling: draft.respelling,
            ...(scopeBookId ? { bookId: scopeBookId } : {}),
          },
        });
      }
      if (scopeAtStart === "book" && scopeBookId) {
        if (currentPronunciationSelectionKey() === selectionKeyAtStart) {
          await refreshPronunciationBookEntries(scopeBookId);
        }
      } else {
        await refreshPronunciationEntries();
      }
      return true;
    } catch {
      if (currentPronunciationSelectionKey() === selectionKeyAtStart) {
        setPronunciationSaveError(PRONUNCIATION_LEXICON_SAVE_ERROR_COPY);
      }
      return false;
    } finally {
      setPronunciationSaving(false);
    }
  };

  const handleDeletePronunciationEntry = async (entryId: string): Promise<boolean> => {
    if (!bridge || typeof bridge.libraryCall !== "function") {
      return false;
    }
    const scopeAtStart = pronunciationScopeRef.current;
    const scopeBookId = scopeAtStart === "book" ? selectedBookIdRef.current : null;
    const selectionKeyAtStart = currentPronunciationSelectionKey();
    setPronunciationDeleteError(null);
    try {
      await bridge.libraryCall({ method: "deletePronunciationEntry", entryId });
      if (scopeAtStart === "book" && scopeBookId) {
        if (currentPronunciationSelectionKey() === selectionKeyAtStart) {
          await refreshPronunciationBookEntries(scopeBookId);
        }
      } else {
        await refreshPronunciationEntries();
      }
      return true;
    } catch {
      if (currentPronunciationSelectionKey() === selectionKeyAtStart) {
        setPronunciationDeleteError(PRONUNCIATION_LEXICON_DELETE_ERROR_COPY);
      }
      return false;
    }
  };

  const runPreviewRequest = async (
    request: TTSSpeakRequest,
    target: PreviewTarget,
  ): Promise<void> => {
    if (!bridge || typeof bridge.speak !== "function" || playbackBusy) {
      return;
    }
    const seq = ++previewRequestSeq.current;
    setPreviewError(null);
    setPreviewTarget(target);
    setPreviewSessionId(null);
    setPlaybackBusy(true);
    try {
      const response = await bridge.speak(request);
      if (!response) {
        return;
      }
      if (seq !== previewRequestSeq.current) {
        void bridge
          .controlSpeech?.({ action: "cancel", session_id: response.session_id })
          .catch(() => {});
        return;
      }
      setPreviewSessionId(response.session_id);
      setLocalPlayback({
        phase: "speaking",
        sessionId: response.session_id,
      });
    } catch (error) {
      if (seq === previewRequestSeq.current) {
        setPreviewTarget(null);
        setPreviewSessionId(null);
        setPreviewError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setPlaybackBusy(false);
    }
  };

  const handlePreviewDraft = async (draft: PronunciationLexiconDraft): Promise<void> => {
    const scopeAtStart = pronunciationScopeRef.current;
    const scopeBookId = scopeAtStart === "book" ? selectedBookIdRef.current : null;
    if (scopeAtStart === "book" && !scopeBookId) {
      return;
    }
    const selectionKeyAtStart = currentPronunciationSelectionKey();
    const previewGenerationAtStart = previewRequestSeq.current;
    const request = await buildScopedPreviewRequest(draft.phrase, draft, scopeBookId);
    if (!isCurrentPreviewAttempt(selectionKeyAtStart, previewGenerationAtStart)) {
      return;
    }
    await runPreviewRequest(request, { kind: "draft" });
  };

  const handlePreviewEntry = async (entry: PronunciationEntry): Promise<void> => {
    const scopeAtStart = pronunciationScopeRef.current;
    const scopeBookId = scopeAtStart === "book" ? selectedBookIdRef.current : null;
    if (scopeAtStart === "book" && !scopeBookId) {
      return;
    }
    const selectionKeyAtStart = currentPronunciationSelectionKey();
    const previewGenerationAtStart = previewRequestSeq.current;
    const request = await buildScopedPreviewRequest(
      entry.phrase,
      scopeBookId ? { phrase: entry.phrase, respelling: entry.respelling } : undefined,
      scopeBookId,
    );
    if (!isCurrentPreviewAttempt(selectionKeyAtStart, previewGenerationAtStart)) {
      return;
    }
    await runPreviewRequest(request, {
      kind: "entry",
      entryId: entry.id,
    });
  };

  const handleStopPreview = async () => {
    previewRequestSeq.current += 1;
    const expectedSessionId = previewSessionId ?? activeSessionId;
    const previewSuperseded =
      previewSessionId !== null && activeSessionId !== null && activeSessionId !== previewSessionId;
    setPreviewTarget(null);
    setPreviewSessionId(null);
    setPreviewError(null);
    if (previewSuperseded) {
      return;
    }
    if (!bridge || typeof bridge.stopReadAloud !== "function") {
      setLocalPlayback({ phase: "idle", sessionId: null });
      return;
    }
    try {
      await bridge.stopReadAloud(expectedSessionId ? { expectedSessionId } : {});
      setLocalPlayback({ phase: "idle", sessionId: null });
    } catch {
      // Main process remains authoritative via onStateChanged.
    }
  };

  const handlePronunciationScopeChange = (nextScope: PronunciationLexiconScope) => {
    if (nextScope === pronunciationScope) {
      return;
    }
    pronunciationScopeRef.current = nextScope;
    previewRequestSeq.current += 1;
    if (previewTarget !== null) {
      void handleStopPreview();
    }
    setPreviewTarget(null);
    setPreviewSessionId(null);
    setPronunciationSaveError(null);
    setPronunciationDeleteError(null);
    setPreviewError(null);
    setPronunciationScope(nextScope);
    if (nextScope === "book") {
      if (pronunciationSelectedBookId) {
        setPronunciationBookLoading(true);
      }
      if (!pronunciationBooksLoaded) {
        void loadPronunciationBooks();
      }
    }
  };

  const handlePronunciationBookChange = (bookId: string | null) => {
    if (bookId === pronunciationSelectedBookId) {
      return;
    }
    selectedBookIdRef.current = bookId;
    previewRequestSeq.current += 1;
    if (previewTarget !== null) {
      void handleStopPreview();
    }
    setPreviewTarget(null);
    setPreviewSessionId(null);
    setPronunciationSaveError(null);
    setPronunciationDeleteError(null);
    setPreviewError(null);
    setPronunciationSelectedBookId(bookId);
    if (bookId) {
      setPronunciationBookEntries([]);
      setPronunciationBookLoadError(false);
      setPronunciationBookLoading(true);
    } else {
      setPronunciationBookEntries([]);
      setPronunciationBookLoadError(false);
      setPronunciationBookLoading(false);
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

  const handleSelectSleepTimer = useCallback(
    (mode: ReadAloudSleepTimerMode) => {
      if (!bridge || typeof bridge.setReadAloudSleepTimer !== "function") {
        return;
      }
      void bridge
        .setReadAloudSleepTimer({ mode })
        .then((snapshot) => {
          if (snapshot) {
            setDesktopState((prev) => ({ ...prev, readAloudTimer: snapshot }));
          }
        })
        .catch(() => {});
    },
    [bridge],
  );

  const handleRequestMicrophonePermission = async () => {
    if (!bridge || typeof bridge.requestMicrophonePermission !== "function") {
      return;
    }
    const microphone = await bridge.requestMicrophonePermission();
    if (microphone) {
      setDesktopState((prev) => ({
        ...prev,
        permissions: { ...prev.permissions, microphone },
      }));
    }
    return microphone;
  };

  const handleRequestSpeechRecognitionPermission = async () => {
    if (!bridge || typeof bridge.requestSpeechRecognitionPermission !== "function") {
      return;
    }
    const speechRecognition = await bridge.requestSpeechRecognitionPermission();
    if (speechRecognition) {
      setDesktopState((prev) => ({
        ...prev,
        permissions: { ...prev.permissions, speechRecognition },
      }));
    }
    return speechRecognition;
  };

  const handleDownloadDictationLanguage = async () => {
    if (!bridge || typeof bridge.downloadDictationLanguage !== "function") {
      return;
    }
    try {
      await bridge.downloadDictationLanguage();
    } catch {
      // Main process remains authoritative via onStateChanged.
    }
  };

  const handleRequestAccessibilityPermission = async () => {
    if (!bridge || typeof bridge.requestAccessibilityPermission !== "function") {
      return;
    }
    const accessibility = await bridge.requestAccessibilityPermission();
    if (accessibility) {
      setDesktopState((prev) => ({
        ...prev,
        permissions: { ...prev.permissions, accessibility },
      }));
    }
    return accessibility;
  };

  const handleRequestInputMonitoringPermission = async () => {
    if (!bridge || typeof bridge.requestInputMonitoringPermission !== "function") {
      return;
    }
    const inputMonitoring = await bridge.requestInputMonitoringPermission();
    if (inputMonitoring) {
      setDesktopState((prev) => ({
        ...prev,
        permissions: { ...prev.permissions, inputMonitoring },
      }));
    }
    return inputMonitoring;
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

  const scopedPreviewSettings = resolveEffectiveNarrationSettings({
    override:
      pronunciationScope === "book" && pronunciationSelectedBookId ? selectedBookNarration : null,
    global: settings.tts,
    providers: desktopState.providers.tts,
  });
  const isPronunciationMockTts = scopedPreviewSettings.providerId === "mock-tts";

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
    const nextState = await bridge.disconnectSyncFolder();
    setSyncConnectError(null);
    if (nextState) {
      setSyncState(nextState);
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

  const handleConnectGoogleDrive = async (): Promise<GoogleDriveConnectResult> => {
    if (!bridge || typeof bridge.connectGoogleDrive !== "function") {
      return { status: "error", reason: "authorization-failed" };
    }
    setGoogleDriveConnectPhase("connecting");
    try {
      return await bridge.connectGoogleDrive();
    } catch {
      return { status: "error", reason: "authorization-failed" };
    } finally {
      setGoogleDriveConnectPhase(null);
    }
  };

  const handleCancelGoogleDriveConnect = async (): Promise<void> => {
    if (!bridge || typeof bridge.cancelGoogleDriveConnect !== "function") {
      return;
    }
    try {
      await bridge.cancelGoogleDriveConnect();
    } catch {
      // Cancelling a pending OAuth listener is best-effort.
    }
  };

  const handleExportLibraryBackup = (): Promise<LibraryBackupExportResult> => {
    if (!bridge || typeof bridge.exportLibraryBackup !== "function") {
      return Promise.resolve({
        status: "error",
        reason: "failed",
        message: "Library backup is unavailable.",
      });
    }
    return bridge.exportLibraryBackup();
  };

  const handlePrepareLibraryRestore = (): Promise<LibraryBackupRestorePrepareResult> => {
    if (!bridge || typeof bridge.prepareLibraryRestore !== "function") {
      return Promise.resolve({
        status: "error",
        reason: "unavailable",
        message: "Library restore is unavailable.",
      });
    }
    return bridge.prepareLibraryRestore();
  };

  const handleConfirmLibraryRestore = (
    restoreToken: string,
  ): Promise<LibraryBackupRestoreConfirmResult> => {
    if (!bridge || typeof bridge.confirmLibraryRestore !== "function") {
      return Promise.resolve({
        status: "error",
        reason: "failed",
        message: "Library restore is unavailable.",
      });
    }
    return bridge.confirmLibraryRestore(restoreToken);
  };

  const handleCancelLibraryRestore = (restoreToken: string): Promise<void> => {
    if (!bridge || typeof bridge.cancelLibraryRestore !== "function") {
      return Promise.resolve();
    }
    return bridge.cancelLibraryRestore(restoreToken);
  };

  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          handleClose();
        }
      }}
      aria-labelledby={titleId}
      className="h-[min(760px,calc(100vh-2rem))] w-full max-w-[980px] gap-0 overflow-hidden p-0"
    >
      <output
        aria-live="polite"
        data-testid="settings-sleep-timer-announcement"
        className="sr-only"
      >
        {sleepTimerAnnouncement}
      </output>
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <aside className="flex w-full shrink-0 flex-col gap-gutter-sm border-b border-outline-variant bg-surface-container-low/60 p-gutter-md sm:w-56 sm:border-b-0 sm:border-r">
          <Text as="h2" id={titleId} variant="headline-md" className="px-0.5">
            Settings
          </Text>
          <div className="relative">
            <Icon
              icon={Search}
              size="xs"
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
            />
            <Input
              ref={searchInputRef}
              aria-label="Search settings"
              aria-keyshortcuts="/"
              placeholder="Search settings"
              value={searchQuery}
              onChange={(event) => handleSearchChange(event.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              className="w-full py-1.5 pl-8 pr-8"
            />
            {!searchFocused && searchQuery.length === 0 ? (
              <span
                data-testid="settings-search-keycap"
                aria-hidden="true"
                className="pointer-events-none absolute right-1.5 top-1/2 inline-flex h-5 min-w-5 -translate-y-1/2 select-none items-center justify-center rounded-sm border border-outline-variant bg-surface-container px-1 font-mono text-[11px] leading-none text-on-surface-variant"
              >
                /
              </span>
            ) : null}
          </div>
          <nav
            aria-label="Settings sections"
            className="flex min-h-0 flex-col gap-0.5 overflow-y-auto"
          >
            {visibleSections.map((entry) => {
              const active = entry.section === effectiveSection;
              const NavIcon = entry.icon;
              return (
                <button
                  key={entry.section}
                  id={`settings-nav-${entry.section}`}
                  ref={(node) => {
                    navButtonRefs.current.set(entry.section, node);
                  }}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setActiveSection(entry.section)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-default px-2.5 py-2 text-left font-label text-[13px] leading-snug transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary",
                    active
                      ? "bg-surface-container font-medium text-on-surface"
                      : "text-on-surface-variant hover:bg-surface-container/70 hover:text-on-surface",
                  )}
                >
                  <Icon
                    icon={NavIcon}
                    size="sm"
                    className={cn("shrink-0", active ? "text-primary" : "text-on-surface-variant")}
                  />
                  <span className="truncate">{entry.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-gutter-sm px-gutter-md pb-gutter-sm pt-gutter-md">
            <Text variant="label-md" tone="muted">
              Settings / {activeNavEntry.label}
            </Text>
            <button
              type="button"
              aria-label="Close Settings"
              title="Close Settings"
              onClick={handleClose}
              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-default text-on-surface-variant transition-colors duration-state-change hover:bg-surface-container hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={X} size="sm" />
            </button>
          </div>

          <div
            data-testid="settings-content"
            className="min-h-0 flex-1 overflow-y-auto px-gutter-md pb-gutter-md"
          >
            {!isWorkerConnected ? (
              <output
                data-testid="worker-offline-banner"
                className="mb-gutter-sm flex items-center justify-between gap-gutter-sm rounded-control border border-outline-variant bg-surface-container-low px-3 py-2"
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
            ) : effectiveSection === "general" ? (
              <GeneralSection
                settings={settings}
                permissions={desktopState.permissions}
                readAloudShortcut={desktopState.readAloudShortcut}
                searchQuery={searchQuery}
                sectionMatches={titleMatchesBySection.general}
                onUpdateSettings={updateSettingsFireAndForget}
                onRequestMicrophonePermission={
                  typeof bridge?.requestMicrophonePermission === "function"
                    ? handleRequestMicrophonePermission
                    : undefined
                }
                onRequestSpeechRecognitionPermission={
                  typeof bridge?.requestSpeechRecognitionPermission === "function"
                    ? handleRequestSpeechRecognitionPermission
                    : undefined
                }
                onRequestAccessibilityPermission={
                  typeof bridge?.requestAccessibilityPermission === "function"
                    ? handleRequestAccessibilityPermission
                    : undefined
                }
                onRequestInputMonitoringPermission={
                  typeof bridge?.requestInputMonitoringPermission === "function"
                    ? handleRequestInputMonitoringPermission
                    : undefined
                }
                updateState={updateState}
                onCheckForUpdates={onCheckForUpdates}
                onOpenUpdateRelease={onOpenUpdateRelease}
              />
            ) : effectiveSection === "appearance" ? (
              <AppearanceSection
                settings={settings}
                searchQuery={searchQuery}
                sectionMatches={titleMatchesBySection.appearance}
                onUpdateSettings={onUpdateSettings}
                repository={highlightRepository}
                readerFormatting={readerFormatting}
                onUpdateReaderFormatting={handleUpdateReaderFormatting}
              />
            ) : effectiveSection === "storage" ? (
              <StorageSection
                syncState={syncState}
                candidates={syncCandidates}
                connecting={syncConnecting}
                connectError={syncConnectError}
                onClearConnectError={() => setSyncConnectError(null)}
                onPickFolder={handlePickSyncFolder}
                onConnectFolder={handleConnectSyncFolder}
                googleDriveAvailable={googleDriveAvailable ?? Boolean(bridge?.connectGoogleDrive)}
                googleDriveConnectPhase={googleDriveConnectPhase}
                onConnectGoogleDrive={handleConnectGoogleDrive}
                onCancelGoogleDriveConnect={handleCancelGoogleDriveConnect}
                onSyncNow={handleSyncNow}
                onPause={handlePauseSync}
                onResume={handleResumeSync}
                onDisconnect={handleDisconnectSync}
                onExportBackup={handleExportLibraryBackup}
                onPrepareRestore={handlePrepareLibraryRestore}
                onConfirmRestore={handleConfirmLibraryRestore}
                onCancelRestore={handleCancelLibraryRestore}
                searchQuery={searchQuery}
              />
            ) : effectiveSection === "read-aloud" ? (
              <ReadAloudSection
                settings={settings}
                providers={desktopState.providers.tts}
                activeSlot={desktopState.workerHealth?.active_tts ?? null}
                downloadProgress={ttsDownloadProgress}
                playbackPhase={activePlaybackPhase}
                hasBridge={Boolean(bridge)}
                searchQuery={searchQuery}
                sectionMatches={titleMatchesBySection["read-aloud"]}
                deepLinkToken={focusRequest?.section === "read-aloud" ? pendingNavFocus : null}
                deepLinkFocus={focusRequest?.section === "read-aloud" ? focusRequest.focus : null}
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
                sleepTimer={desktopState.readAloudTimer}
                onSelectSleepTimer={handleSelectSleepTimer}
                pronunciationLexicon={{
                  entries: pronunciationEntries,
                  bookEntries: pronunciationBookEntries,
                  books: pronunciationBooks,
                  scope: pronunciationScope,
                  selectedBookId: pronunciationSelectedBookId,
                  onScopeChange: handlePronunciationScopeChange,
                  onBookChange: handlePronunciationBookChange,
                  loading:
                    pronunciationScope === "book" ? pronunciationBookLoading : pronunciationLoading,
                  loadError:
                    pronunciationScope === "book"
                      ? pronunciationBookLoadError
                      : pronunciationLoadError,
                  saving: pronunciationSaving,
                  saveError: pronunciationSaveError,
                  deleteError: pronunciationDeleteError,
                  previewBusy: playbackBusy,
                  previewError,
                  previewingDraft: previewTarget?.kind === "draft",
                  previewingEntryId: previewTarget?.kind === "entry" ? previewTarget.entryId : null,
                  isMockTts: isPronunciationMockTts,
                  disabled: !bridge || typeof bridge.libraryCall !== "function",
                  onRetryLoad: () => {
                    if (pronunciationScope === "book" && pronunciationSelectedBookId) {
                      void refreshPronunciationBookEntries(pronunciationSelectedBookId, true);
                    } else {
                      void refreshPronunciationEntries(true);
                    }
                  },
                  onSaveEntry: handleSavePronunciationEntry,
                  onDeleteEntry: handleDeletePronunciationEntry,
                  onPreviewDraft: (draft) => void handlePreviewDraft(draft),
                  onPreviewEntry: (entry) => void handlePreviewEntry(entry),
                  onStopPreview: () => void handleStopPreview(),
                  onClearDeleteError: () => setPronunciationDeleteError(null),
                  onClearSaveError: () => setPronunciationSaveError(null),
                  onClearPreviewError: () => setPreviewError(null),
                }}
              />
            ) : effectiveSection === "dictation" ? (
              <DictationSection
                settings={settings}
                dictation={desktopState.dictation}
                searchQuery={searchQuery}
                sectionMatches={titleMatchesBySection.dictation}
                onUpdateSettings={updateSettingsFireAndForget}
                onDownloadLanguage={
                  typeof bridge?.downloadDictationLanguage === "function"
                    ? handleDownloadDictationLanguage
                    : undefined
                }
                downloadProgress={desktopState.dictation.downloadProgress}
                downloadError={desktopState.dictation.downloadError}
              />
            ) : (
              <McpServerSection
                settings={settings}
                mcpServerStatus={mcpServerStatus}
                mcpServerRetrying={mcpServerRetrying}
                mcpServerRegenerating={mcpServerRegenerating}
                onRetryMcpServer={() => void handleRetryMcpServer()}
                onRegenerateMcpServerToken={handleRegenerateMcpServerToken}
                onUpdateSettings={updateSettingsFireAndForget}
                searchQuery={searchQuery}
                sectionMatches={titleMatchesBySection["mcp-server"]}
              />
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
