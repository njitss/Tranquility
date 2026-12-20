import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AppSettings,
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  type PartialAppSettings,
  PartialAppSettingsSchema,
  repairAppearanceSettings,
  repairLastHighlightColorSetting,
} from "@tranquility/shared";
import { ZodError } from "zod";

export interface SettingsStoreOptions {
  storageDir: string;
  fileName?: string;
}

export class SettingsStore {
  private readonly filePath: string;
  private readonly storageDir: string;
  private current: AppSettings;
  private readonly listeners = new Set<(settings: AppSettings) => void>();

  constructor(options: SettingsStoreOptions) {
    this.storageDir = options.storageDir;
    this.filePath = join(options.storageDir, options.fileName ?? "settings.json");
    mkdirSync(this.storageDir, { recursive: true });
    this.current = this.loadFromDisk();
  }

  private quarantineCorruptFile(): void {
    const corruptBackup = `${this.filePath}.corrupt.${Date.now()}.json`;
    try {
      renameSync(this.filePath, corruptBackup);
    } catch {
      // Ignore if backup rename fails; overwrite with defaults below.
    }
  }

  private loadFromDisk(): AppSettings {
    if (!existsSync(this.filePath)) {
      this.writeAtomically(DEFAULT_APP_SETTINGS);
      return structuredClone(DEFAULT_APP_SETTINGS);
    }

    let parsed: unknown;
    try {
      const raw = readFileSync(this.filePath, "utf-8");
      parsed = JSON.parse(raw) as unknown;
    } catch (err) {
      if (!(err instanceof SyntaxError)) {
        throw err;
      }
      this.quarantineCorruptFile();
      const fallback = structuredClone(DEFAULT_APP_SETTINGS);
      this.writeAtomically(fallback);
      return fallback;
    }

    let normalized: unknown = parsed;
    let repairedSettings = false;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const rawRecord = parsed as Record<string, unknown>;
      let candidate = rawRecord;
      const repair = repairAppearanceSettings(rawRecord.appearance);
      if (repair.repaired) {
        candidate = { ...candidate, appearance: repair.appearance };
        repairedSettings = true;
      }
      const rawGeneral = rawRecord.general;
      if (typeof rawGeneral === "object" && rawGeneral !== null && !Array.isArray(rawGeneral)) {
        const generalRecord = rawGeneral as Record<string, unknown>;
        const repairedLastColor = repairLastHighlightColorSetting(generalRecord.lastHighlightColor);
        if (repairedLastColor.repaired) {
          candidate = {
            ...candidate,
            general: {
              ...generalRecord,
              lastHighlightColor: repairedLastColor.value,
            },
          };
          repairedSettings = true;
        }
      }
      normalized = candidate;
    }

    try {
      const settings = AppSettingsSchema.parse(normalized);
      if (repairedSettings) {
        this.writeAtomically(settings);
      }
      return settings;
    } catch (err) {
      if (!(err instanceof ZodError)) {
        throw err;
      }
      this.quarantineCorruptFile();
      const fallback = structuredClone(DEFAULT_APP_SETTINGS);
      this.writeAtomically(fallback);
      return fallback;
    }
  }

  private writeAtomically(settings: AppSettings): void {
    mkdirSync(this.storageDir, { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.tmp`;
    writeFileSync(tempPath, `${JSON.stringify(settings, null, 2)}\n`, "utf-8");
    renameSync(tempPath, this.filePath);
  }

  get(): AppSettings {
    return structuredClone(this.current);
  }

  update(patch: PartialAppSettings): AppSettings {
    const validatedPatch = PartialAppSettingsSchema.parse(patch);
    const merged: AppSettings = AppSettingsSchema.parse({
      general: {
        ...this.current.general,
        ...(validatedPatch.general ?? {}),
      },
      stt: {
        ...this.current.stt,
        ...(validatedPatch.stt ?? {}),
        providerConfig: validatedPatch.stt?.providerConfig
          ? { ...this.current.stt.providerConfig, ...validatedPatch.stt.providerConfig }
          : this.current.stt.providerConfig,
      },
      tts: {
        ...this.current.tts,
        ...(validatedPatch.tts ?? {}),
        providerConfig: validatedPatch.tts?.providerConfig
          ? { ...this.current.tts.providerConfig, ...validatedPatch.tts.providerConfig }
          : this.current.tts.providerConfig,
      },
      storage: {
        ...this.current.storage,
        ...(validatedPatch.storage ?? {}),
      },
      appearance: {
        ...this.current.appearance,
        ...(validatedPatch.appearance ?? {}),
      },
    });

    this.writeAtomically(merged);
    this.current = merged;
    const snapshot = this.get();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
    return snapshot;
  }

  subscribe(listener: (settings: AppSettings) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
