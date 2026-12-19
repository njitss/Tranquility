import { Badge, Button, Card, Icon, Text, X, useSyncTheme } from "@tranquility/design-system";
import {
  type AppRoute,
  type AppSettings,
  type AppTheme,
  type Book,
  type Collection,
  InMemoryLibraryRepository,
  type LibraryRepository,
  type PartialAppSettings,
} from "@tranquility/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LibrarySidebar } from "./components/LibrarySidebar.js";
import { WindowTitlebar } from "./components/WindowTitlebar.js";
import { createIpcLibraryRepository } from "./lib/ipc-library-repository.js";
import { WebAudioPlaybackHost } from "./lib/web-audio-host.js";
import { LibraryView } from "./views/LibraryView.js";
import { SettingsView } from "./views/SettingsView.js";
import { VoiceDesignView } from "./views/VoiceDesignView.js";

const THEME_CYCLE: readonly AppTheme[] = ["system", "light", "dark"];

interface ShellFeedback {
  tone: "error" | "info";
  badge: string;
  message: string;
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

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [route, setRoute] = useState<AppRoute>("library");
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [libraryFeedback, setLibraryFeedback] = useState<ShellFeedback | null>(null);
  const [ttsProviderState, setTtsProviderState] = useState<{
    activeProviderId: string | null;
    providers: Array<{ id: string; capabilities: { native_speed: boolean } }>;
  }>({ activeProviderId: null, providers: [] });
  const updateSeqRef = useRef(0);
  const audioHostRef = useRef<WebAudioPlaybackHost | null>(null);

  const currentTheme = settings?.general.theme ?? "system";
  useSyncTheme(currentTheme);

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
      setRoute(nextRoute);
    });
    return () => {
      active = false;
      unsubSettings();
      unsubNavigate?.();
    };
  }, []);

  useEffect(() => {
    const bridge = window.tranquility;
    if (!bridge?.onTtsAudioFrame) {
      return;
    }

    const host = new WebAudioPlaybackHost({
      onAck: (ack) => {
        void bridge.ackTtsSentence?.(ack)?.catch(() => {});
      },
      onControl: (req) => {
        void bridge.controlSpeech?.(req)?.catch(() => {});
      },
      onSentenceStart: (progress) => {
        void bridge.reportTtsPlaybackProgress?.(progress)?.catch(() => {});
      },
    });
    audioHostRef.current = host;

    const unsubAudio = bridge.onTtsAudioFrame((frame) => {
      host.handleFrame(frame);
    });

    let active = true;
    const syncTtsProviders = (state: {
      workerHealth: { active_tts: { provider_id: string | null } } | null;
      providers: { tts: Array<{ id: string; capabilities: { native_speed: boolean } }> };
    }) => {
      setTtsProviderState({
        activeProviderId: state.workerHealth?.active_tts.provider_id ?? null,
        providers: state.providers.tts,
      });
    };

    if (typeof bridge.getState === "function") {
      void bridge
        .getState()
        .then((nextState) => {
          if (active && nextState) {
            syncTtsProviders(nextState);
          }
        })
        .catch(() => {});
    }
    const unsubState =
      typeof bridge.onStateChanged === "function"
        ? bridge.onStateChanged((nextState) => {
            if (active && nextState) {
              syncTtsProviders(nextState);
            }
          })
        : undefined;

    return () => {
      active = false;
      unsubAudio();
      unsubState?.();
      host.dispose();
      if (audioHostRef.current === host) {
        audioHostRef.current = null;
      }
    };
  }, []);

  const ttsSpeed = settings?.tts.speed;
  const ttsVolume = settings?.tts.volume;
  const resolvedTtsProviderId = ttsProviderState.activeProviderId ?? settings?.tts.providerId;
  const activeTtsNativeSpeed =
    ttsProviderState.providers.find((p) => p.id === resolvedTtsProviderId)?.capabilities
      .native_speed ?? true;

  useEffect(() => {
    if (ttsSpeed === undefined || ttsVolume === undefined || !audioHostRef.current) {
      return;
    }
    audioHostRef.current.setPlaybackConfig({
      speed: ttsSpeed,
      volume: ttsVolume,
      nativeSpeed: activeTtsNativeSpeed,
    });
  }, [ttsSpeed, ttsVolume, activeTtsNativeSpeed]);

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
    try {
      const next = await window.tranquility.updateSettings(patch);
      if (updateSeqRef.current === seq) {
        setSettings(next);
      }
    } catch {
      // Main process remains authoritative via onSettingsChanged.
    }
  };

  const handleCycleTheme = () => {
    const index = THEME_CYCLE.indexOf(currentTheme);
    const nextTheme = THEME_CYCLE[(index + 1) % THEME_CYCLE.length] ?? "system";
    void handleUpdateSettings({ general: { theme: nextTheme } });
  };

  const handleCreateCollection = async (name: string) => {
    try {
      const created = await activeRepository.createCollection({ name });
      setCollections((prev) => [...prev, created]);
      setLibraryFeedback(null);
    } catch (error) {
      setLibraryFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to create Collection.",
      });
      throw error;
    }
  };

  const handleRenameCollection = async (collectionId: string, name: string) => {
    try {
      const renamed = await activeRepository.renameCollection(collectionId, { name });
      setCollections((prev) =>
        prev.map((collection) => (collection.id === renamed.id ? renamed : collection)),
      );
      setLibraryFeedback(null);
    } catch (error) {
      setLibraryFeedback({
        tone: "error",
        badge: "Error",
        message: "Unable to rename Collection.",
      });
      throw error;
    }
  };

  const handleDeleteCollection = async (collectionId: string) => {
    try {
      await activeRepository.deleteCollection(collectionId);
      setCollections((prev) => prev.filter((collection) => collection.id !== collectionId));
      setLibraryFeedback(null);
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

  const handleOpenBook = (bookId: string) => {
    if (onOpenBook) {
      onOpenBook(bookId);
      return;
    }
    void window.tranquility?.openBookWindow?.(bookId);
  };

  return (
    <div className="relative h-screen overflow-hidden flex bg-background text-on-surface">
      <WindowTitlebar />
      <LibrarySidebar
        books={books}
        collections={collections}
        activeRoute={route}
        activeCollectionId={activeCollectionId}
        theme={currentTheme}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((prev) => !prev)}
        onSelectCollection={(collectionId) => {
          setActiveCollectionId(collectionId);
          setLibraryFeedback(null);
          setRoute("library");
        }}
        onCreateCollection={handleCreateCollection}
        onRenameCollection={handleRenameCollection}
        onDeleteCollection={handleDeleteCollection}
        onOpenVoiceDesign={() => {
          setLibraryFeedback(null);
          setRoute("voice-design");
        }}
        onCycleTheme={handleCycleTheme}
        onOpenSettings={() => {
          setLibraryFeedback(null);
          setRoute("settings");
        }}
      />
      <main className="flex-1 min-w-0 h-full px-gutter-lg pt-10 pb-gutter-lg overflow-y-auto">
        {libraryFeedback ? (
          <Card
            as="div"
            role={libraryFeedback.tone === "error" ? "alert" : "status"}
            aria-live="polite"
            className="mb-gutter-md py-gutter-sm px-panel-padding flex items-center justify-between gap-gutter-md bg-surface-container"
          >
            <div className="flex items-center gap-gutter-sm min-w-0">
              <Badge variant="status" tone={libraryFeedback.tone === "error" ? "err" : "warn"}>
                {libraryFeedback.badge}
              </Badge>
              <Text variant="ui-md" tone={libraryFeedback.tone === "error" ? "error" : "default"}>
                {libraryFeedback.message}
              </Text>
            </div>
            <Button
              variant="tertiary"
              size="icon"
              aria-label="Dismiss Library notice"
              onClick={() => setLibraryFeedback(null)}
              className="h-8 w-8 shrink-0"
            >
              <Icon icon={X} size="sm" />
            </Button>
          </Card>
        ) : null}
        {route === "settings" ? (
          settings ? (
            <SettingsView
              bridge={window.tranquility}
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
            />
          ) : (
            <Card>
              <Text variant="ui-md" tone="muted">
                Connecting to Tranquility core...
              </Text>
            </Card>
          )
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
            collections={collections}
            onLibraryMutated={refreshLibrary}
          />
        )}
      </main>
    </div>
  );
}
