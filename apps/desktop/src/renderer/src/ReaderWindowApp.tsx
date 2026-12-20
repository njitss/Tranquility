import {
  resolveAppTheme,
  useSyncTheme,
  useSystemPrefersDark,
  useThemeOverrides,
} from "@tranquility/design-system";
import {
  type AppSettings,
  InMemoryLibraryRepository,
  type LibraryRepository,
} from "@tranquility/shared";
import { useEffect, useMemo, useState } from "react";
import { createIpcLibraryRepository } from "./lib/ipc-library-repository.js";
import { ReadingRoomView } from "./views/ReadingRoomView.js";

export interface ReaderWindowAppProps {
  bookId: string;
  repository?: LibraryRepository;
}

/**
 * Dedicated per-book Reading Room window root syncing theme and repository updates via IPC.
 */
export function ReaderWindowApp({ bookId, repository }: ReaderWindowAppProps) {
  const defaultRepository = useMemo(
    () =>
      window.tranquility?.libraryCall
        ? createIpcLibraryRepository(window.tranquility)
        : new InMemoryLibraryRepository(),
    [],
  );
  const activeRepository = repository ?? defaultRepository;

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const currentTheme = settings?.general.theme ?? "system";
  const systemPrefersDark = useSystemPrefersDark();
  const resolvedAppTheme = useMemo(
    () =>
      resolveAppTheme({
        preset: currentTheme,
        appearance: settings?.appearance,
        systemPrefersDark,
      }),
    [currentTheme, settings?.appearance, systemPrefersDark],
  );
  useSyncTheme(resolvedAppTheme.dataTheme);
  useThemeOverrides(resolvedAppTheme.overrides);

  useEffect(() => {
    const bridge = window.tranquility;
    if (!bridge) {
      return;
    }

    let active = true;
    void bridge
      .getSettings()
      .then((nextSettings) => {
        if (active) {
          setSettings(nextSettings);
        }
      })
      .catch(() => {});

    const unsubSettings = bridge.onSettingsChanged((next) => {
      setSettings(next);
    });

    return () => {
      active = false;
      unsubSettings();
    };
  }, []);

  return (
    <main className="h-screen w-screen overflow-hidden bg-background text-on-surface">
      <ReadingRoomView
        repository={activeRepository}
        bookId={bookId}
        themePreference={currentTheme}
        appearance={settings?.appearance}
        onRetryPendingBook={() => {
          const syncNow = window.tranquility?.syncNow;
          if (!syncNow) {
            return;
          }
          return syncNow().then(() => undefined);
        }}
      />
    </main>
  );
}
