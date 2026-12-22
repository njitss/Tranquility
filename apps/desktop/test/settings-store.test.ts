import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsStore } from "../src/main/core/settings-store.js";

describe("SettingsStore", () => {
  const dirs: string[] = [];

  const makeTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-settings-"));
    dirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      chmodSync(dir, 0o755);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("initializes defaults and persists atomic updates across reloads", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    expect(store.get()).toEqual(DEFAULT_APP_SETTINGS);

    const listener = vi.fn();
    const unsub = store.subscribe(listener);

    const updated = store.update({
      general: { showOverlay: false },
      tts: { speed: 1.35, voiceId: "stijn-nl" },
    });
    expect(updated.general.showOverlay).toBe(false);
    expect(updated.tts.speed).toBe(1.35);
    expect(updated.tts.voiceId).toBe("stijn-nl");
    expect(listener).toHaveBeenCalledTimes(1);

    unsub();
    store.update({ stt: { language: "nl" } });
    expect(listener).toHaveBeenCalledTimes(1);

    const reloaded = new SettingsStore({ storageDir: dir });
    expect(reloaded.get().tts.speed).toBe(1.35);
    expect(reloaded.get().stt.language).toBe("nl");
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf-8"))).toEqual(reloaded.get());
  });

  it("defaults general.mcpServerEnabled to false and persists toggling", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().general.mcpServerEnabled).toBe(false);
    expect(DEFAULT_APP_SETTINGS.general.mcpServerEnabled).toBe(false);

    const updated = store.update({ general: { mcpServerEnabled: true } });
    expect(updated.general.mcpServerEnabled).toBe(true);
    const reloaded = new SettingsStore({ storageDir: dir });
    expect(reloaded.get().general.mcpServerEnabled).toBe(true);
  });

  it("defaults preloadReadAloudModel to false and persists toggling it on and off", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().general.preloadReadAloudModel).toBe(false);

    store.update({ general: { preloadReadAloudModel: true } });
    expect(new SettingsStore({ storageDir: dir }).get().general.preloadReadAloudModel).toBe(true);

    store.update({ general: { preloadReadAloudModel: false } });
    expect(new SettingsStore({ storageDir: dir }).get().general.preloadReadAloudModel).toBe(false);
  });

  it("persists an iCloud Drive sync folder path across reloads without schema changes", () => {
    const dir = makeTempDir();
    const iCloudPath = "/Users/reader/Library/Mobile Documents/com~apple~CloudDocs/Tranquility";
    const store = new SettingsStore({ storageDir: dir });
    const updated = store.update({ storage: { syncFolderPath: iCloudPath } });
    expect(updated.storage.syncFolderPath).toBe(iCloudPath);

    const reloaded = new SettingsStore({ storageDir: dir });
    expect(reloaded.get().storage.syncFolderPath).toBe(iCloudPath);
  });

  it("rejects invalid updates via Zod schema", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    expect(() => store.update({ tts: { speed: 9.5 } })).toThrow();
    expect(store.get().tts.speed).toBe(DEFAULT_APP_SETTINGS.tts.speed);
  });

  it("recovers gracefully when persisted JSON is corrupt", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "settings.json"), "{not-valid-json", "utf-8");

    const store = new SettingsStore({ storageDir: dir });
    expect(store.get()).toEqual(DEFAULT_APP_SETTINGS);

    const files = readdirSync(dir);
    expect(files.some((f) => f.startsWith("settings.json.corrupt."))).toBe(true);
  });

  it("preserves previous settings and does not notify listeners when write fails", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    const listener = vi.fn();
    store.subscribe(listener);

    chmodSync(dir, 0o555);
    expect(() => store.update({ general: { theme: "dark" } })).toThrow();
    expect(store.get()).toEqual(DEFAULT_APP_SETTINGS);
    expect(listener).not.toHaveBeenCalled();
  });

  it("throws on OS read error instead of quarantining or wiping settings", () => {
    const dir = makeTempDir();
    const settingsPath = join(dir, "settings.json");
    const customSettings = JSON.stringify({ general: { theme: "dark" } });
    writeFileSync(settingsPath, customSettings, "utf-8");
    chmodSync(settingsPath, 0o000);

    try {
      expect(() => new SettingsStore({ storageDir: dir })).toThrow();
    } finally {
      chmodSync(settingsPath, 0o644);
    }

    expect(readFileSync(settingsPath, "utf-8")).toBe(customSettings);
    const files = readdirSync(dir);
    expect(files).toEqual(["settings.json"]);
  });

  it("preserves existing boolean settings when update patch includes undefined", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    store.update({ general: { launchAtLogin: true } });

    const updated = store.update({
      general: { theme: "dark", launchAtLogin: undefined },
    });
    expect(updated.general.theme).toBe("dark");
    expect(updated.general.launchAtLogin).toBe(true);
  });

  it("populates defaults for missing top-level sections in legacy JSON without quarantining", () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ general: { theme: "dark" } }),
      "utf-8",
    );

    const store = new SettingsStore({ storageDir: dir });
    expect(store.get()).toEqual({
      ...DEFAULT_APP_SETTINGS,
      general: {
        ...DEFAULT_APP_SETTINGS.general,
        theme: "dark",
      },
    });
    expect(readdirSync(dir)).toEqual(["settings.json"]);
  });

  it("defaults appearance libraries and shallow-merges complete appearance updates with broadcast", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().appearance).toEqual({
      appTheme: { activeCustomThemeId: null, customThemes: [] },
      readerTheme: { activeCustomThemeId: null, customThemes: [] },
      dimBookCoversInDarkMode: 30,
    });

    const listener = vi.fn();
    store.subscribe(listener);
    const appTheme = {
      activeCustomThemeId: "theme-app-1",
      customThemes: [
        {
          id: "theme-app-1",
          name: "Cozy Evening",
          baseMode: "standard" as const,
          colors: { accent: "#3a7d44", cardSurface: "#fafafa" },
        },
      ],
    };
    const readerTheme = {
      activeCustomThemeId: null,
      customThemes: [
        {
          id: "theme-reader-1",
          name: "Fog",
          baseMode: "dark" as const,
          colors: { pageBackground: "#101112", pageText: "#eeeeee" },
        },
      ],
    };

    const updated = store.update({ appearance: { appTheme } });
    expect(updated.appearance.appTheme).toEqual(appTheme);
    expect(updated.appearance.readerTheme).toEqual({
      activeCustomThemeId: null,
      customThemes: [],
    });
    expect(listener).toHaveBeenCalledTimes(1);

    const updatedReader = store.update({ appearance: { readerTheme } });
    expect(updatedReader.appearance.appTheme).toEqual(appTheme);
    expect(updatedReader.appearance.readerTheme).toEqual(readerTheme);

    const reloaded = new SettingsStore({ storageDir: dir });
    expect(reloaded.get().appearance).toEqual({
      appTheme,
      readerTheme,
      dimBookCoversInDarkMode: 30,
    });
  });

  it("persists the dark-mode cover dimming percentage and migrates legacy or malformed stored values", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().appearance.dimBookCoversInDarkMode).toBe(30);

    store.update({ appearance: { dimBookCoversInDarkMode: 45 } });
    store.update({
      appearance: {
        appTheme: { activeCustomThemeId: null, customThemes: [] },
      },
    });
    expect(new SettingsStore({ storageDir: dir }).get().appearance.dimBookCoversInDarkMode).toBe(
      45,
    );

    const legacyDir = makeTempDir();
    writeFileSync(
      join(legacyDir, "settings.json"),
      JSON.stringify({
        general: { theme: "dark" },
        appearance: {
          appTheme: { activeCustomThemeId: null, customThemes: [] },
          readerTheme: { activeCustomThemeId: null, customThemes: [] },
        },
      }),
      "utf-8",
    );
    const legacy = new SettingsStore({ storageDir: legacyDir });
    expect(legacy.get().appearance.dimBookCoversInDarkMode).toBe(30);

    for (const [stored, expected] of [
      [true, 30],
      [false, 0],
    ] as const) {
      const legacyBooleanDir = makeTempDir();
      writeFileSync(
        join(legacyBooleanDir, "settings.json"),
        JSON.stringify({
          general: { theme: "dark" },
          appearance: {
            appTheme: { activeCustomThemeId: null, customThemes: [] },
            readerTheme: { activeCustomThemeId: null, customThemes: [] },
            dimBookCoversInDarkMode: stored,
          },
        }),
        "utf-8",
      );
      const migrated = new SettingsStore({ storageDir: legacyBooleanDir });
      expect(migrated.get().appearance.dimBookCoversInDarkMode).toBe(expected);
      expect(readdirSync(legacyBooleanDir)).toEqual(["settings.json"]);
    }

    const malformedDir = makeTempDir();
    writeFileSync(
      join(malformedDir, "settings.json"),
      JSON.stringify({
        appearance: {
          appTheme: { activeCustomThemeId: null, customThemes: [] },
          readerTheme: { activeCustomThemeId: null, customThemes: [] },
          dimBookCoversInDarkMode: "no",
        },
      }),
      "utf-8",
    );
    const malformed = new SettingsStore({ storageDir: malformedDir });
    expect(malformed.get().appearance.dimBookCoversInDarkMode).toBe(30);
    expect(
      JSON.parse(readFileSync(join(malformedDir, "settings.json"), "utf-8")).appearance
        .dimBookCoversInDarkMode,
    ).toBe(30);

    const outOfRangeDir = makeTempDir();
    writeFileSync(
      join(outOfRangeDir, "settings.json"),
      JSON.stringify({
        appearance: {
          appTheme: { activeCustomThemeId: null, customThemes: [] },
          readerTheme: { activeCustomThemeId: null, customThemes: [] },
          dimBookCoversInDarkMode: 150,
        },
      }),
      "utf-8",
    );
    const outOfRange = new SettingsStore({ storageDir: outOfRangeDir });
    expect(outOfRange.get().appearance.dimBookCoversInDarkMode).toBe(30);
    expect(
      JSON.parse(readFileSync(join(outOfRangeDir, "settings.json"), "utf-8")).appearance
        .dimBookCoversInDarkMode,
    ).toBe(30);
  });

  it("rejects invalid appearance updates without changing stored settings", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    const listener = vi.fn();
    store.subscribe(listener);

    for (const patch of [
      {
        appearance: {
          appTheme: {
            activeCustomThemeId: null,
            customThemes: [{ id: "t1", name: "Bad", colors: { accent: "#ABCDEF" } }],
          },
        },
      },
      {
        appearance: {
          appTheme: {
            activeCustomThemeId: null,
            customThemes: [
              { id: "t1", name: "Duplicate", colors: {} },
              { id: "t2", name: " duplicate ", colors: {} },
            ],
          },
        },
      },
      {
        appearance: {
          readerTheme: {
            activeCustomThemeId: null,
            customThemes: [{ id: "r1", name: "Bad Role", colors: { accent: "#000000" } }],
          },
        },
      },
      {
        appearance: {
          appTheme: {
            activeCustomThemeId: null,
            selectionMode: "invalid-mode",
            customThemes: [],
          },
        },
      },
      { appearance: { dimBookCoversInDarkMode: 101 } },
      { appearance: { dimBookCoversInDarkMode: "yes" } },
    ]) {
      expect(() => store.update(patch)).toThrow();
    }
    expect(store.get().appearance).toEqual(DEFAULT_APP_SETTINGS.appearance);
    expect(listener).not.toHaveBeenCalled();
  });

  it("rejects incomplete appearance library updates and preserves saved themes", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    const appTheme = {
      activeCustomThemeId: "theme-app-1",
      customThemes: [
        {
          id: "theme-app-1",
          name: "Cozy Evening",
          baseMode: "standard" as const,
          colors: { accent: "#3a7d44" },
        },
      ],
    };
    const readerTheme = {
      activeCustomThemeId: "theme-reader-1",
      customThemes: [
        {
          id: "theme-reader-1",
          name: "Fog",
          baseMode: "dark" as const,
          colors: { pageBackground: "#101112" },
        },
      ],
    };
    store.update({ appearance: { appTheme, readerTheme } });

    expect(() =>
      store.update({ appearance: { appTheme: { activeCustomThemeId: "theme-app-1" } } }),
    ).toThrow();
    expect(() => store.update({ appearance: { appTheme: { customThemes: [] } } })).toThrow();
    expect(() =>
      store.update({ appearance: { readerTheme: { activeCustomThemeId: null } } }),
    ).toThrow();
    expect(() => store.update({ appearance: { readerTheme: { customThemes: [] } } })).toThrow();
    expect(store.get().appearance).toEqual({
      appTheme,
      readerTheme,
      dimBookCoversInDarkMode: 30,
    });
  });

  it("repairs invalid persisted appearance without quarantining unrelated settings", () => {
    const dir = makeTempDir();
    const validTts = { ...DEFAULT_APP_SETTINGS.tts, speed: 1.4 };
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        general: { theme: "dark", launchAtLogin: true },
        tts: validTts,
        appearance: {
          appTheme: {
            activeCustomThemeId: "bad",
            customThemes: [{ id: "bad", name: " ", colors: { accent: "#FFFFFF" } }],
          },
          readerTheme: {
            activeCustomThemeId: "reader-1",
            customThemes: [
              {
                id: "reader-1",
                name: "Fog",
                baseMode: "dark",
                colors: { pageText: "#eeeeee" },
              },
            ],
          },
        },
      }),
      "utf-8",
    );

    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().general.theme).toBe("dark");
    expect(store.get().general.launchAtLogin).toBe(true);
    expect(store.get().tts.speed).toBe(1.4);
    expect(store.get().appearance.appTheme).toEqual({
      activeCustomThemeId: null,
      customThemes: [],
    });
    expect(store.get().appearance.readerTheme.customThemes).toHaveLength(1);
    expect(store.get().appearance.readerTheme.activeCustomThemeId).toBe("reader-1");
    expect(readdirSync(dir)).toEqual(["settings.json"]);
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf-8"))).toEqual(store.get());
  });

  it("repairs dangling persisted light/dark pair IDs to default slots without quarantining settings", () => {
    const dir = makeTempDir();
    const validTts = { ...DEFAULT_APP_SETTINGS.tts, speed: 1.3 };
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        general: { theme: "dark", launchAtLogin: true },
        tts: validTts,
        appearance: {
          appTheme: {
            activeCustomThemeId: null,
            selectionMode: "pair",
            lightCustomThemeId: "missing-light",
            darkCustomThemeId: "missing-dark",
            customThemes: [
              { id: "day", name: "Day", baseMode: "light", colors: {} },
              { id: "night", name: "Night", baseMode: "dark", colors: {} },
            ],
          },
          readerTheme: {
            activeCustomThemeId: null,
            selectionMode: "pair",
            lightCustomThemeId: "missing-light",
            darkCustomThemeId: "night",
            customThemes: [{ id: "night", name: "Night", baseMode: "dark", colors: {} }],
          },
        },
      }),
      "utf-8",
    );

    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().general).toMatchObject({ theme: "dark", launchAtLogin: true });
    expect(store.get().tts.speed).toBe(1.3);
    expect(store.get().appearance.appTheme).toMatchObject({
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
      customThemes: [{ id: "day" }, { id: "night" }],
    });
    expect(store.get().appearance.readerTheme).toMatchObject({
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "night",
    });
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf-8"))).toEqual(store.get());
  });

  it("persists default pair slots and preserves them while repairing dangling sibling slots", () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        general: { theme: "dark", launchAtLogin: true },
        appearance: {
          appTheme: {
            activeCustomThemeId: null,
            selectionMode: "pair",
            lightCustomThemeId: "default",
            darkCustomThemeId: "default",
            customThemes: [{ id: "day", name: "Day", baseMode: "light", colors: {} }],
          },
          readerTheme: {
            activeCustomThemeId: null,
            selectionMode: "pair",
            lightCustomThemeId: "default",
            darkCustomThemeId: "missing-dark",
            customThemes: [{ id: "night", name: "Night", baseMode: "dark", colors: {} }],
          },
        },
      }),
      "utf-8",
    );

    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().general).toMatchObject({ theme: "dark", launchAtLogin: true });
    expect(store.get().appearance.appTheme).toMatchObject({
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
      customThemes: [{ id: "day" }],
    });
    expect(store.get().appearance.readerTheme).toMatchObject({
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
    });
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf-8"))).toEqual(store.get());

    const updated = store.update({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: "default",
          darkCustomThemeId: "default",
          customThemes: [],
        },
      },
    });
    expect(updated.appearance.appTheme).toMatchObject({
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
    });
    expect(new SettingsStore({ storageDir: dir }).get().appearance.appTheme).toEqual(
      updated.appearance.appTheme,
    );
  });

  it("repairs dangling activeCustomThemeId to the preset while preserving saved themes", () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        general: { theme: "light" },
        appearance: {
          appTheme: {
            activeCustomThemeId: "missing",
            customThemes: [
              {
                id: "theme-1",
                name: "Kept",
                baseMode: "light",
                colors: { accent: "#123456" },
              },
            ],
          },
          readerTheme: {
            activeCustomThemeId: "missing-reader",
            customThemes: [
              {
                id: "reader-1",
                name: "Kept Reader",
                baseMode: "standard",
                colors: {},
              },
            ],
          },
        },
      }),
      "utf-8",
    );

    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().appearance.appTheme.activeCustomThemeId).toBeNull();
    expect(store.get().appearance.appTheme.customThemes).toHaveLength(1);
    expect(store.get().appearance.readerTheme.activeCustomThemeId).toBeNull();
    expect(store.get().appearance.readerTheme.customThemes).toHaveLength(1);
  });

  it("repairs malformed persisted lastHighlightColor without quarantining unrelated settings", () => {
    const dir = makeTempDir();
    const validTts = { ...DEFAULT_APP_SETTINGS.tts, speed: 1.4 };
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        general: {
          theme: "dark",
          launchAtLogin: true,
          lastHighlightColor: "Not A Valid Color!",
        },
        tts: validTts,
      }),
      "utf-8",
    );

    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().general.theme).toBe("dark");
    expect(store.get().general.launchAtLogin).toBe(true);
    expect(store.get().general.lastHighlightColor).toBe("botanical-sage");
    expect(store.get().tts.speed).toBe(1.4);
    expect(readdirSync(dir)).toEqual(["settings.json"]);
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf-8"))).toEqual(store.get());
  });

  it("preserves valid stale or custom palette IDs and rejects malformed updates strictly", () => {
    const dir = makeTempDir();
    const customId = "hlc-123e4567-e89b-12d3-a456-426614174000";
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ general: { lastHighlightColor: customId } }),
      "utf-8",
    );
    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().general.lastHighlightColor).toBe(customId);
    expect(
      store.update({ general: { lastHighlightColor: "cerulean" } }).general.lastHighlightColor,
    ).toBe("cerulean");
    expect(() => store.update({ general: { lastHighlightColor: "bad color" } })).toThrow();
    expect(store.get().general.lastHighlightColor).toBe("cerulean");
  });
});

describe("SettingsStore storage settings", () => {
  const dirs: string[] = [];
  const makeTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-settings-storage-"));
    dirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("inherits storage defaults from legacy settings JSON without migration", () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ general: { theme: "dark" } }),
      "utf-8",
    );

    const store = new SettingsStore({ storageDir: dir });
    expect(store.get().storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
    });
    expect(readdirSync(dir)).toEqual(["settings.json"]);
  });

  it("persists storage connection, pause, and last synced fields across reloads", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    const listener = vi.fn();
    store.subscribe(listener);

    store.update({
      storage: {
        syncFolderPath: "/Users/tester/Drive",
        syncPaused: true,
        lastSyncedAt: "2026-12-20T05:00:00.000Z",
      },
    });
    expect(listener).toHaveBeenCalledTimes(1);

    const reloaded = new SettingsStore({ storageDir: dir });
    expect(reloaded.get().storage).toEqual({
      syncFolderPath: "/Users/tester/Drive",
      syncPaused: true,
      lastSyncedAt: "2026-12-20T05:00:00.000Z",
    });

    const updated = reloaded.update({ storage: { syncPaused: false } });
    expect(updated.storage).toEqual({
      syncFolderPath: "/Users/tester/Drive",
      syncPaused: false,
      lastSyncedAt: "2026-12-20T05:00:00.000Z",
    });
    expect(new SettingsStore({ storageDir: dir }).get().storage.syncPaused).toBe(false);
  });

  it("persists Google Drive provider metadata across reloads and clears it on disconnect", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ storageDir: dir });
    store.update({
      storage: {
        syncFolderPath: null,
        syncProvider: "google-drive",
        googleDriveConnection: { connectedAt: "2026-12-20T05:00:00.000Z" },
        lastSyncedAt: "2026-12-20T05:00:00.000Z",
      },
    });
    const reloaded = new SettingsStore({ storageDir: dir });
    expect(reloaded.get().storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: "2026-12-20T05:00:00.000Z",
      syncProvider: "google-drive",
      googleDriveConnection: { connectedAt: "2026-12-20T05:00:00.000Z" },
    });

    reloaded.update({
      storage: {
        syncFolderPath: null,
        syncPaused: false,
        lastSyncedAt: null,
        syncProvider: null,
        googleDriveConnection: null,
      },
    });
    expect(new SettingsStore({ storageDir: dir }).get().storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
      syncProvider: null,
      googleDriveConnection: null,
    });
  });
});
