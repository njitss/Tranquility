import { z } from "zod";

export const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-f]{6}$/, "Colors must be lowercase 6-digit hex values like #3a7d44.");
export type HexColor = z.infer<typeof HexColorSchema>;

export const THEME_BASE_MODES = ["standard", "light", "dark"] as const;
export const ThemeBaseModeSchema = z.enum(THEME_BASE_MODES);
export type ThemeBaseMode = z.infer<typeof ThemeBaseModeSchema>;

export const APP_THEME_ROLE_KEYS = [
  "accent",
  "background",
  "cardSurface",
  "primaryText",
  "mutedText",
  "selection",
] as const;
export type AppThemeRole = (typeof APP_THEME_ROLE_KEYS)[number];

export const READER_THEME_ROLE_KEYS = [
  "pageBackground",
  "pageText",
  "mutedText",
  "selection",
] as const;
export type ReaderThemeRole = (typeof READER_THEME_ROLE_KEYS)[number];

export const AppThemeColorsSchema = z
  .object({
    accent: HexColorSchema.optional(),
    background: HexColorSchema.optional(),
    cardSurface: HexColorSchema.optional(),
    primaryText: HexColorSchema.optional(),
    mutedText: HexColorSchema.optional(),
    selection: HexColorSchema.optional(),
  })
  .strict()
  .default({});
export type AppThemeColors = z.infer<typeof AppThemeColorsSchema>;

export const ReaderThemeColorsSchema = z
  .object({
    pageBackground: HexColorSchema.optional(),
    pageText: HexColorSchema.optional(),
    mutedText: HexColorSchema.optional(),
    selection: HexColorSchema.optional(),
  })
  .strict()
  .default({});
export type ReaderThemeColors = z.infer<typeof ReaderThemeColorsSchema>;

export const CustomThemeIdSchema = z.string().trim().min(1).max(128);

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export const ThemeNameSchema = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => value.length > 0, "Enter a theme name.")
  .refine((value) => Array.from(value).length <= 40, "Theme names can be up to 40 characters.")
  .refine((value) => !hasControlCharacter(value), "Theme names cannot contain control characters.");

const customThemeBaseShape = {
  id: CustomThemeIdSchema,
  name: ThemeNameSchema,
  baseMode: ThemeBaseModeSchema.default("standard"),
};

export const CustomAppThemeSchema = z
  .object({
    ...customThemeBaseShape,
    colors: AppThemeColorsSchema.default({}),
  })
  .strict();
export type CustomAppTheme = z.infer<typeof CustomAppThemeSchema>;

export const CustomReaderThemeSchema = z
  .object({
    ...customThemeBaseShape,
    colors: ReaderThemeColorsSchema.default({}),
  })
  .strict();
export type CustomReaderTheme = z.infer<typeof CustomReaderThemeSchema>;

export type CustomTheme = CustomAppTheme | CustomReaderTheme;

function validateThemeLibraryEntries(
  kindLabel: string,
  library: {
    activeCustomThemeId: string | null;
    customThemes: ReadonlyArray<{ id: string; name: string }>;
  },
  ctx: z.RefinementCtx,
): void {
  const seenNames = new Map<string, number>();
  const seenIds = new Set<string>();
  library.customThemes.forEach((theme, index) => {
    const key = theme.name.toLowerCase();
    if (seenNames.has(key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["customThemes", index, "name"],
        message: `That name is already used by another ${kindLabel} theme.`,
      });
    } else {
      seenNames.set(key, index);
    }
    if (seenIds.has(theme.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["customThemes", index, "id"],
        message: "Theme IDs must be unique within a theme library.",
      });
    } else {
      seenIds.add(theme.id);
    }
  });
}

const CompleteAppThemeLibrarySchema = z
  .object({
    activeCustomThemeId: CustomThemeIdSchema.nullable(),
    customThemes: z.array(CustomAppThemeSchema),
  })
  .strict()
  .superRefine((library, ctx) => validateThemeLibraryEntries("App", library, ctx));

const CompleteReaderThemeLibrarySchema = z
  .object({
    activeCustomThemeId: CustomThemeIdSchema.nullable(),
    customThemes: z.array(CustomReaderThemeSchema),
  })
  .strict()
  .superRefine((library, ctx) => validateThemeLibraryEntries("Reader", library, ctx));

export const AppThemeLibrarySchema = z
  .object({
    activeCustomThemeId: CustomThemeIdSchema.nullable().default(null),
    customThemes: z.array(CustomAppThemeSchema).default([]),
  })
  .strict()
  .superRefine((library, ctx) => validateThemeLibraryEntries("App", library, ctx));
export type AppThemeLibrary = z.infer<typeof AppThemeLibrarySchema>;

export const ReaderThemeLibrarySchema = z
  .object({
    activeCustomThemeId: CustomThemeIdSchema.nullable().default(null),
    customThemes: z.array(CustomReaderThemeSchema).default([]),
  })
  .strict()
  .superRefine((library, ctx) => validateThemeLibraryEntries("Reader", library, ctx));
export type ReaderThemeLibrary = z.infer<typeof ReaderThemeLibrarySchema>;

export const AppearanceSettingsSchema = z
  .object({
    appTheme: AppThemeLibrarySchema.default({}),
    readerTheme: ReaderThemeLibrarySchema.default({}),
  })
  .strict()
  .default({});
export type AppearanceSettings = z.infer<typeof AppearanceSettingsSchema>;

const stripUndefined = <T extends Record<string, unknown>>(obj: T): Partial<T> =>
  Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined)) as Partial<T>;

export const PartialAppearanceSettingsSchema = z
  .object({
    appTheme: CompleteAppThemeLibrarySchema.optional(),
    readerTheme: CompleteReaderThemeLibrarySchema.optional(),
  })
  .strict()
  .transform(stripUndefined);
export type PartialAppearanceSettings = z.infer<typeof PartialAppearanceSettingsSchema>;

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = AppearanceSettingsSchema.parse({});

export function createDefaultAppThemeLibrary(): AppThemeLibrary {
  return { activeCustomThemeId: null, customThemes: [] };
}

export function createDefaultReaderThemeLibrary(): ReaderThemeLibrary {
  return { activeCustomThemeId: null, customThemes: [] };
}

export function resolveActiveCustomTheme<T extends { id: string }>(
  library:
    | {
        activeCustomThemeId: string | null;
        customThemes: readonly T[];
      }
    | null
    | undefined,
): T | null {
  if (!library?.activeCustomThemeId) {
    return null;
  }
  return library.customThemes.find((theme) => theme.id === library.activeCustomThemeId) ?? null;
}

export function generateCustomThemeId(
  kind: "app" | "reader",
  generateUuid: () => string = () =>
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
): string {
  return `theme-${kind}-${generateUuid()}`;
}

export interface AppearanceRepairResult {
  appearance: AppearanceSettings;
  repaired: boolean;
}

/**
 * Repairs only the local appearance section. Valid sibling sections and valid theme kinds are
 * preserved; malformed kinds fall back to defaults, and dangling active IDs resolve to null.
 */
export function repairAppearanceSettings(raw: unknown): AppearanceRepairResult {
  const defaults = (): AppearanceSettings => ({
    appTheme: createDefaultAppThemeLibrary(),
    readerTheme: createDefaultReaderThemeLibrary(),
  });

  if (raw === undefined) {
    return { appearance: defaults(), repaired: false };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { appearance: defaults(), repaired: true };
  }

  const rawRecord = raw as Record<string, unknown>;
  const hasUnknownKeys = Object.keys(rawRecord).some(
    (key) => key !== "appTheme" && key !== "readerTheme",
  );
  let repaired = hasUnknownKeys;

  const repairKind = <T extends AppThemeLibrary | ReaderThemeLibrary>(
    value: unknown,
    parse: (input: unknown) => T | null,
    makeDefault: () => T,
  ): T => {
    if (value === undefined) {
      repaired = true;
      return makeDefault();
    }
    const library = parse(value);
    if (!library) {
      repaired = true;
      return makeDefault();
    }
    if (
      library.activeCustomThemeId !== null &&
      !library.customThemes.some((theme) => theme.id === library.activeCustomThemeId)
    ) {
      repaired = true;
      return { ...library, activeCustomThemeId: null };
    }
    return library;
  };

  const appTheme = repairKind(
    rawRecord.appTheme,
    (input) => {
      const parsed = AppThemeLibrarySchema.safeParse(input);
      return parsed.success ? parsed.data : null;
    },
    createDefaultAppThemeLibrary,
  );
  const readerTheme = repairKind(
    rawRecord.readerTheme,
    (input) => {
      const parsed = ReaderThemeLibrarySchema.safeParse(input);
      return parsed.success ? parsed.data : null;
    },
    createDefaultReaderThemeLibrary,
  );

  return {
    appearance: { appTheme, readerTheme },
    repaired,
  };
}
