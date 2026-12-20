import { z } from "zod";
import { compositeHexColor, contrastRatio, withAlpha } from "./color.js";

export const DEFAULT_HIGHLIGHT_COLOR = "botanical-sage";

export const HIGHLIGHT_PALETTE_ID_MAX_LENGTH = 64;
export const HIGHLIGHT_PALETTE_NAME_MAX_LENGTH = 40;
export const HIGHLIGHT_PALETTE_SORT_ORDER_MAX = 10_000;
export const MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES = 6;
export const MAX_HIGHLIGHT_PALETTE_SYNC_RECORDS = 256;
export const HIGHLIGHT_PALETTE_SEED_TIMESTAMP = "2000-01-01T00:00:00.000Z";
export const HIGHLIGHT_PALETTE_SEED_DEVICE_ID = "00000000-0000-0000-0000-000000000000";

export const DEFAULT_HIGHLIGHT_PALETTE = Object.freeze([
  Object.freeze({ id: "botanical-sage", name: "Botanical Sage", color: "#597D58", sortOrder: 0 }),
  Object.freeze({ id: "seafoam-teal", name: "Seafoam Teal", color: "#4A9592", sortOrder: 1 }),
  Object.freeze({ id: "cerulean", name: "Cerulean", color: "#4A86C4", sortOrder: 2 }),
  Object.freeze({ id: "iris-plum", name: "Iris Plum", color: "#8A66A8", sortOrder: 3 }),
  Object.freeze({ id: "coral-rose", name: "Coral Rose", color: "#D46A72", sortOrder: 4 }),
] as const);

export const DEFAULT_HIGHLIGHT_PALETTE_IDS: readonly string[] = Object.freeze(
  DEFAULT_HIGHLIGHT_PALETTE.map((entry) => entry.id),
);

export const HighlightPaletteIdSchema = z
  .string()
  .min(1)
  .max(HIGHLIGHT_PALETTE_ID_MAX_LENGTH)
  .regex(
    /^[a-z0-9][a-z0-9-]*$/,
    "Highlight palette IDs may contain only lowercase letters, digits, and hyphens.",
  );
export type HighlightPaletteId = z.infer<typeof HighlightPaletteIdSchema>;
export const HighlightColorSchema = HighlightPaletteIdSchema;
export type HighlightColor = HighlightPaletteId;

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) {
      return true;
    }
  }
  return false;
}

export const HighlightPaletteNameSchema = z
  .string()
  .refine(
    (value) => !hasControlCharacter(value),
    "Highlight color names cannot contain control characters.",
  )
  .transform((value) => value.trim())
  .refine((value) => value.length > 0, "Enter a color name.")
  .refine(
    (value) => Array.from(value).length <= HIGHLIGHT_PALETTE_NAME_MAX_LENGTH,
    "Color names can be up to 40 characters.",
  );
export type HighlightPaletteName = z.infer<typeof HighlightPaletteNameSchema>;

export const HighlightPaletteColorSchema = z
  .string()
  .regex(/^#[0-9a-f]{6}$/, "Colors must be lowercase 6-digit hex values like #3a7d44.");

// Canonical default colors keep their existing token casing (#597D58 etc.) in
// stored records; local create/update inputs remain strictly lowercase.
const CANONICAL_DEFAULT_HIGHLIGHT_COLORS = new Set<string>(
  DEFAULT_HIGHLIGHT_PALETTE.map((entry) => entry.color),
);

export const HighlightPaletteStoredColorSchema = z
  .string()
  .refine(
    (value) => /^#[0-9a-f]{6}$/.test(value) || CANONICAL_DEFAULT_HIGHLIGHT_COLORS.has(value),
    "Colors must be lowercase 6-digit hex values like #3a7d44.",
  );

export const HighlightPaletteSortOrderSchema = z
  .number()
  .int()
  .min(0)
  .max(HIGHLIGHT_PALETTE_SORT_ORDER_MAX);

export const HighlightPaletteEntrySchema = z
  .object({
    id: HighlightPaletteIdSchema,
    name: HighlightPaletteNameSchema,
    color: HighlightPaletteStoredColorSchema,
    sortOrder: HighlightPaletteSortOrderSchema,
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  })
  .strict();
export type HighlightPaletteEntry = z.infer<typeof HighlightPaletteEntrySchema>;

export const CreateHighlightPaletteEntryInputSchema = z
  .object({
    name: HighlightPaletteNameSchema,
    color: HighlightPaletteColorSchema,
  })
  .strict();
export type CreateHighlightPaletteEntryInput = z.infer<
  typeof CreateHighlightPaletteEntryInputSchema
>;

export const UpdateHighlightPaletteEntryInputSchema = z
  .object({
    name: HighlightPaletteNameSchema.optional(),
    color: HighlightPaletteColorSchema.optional(),
  })
  .strict();
export type UpdateHighlightPaletteEntryInput = z.infer<
  typeof UpdateHighlightPaletteEntryInputSchema
>;

export const DeleteHighlightPaletteEntryOptionsSchema = z
  .object({
    reassignTo: HighlightPaletteIdSchema.optional(),
  })
  .strict();
export type DeleteHighlightPaletteEntryOptions = z.infer<
  typeof DeleteHighlightPaletteEntryOptionsSchema
>;

export const HighlightPaletteDeleteResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("deleted") }).strict(),
  z
    .object({
      status: z.literal("reassigned"),
      reassignedHighlightCount: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      status: z.literal("in-use"),
      highlightCount: z.number().int().positive(),
    })
    .strict(),
  z.object({ status: z.literal("last-entry") }).strict(),
]);
export type HighlightPaletteDeleteResult = z.infer<typeof HighlightPaletteDeleteResultSchema>;

export function createDefaultHighlightPaletteEntries(): HighlightPaletteEntry[] {
  return DEFAULT_HIGHLIGHT_PALETTE.map((entry) => ({
    ...entry,
    createdAt: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
    updatedAt: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
  }));
}

/**
 * Canonical active archive records used when restoring pre-v4 backups, which
 * predate stored Highlight Palette records. Restore stamps fresh updatedAt and
 * the current local deviceId while preserving this fixed creation timestamp.
 */
export function createLegacyHighlightPaletteArchiveRecords() {
  return createDefaultHighlightPaletteEntries().map((entry) => ({
    ...entry,
    createdAt: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
    updatedAt: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
    deletedAt: null,
    deviceId: HIGHLIGHT_PALETTE_SEED_DEVICE_ID,
  }));
}

export const HIGHLIGHT_PALETTE_FALLBACK_LABEL = "Unavailable color";
export const HIGHLIGHT_PALETTE_FALLBACK_COLOR = "#8C8479";
export const HIGHLIGHT_SYNTHETIC_BACKGROUND_ALPHA = 0.25;
export const HIGHLIGHT_SYNTHETIC_BORDER_ALPHA = 0.65;
export const HIGHLIGHT_FOLIATE_OPACITY = 0.38;
export const HIGHLIGHT_TEXT_CONTRAST_THRESHOLD = 4.5;
export const HIGHLIGHT_TINT_CONTRAST_THRESHOLD = 1.5;

export interface HighlightPaletteDerivedStyle {
  readonly swatchColor: string;
  readonly highlightBg: string;
  readonly highlightBorder: string;
  readonly foliateColor: string;
}

export function deriveHighlightPaletteStyle(color: string): HighlightPaletteDerivedStyle {
  return {
    swatchColor: color,
    highlightBg: withAlpha(color, HIGHLIGHT_SYNTHETIC_BACKGROUND_ALPHA),
    highlightBorder: withAlpha(color, HIGHLIGHT_SYNTHETIC_BORDER_ALPHA),
    foliateColor: color,
  };
}

export interface ResolvedHighlightPaletteEntry extends HighlightPaletteDerivedStyle {
  readonly id: string;
  readonly entry: HighlightPaletteEntry | null;
  readonly label: string;
  readonly isFallback: boolean;
}

function compareHighlightPaletteOrder(
  a: Pick<HighlightPaletteEntry, "id" | "sortOrder">,
  b: Pick<HighlightPaletteEntry, "id" | "sortOrder">,
): number {
  return a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function isActivePaletteEntry(entry: HighlightPaletteEntry): boolean {
  return (entry as { deletedAt?: string | null }).deletedAt == null;
}

function resolveAccessiblePaletteLabels(
  entries: readonly HighlightPaletteEntry[],
): Map<string, string> {
  const sorted = entries.filter(isActivePaletteEntry).sort(compareHighlightPaletteOrder);
  const groups = new Map<string, HighlightPaletteEntry[]>();
  for (const entry of sorted) {
    const key = entry.name.trim().toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  const labels = new Map<string, string>();
  for (const group of groups.values()) {
    group.forEach((entry, index) => {
      labels.set(entry.id, group.length > 1 ? `${entry.name} (${index + 1})` : entry.name);
    });
  }
  return labels;
}

export function resolveHighlightPaletteEntry(
  entries: readonly HighlightPaletteEntry[],
  colorId: string,
): ResolvedHighlightPaletteEntry {
  const entry =
    entries.find((candidate) => candidate.id === colorId && isActivePaletteEntry(candidate)) ??
    null;
  if (!entry) {
    return {
      id: colorId,
      entry: null,
      label: HIGHLIGHT_PALETTE_FALLBACK_LABEL,
      ...deriveHighlightPaletteStyle(HIGHLIGHT_PALETTE_FALLBACK_COLOR),
      isFallback: true,
    };
  }
  const label = resolveAccessiblePaletteLabels(entries).get(entry.id) ?? entry.name;
  return {
    id: entry.id,
    entry,
    label,
    ...deriveHighlightPaletteStyle(entry.color),
    isFallback: false,
  };
}

export interface ResolvedLastHighlightColor {
  readonly colorId: string | null;
  readonly entry: HighlightPaletteEntry | null;
  readonly fallback: boolean;
  readonly shouldUpdate: boolean;
}

/**
 * Resolves the local general.lastHighlightColor against the active palette.
 * A stale or tombstoned ID falls back to the first active entry sorted by
 * (sortOrder, id); when it was stale, shouldUpdate signals that callers may
 * persist the resolved ID best-effort (including after delete/reassign).
 */
export function resolveLastHighlightColor(
  lastHighlightColor: string | null | undefined,
  activePalette: readonly HighlightPaletteEntry[],
): ResolvedLastHighlightColor {
  const sorted = activePalette.filter(isActivePaletteEntry).sort(compareHighlightPaletteOrder);
  const requested =
    typeof lastHighlightColor === "string" && lastHighlightColor.length > 0
      ? lastHighlightColor
      : null;
  if (requested !== null) {
    const match = sorted.find((entry) => entry.id === requested);
    if (match) {
      return { colorId: match.id, entry: match, fallback: false, shouldUpdate: false };
    }
  }
  const first = sorted[0] ?? null;
  if (!first) {
    return { colorId: null, entry: null, fallback: true, shouldUpdate: false };
  }
  return {
    colorId: first.id,
    entry: first,
    fallback: true,
    shouldUpdate: requested !== null,
  };
}

export type HighlightContrastSurfaceId = "paper" | "warm" | "obsidian";

export interface HighlightContrastSurface {
  readonly surface: HighlightContrastSurfaceId;
  readonly label: "Paper" | "Warm" | "Obsidian";
  readonly background: string;
  readonly textColor: string;
}

export const HIGHLIGHT_CONTRAST_SURFACES: readonly HighlightContrastSurface[] = Object.freeze([
  Object.freeze({
    surface: "paper",
    label: "Paper",
    background: "#FEFEFC",
    textColor: "#1D1D1F",
  }),
  Object.freeze({
    surface: "warm",
    label: "Warm",
    background: "#EFEAD6",
    textColor: "#242524",
  }),
  Object.freeze({
    surface: "obsidian",
    label: "Obsidian",
    background: "#181918",
    textColor: "#F4F0E6",
  }),
]);

export interface HighlightPaletteSurfaceContrast extends HighlightContrastSurface {
  readonly tintColor: string;
  readonly textContrastRatio: number;
  readonly tintContrastRatio: number;
  readonly textPasses: boolean;
  readonly tintPasses: boolean;
  readonly passes: boolean;
}

export interface HighlightPaletteContrastAssessment {
  readonly color: string;
  readonly surfaces: readonly HighlightPaletteSurfaceContrast[];
  readonly failingSurfaces: readonly HighlightPaletteSurfaceContrast[];
  readonly passes: boolean;
}

export function evaluateHighlightPaletteContrast(
  color: string,
): HighlightPaletteContrastAssessment {
  const surfaces = HIGHLIGHT_CONTRAST_SURFACES.map((surface) => {
    const tintColor = compositeHexColor(color, surface.background, HIGHLIGHT_FOLIATE_OPACITY);
    const textContrastRatio = contrastRatio(surface.textColor, tintColor);
    const tintContrastRatio = contrastRatio(tintColor, surface.background);
    const textPasses = textContrastRatio >= HIGHLIGHT_TEXT_CONTRAST_THRESHOLD;
    const tintPasses = tintContrastRatio >= HIGHLIGHT_TINT_CONTRAST_THRESHOLD;
    return {
      ...surface,
      tintColor,
      textContrastRatio,
      tintContrastRatio,
      textPasses,
      tintPasses,
      passes: textPasses && tintPasses,
    };
  });
  const failingSurfaces = surfaces.filter((surface) => !surface.passes);
  return {
    color,
    surfaces,
    failingSurfaces,
    passes: failingSurfaces.length === 0,
  };
}
