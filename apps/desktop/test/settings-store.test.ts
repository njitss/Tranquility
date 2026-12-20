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
});
