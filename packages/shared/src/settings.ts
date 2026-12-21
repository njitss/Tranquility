import { z } from "zod";
import {
  AppearanceSettingsSchema,
  type PartialAppearanceSettings,
  PartialAppearanceSettingsSchema,
  getThemeSelectionMode,
  resolveActiveThemeSelection,
} from "./appearance.js";
import { DEFAULT_HIGHLIGHT_COLOR, HighlightColorSchema } from "./highlight-palette.js";
import {
  GoogleDriveConnectionMetadataSchema,
  SyncStorageProviderSchema,
  SyncTimestampSchema,
} from "./sync.js";

export const DictationModeSchema = z.enum(["hold", "toggle"]);
export type DictationMode = z.infer<typeof DictationModeSchema>;

export const DockModeSchema = z.enum(["menu-bar-only", "show-when-open", "always"]);
export type DockMode = z.infer<typeof DockModeSchema>;

export const AppThemeSchema = z.enum(["system", "light", "dark"]);
export type AppTheme = z.infer<typeof AppThemeSchema>;

export const OverlayPhaseSchema = z.enum([
  "idle",
  "recording",
  "transcribing",
  "speaking",
  "paused",
  "error",
]);
export type OverlayPhase = z.infer<typeof OverlayPhaseSchema>;

export const GeneralSettingsSchema = z.object({
  launchAtLogin: z.boolean().default(false),
  mcpServerEnabled: z.boolean().default(false),
  showOverlay: z.boolean().default(true),
  startMinimizedToTray: z.boolean().default(false),
  preloadReadAloudModel: z.boolean().default(false),
  dockMode: DockModeSchema.default("menu-bar-only"),
  theme: AppThemeSchema.default("system"),
  lastHighlightColor: HighlightColorSchema.default(DEFAULT_HIGHLIGHT_COLOR),
});

export const STTSettingsSchema = z.object({
  providerId: z.string().min(1).default("apple-speech"),
  modelId: z.string().min(1).default("apple-speech"),
  language: z.string().min(1).default("auto"),
  activationMode: DictationModeSchema.default("hold"),
  providerConfig: z.record(z.record(z.unknown())).default({}),
});

export const TTSSettingsSchema = z.object({
  providerId: z.string().min(1).default("kokoro-tts"),
  modelId: z.string().min(1).default("mlx-community/Kokoro-82M-bf16"),
  voiceId: z.string().min(1).default("af_heart"),
  speed: z.number().min(0.25).max(4.0).default(1.0),
  pitch: z.number().min(0.5).max(2.0).default(1.0),
  volume: z.number().min(0.0).max(1.5).default(1.0),
  expressiveness: z.number().min(0.0).max(1.0).default(0.35),
  sentencePauseMs: z.number().int().min(0).max(5000).default(200),
  providerConfig: z.record(z.record(z.unknown())).default({}),
});
export type TTSSettings = z.infer<typeof TTSSettingsSchema>;

export const StorageSettingsSchema = z.object({
  syncFolderPath: z.string().min(1).nullable().default(null),
  syncPaused: z.boolean().default(false),
  lastSyncedAt: SyncTimestampSchema.nullable().default(null),
  syncProvider: SyncStorageProviderSchema.nullable().optional(),
  googleDriveConnection: GoogleDriveConnectionMetadataSchema.nullable().optional(),
});

const stripUndefined = <T extends Record<string, unknown>>(obj: T): T =>
  Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined)) as T;

const partialSection = <T extends z.ZodRawShape>(schema: z.ZodObject<T>) =>
  schema.partial().transform(stripUndefined).optional();

export const AppSettingsSchema = z
  .object({
    general: GeneralSettingsSchema.default({}),
    stt: STTSettingsSchema.default({}),
    tts: TTSSettingsSchema.default({}),
    storage: StorageSettingsSchema.default({}),
    appearance: AppearanceSettingsSchema.default({}),
  })
  .default({});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const PartialAppSettingsSchema = z
  .object({
    general: partialSection(GeneralSettingsSchema),
    stt: partialSection(STTSettingsSchema),
    tts: partialSection(TTSSettingsSchema),
    storage: partialSection(StorageSettingsSchema),
    appearance: PartialAppearanceSettingsSchema.optional(),
  })
  .transform(stripUndefined);
export type PartialAppSettings = z.infer<typeof PartialAppSettingsSchema>;

export const DEFAULT_APP_SETTINGS: AppSettings = AppSettingsSchema.parse({});

export interface LastHighlightColorRepairResult {
  value: string;
  repaired: boolean;
}

/**
 * Repairs only the persisted lastHighlightColor field when it is syntactically malformed.
 * Valid IDs are preserved (including stale or tombstoned palette IDs); updates remain strict.
 */
export function repairLastHighlightColorSetting(value: unknown): LastHighlightColorRepairResult {
  if (value === undefined) {
    return { value: DEFAULT_HIGHLIGHT_COLOR, repaired: false };
  }
  const parsed = HighlightColorSchema.safeParse(value);
  if (parsed.success) {
    return { value: parsed.data, repaired: false };
  }
  return { value: DEFAULT_HIGHLIGHT_COLOR, repaired: true };
}

export type NativeThemeSource = "system" | "light" | "dark";

/**
 * Derives Electron nativeTheme.themeSource from the resolved App Theme base. Single custom App
 * Themes map Standard/Light to light and Dark to dark; active App or Reader Theme light/dark pairs
 * return "system" so `prefers-color-scheme` follows the OS appearance, including slots set to the
 * built-in default. Raw custom/standard values never reach Electron.
 */
export function resolveNativeThemeSource(
  settings: Pick<AppSettings, "general" | "appearance">,
): NativeThemeSource {
  const appTheme = settings.appearance.appTheme;
  const readerTheme = settings.appearance.readerTheme;
  const appSelection = resolveActiveThemeSelection(appTheme);
  const readerSelection = resolveActiveThemeSelection(readerTheme);
  if (
    (appSelection.kind !== "none" && getThemeSelectionMode(appTheme) === "pair") ||
    (readerSelection.kind !== "none" && getThemeSelectionMode(readerTheme) === "pair")
  ) {
    return "system";
  }
  if (appSelection.kind === "custom") {
    return appSelection.theme.baseMode === "dark" ? "dark" : "light";
  }
  return settings.general.theme;
}

export type { PartialAppearanceSettings };
