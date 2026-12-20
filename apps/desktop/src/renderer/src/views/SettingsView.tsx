import { AlertCircle, Button, Card, Icon, Input, Search, Text } from "@tranquility/design-system";
import {
  type AppSettings,
  DEFAULT_DICTATION_STATUS,
  DEFAULT_READER_FORMATTING,
  DEFAULT_READ_ALOUD_SHORTCUT_STATE,
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type DesktopAppState,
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
  type ReaderFormatting,
  ReaderFormattingSchema,
  STOPPED_MCP_SERVER_STATUS,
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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createIpcLibraryRepository } from "../lib/ipc-library-repository.js";
import { AppearanceSection } from "./settings/AppearanceSection.js";
import { DictationSection } from "./settings/DictationSection.js";
import { GeneralSection } from "./settings/GeneralSection.js";
import {
  PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
  PRONUNCIATION_LEXICON_SAVE_ERROR_COPY,
  type PronunciationBookOption,
  type PronunciationLexiconDraft,
  type PronunciationLexiconScope,
} from "./settings/PronunciationLexiconCard.js";
import { ReadAloudSection } from "./settings/ReadAloudSection.js";
import { StorageSection } from "./settings/StorageSection.js";
import { collectSchemaSearchTerms, matchesSearch } from "./settings/search.js";

export interface SettingsViewProps {
  bridge?: TranquilityBridge;
  repository?: LibraryRepository;
  settings: AppSettings;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  focusRequest?: { section: SettingsSection; token: number } | null;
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

/**
 * Single-column Zen Settings workspace for General, Read-Aloud, and Dictation preferences.
 */
export function SettingsView({
  bridge,
  repository,
  settings,
  onUpdateSettings,
  focusRequest = null,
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
  const [pendingReadAloudFocusToken, setPendingReadAloudFocusToken] = useState<number | null>(null);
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
  const readAloudSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (focusRequest?.section !== "read-aloud") {
      return;
    }
    setSearchQuery("");
    setOpenSections((prev) => (prev.tts ? prev : { ...prev, tts: true }));
    setPendingReadAloudFocusToken(focusRequest.token);
  }, [focusRequest]);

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
            setDesktopState(normalizeDesktopState(nextState));
          }
        })
        .catch(() => {});
    }

    const unsubscribe =
      typeof bridge.onStateChanged === "function"
        ? bridge.onStateChanged((nextState) => {
            if (active && nextState) {
              setDesktopState(normalizeDesktopState(nextState));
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
      "Pronunciation Lexicon",
      "Pronunciation",
      "Lexicon",
      "Pronounce",
      "Respelling",
      "Phonetic",
      "Word or phrase",
      "Per-book",
      "Book override",
      "Preview",
      ...ttsSchemaTerms,
    );

  const sttMatches =
    sttTitleMatch ||
    matchesSearch(
      searchQuery,
      "Dictation",
      "Speech-to-Text",
      "STT",
      "Apple Speech",
      "On-device",
      "Hold",
      "Toggle",
      "Language",
      "Alt+Space",
      "Download Language",
      "Mock Dictation",
      "Test mode",
      "Unavailable",
      "Ready",
    );

  const anySectionVisible =
    generalMatches || appearanceMatches || storageMatches || ttsMatches || sttMatches;

  useEffect(() => {
    if (pendingReadAloudFocusToken === null || searchQuery.trim() !== "" || !ttsMatches) {
      return;
    }
    const node = readAloudSectionRef.current;
    const trigger = node?.querySelector<HTMLElement>("button[aria-controls]");
    if (!node || !trigger) {
      return;
    }
    trigger.focus();
    node.scrollIntoView?.({ block: "nearest" });
    setPendingReadAloudFocusToken(null);
  }, [pendingReadAloudFocusToken, searchQuery, ttsMatches]);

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
          repository={highlightRepository}
          readerFormatting={readerFormatting}
          onUpdateReaderFormatting={handleUpdateReaderFormatting}
        />
      ) : null}

      {storageMatches ? (
        <StorageSection
          open={isSearching ? true : openSections.storage}
          onOpenChange={(open) => setSectionOpen("storage", open)}
          syncState={syncState}
          candidates={syncCandidates}
          connecting={syncConnecting}
          connectError={syncConnectError}
          onClearConnectError={() => setSyncConnectError(null)}
          onPickFolder={handlePickSyncFolder}
          onConnectFolder={handleConnectSyncFolder}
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
      ) : null}

      {ttsMatches ? (
        <div
          ref={readAloudSectionRef}
          className="rounded-shell"
          data-testid="read-aloud-settings-anchor"
        >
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
                pronunciationScope === "book" ? pronunciationBookLoadError : pronunciationLoadError,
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
        </div>
      ) : null}

      {sttMatches ? (
        <DictationSection
          open={isSearching ? true : openSections.stt}
          onOpenChange={(open) => setSectionOpen("stt", open)}
          settings={settings}
          dictation={desktopState.dictation}
          searchQuery={searchQuery}
          sectionMatches={sttTitleMatch}
          onUpdateSettings={updateSettingsFireAndForget}
          onDownloadLanguage={
            typeof bridge?.downloadDictationLanguage === "function"
              ? handleDownloadDictationLanguage
              : undefined
          }
          downloadProgress={desktopState.dictation.downloadProgress}
          downloadError={desktopState.dictation.downloadError}
        />
      ) : null}
    </section>
  );
}
