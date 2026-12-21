import {
  type AppRoute,
  type AppSettings,
  type AppTheme,
  type AppThemeLibrary,
  type Book,
  type Collection,
  type CollectionIcon,
  InMemoryLibraryRepository,
  type LibraryRepository,
  type PartialAppSettings,
  type SettingsSection,
  type TTSPlaybackConfig,
  type UpdateCollectionInput,
  type UpdateStateSnapshot,
} from "@tranquility/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type LibraryNotice, LibraryNoticeBanner } from "./components/LibraryNoticeBanner.js";
import { LibrarySidebar, type MoveCollectionOptions } from "./components/LibrarySidebar.js";
import { ThemeProvider } from "./components/ThemeProvider.js";
import { WindowTitlebar } from "./components/WindowTitlebar.js";
import { pickContinueReadingBook } from "./lib/continue-reading.js";
import { createIpcLibraryRepository } from "./lib/ipc-library-repository.js";
import { WebAudioPlaybackHost } from "./lib/web-audio-host.js";
import { type LibraryUndoNotice, LibraryView } from "./views/LibraryView.js";
import { SettingsView } from "./views/SettingsView.js";
import { VoiceDesignView } from "./views/VoiceDesignView.js";
import { HomeView } from "./views/home/HomeView.js";

const THEME_CYCLE: readonly AppTheme[] = ["system", "light", "dark"];

function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.closest("input, textarea, select")) {
    return true;
  }
  const editable = target.closest("[contenteditable]");
  return editable !== null && editable.getAttribute("contenteditable") !== "false";
}

function hasOpenOverlayDialog(): boolean {
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

function clearActiveCustomThemeSelection(library: AppThemeLibrary): AppThemeLibrary {
  const cleared: AppThemeLibrary = { ...library, activeCustomThemeId: null };
  if (library.selectionMode === "pair" || "lightCustomThemeId" in library) {
    return { ...cleared, lightCustomThemeId: null, darkCustomThemeId: null };
  }
  return cleared;
}

export interface AppShellProps {
  repository?: LibraryRepository;
  onOpenBook?: (bookId: string) => void;
}

/**
 * Top-level desktop application shell routing between Library and Settings.
 */
export function AppShell({ repository, onOpenBook }: AppShellProps) {
  const defaultRepository = useMemo(
    () =>
      window.tranquility?.libraryCall
        ? createIpcLibraryRepository(window.tranquility)
        : new InMemoryLibraryRepository(),
    [],
  );
  const activeRepository = repository ?? defaultRepository;
  const usesLibraryChangeBroadcast =
    repository === undefined &&
    typeof window.tranquility?.libraryCall === "function" &&
    typeof window.tranquility?.onLibraryChanged === "function";

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [route, setRoute] = useState<AppRoute>("home");
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [libraryFeedback, setLibraryFeedback] = useState<LibraryNotice | null>(null);
  const [draggedBookIds, setDraggedBookIds] = useState<readonly string[] | null>(null);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [bookUndoNotice, setBookUndoNotice] = useState<LibraryUndoNotice | null>(null);
  const undoShortcutInFlightRef = useRef(false);
  const [updateState, setUpdateState] = useState<UpdateStateSnapshot | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsFocusRequest, setSettingsFocusRequest] = useState<{
    section: SettingsSection;
    token: number;
  } | null>(null);
  const settingsFocusSeqRef = useRef(0);
  const updateSeqRef = useRef(0);
  const audioHostRef = useRef<WebAudioPlaybackHost | null>(null);

  const continueBook = useMemo(() => pickContinueReadingBook(books), [books]);

  useEffect(() => {
    const bridge = window.tranquility;
    if (!bridge) {
      return;
    }

    let active = true;
    const seq = updateSeqRef.current;
    void bridge
      .getSettings()
      .then((nextSettings) => {
        if (active && updateSeqRef.current === seq) {
          setSettings(nextSettings);
        }
      })
      .catch(() => {});

    const unsubSettings = bridge.onSettingsChanged((next) => {
      updateSeqRef.current += 1;
      setSettings(next);
    });
    const unsubNavigate = bridge.onNavigate?.((nextRoute) => {
      setLibraryFeedback(null);
      setSettingsOpen(false);
      setSettingsFocusRequest(null);
      setRoute(nextRoute);
    });
    const unsubSettingsFocus = bridge.onSettingsFocus?.((section) => {
      setLibraryFeedback(null);
      settingsFocusSeqRef.current += 1;
      setSettingsOpen(true);
      setSettingsFocusRequest({
        section,
        token: settingsFocusSeqRef.current,
      });
    });
    return () => {
      active = false;
      unsubSettings();
      unsubNavigate?.();
      unsubSettingsFocus?.();
    };
  }, []);

  useEffect(() => {
    const bridge = window.tranquility;
    if (!bridge) {
      return;
    }

    let active = true;
    let receivedUpdate = false;
    if (typeof bridge.getUpdateState === "function") {
      void bridge
        .getUpdateState()
        .then((next) => {
          if (active && !receivedUpdate && next) {
            setUpdateState(next);
          }
        })
        .catch(() => {});
    }

    const unsubscribe =
      typeof bridge.onUpdateStateChanged === "function"
        ? bridge.onUpdateStateChanged((next) => {
            if (active && next) {
              receivedUpdate = true;
              setUpdateState(next);
            }
          })
        : undefined;

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    const bridge = window.tranquility;
    if (!bridge?.onTtsAudioFrame) {
      return;
    }

    const host = new WebAudioPlaybackHost({
      mediaSessionFallbackEnabled: !bridge.usesNativeNowPlaying,
      onAck: (ack) => {
        void bridge.ackTtsSentence?.(ack)?.catch(() => {});
      },
      onControl: (req) => {
        void bridge.controlSpeech?.(req)?.catch(() => {});
      },
      onStop: (expectedSessionId) => {
        void bridge
          .stopReadAloud?.(expectedSessionId ? { expectedSessionId } : {})
          ?.catch(() => {});
      },
      onSentenceStart: (progress) => {
        void bridge.reportTtsPlaybackProgress?.(progress)?.catch(() => {});
      },
    });
    audioHostRef.current = host;

    let active = true;
    let playbackConfigRevision = 0;
    const applyPlaybackConfig = (config: TTSPlaybackConfig) => {
      audioHostRef.current?.setPlaybackConfig({
        speed: config.speed,
        volume: config.volume,
        nativeSpeed: config.nativeSpeed,
        ownerBookId: config.ownerBookId,
      });
    };
    const unsubAudio = bridge.onTtsAudioFrame((frame) => {
      host.handleFrame(frame);
    });
    const applyNativeNowPlayingAvailability = (available: boolean) => {
      if (active) {
        host.setMediaSessionFallbackEnabled(!available);
      }
    };
    if (typeof bridge.getState === "function") {
      void bridge
        .getState()
        .then((state) => {
          if (typeof state?.nativeNowPlayingAvailable === "boolean") {
            applyNativeNowPlayingAvailability(state.nativeNowPlayingAvailable);
          }
        })
        .catch(() => {});
    }
    const unsubState = bridge.onStateChanged?.((state) => {
      if (typeof state?.nativeNowPlayingAvailable === "boolean") {
        applyNativeNowPlayingAvailability(state.nativeNowPlayingAvailable);
      }
    });
    const unsubPlaybackConfig = bridge.onTtsPlaybackConfigChanged?.((config) => {
      if (active && config) {
        playbackConfigRevision += 1;
        applyPlaybackConfig(config);
      }
    });
    if (typeof bridge.getTtsPlaybackConfig === "function") {
      const retrievalRevision = playbackConfigRevision;
      void bridge
        .getTtsPlaybackConfig()
        .then((config) => {
          if (active && config && playbackConfigRevision === retrievalRevision) {
            applyPlaybackConfig(config);
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      unsubAudio();
      unsubState?.();
      unsubPlaybackConfig?.();
      host.dispose();
      if (audioHostRef.current === host) {
        audioHostRef.current = null;
      }
    };
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const [nextBooks, nextCollections] = await Promise.all([
        activeRepository.listBooks(),
        activeRepository.listCollections(),
      ]);
      setBooks(nextBooks);
      setCollections(nextCollections);
      setActiveCollectionId((prev) =>
        prev && nextCollections.some((collection) => collection.id === prev) ? prev : null,
      );
    } catch {
      // Preserve last known Library snapshot if repository refresh fails.
    }
  }, [activeRepository]);

  useEffect(() => {
    const unsubLibrary = window.tranquility?.onLibraryChanged?.((event) => {
      if (event.kind === "library" || event.kind === "annotations") {
        void refreshLibrary();
      }
    });
    return () => {
      unsubLibrary?.();
    };
  }, [refreshLibrary]);

  useEffect(() => {
    let active = true;
    void Promise.all([activeRepository.listBooks(), activeRepository.listCollections()])
      .then(([nextBooks, nextCollections]) => {
        if (active) {
          setBooks(nextBooks);
          setCollections(nextCollections);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [activeRepository]);

  const handleUpdateSettings = async (patch: PartialAppSettings) => {
    if (!window.tranquility) {
      return;
    }
    const seq = ++updateSeqRef.current;
    const next = await window.tranquility.updateSettings(patch);
    if (updateSeqRef.current === seq) {
      setSettings(next);
    }
  };

  const handleCycleTheme = (currentTheme: AppTheme, customAppThemeActive: boolean) => {
    const index = THEME_CYCLE.indexOf(currentTheme);
    const nextTheme = THEME_CYCLE[(index + 1) % THEME_CYCLE.length] ?? "system";
    if (settings && customAppThemeActive) {
      void handleUpdateSettings({
        general: { theme: nextTheme },
        appearance: {
          appTheme: clearActiveCustomThemeSelection(settings.appearance.appTheme),
        },
      }).catch(() => {});
      return;
    }
    void handleUpdateSettings({ general: { theme: nextTheme } }).catch(() => {});
  };

  const handleCheckForUpdates = useCallback(async () => {
    const bridge = window.tranquility;
    if (typeof bridge?.checkForUpdates !== "function") {
      return;
    }
    try {
      const next = await bridge.checkForUpdates();
      if (next) {
        setUpdateState(next);
      }
    } catch {
      // Main process remains authoritative via onUpdateStateChanged.
    }
  }, []);

  const handleOpenUpdateRelease = useCallback(async () => {
    const bridge = window.tranquility;
    if (typeof bridge?.openUpdateRelease !== "function") {
      return;
    }
    try {
      await bridge.openUpdateRelease();
    } catch {
      // External-link failures are swallowed silently.
    }
  }, []);

  const handleCreateCollection = async (
    name: string,
    parentId?: string | null,
    icon?: CollectionIcon | null,
  ) => {
    setLibraryFeedback(null);
    try {
      const created = await activeRepository.createCollection({
        name,
        ...(parentId ? { parentId } : {}),
        ...(icon ? { icon } : {}),
      });
      setCollections((prev) => [...prev, created]);
    } catch (error) {
      setLibraryFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to create Collection.",
      });
      throw error;
    }
  };

  const updateCollection = async (
    collectionId: string,
    patch: UpdateCollectionInput,
    failureMessage: string,
  ) => {
    setLibraryFeedback(null);
    try {
      const updated = await activeRepository.updateCollection(collectionId, patch);
      setCollections((prev) =>
        prev.map((collection) => (collection.id === updated.id ? updated : collection)),
      );
    } catch (error) {
      setLibraryFeedback({
        tone: "error",
        badge: "Error",
        message: failureMessage,
      });
      throw error;
    }
  };

  const handleRenameCollection = (
    collectionId: string,
    name: string,
    icon?: CollectionIcon | null,
  ) => {
    const patch: UpdateCollectionInput = icon === undefined ? { name } : { name, icon };
    return updateCollection(collectionId, patch, "Unable to rename Collection.");
  };

  const handleUpdateCollectionIcon = (collectionId: string, icon: CollectionIcon | null) =>
    updateCollection(collectionId, { icon }, "Unable to update Collection icon.");

  const handleMoveCollection = async (
    collectionId: string,
    parentId: string | null,
    options?: MoveCollectionOptions,
  ) => {
    setLibraryFeedback(null);
    try {
      const moved = await activeRepository.moveCollection(collectionId, { parentId });
      setCollections((prev) =>
        prev.map((collection) => (collection.id === moved.id ? moved : collection)),
      );
    } catch (error) {
      if (options?.surfaceFailureFeedback) {
        setLibraryFeedback({
          tone: "error",
          badge: "Error",
          message: "Unable to move Collection.",
        });
      }
      throw error;
    }
  };

  const handleDeleteCollection = async (collectionId: string) => {
    setLibraryFeedback(null);
    try {
      await activeRepository.deleteCollection(collectionId);
      setCollections((prev) => prev.filter((collection) => collection.id !== collectionId));
      setActiveCollectionId((prev) => (prev === collectionId ? null : prev));
      setBooks((prev) =>
        prev.map((book) =>
          book.collectionIds.includes(collectionId)
            ? {
                ...book,
                collectionIds: book.collectionIds.filter((id) => id !== collectionId),
              }
            : book,
        ),
      );
      await refreshLibrary();
    } catch (error) {
      setLibraryFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to delete Collection.",
      });
      throw error;
    }
  };

  const handleBookDragStart = useCallback((bookIds: readonly string[]) => {
    setDraggedBookIds(bookIds);
  }, []);

  const handleBookDragEnd = useCallback(() => {
    setDraggedBookIds(null);
  }, []);

  const handleDropBooksOnCollection = useCallback(
    async (collectionId: string, bookIds: readonly string[]) => {
      setDraggedBookIds(null);
      const booksById = new Map(books.map((book) => [book.id, book]));
      const targetBookIds = bookIds.filter((bookId) => {
        const book = booksById.get(bookId);
        return !book || !book.collectionIds.includes(collectionId);
      });
      if (targetBookIds.length === 0) {
        return;
      }
      setLibraryFeedback(null);
      try {
        const updatedBooks = await activeRepository.assignBooksToCollection(
          targetBookIds,
          collectionId,
        );
        const updatedById = new Map(updatedBooks.map((book) => [book.id, book]));
        setBooks((previous) => previous.map((book) => updatedById.get(book.id) ?? book));
        if (!usesLibraryChangeBroadcast) {
          setLibraryRevision((previous) => previous + 1);
        }
      } catch {
        setLibraryFeedback({
          tone: "error",
          badge: "Error",
          message: "Unable to add book to Collection.",
        });
      }
    },
    [activeRepository, books, usesLibraryChangeBroadcast],
  );

  const handleOpenBook = (bookId: string) => {
    if (onOpenBook) {
      onOpenBook(bookId);
      return;
    }
    void window.tranquility?.openBookWindow?.(bookId);
  };

  const handleSelectCollection = (collectionId: string | null) => {
    setActiveCollectionId(collectionId);
    setLibraryFeedback(null);
    setRoute("library");
  };

  const handleOpenHome = () => {
    setLibraryFeedback(null);
    setSettingsFocusRequest(null);
    setRoute("home");
  };

  const handleOpenVoiceDesign = () => {
    setLibraryFeedback(null);
    setRoute("voice-design");
  };

  useEffect(() => {
    if (route === "library" || !bookUndoNotice) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) {
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
        return;
      }
      if (event.key.toLowerCase() !== "z") {
        return;
      }
      if (
        isEditableShortcutTarget(event.target) ||
        isEditableShortcutTarget(document.activeElement) ||
        hasOpenOverlayDialog()
      ) {
        return;
      }
      event.preventDefault();
      if (undoShortcutInFlightRef.current || bookUndoNotice.busy) {
        return;
      }
      undoShortcutInFlightRef.current = true;
      setBookUndoNotice((current) => (current ? { ...current, busy: true } : current));
      setLibraryFeedback(null);
      void activeRepository
        .undoLastBookRemoval()
        .then((restored) => {
          setBookUndoNotice(null);
          return restored.length > 0 ? refreshLibrary() : undefined;
        })
        .catch(() => {
          setBookUndoNotice((current) => (current ? { ...current, busy: false } : current));
          setLibraryFeedback({
            tone: "error",
            badge: "Error",
            message: "Unable to undo book removal.",
          });
        })
        .finally(() => {
          undoShortcutInFlightRef.current = false;
        });
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [route, bookUndoNotice, activeRepository, refreshLibrary]);

  return (
    <ThemeProvider settings={settings}>
      {(theme) => (
        <div className="relative h-dvh overflow-hidden flex bg-background text-on-surface">
          <WindowTitlebar />
          <LibrarySidebar
            books={books}
            collections={collections}
            activeRoute={route}
            settingsOpen={settingsOpen}
            activeCollectionId={activeCollectionId}
            theme={theme.currentTheme}
            primaryColor={theme.resolvedAppTheme.colors.accent}
            customThemeActive={theme.customAppThemeActive}
            collapsed={sidebarCollapsed}
            hasUpdateAvailable={updateState?.phase === "update-available"}
            onToggleCollapsed={() => setSidebarCollapsed((prev) => !prev)}
            onOpenHome={handleOpenHome}
            onSelectCollection={handleSelectCollection}
            onCreateCollection={handleCreateCollection}
            onRenameCollection={handleRenameCollection}
            onUpdateCollectionIcon={handleUpdateCollectionIcon}
            onMoveCollection={handleMoveCollection}
            onDeleteCollection={handleDeleteCollection}
            draggingBookIds={draggedBookIds}
            onCancelBookDrag={handleBookDragEnd}
            onDropBooksOnCollection={handleDropBooksOnCollection}
            onOpenVoiceDesign={handleOpenVoiceDesign}
            onCycleTheme={() => handleCycleTheme(theme.currentTheme, theme.customAppThemeActive)}
            onOpenSettings={() => {
              setLibraryFeedback(null);
              setSettingsFocusRequest(null);
              setSettingsOpen(true);
            }}
          />
          <main
            className={
              route === "home"
                ? "flex-1 min-w-0 h-full overflow-y-auto"
                : "flex-1 min-w-0 h-full px-gutter-lg pt-(--tq-layout-window-titlebar-height) pb-gutter-lg overflow-y-auto"
            }
          >
            {libraryFeedback ? (
              <div className="mb-gutter-md">
                <LibraryNoticeBanner
                  tone={libraryFeedback.tone}
                  badge={libraryFeedback.badge}
                  message={libraryFeedback.message}
                  onDismiss={() => setLibraryFeedback(null)}
                />
              </div>
            ) : null}
            {route === "home" ? (
              <HomeView
                continueBook={continueBook}
                onOpenLibrary={() => handleSelectCollection(null)}
                onOpenVoiceDesign={handleOpenVoiceDesign}
                onOpenBook={handleOpenBook}
              />
            ) : route === "voice-design" ? (
              <VoiceDesignView
                bridge={window.tranquility}
                settings={settings}
                onUpdateSettings={handleUpdateSettings}
              />
            ) : (
              <LibraryView
                repository={activeRepository}
                activeCollectionId={activeCollectionId}
                onOpenBook={handleOpenBook}
                onSelectCollection={handleSelectCollection}
                collections={collections}
                onLibraryMutated={refreshLibrary}
                libraryRevision={libraryRevision}
                onBookDragStart={handleBookDragStart}
                onBookDragEnd={handleBookDragEnd}
                undoNotice={bookUndoNotice}
                onUndoNoticeChange={setBookUndoNotice}
                primaryColor={theme.resolvedAppTheme.colors.accent}
              />
            )}
          </main>
          {settings && settingsOpen ? (
            <SettingsView
              bridge={window.tranquility}
              repository={activeRepository}
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              open={settingsOpen}
              onClose={() => {
                setSettingsOpen(false);
                setSettingsFocusRequest(null);
              }}
              focusRequest={settingsFocusRequest}
              updateState={updateState ?? undefined}
              onCheckForUpdates={handleCheckForUpdates}
              onOpenUpdateRelease={handleOpenUpdateRelease}
            />
          ) : null}
        </div>
      )}
    </ThemeProvider>
  );
}
