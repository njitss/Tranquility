import { z } from "zod";
import {
  type CreateHighlightPaletteEntryInput,
  CreateHighlightPaletteEntryInputSchema,
  type DeleteHighlightPaletteEntryOptions,
  DeleteHighlightPaletteEntryOptionsSchema,
  HIGHLIGHT_PALETTE_SEED_DEVICE_ID,
  HighlightColorSchema,
  type HighlightPaletteDeleteResult,
  HighlightPaletteDeleteResultSchema,
  type HighlightPaletteEntry,
  HighlightPaletteEntrySchema,
  HighlightPaletteIdSchema,
  MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES,
  type UpdateHighlightPaletteEntryInput,
  UpdateHighlightPaletteEntryInputSchema,
  createDefaultHighlightPaletteEntries,
} from "./highlight-palette.js";
import { ImageDimmingPercentSchema } from "./image-dimming.js";
import {
  SEED_BOOKMARKS,
  SEED_BOOKS,
  SEED_COLLECTIONS,
  SEED_HIGHLIGHTS,
  SEED_NOTES,
} from "./library-seed.js";
import {
  type NarrationSettings,
  type NarrationSettingsField,
  NarrationSettingsFieldSchema,
  NarrationSettingsSchema,
  type UpdateNarrationSettingsInput,
  UpdateNarrationSettingsInputSchema,
  hasNarrationOverrides,
} from "./narration-settings.js";
import {
  CreatePronunciationEntryInputSchema,
  MAX_PRONUNCIATION_ENTRIES_PER_SCOPE,
  PRONUNCIATION_ERROR_COPY,
  type PronunciationEntry,
  PronunciationEntrySchema,
  type UpdatePronunciationEntryInput,
  UpdatePronunciationEntryInputSchema,
  duplicatePronunciationMessage,
  normalizePronunciationKey,
  normalizePronunciationPhrase,
  normalizePronunciationRespelling,
  pronunciationEntryId,
  validatePronunciationPhrase,
  validatePronunciationRespelling,
} from "./pronunciation.js";
export {
  CreatePronunciationEntryInputSchema,
  MAX_PRONUNCIATION_ENTRIES_PER_SCOPE,
  PRONUNCIATION_ERROR_COPY,
  PronunciationEntrySchema,
  duplicatePronunciationMessage,
  pronunciationEntryId,
  validatePronunciationPhrase,
  validatePronunciationRespelling,
};
export type {
  CreatePronunciationEntryInput,
  PronunciationEntry,
  PronunciationValidationErrors,
  UpdatePronunciationEntryInput,
} from "./pronunciation.js";
import type { CreatePronunciationEntryInput } from "./pronunciation.js";
import {
  type SaveSpokenPlaceInput,
  SaveSpokenPlaceInputSchema,
  type SpokenPlace,
  SpokenPlaceSchema,
} from "./spoken-place.js";
export type { SaveSpokenPlaceInput, SpokenPlace } from "./spoken-place.js";

export const EpubCfiSchema = z
  .string()
  .regex(/^epubcfi\(.+\)$/, "Must be a valid epubcfi(...) expression");
export type EpubCfi = z.infer<typeof EpubCfiSchema>;

export const AnnotationAnchorSchema = z
  .object({
    cfi: EpubCfiSchema,
    chapterId: z.string().min(1),
    pageNumber: z.number().int().positive(),
    textOffset: z.number().int().nonnegative().optional(),
    quote: z.string().min(1).optional(),
  })
  .strict();
export type AnnotationAnchor = z.infer<typeof AnnotationAnchorSchema>;

export const HighlightSchema = z.object({
  id: z.string().min(1),
  type: z.literal("highlight"),
  bookId: z.string().min(1),
  color: HighlightColorSchema,
  anchor: AnnotationAnchorSchema,
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type Highlight = z.infer<typeof HighlightSchema>;

export const NoteSchema = z.object({
  id: z.string().min(1),
  type: z.literal("note"),
  bookId: z.string().min(1),
  highlightId: z.string().min(1),
  body: z.string().trim().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type Note = z.infer<typeof NoteSchema>;

export const BookmarkSchema = z.object({
  id: z.string().min(1),
  type: z.literal("bookmark"),
  bookId: z.string().min(1),
  anchor: AnnotationAnchorSchema,
  label: z.string().min(1).optional(),
  createdAt: z.string().min(1),
});
export type Bookmark = z.infer<typeof BookmarkSchema>;

export const AnnotationSchema = z.discriminatedUnion("type", [
  HighlightSchema,
  NoteSchema,
  BookmarkSchema,
]);
export type Annotation = z.infer<typeof AnnotationSchema>;

export const ReaderSurfaceThemeSchema = z.enum(["paper", "warm", "obsidian"]);
export type ReaderSurfaceTheme = z.infer<typeof ReaderSurfaceThemeSchema>;

export const ReaderFontFamilySchema = z.enum([
  "gelasio",
  "commissioner",
  "open-dyslexic",
  "red-hat-mono",
]);
export type ReaderFontFamily = z.infer<typeof ReaderFontFamilySchema>;

export const ReaderFontWeightSchema = z.enum(["regular", "medium"]);
export type ReaderFontWeight = z.infer<typeof ReaderFontWeightSchema>;

export const ReaderMarginsSchema = z.enum(["tight", "standard", "wide"]);
export type ReaderMargins = z.infer<typeof ReaderMarginsSchema>;

export const ReaderAlignmentSchema = z.enum(["left", "center", "right"]);
export type ReaderAlignment = z.infer<typeof ReaderAlignmentSchema>;

export const ReaderFormattingSchema = z.object({
  brightness: z.number().int().min(40).max(100).default(100),
  fontSizePx: z.number().int().min(12).max(32).default(18),
  surfaceTheme: ReaderSurfaceThemeSchema.default("paper"),
  fontFamily: ReaderFontFamilySchema.default("gelasio"),
  fontWeight: ReaderFontWeightSchema.default("regular"),
  lineHeight: z.number().min(1.35).max(2.1).default(1.65),
  paragraphSpacingPx: z.number().int().min(8).max(36).default(16),
  margins: ReaderMarginsSchema.default("standard"),
  columnGapPx: z.number().int().min(32).max(96).default(56),
  justifyText: z.boolean().default(true),
  autoHyphenation: z.boolean().default(true),
  publisherFont: z.boolean().default(false),
  showPageNumbers: z.boolean().default(true),
  matchSystemTheme: z.boolean().default(true),
  alignment: ReaderAlignmentSchema.default("left"),
  zenMode: z.boolean().default(false),
  dimImagesInDarkMode: ImageDimmingPercentSchema,
});
export type ReaderFormatting = z.infer<typeof ReaderFormattingSchema>;

const stripUndefined = <T extends Record<string, unknown>>(obj: T): Partial<T> =>
  Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined)) as Partial<T>;

export const PartialReaderFormattingSchema =
  ReaderFormattingSchema.partial().transform(stripUndefined);
export type PartialReaderFormatting = z.infer<typeof PartialReaderFormattingSchema>;

export const DEFAULT_READER_FORMATTING: ReaderFormatting = ReaderFormattingSchema.parse({});

export const MAX_COLLECTION_DEPTH = 3;

const COLLECTION_ICON_HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;

// biome-ignore lint/complexity/useRegexLiterals: ES2022 target does not accept the v-flag literal required for RGI_Emoji.
const SINGLE_EMOJI_PATTERN = new RegExp("^\\p{RGI_Emoji}$", "v");

function isSingleGrapheme(value: string): boolean {
  if (value.length === 0) {
    return false;
  }
  if (typeof Intl.Segmenter === "function") {
    const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value);
    return Array.from(segments).length === 1;
  }
  return Array.from(value).length === 1;
}

function isSingleEmoji(value: string): boolean {
  return SINGLE_EMOJI_PATTERN.test(value);
}

export const CollectionLucideIconSchema = z
  .object({
    kind: z.literal("lucide"),
    name: z.string().trim().min(1),
    color: z
      .string()
      .regex(COLLECTION_ICON_HEX_PATTERN, "Color must be a 6-digit hex color")
      .transform((value) => value.toLowerCase())
      .nullable()
      .default(null),
  })
  .strict();

export const CollectionEmojiIconSchema = z
  .object({
    kind: z.literal("emoji"),
    emoji: z.string().trim().min(1).refine(isSingleEmoji, "Emoji icon must be a single emoji"),
  })
  .strict();

export const CollectionIconSchema = z.discriminatedUnion("kind", [
  CollectionLucideIconSchema,
  CollectionEmojiIconSchema,
]);
export type CollectionIcon = z.infer<typeof CollectionIconSchema>;
export type CollectionLucideIcon = z.infer<typeof CollectionLucideIconSchema>;
export type CollectionEmojiIcon = z.infer<typeof CollectionEmojiIconSchema>;

function isLegacyGraphemeEmojiIcon(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== 2 || record.kind !== "emoji") {
    return false;
  }
  if (typeof record.emoji !== "string") {
    return false;
  }
  const trimmed = record.emoji.trim();
  return trimmed.length > 0 && isSingleGrapheme(trimmed) && !isSingleEmoji(trimmed);
}

export function parseStoredCollectionIcon(value: unknown): CollectionIcon | null {
  const parsed = CollectionIconSchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  if (isLegacyGraphemeEmojiIcon(value)) {
    return null;
  }
  return CollectionIconSchema.parse(value);
}

export const StoredCollectionIconSchema = z.preprocess(
  (value) => (value === null || value === undefined ? null : parseStoredCollectionIcon(value)),
  CollectionIconSchema.nullable(),
);

export const CollectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  parentId: z.string().min(1).nullable(),
  icon: StoredCollectionIconSchema,
  createdAt: z.string().min(1),
});
export type Collection = z.infer<typeof CollectionSchema>;

/**
 * Returns a Collection's 1-based level within an effective parent map.
 */
export function getCollectionDepth(
  collectionId: string,
  effectiveParentIds: ReadonlyMap<string, string | null>,
): number {
  let depth = 1;
  const visited = new Set<string>([collectionId]);
  let parentId = effectiveParentIds.get(collectionId) ?? null;
  while (parentId !== null && !visited.has(parentId)) {
    depth += 1;
    visited.add(parentId);
    parentId = effectiveParentIds.get(parentId) ?? null;
  }
  return depth;
}

/**
 * Returns the number of levels occupied by a Collection and all of its descendants.
 */
export function getCollectionSubtreeHeight(
  collectionId: string,
  effectiveParentIds: ReadonlyMap<string, string | null>,
): number {
  const childrenByParentId = new Map<string, string[]>();
  for (const [id, parentId] of effectiveParentIds) {
    if (parentId === null) {
      continue;
    }
    const children = childrenByParentId.get(parentId) ?? [];
    children.push(id);
    childrenByParentId.set(parentId, children);
  }
  let height = 1;
  const stack: Array<{ id: string; height: number }> = [{ id: collectionId, height: 1 }];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || visited.has(current.id)) {
      continue;
    }
    visited.add(current.id);
    height = Math.max(height, current.height);
    for (const childId of childrenByParentId.get(current.id) ?? []) {
      stack.push({ id: childId, height: current.height + 1 });
    }
  }
  return height;
}

/**
 * Resolves effective active parent IDs for clean Collection reads. Missing or
 * tombstoned stored parents resolve to null, and each stored-parent cycle is
 * broken deterministically at its lexicographically smallest Collection ID.
 */
export function resolveEffectiveCollectionParentIds(
  collections: readonly Pick<Collection, "id" | "parentId">[],
): Map<string, string | null> {
  const activeIds = new Set(collections.map((collection) => collection.id));
  const effective = new Map<string, string | null>();
  for (const collection of collections) {
    const storedParentId = collection.parentId;
    effective.set(
      collection.id,
      storedParentId !== null && activeIds.has(storedParentId) ? storedParentId : null,
    );
  }

  const resolved = new Set<string>();
  for (const collection of collections) {
    if (resolved.has(collection.id)) {
      continue;
    }
    const path: string[] = [];
    let current: string | null = collection.id;
    while (current !== null && !resolved.has(current)) {
      const cycleStart = path.indexOf(current);
      if (cycleStart !== -1) {
        const cycle = path.slice(cycleStart);
        const rootId = cycle.reduce((smallest, id) => (id < smallest ? id : smallest));
        effective.set(rootId, null);
        break;
      }
      path.push(current);
      current = effective.get(current) ?? null;
    }
    for (const id of path) {
      resolved.add(id);
    }
  }
  return effective;
}

export const ChapterPageSchema = z
  .object({
    pageNumber: z.number().int().positive(),
    cfi: EpubCfiSchema,
    paragraphs: z.array(z.string().min(1)).min(1),
  })
  .strict();
export type ChapterPage = z.infer<typeof ChapterPageSchema>;

export const ChapterSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    order: z.number().int().nonnegative(),
    startPage: z.number().int().positive(),
    endPage: z.number().int().positive(),
    parentChapterId: z.string().min(1).nullable().default(null),
    pages: z.array(ChapterPageSchema).min(1),
  })
  .strict();
export type Chapter = z.infer<typeof ChapterSchema>;

export const BookCoverToneSchema = z.enum(["sage", "slate", "terracotta", "plum", "ochre", "pine"]);
export type BookCoverTone = z.infer<typeof BookCoverToneSchema>;

export const BookPendingBlobSchema = z.enum(["epub", "cover"]);
export type BookPendingBlob = z.infer<typeof BookPendingBlobSchema>;

/**
 * Cycles through BookCoverTone values deterministically without repeating the previous book's tone.
 */
export function nextCoverTone(existingBooks: readonly Pick<Book, "coverTone">[]): BookCoverTone {
  const tones = BookCoverToneSchema.options;
  const lastTone = existingBooks.at(-1)?.coverTone;
  const lastIndex = lastTone ? tones.indexOf(lastTone) : -1;
  return tones[(lastIndex + 1) % tones.length] ?? "sage";
}

export const BookSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  author: z.string().min(1),
  category: z.string().min(1),
  coverTone: BookCoverToneSchema.default("sage"),
  epubSha256: z.string().nullable().default(null),
  coverSha256: z.string().nullable().default(null),
  coverExt: z.string().nullable().default(null),
  collectionIds: z.array(z.string().min(1)).default([]),
  totalPages: z.number().int().positive(),
  currentPage: z.number().int().positive().default(1),
  progressPercent: z.number().min(0).max(100).default(0),
  currentChapterId: z.string().min(1).nullable().default(null),
  currentCfi: EpubCfiSchema.nullable().default(null),
  resumeQuote: z.string().min(1).optional(),
  pendingBlobs: z.array(BookPendingBlobSchema).default([]),
  annotationCount: z.number().int().nonnegative().default(0),
  chapters: z.array(ChapterSchema).min(1),
  addedAt: z.string().min(1),
  lastOpenedAt: z.string().nullable().default(null),
});
export type Book = z.infer<typeof BookSchema>;

export const BookSortBySchema = z.enum(["recent", "title", "author", "progress"]);
export type BookSortBy = z.infer<typeof BookSortBySchema>;

export const ListBooksQuerySchema = z.object({
  collectionId: z.string().min(1).optional(),
  sortBy: BookSortBySchema.optional(),
});
export type ListBooksQuery = z.infer<typeof ListBooksQuerySchema>;

export const CreateCollectionInputSchema = z.object({
  name: z.string().trim().min(1),
  parentId: z.string().min(1).nullable().optional(),
  icon: CollectionIconSchema.nullable().optional(),
});
export type CreateCollectionInput = z.infer<typeof CreateCollectionInputSchema>;

export const UpdateCollectionInputSchema = z
  .object({
    name: z.string().trim().min(1).optional(),
    icon: CollectionIconSchema.nullable().optional(),
  })
  .refine((value) => value.name !== undefined || value.icon !== undefined, {
    message: "At least one Collection field must be provided",
  });
export type UpdateCollectionInput = z.infer<typeof UpdateCollectionInputSchema>;

export const MoveCollectionInputSchema = z.object({
  parentId: z.string().min(1).nullable(),
});
export type MoveCollectionInput = z.infer<typeof MoveCollectionInputSchema>;

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
] as const;

function rotateRight(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Hex(bytes: Uint8Array): string {
  const bitLength = bytes.length * 8;
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      w[index] = view.getUint32(offset + index * 4, false);
    }
    for (let index = 16; index < 64; index += 1) {
      const x = w[index - 15] ?? 0;
      const y = w[index - 2] ?? 0;
      const s0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
      const s1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
      w[index] = ((w[index - 16] ?? 0) + s0 + (w[index - 7] ?? 0) + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let index = 0; index < 64; index += 1) {
      const s1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + (SHA256_K[index] ?? 0) + (w[index] ?? 0)) >>> 0;
      const s0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((value) => value.toString(16).padStart(8, "0"))
    .join("");
}

export const MAX_BOOK_COVER_BYTES = 20 * 1024 * 1024;
const MAX_BOOK_COVER_BASE64_LENGTH = Math.ceil(MAX_BOOK_COVER_BYTES / 3) * 4;
export const BOOK_COVER_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif", "svg", "avif"] as const;
export const BookCoverExtensionSchema = z
  .string()
  .transform((value) => value.trim().replace(/^\./, "").toLowerCase())
  .pipe(z.enum(BOOK_COVER_EXTENSIONS));
export type BookCoverExtension = z.infer<typeof BookCoverExtensionSchema>;

function isCanonicalBase64(value: string): boolean {
  if (value.length % 4 !== 0) {
    return false;
  }
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const dataEnd = value.length - padding;
  for (let index = 0; index < dataEnd; index += 1) {
    const code = value.charCodeAt(index);
    const isUppercase = code >= 65 && code <= 90;
    const isLowercase = code >= 97 && code <= 122;
    const isDigit = code >= 48 && code <= 57;
    const isSymbol = code === 43 || code === 47;
    if (!isUppercase && !isLowercase && !isDigit && !isSymbol) {
      return false;
    }
  }
  return true;
}

export const UpdateBookCoverInputSchema = z.object({
  bytesBase64: z
    .string()
    .min(1)
    .max(MAX_BOOK_COVER_BASE64_LENGTH)
    .refine(isCanonicalBase64, "Cover image must be valid base64"),
  ext: BookCoverExtensionSchema,
});
export type UpdateBookCoverInput = z.infer<typeof UpdateBookCoverInputSchema>;

export const UpdateBookInputSchema = z.object({
  title: z.string().trim().min(1).optional(),
  author: z.string().trim().min(1).optional(),
  category: z.string().trim().min(1).optional(),
  cover: UpdateBookCoverInputSchema.nullable().optional(),
});
export type UpdateBookInput = z.infer<typeof UpdateBookInputSchema>;

export function decodeBookCoverBase64(bytesBase64: string): Uint8Array {
  const parsed = UpdateBookCoverInputSchema.shape.bytesBase64.parse(bytesBase64);
  const binary = atob(parsed);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  if (bytes.length === 0) {
    throw new Error("Cover image cannot be empty.");
  }
  if (bytes.length > MAX_BOOK_COVER_BYTES) {
    throw new Error(`Cover image must be ${MAX_BOOK_COVER_BYTES / (1024 * 1024)} MB or smaller.`);
  }
  return bytes;
}

export const UpdateReadingProgressInputSchema = z.object({
  currentPage: z.number().int().positive(),
  totalPages: z.number().int().positive().optional(),
  progressPercent: z.number().min(0).max(100).optional(),
  currentChapterId: z.string().min(1).nullable().optional(),
  currentCfi: EpubCfiSchema.nullable().optional(),
});
export type UpdateReadingProgressInput = z.infer<typeof UpdateReadingProgressInputSchema>;

export const CreateHighlightInputSchema = z.object({
  bookId: z.string().min(1),
  color: HighlightColorSchema,
  anchor: AnnotationAnchorSchema,
});
export type CreateHighlightInput = z.infer<typeof CreateHighlightInputSchema>;

export const UpdateHighlightInputSchema = z.object({
  color: HighlightColorSchema.optional(),
  anchor: AnnotationAnchorSchema.optional(),
});
export type UpdateHighlightInput = z.infer<typeof UpdateHighlightInputSchema>;

export const CreateNoteInputSchema = z.object({
  bookId: z.string().min(1),
  highlightId: z.string().min(1),
  body: z.string().trim().min(1),
});
export type CreateNoteInput = z.infer<typeof CreateNoteInputSchema>;

export const UpdateNoteInputSchema = z.object({
  body: z.string().trim().min(1),
});
export type UpdateNoteInput = z.infer<typeof UpdateNoteInputSchema>;

export const CreateBookmarkInputSchema = z.object({
  bookId: z.string().min(1),
  anchor: AnnotationAnchorSchema,
  label: z.string().min(1).optional(),
});
export type CreateBookmarkInput = z.infer<typeof CreateBookmarkInputSchema>;

export const UpdateBookmarkInputSchema = z.object({
  label: z.string().min(1).optional(),
});
export type UpdateBookmarkInput = z.infer<typeof UpdateBookmarkInputSchema>;

const ImportEpubBookResultFields = {
  book: BookSchema,
  filePath: z.string().optional(),
  message: z.string().min(1),
};

export const ImportEpubResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("imported"),
    ...ImportEpubBookResultFields,
  }),
  z.object({
    status: z.literal("duplicate"),
    ...ImportEpubBookResultFields,
  }),
  z.object({
    status: z.literal("restored"),
    ...ImportEpubBookResultFields,
  }),
  z.object({
    status: z.literal("cancelled"),
    message: z.string().min(1),
  }),
  z.object({
    status: z.literal("error"),
    filePath: z.string().optional(),
    message: z.string().min(1),
  }),
  z.object({
    status: z.literal("stub"),
    supportedInSprint: z.literal(2),
    filePath: z.string().optional(),
    message: z.string().min(1),
  }),
]);
export type ImportEpubResult = z.infer<typeof ImportEpubResultSchema>;

export const ImportEpubBatchResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("cancelled"),
    message: z.string().min(1),
  }),
  z.object({
    status: z.literal("completed"),
    results: z.array(ImportEpubResultSchema).min(1),
    message: z.string().min(1),
  }),
]);
export type ImportEpubBatchResult = z.infer<typeof ImportEpubBatchResultSchema>;

export const DefinitionLookupResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("found"),
    term: z.string().trim().min(1),
    definition: z.string().trim().min(1),
  }),
  z.object({
    status: z.literal("not-found"),
    term: z.string().trim().min(1),
    definition: z.literal(null),
  }),
]);
export type DefinitionLookupResult = z.infer<typeof DefinitionLookupResultSchema>;

export interface DefinitionDictionary {
  lookup(term: string): Promise<DefinitionLookupResult> | DefinitionLookupResult;
}

const CONTRACTIONS_ENDING_IN_S = new Set([
  "it's",
  "let's",
  "that's",
  "what's",
  "who's",
  "there's",
  "here's",
  "where's",
  "he's",
  "she's",
  "how's",
  "when's",
  "why's",
]);

export function normalizeDefinitionTerm(term: string): string {
  const trimmed = z.string().trim().min(1).parse(term);
  const normalized = trimmed
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, "")
    .replace(/[\p{L}]+'s\b/gu, (word) =>
      CONTRACTIONS_ENDING_IN_S.has(word) ? word : word.slice(0, -2),
    )
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return normalized || trimmed.toLowerCase();
}

export interface LibraryRepository {
  listBooks(query?: ListBooksQuery): Promise<Book[]>;
  getBook(bookId: string): Promise<Book | null>;
  listCollections(): Promise<Collection[]>;
  createCollection(input: CreateCollectionInput): Promise<Collection>;
  updateCollection(collectionId: string, input: UpdateCollectionInput): Promise<Collection>;
  moveCollection(collectionId: string, input: MoveCollectionInput): Promise<Collection>;
  deleteCollection(collectionId: string): Promise<void>;
  assignBookToCollection(bookId: string, collectionId: string): Promise<Book>;
  assignBooksToCollection(bookIds: readonly string[], collectionId: string): Promise<Book[]>;
  unassignBookFromCollection(bookId: string, collectionId: string): Promise<Book>;
  unassignBooksFromCollection(bookIds: readonly string[], collectionId: string): Promise<Book[]>;
  updateBook(bookId: string, patch: UpdateBookInput): Promise<Book>;
  removeBook(bookId: string): Promise<void>;
  removeBooks(bookIds: readonly string[]): Promise<void>;
  undoLastBookRemoval(): Promise<Book[]>;
  updateReadingProgress(bookId: string, progress: UpdateReadingProgressInput): Promise<Book>;
  getReaderFormatting(): Promise<ReaderFormatting>;
  updateReaderFormatting(patch: PartialReaderFormatting): Promise<ReaderFormatting>;
  resetReaderFormatting(): Promise<ReaderFormatting>;
  listAnnotations(bookId: string): Promise<Annotation[]>;
  listHighlightPalette(): Promise<HighlightPaletteEntry[]>;
  createHighlightPaletteEntry(
    input: CreateHighlightPaletteEntryInput,
  ): Promise<HighlightPaletteEntry>;
  updateHighlightPaletteEntry(
    id: string,
    patch: UpdateHighlightPaletteEntryInput,
  ): Promise<HighlightPaletteEntry>;
  /**
   * Deletes a palette entry, reassigning active Highlights atomically when requested.
   * The caller may best-effort update general.lastHighlightColor to reassignTo when it
   * pointed at id, otherwise resolving to the first remaining active entry.
   */
  deleteHighlightPaletteEntry(
    id: string,
    options?: DeleteHighlightPaletteEntryOptions,
  ): Promise<HighlightPaletteDeleteResult>;
  createHighlight(input: CreateHighlightInput): Promise<Highlight>;
  updateHighlight(highlightId: string, patch: UpdateHighlightInput): Promise<Highlight>;
  deleteHighlight(highlightId: string): Promise<void>;
  createNote(input: CreateNoteInput): Promise<Note>;
  updateNote(noteId: string, patch: UpdateNoteInput): Promise<Note>;
  deleteNote(noteId: string): Promise<void>;
  createBookmark(input: CreateBookmarkInput): Promise<Bookmark>;
  updateBookmark(bookmarkId: string, patch: UpdateBookmarkInput): Promise<Bookmark>;
  deleteBookmark(bookmarkId: string): Promise<void>;
  getNarrationSettings(bookId: string): Promise<NarrationSettings | null>;
  updateNarrationSettings(
    bookId: string,
    patch: UpdateNarrationSettingsInput,
  ): Promise<NarrationSettings | null>;
  clearNarrationSetting(
    bookId: string,
    field: NarrationSettingsField,
  ): Promise<NarrationSettings | null>;
  resetNarrationSettings(bookId: string): Promise<void>;
  getSpokenPlace(bookId: string): Promise<SpokenPlace | null>;
  saveSpokenPlace(bookId: string, input: SaveSpokenPlaceInput): Promise<SpokenPlace>;
  clearSpokenPlace(bookId: string): Promise<void>;
  listPronunciationEntries(bookId?: string | null): Promise<PronunciationEntry[]>;
  createPronunciationEntry(input: CreatePronunciationEntryInput): Promise<PronunciationEntry>;
  updatePronunciationEntry(
    entryId: string,
    patch: UpdatePronunciationEntryInput,
  ): Promise<PronunciationEntry>;
  deletePronunciationEntry(entryId: string): Promise<void>;
  importEpub(filePath?: string): Promise<ImportEpubResult>;
  importEpubs(filePaths?: string[]): Promise<ImportEpubBatchResult>;
  lookupDefinition(term: string): Promise<DefinitionLookupResult>;
}

const NonEmptyIdSchema = z.string().min(1);

export const LibraryRpcRequestSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("listBooks"), query: ListBooksQuerySchema.optional() }),
  z.object({ method: z.literal("getBook"), bookId: NonEmptyIdSchema }),
  z.object({ method: z.literal("listCollections") }),
  z.object({ method: z.literal("createCollection"), input: CreateCollectionInputSchema }),
  z.object({
    method: z.literal("updateCollection"),
    collectionId: NonEmptyIdSchema,
    input: UpdateCollectionInputSchema,
  }),
  z.object({
    method: z.literal("moveCollection"),
    collectionId: NonEmptyIdSchema,
    input: MoveCollectionInputSchema,
  }),
  z.object({ method: z.literal("deleteCollection"), collectionId: NonEmptyIdSchema }),
  z.object({
    method: z.literal("assignBookToCollection"),
    bookId: NonEmptyIdSchema,
    collectionId: NonEmptyIdSchema,
  }),
  z.object({
    method: z.literal("assignBooksToCollection"),
    bookIds: z.array(NonEmptyIdSchema).min(1),
    collectionId: NonEmptyIdSchema,
  }),
  z.object({
    method: z.literal("unassignBookFromCollection"),
    bookId: NonEmptyIdSchema,
    collectionId: NonEmptyIdSchema,
  }),
  z.object({
    method: z.literal("unassignBooksFromCollection"),
    bookIds: z.array(NonEmptyIdSchema).min(1),
    collectionId: NonEmptyIdSchema,
  }),
  z.object({
    method: z.literal("updateBook"),
    bookId: NonEmptyIdSchema,
    patch: UpdateBookInputSchema,
  }),
  z.object({ method: z.literal("removeBook"), bookId: NonEmptyIdSchema }),
  z.object({ method: z.literal("removeBooks"), bookIds: z.array(NonEmptyIdSchema).min(1) }),
  z.object({ method: z.literal("undoLastBookRemoval") }),
  z.object({
    method: z.literal("updateReadingProgress"),
    bookId: NonEmptyIdSchema,
    progress: UpdateReadingProgressInputSchema,
  }),
  z.object({ method: z.literal("getReaderFormatting") }),
  z.object({ method: z.literal("updateReaderFormatting"), patch: PartialReaderFormattingSchema }),
  z.object({ method: z.literal("resetReaderFormatting") }),
  z.object({ method: z.literal("listAnnotations"), bookId: NonEmptyIdSchema }),
  z.object({ method: z.literal("listHighlightPalette") }),
  z.object({
    method: z.literal("createHighlightPaletteEntry"),
    input: CreateHighlightPaletteEntryInputSchema,
  }),
  z.object({
    method: z.literal("updateHighlightPaletteEntry"),
    id: HighlightPaletteIdSchema,
    patch: UpdateHighlightPaletteEntryInputSchema,
  }),
  z.object({
    method: z.literal("deleteHighlightPaletteEntry"),
    id: HighlightPaletteIdSchema,
    options: DeleteHighlightPaletteEntryOptionsSchema.optional(),
  }),
  z.object({ method: z.literal("createHighlight"), input: CreateHighlightInputSchema }),
  z.object({
    method: z.literal("updateHighlight"),
    highlightId: NonEmptyIdSchema,
    patch: UpdateHighlightInputSchema,
  }),
  z.object({ method: z.literal("deleteHighlight"), highlightId: NonEmptyIdSchema }),
  z.object({ method: z.literal("createNote"), input: CreateNoteInputSchema }),
  z.object({
    method: z.literal("updateNote"),
    noteId: NonEmptyIdSchema,
    patch: UpdateNoteInputSchema,
  }),
  z.object({ method: z.literal("deleteNote"), noteId: NonEmptyIdSchema }),
  z.object({ method: z.literal("createBookmark"), input: CreateBookmarkInputSchema }),
  z.object({
    method: z.literal("updateBookmark"),
    bookmarkId: NonEmptyIdSchema,
    patch: UpdateBookmarkInputSchema,
  }),
  z.object({ method: z.literal("deleteBookmark"), bookmarkId: NonEmptyIdSchema }),
  z.object({ method: z.literal("getNarrationSettings"), bookId: NonEmptyIdSchema }),
  z.object({
    method: z.literal("updateNarrationSettings"),
    bookId: NonEmptyIdSchema,
    patch: UpdateNarrationSettingsInputSchema,
  }),
  z.object({
    method: z.literal("clearNarrationSetting"),
    bookId: NonEmptyIdSchema,
    field: NarrationSettingsFieldSchema,
  }),
  z.object({ method: z.literal("resetNarrationSettings"), bookId: NonEmptyIdSchema }),
  z.object({ method: z.literal("getSpokenPlace"), bookId: NonEmptyIdSchema }),
  z.object({
    method: z.literal("saveSpokenPlace"),
    bookId: NonEmptyIdSchema,
    input: SaveSpokenPlaceInputSchema,
  }),
  z.object({ method: z.literal("clearSpokenPlace"), bookId: NonEmptyIdSchema }),
  z.object({
    method: z.literal("listPronunciationEntries"),
    bookId: NonEmptyIdSchema.nullable().optional(),
  }),
  z.object({
    method: z.literal("createPronunciationEntry"),
    input: CreatePronunciationEntryInputSchema,
  }),
  z.object({
    method: z.literal("updatePronunciationEntry"),
    entryId: NonEmptyIdSchema,
    patch: UpdatePronunciationEntryInputSchema,
  }),
  z.object({ method: z.literal("deletePronunciationEntry"), entryId: NonEmptyIdSchema }),
  z.object({ method: z.literal("importEpub"), filePath: z.string().optional() }),
  z.object({ method: z.literal("importEpubs"), filePaths: z.array(z.string()).optional() }),
  z.object({ method: z.literal("lookupDefinition"), term: z.string().trim().min(1) }),
]);
export type LibraryRpcRequest = z.infer<typeof LibraryRpcRequestSchema>;

export const LibraryChangeEventSchema = z.object({
  kind: z.enum([
    "library",
    "formatting",
    "annotations",
    "palette",
    "pronunciation",
    "narration",
    "spokenPlace",
  ]),
  bookId: NonEmptyIdSchema.optional(),
});
export type LibraryChangeEvent = z.infer<typeof LibraryChangeEventSchema>;

export const compareByRecent = (a: Book, b: Book): number =>
  (b.lastOpenedAt ?? "").localeCompare(a.lastOpenedAt ?? "") || b.addedAt.localeCompare(a.addedAt);

const requireById = <T extends { id: string }>(
  items: readonly T[],
  id: string,
  label: string,
): T => {
  const found = items.find((item) => item.id === id);
  if (!found) {
    throw new Error(`${label} not found: ${id}`);
  }
  return found;
};

const deleteById = <T extends { id: string }>(items: T[], id: string, label: string): void => {
  const index = items.findIndex((item) => item.id === id);
  if (index === -1) {
    throw new Error(`${label} not found: ${id}`);
  }
  items.splice(index, 1);
};

export interface LibrarySeedData {
  books?: readonly Book[];
  collections?: readonly Collection[];
  highlights?: readonly Highlight[];
  notes?: readonly Note[];
  bookmarks?: readonly Bookmark[];
  highlightPalette?: readonly HighlightPaletteEntry[];
}

export interface InMemoryLibraryRepositoryOptions {
  dictionary?: DefinitionDictionary;
  pronunciationEntryLimit?: number;
}

const EMPTY_DEFINITION_DICTIONARY: DefinitionDictionary = {
  lookup: (term) =>
    DefinitionLookupResultSchema.parse({
      status: "not-found",
      term,
      definition: null,
    }),
};

interface StoredHighlightPaletteEntry extends HighlightPaletteEntry {
  deletedAt: string | null;
  deviceId: string;
}

function compareCodePointStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function generateInMemoryUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export class InMemoryLibraryRepository implements LibraryRepository {
  private books: Book[];
  private collections: Collection[];
  private highlights: Highlight[];
  private notes: Note[];
  private bookmarks: Bookmark[];
  private highlightPalette: StoredHighlightPaletteEntry[];
  private pronunciationEntries: Array<
    PronunciationEntry & { deletedAt: string | null; deviceId: string }
  > = [];
  private formatting: ReaderFormatting = { ...DEFAULT_READER_FORMATTING };
  private narrationSettings = new Map<string, NarrationSettings>();
  private spokenPlaces = new Map<string, SpokenPlace>();
  private pendingBookRemovalUndo: {
    books: Book[];
    highlights: Highlight[];
    notes: Note[];
    bookmarks: Bookmark[];
    pronunciationEntries: Array<
      PronunciationEntry & { deletedAt: string | null; deviceId: string }
    >;
    narrationSettings: Array<[string, NarrationSettings]>;
    spokenPlaces: Array<[string, SpokenPlace]>;
  } | null = null;
  private readonly dictionary: DefinitionDictionary;
  private readonly pronunciationEntryLimit: number;
  private nextId = 1;
  private lastTimestampMs = Date.parse("2026-12-10T10:00:00.000Z");

  constructor(seed: LibrarySeedData = {}, options: InMemoryLibraryRepositoryOptions = {}) {
    this.books = (seed.books ?? SEED_BOOKS).map((book) => structuredClone(book));
    this.collections = (seed.collections ?? SEED_COLLECTIONS).map((col) => structuredClone(col));
    this.highlights = (seed.highlights ?? SEED_HIGHLIGHTS).map((hl) => structuredClone(hl));
    this.notes = (seed.notes ?? SEED_NOTES).map((note) => structuredClone(note));
    this.bookmarks = (seed.bookmarks ?? SEED_BOOKMARKS).map((bm) => structuredClone(bm));
    this.highlightPalette = (seed.highlightPalette ?? createDefaultHighlightPaletteEntries()).map(
      (entry) => ({
        ...HighlightPaletteEntrySchema.parse(entry),
        deletedAt: null,
        deviceId: HIGHLIGHT_PALETTE_SEED_DEVICE_ID,
      }),
    );
    this.dictionary = options.dictionary ?? EMPTY_DEFINITION_DICTIONARY;
    this.pronunciationEntryLimit =
      options.pronunciationEntryLimit ?? MAX_PRONUNCIATION_ENTRIES_PER_SCOPE;
  }

  private createId(prefix: string, existing: ReadonlyArray<{ id: string }>): string {
    let id = `${prefix}-${this.nextId}`;
    this.nextId += 1;
    while (existing.some((item) => item.id === id)) {
      id = `${prefix}-${this.nextId}`;
      this.nextId += 1;
    }
    return id;
  }

  private nowIso(): string {
    this.lastTimestampMs = Math.max(Date.now(), this.lastTimestampMs + 1);
    return new Date(this.lastTimestampMs).toISOString();
  }

  private toBookSnapshot(book: Book): Book {
    const snapshot = structuredClone(book);
    snapshot.pendingBlobs = snapshot.pendingBlobs ?? [];
    snapshot.annotationCount =
      this.highlights.filter((item) => item.bookId === book.id).length +
      this.notes.filter((item) => item.bookId === book.id).length +
      this.bookmarks.filter((item) => item.bookId === book.id).length;
    return snapshot;
  }

  async listBooks(query?: ListBooksQuery): Promise<Book[]> {
    const parsed = query ? ListBooksQuerySchema.parse(query) : {};
    const filtered = parsed.collectionId
      ? this.books.filter((book) => book.collectionIds.includes(parsed.collectionId as string))
      : this.books;

    const sortBy = parsed.sortBy ?? "recent";
    const sorted = [...filtered].sort((a, b) => {
      switch (sortBy) {
        case "recent":
          return compareByRecent(a, b);
        case "title":
          return a.title.localeCompare(b.title);
        case "author":
          return a.author.localeCompare(b.author);
        case "progress":
          return b.progressPercent - a.progressPercent || a.title.localeCompare(b.title);
      }
    });

    return sorted.map((book) => this.toBookSnapshot(book));
  }

  async getBook(bookId: string): Promise<Book | null> {
    const book = this.books.find((item) => item.id === bookId);
    return book ? this.toBookSnapshot(book) : null;
  }

  private effectiveCollectionParentIds(): Map<string, string | null> {
    return resolveEffectiveCollectionParentIds(this.collections);
  }

  private snapshotCollection(
    collection: Collection,
    effectiveParents: Map<string, string | null> = this.effectiveCollectionParentIds(),
  ): Collection {
    return {
      id: collection.id,
      name: collection.name,
      parentId: effectiveParents.get(collection.id) ?? null,
      icon: collection.icon ? structuredClone(collection.icon) : null,
      createdAt: collection.createdAt,
    };
  }

  async listCollections(): Promise<Collection[]> {
    const effectiveParents = this.effectiveCollectionParentIds();
    return [...this.collections]
      .sort(
        (a, b) =>
          a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )
      .map((collection) => this.snapshotCollection(collection, effectiveParents));
  }

  async createCollection(input: CreateCollectionInput): Promise<Collection> {
    const parsed = CreateCollectionInputSchema.parse(input);
    const parentId = parsed.parentId ?? null;
    if (parentId !== null) {
      requireById(this.collections, parentId, "Parent Collection");
      const parentDepth = getCollectionDepth(parentId, this.effectiveCollectionParentIds());
      if (parentDepth >= MAX_COLLECTION_DEPTH) {
        throw new Error(`Cannot create Collection deeper than ${MAX_COLLECTION_DEPTH} levels.`);
      }
    }
    const collection: Collection = CollectionSchema.parse({
      id: this.createId("col", this.collections),
      name: parsed.name,
      parentId,
      icon: parsed.icon ?? null,
      createdAt: this.nowIso(),
    });
    this.collections.push(collection);
    return this.snapshotCollection(collection);
  }

  async updateCollection(collectionId: string, input: UpdateCollectionInput): Promise<Collection> {
    const parsed = UpdateCollectionInputSchema.parse(input);
    const collection = requireById(this.collections, collectionId, "Collection");
    if (parsed.name !== undefined) {
      collection.name = parsed.name;
    }
    if (parsed.icon !== undefined) {
      collection.icon = parsed.icon;
    }
    return this.snapshotCollection(collection);
  }

  async moveCollection(collectionId: string, input: MoveCollectionInput): Promise<Collection> {
    const parsed = MoveCollectionInputSchema.parse(input);
    const collection = requireById(this.collections, collectionId, "Collection");
    if (parsed.parentId !== null) {
      requireById(this.collections, parsed.parentId, "Parent Collection");
    }
    if (parsed.parentId === collectionId) {
      throw new Error(`Cannot move Collection ${collectionId} under itself.`);
    }
    const effectiveParents = this.effectiveCollectionParentIds();
    if (parsed.parentId !== null) {
      let ancestorId: string | null = parsed.parentId;
      const visited = new Set<string>();
      while (ancestorId !== null && !visited.has(ancestorId)) {
        if (ancestorId === collectionId) {
          throw new Error(
            `Cannot move Collection ${collectionId} under its descendant ${parsed.parentId}.`,
          );
        }
        visited.add(ancestorId);
        ancestorId = effectiveParents.get(ancestorId) ?? null;
      }
    }
    if ((effectiveParents.get(collectionId) ?? null) === parsed.parentId) {
      return this.snapshotCollection(collection, effectiveParents);
    }
    const destinationDepth =
      parsed.parentId === null ? 0 : getCollectionDepth(parsed.parentId, effectiveParents);
    const subtreeHeight = getCollectionSubtreeHeight(collectionId, effectiveParents);
    if (destinationDepth + subtreeHeight > MAX_COLLECTION_DEPTH) {
      throw new Error(`Cannot move Collection deeper than ${MAX_COLLECTION_DEPTH} levels.`);
    }
    collection.parentId = parsed.parentId;
    return this.snapshotCollection(collection);
  }

  async deleteCollection(collectionId: string): Promise<void> {
    requireById(this.collections, collectionId, "Collection");
    const effectiveParents = this.effectiveCollectionParentIds();
    const promotedParentId = effectiveParents.get(collectionId) ?? null;
    for (const collection of this.collections) {
      if (
        collection.id !== collectionId &&
        (effectiveParents.get(collection.id) ?? null) === collectionId &&
        collection.parentId !== promotedParentId
      ) {
        collection.parentId = promotedParentId;
      }
    }
    this.collections = this.collections.filter((collection) => collection.id !== collectionId);
    for (const book of this.books) {
      book.collectionIds = book.collectionIds.filter((id) => id !== collectionId);
    }
  }

  async assignBookToCollection(bookId: string, collectionId: string): Promise<Book> {
    const [updated] = await this.assignBooksToCollection([bookId], collectionId);
    if (!updated) {
      throw new Error(`Book not found: ${bookId}`);
    }
    return updated;
  }

  async assignBooksToCollection(bookIds: readonly string[], collectionId: string): Promise<Book[]> {
    const uniqueBookIds = [...new Set(bookIds)];
    const books = uniqueBookIds.map((bookId) => requireById(this.books, bookId, "Book"));
    requireById(this.collections, collectionId, "Collection");
    for (const book of books) {
      if (!book.collectionIds.includes(collectionId)) {
        book.collectionIds.push(collectionId);
      }
    }
    return books.map((book) => this.toBookSnapshot(book));
  }

  async unassignBookFromCollection(bookId: string, collectionId: string): Promise<Book> {
    const [updated] = await this.unassignBooksFromCollection([bookId], collectionId);
    if (!updated) {
      throw new Error(`Book not found: ${bookId}`);
    }
    return updated;
  }

  async unassignBooksFromCollection(
    bookIds: readonly string[],
    collectionId: string,
  ): Promise<Book[]> {
    const uniqueBookIds = [...new Set(bookIds)];
    const books = uniqueBookIds.map((bookId) => requireById(this.books, bookId, "Book"));
    requireById(this.collections, collectionId, "Collection");
    for (const book of books) {
      book.collectionIds = book.collectionIds.filter((id) => id !== collectionId);
    }
    return books.map((book) => this.toBookSnapshot(book));
  }

  async updateBook(bookId: string, patch: UpdateBookInput): Promise<Book> {
    const parsed = UpdateBookInputSchema.parse(patch);
    const book = requireById(this.books, bookId, "Book");
    const nextTitle = parsed.title ?? book.title;
    const nextAuthor = parsed.author ?? book.author;
    const nextCategory = parsed.category ?? book.category;
    let nextCoverSha256 = book.coverSha256;
    let nextCoverExt = book.coverExt;
    if (parsed.cover !== undefined) {
      if (parsed.cover === null) {
        nextCoverSha256 = null;
        nextCoverExt = null;
      } else {
        const bytes = decodeBookCoverBase64(parsed.cover.bytesBase64);
        nextCoverSha256 = sha256Hex(bytes);
        nextCoverExt = parsed.cover.ext;
      }
    }
    book.title = nextTitle;
    book.author = nextAuthor;
    book.category = nextCategory;
    book.coverSha256 = nextCoverSha256;
    book.coverExt = nextCoverExt;
    return this.toBookSnapshot(book);
  }

  async updateReadingProgress(bookId: string, progress: UpdateReadingProgressInput): Promise<Book> {
    const parsed = UpdateReadingProgressInputSchema.parse(progress);
    const book = requireById(this.books, bookId, "Book");
    if (parsed.totalPages !== undefined) {
      book.totalPages = parsed.totalPages;
    }
    if (parsed.currentPage > book.totalPages) {
      throw new Error(
        `Page ${parsed.currentPage} exceeds totalPages (${book.totalPages}) for book ${bookId}`,
      );
    }
    book.currentPage = parsed.currentPage;
    book.progressPercent =
      parsed.progressPercent ??
      Math.min(100, Math.round((parsed.currentPage / book.totalPages) * 100));
    if (parsed.currentChapterId !== undefined) {
      book.currentChapterId = parsed.currentChapterId;
    }
    if (parsed.currentCfi !== undefined) {
      book.currentCfi = parsed.currentCfi;
    }
    book.lastOpenedAt = this.nowIso();
    return this.toBookSnapshot(book);
  }

  async getReaderFormatting(): Promise<ReaderFormatting> {
    return { ...this.formatting };
  }

  async updateReaderFormatting(patch: PartialReaderFormatting): Promise<ReaderFormatting> {
    const parsedPatch = PartialReaderFormattingSchema.parse(patch);
    this.formatting = ReaderFormattingSchema.parse({
      ...this.formatting,
      ...parsedPatch,
    });
    return { ...this.formatting };
  }

  async resetReaderFormatting(): Promise<ReaderFormatting> {
    this.formatting = { ...DEFAULT_READER_FORMATTING };
    return { ...this.formatting };
  }

  async listAnnotations(bookId: string): Promise<Annotation[]> {
    requireById(this.books, bookId, "Book");
    const combined: Annotation[] = [
      ...this.highlights.filter((item) => item.bookId === bookId),
      ...this.notes.filter((item) => item.bookId === bookId),
      ...this.bookmarks.filter((item) => item.bookId === bookId),
    ];
    return combined.map((item) => structuredClone(item));
  }

  private activeHighlightPaletteRows(): StoredHighlightPaletteEntry[] {
    return this.highlightPalette
      .filter((entry) => entry.deletedAt === null)
      .sort((a, b) => a.sortOrder - b.sortOrder || compareCodePointStrings(a.id, b.id));
  }

  private toCleanHighlightPaletteEntry(entry: HighlightPaletteEntry): HighlightPaletteEntry {
    return HighlightPaletteEntrySchema.parse({
      id: entry.id,
      name: entry.name,
      color: entry.color,
      sortOrder: entry.sortOrder,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    });
  }

  private requireActiveHighlightPaletteEntry(id: string): StoredHighlightPaletteEntry {
    const entry = this.highlightPalette.find(
      (candidate) => candidate.id === id && candidate.deletedAt === null,
    );
    if (!entry) {
      throw new Error(`Highlight palette entry not found: ${id}`);
    }
    return entry;
  }

  private requireActiveHighlightColor(colorId: string): void {
    const active = this.highlightPalette.some(
      (entry) => entry.id === colorId && entry.deletedAt === null,
    );
    if (!active) {
      throw new Error(`Highlight color not found: ${colorId}`);
    }
  }

  async listHighlightPalette(): Promise<HighlightPaletteEntry[]> {
    return this.activeHighlightPaletteRows().map((entry) =>
      this.toCleanHighlightPaletteEntry(entry),
    );
  }

  async createHighlightPaletteEntry(
    input: CreateHighlightPaletteEntryInput,
  ): Promise<HighlightPaletteEntry> {
    const parsed = CreateHighlightPaletteEntryInputSchema.parse(input);
    const activeRows = this.activeHighlightPaletteRows();
    if (activeRows.length >= MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES) {
      throw new Error(
        `Maximum of ${MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES} highlight colors reached.`,
      );
    }
    const normalizedName = parsed.name.toLowerCase();
    if (activeRows.some((entry) => entry.name.toLowerCase() === normalizedName)) {
      throw new Error("A highlight color with this name already exists.");
    }
    const maxSortOrder = this.highlightPalette.reduce(
      (maximum, entry) => Math.max(maximum, entry.sortOrder),
      -1,
    );
    let id = `hlc-${generateInMemoryUuid()}`;
    while (this.highlightPalette.some((entry) => entry.id === id)) {
      id = `hlc-${generateInMemoryUuid()}`;
    }
    const timestamp = this.nowIso();
    const entry = HighlightPaletteEntrySchema.parse({
      id,
      name: parsed.name,
      color: parsed.color,
      sortOrder: maxSortOrder + 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    this.highlightPalette.push({
      ...entry,
      deletedAt: null,
      deviceId: "in-memory-local-device",
    });
    return this.toCleanHighlightPaletteEntry(entry);
  }

  async updateHighlightPaletteEntry(
    id: string,
    patch: UpdateHighlightPaletteEntryInput,
  ): Promise<HighlightPaletteEntry> {
    HighlightPaletteIdSchema.parse(id);
    const parsed = UpdateHighlightPaletteEntryInputSchema.parse(patch);
    const row = this.requireActiveHighlightPaletteEntry(id);
    if (parsed.name !== undefined) {
      const normalizedName = parsed.name.toLowerCase();
      if (
        this.highlightPalette.some(
          (entry) =>
            entry.id !== id &&
            entry.deletedAt === null &&
            entry.name.toLowerCase() === normalizedName,
        )
      ) {
        throw new Error("A highlight color with this name already exists.");
      }
      row.name = parsed.name;
    }
    if (parsed.color !== undefined) {
      row.color = parsed.color;
    }
    row.updatedAt = this.nowIso();
    row.deviceId = "in-memory-local-device";
    return this.toCleanHighlightPaletteEntry(row);
  }

  async deleteHighlightPaletteEntry(
    id: string,
    options?: DeleteHighlightPaletteEntryOptions,
  ): Promise<HighlightPaletteDeleteResult> {
    HighlightPaletteIdSchema.parse(id);
    const parsedOptions = DeleteHighlightPaletteEntryOptionsSchema.parse(options ?? {});
    const source = this.requireActiveHighlightPaletteEntry(id);
    const activeRows = this.activeHighlightPaletteRows();
    if (activeRows.length === 1) {
      return HighlightPaletteDeleteResultSchema.parse({ status: "last-entry" });
    }
    if (parsedOptions.reassignTo !== undefined) {
      if (parsedOptions.reassignTo === id) {
        throw new Error("Cannot reassign Highlights to the color being deleted.");
      }
      const destination = this.highlightPalette.find(
        (entry) => entry.id === parsedOptions.reassignTo && entry.deletedAt === null,
      );
      if (!destination) {
        throw new Error(`Highlight palette entry not found: ${parsedOptions.reassignTo}`);
      }
    }
    const affected = this.highlights.filter((highlight) => highlight.color === id);
    if (affected.length > 0 && parsedOptions.reassignTo === undefined) {
      return HighlightPaletteDeleteResultSchema.parse({
        status: "in-use",
        highlightCount: affected.length,
      });
    }
    const timestamp = this.nowIso();
    if (affected.length > 0 && parsedOptions.reassignTo !== undefined) {
      for (const highlight of affected) {
        highlight.color = parsedOptions.reassignTo;
        highlight.updatedAt = timestamp;
      }
    }
    source.deletedAt = timestamp;
    source.updatedAt = timestamp;
    source.deviceId = "in-memory-local-device";
    if (affected.length > 0) {
      return HighlightPaletteDeleteResultSchema.parse({
        status: "reassigned",
        reassignedHighlightCount: affected.length,
      });
    }
    return HighlightPaletteDeleteResultSchema.parse({ status: "deleted" });
  }

  async createHighlight(input: CreateHighlightInput): Promise<Highlight> {
    const parsed = CreateHighlightInputSchema.parse(input);
    requireById(this.books, parsed.bookId, "Book");
    this.requireActiveHighlightColor(parsed.color);
    const timestamp = this.nowIso();
    const highlight: Highlight = HighlightSchema.parse({
      id: this.createId("hl", this.highlights),
      type: "highlight",
      bookId: parsed.bookId,
      color: parsed.color,
      anchor: parsed.anchor,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    this.highlights.push(highlight);
    return structuredClone(highlight);
  }

  async updateHighlight(highlightId: string, patch: UpdateHighlightInput): Promise<Highlight> {
    const parsed = UpdateHighlightInputSchema.parse(patch);
    const highlight = requireById(this.highlights, highlightId, "Highlight");
    if (parsed.color !== undefined) {
      this.requireActiveHighlightColor(parsed.color);
      highlight.color = parsed.color;
    }
    if (parsed.anchor !== undefined) {
      highlight.anchor = parsed.anchor;
    }
    highlight.updatedAt = this.nowIso();
    return structuredClone(highlight);
  }

  async deleteHighlight(highlightId: string): Promise<void> {
    deleteById(this.highlights, highlightId, "Highlight");
    this.notes = this.notes.filter((note) => note.highlightId !== highlightId);
  }

  async createNote(input: CreateNoteInput): Promise<Note> {
    const parsed = CreateNoteInputSchema.parse(input);
    requireById(this.books, parsed.bookId, "Book");
    const highlight = requireById(this.highlights, parsed.highlightId, "Highlight");
    if (highlight.bookId !== parsed.bookId) {
      throw new Error(
        `Highlight ${parsed.highlightId} belongs to book ${highlight.bookId}, not ${parsed.bookId}`,
      );
    }
    const timestamp = this.nowIso();
    const note: Note = NoteSchema.parse({
      id: this.createId("note", this.notes),
      type: "note",
      bookId: parsed.bookId,
      highlightId: parsed.highlightId,
      body: parsed.body,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    this.notes.push(note);
    return structuredClone(note);
  }

  async updateNote(noteId: string, patch: UpdateNoteInput): Promise<Note> {
    const parsed = UpdateNoteInputSchema.parse(patch);
    const note = requireById(this.notes, noteId, "Note");
    note.body = parsed.body;
    note.updatedAt = this.nowIso();
    return structuredClone(note);
  }

  async deleteNote(noteId: string): Promise<void> {
    deleteById(this.notes, noteId, "Note");
  }

  async createBookmark(input: CreateBookmarkInput): Promise<Bookmark> {
    const parsed = CreateBookmarkInputSchema.parse(input);
    requireById(this.books, parsed.bookId, "Book");
    const bookmark: Bookmark = BookmarkSchema.parse({
      id: this.createId("bm", this.bookmarks),
      type: "bookmark",
      bookId: parsed.bookId,
      anchor: parsed.anchor,
      ...(parsed.label !== undefined ? { label: parsed.label } : {}),
      createdAt: this.nowIso(),
    });
    this.bookmarks.push(bookmark);
    return structuredClone(bookmark);
  }

  async updateBookmark(bookmarkId: string, patch: UpdateBookmarkInput): Promise<Bookmark> {
    const parsed = UpdateBookmarkInputSchema.parse(patch);
    const bookmark = requireById(this.bookmarks, bookmarkId, "Bookmark");
    if (parsed.label !== undefined) {
      bookmark.label = parsed.label;
    }
    return structuredClone(bookmark);
  }

  async deleteBookmark(bookmarkId: string): Promise<void> {
    deleteById(this.bookmarks, bookmarkId, "Bookmark");
  }

  private toPronunciationEntrySnapshot(
    entry: PronunciationEntry & { deletedAt?: string | null; deviceId?: string },
  ): PronunciationEntry {
    return {
      id: entry.id,
      bookId: entry.bookId,
      phrase: entry.phrase,
      respelling: entry.respelling,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    };
  }

  private activePronunciationEntries(
    bookId: string | null,
  ): Array<PronunciationEntry & { deletedAt: string | null; deviceId: string }> {
    if (bookId !== null && !this.books.some((book) => book.id === bookId)) {
      return [];
    }
    return this.pronunciationEntries.filter(
      (entry) => entry.bookId === bookId && entry.deletedAt === null,
    );
  }

  async listPronunciationEntries(bookId?: string | null): Promise<PronunciationEntry[]> {
    return this.activePronunciationEntries(bookId ?? null)
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((entry) => this.toPronunciationEntrySnapshot(entry));
  }

  async createPronunciationEntry(
    input: CreatePronunciationEntryInput,
  ): Promise<PronunciationEntry> {
    const parsed = CreatePronunciationEntryInputSchema.parse(input);
    const bookId = parsed.bookId ?? null;
    if (bookId !== null) {
      requireById(this.books, bookId, "Book");
    }
    const phrase = normalizePronunciationPhrase(parsed.phrase);
    const key = normalizePronunciationKey(phrase);
    const active = this.activePronunciationEntries(bookId);
    if (active.some((entry) => normalizePronunciationKey(entry.phrase) === key)) {
      throw new Error(duplicatePronunciationMessage(phrase));
    }
    const id = pronunciationEntryId(bookId, phrase);
    const existingTombstone = this.pronunciationEntries.find(
      (entry) => entry.id === id && entry.bookId === bookId,
    );
    if (existingTombstone && existingTombstone.deletedAt === null) {
      throw new Error(duplicatePronunciationMessage(phrase));
    }
    if (active.length >= this.pronunciationEntryLimit) {
      throw new Error(PRONUNCIATION_ERROR_COPY.limit);
    }
    const now = this.nowIso();
    const entry: PronunciationEntry & { deletedAt: string | null; deviceId: string } = {
      id,
      bookId,
      phrase,
      respelling: normalizePronunciationRespelling(parsed.respelling),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId: "in-memory",
    };
    if (existingTombstone) {
      Object.assign(existingTombstone, entry);
      return this.toPronunciationEntrySnapshot(existingTombstone);
    }
    this.pronunciationEntries.push(entry);
    return this.toPronunciationEntrySnapshot(entry);
  }

  async updatePronunciationEntry(
    entryId: string,
    patch: UpdatePronunciationEntryInput,
  ): Promise<PronunciationEntry> {
    const parsed = UpdatePronunciationEntryInputSchema.parse(patch);
    const existing = this.pronunciationEntries.find(
      (entry) => entry.id === entryId && entry.deletedAt === null,
    );
    if (
      !existing ||
      (existing.bookId !== null && !this.books.some((book) => book.id === existing.bookId))
    ) {
      throw new Error(`Pronunciation entry not found: ${entryId}`);
    }
    const scopeBookId = existing.bookId;
    const nextPhrase = normalizePronunciationPhrase(parsed.phrase ?? existing.phrase);
    const nextRespelling = normalizePronunciationRespelling(
      parsed.respelling ?? existing.respelling,
    );
    const nextId = pronunciationEntryId(scopeBookId, nextPhrase);
    const now = this.nowIso();

    if (nextId === existing.id) {
      existing.phrase = nextPhrase;
      existing.respelling = nextRespelling;
      existing.updatedAt = now;
      return this.toPronunciationEntrySnapshot(existing);
    }

    const active = this.activePronunciationEntries(scopeBookId);
    if (
      active.some(
        (entry) =>
          entry.id !== existing.id &&
          normalizePronunciationKey(entry.phrase) === normalizePronunciationKey(nextPhrase),
      )
    ) {
      throw new Error(duplicatePronunciationMessage(nextPhrase));
    }

    existing.deletedAt = now;
    existing.updatedAt = now;
    const existingTarget = this.pronunciationEntries.find(
      (entry) => entry.id === nextId && entry.bookId === scopeBookId,
    );
    if (existingTarget?.deletedAt === null) {
      throw new Error(duplicatePronunciationMessage(nextPhrase));
    }
    const replacement: PronunciationEntry & { deletedAt: string | null; deviceId: string } = {
      id: nextId,
      bookId: scopeBookId,
      phrase: nextPhrase,
      respelling: nextRespelling,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId: "in-memory",
    };
    if (existingTarget) {
      Object.assign(existingTarget, replacement);
      return this.toPronunciationEntrySnapshot(existingTarget);
    }
    this.pronunciationEntries.push(replacement);
    return this.toPronunciationEntrySnapshot(replacement);
  }

  async deletePronunciationEntry(entryId: string): Promise<void> {
    const existing = this.pronunciationEntries.find(
      (entry) => entry.id === entryId && entry.deletedAt === null,
    );
    if (
      !existing ||
      (existing.bookId !== null && !this.books.some((book) => book.id === existing.bookId))
    ) {
      throw new Error(`Pronunciation entry not found: ${entryId}`);
    }
    const now = this.nowIso();
    existing.deletedAt = now;
    existing.updatedAt = now;
  }

  async removeBook(bookId: string): Promise<void> {
    deleteById(this.books, bookId, "Book");
    this.pendingBookRemovalUndo = null;
    this.highlights = this.highlights.filter((item) => item.bookId !== bookId);
    this.notes = this.notes.filter((item) => item.bookId !== bookId);
    this.bookmarks = this.bookmarks.filter((item) => item.bookId !== bookId);
    this.pronunciationEntries = this.pronunciationEntries.filter(
      (entry) => entry.bookId !== bookId,
    );
    this.narrationSettings.delete(bookId);
    this.spokenPlaces.delete(bookId);
  }

  async removeBooks(bookIds: readonly string[]): Promise<void> {
    const uniqueBookIds = [...new Set(bookIds)];
    if (uniqueBookIds.length === 0) {
      return;
    }
    const targets = uniqueBookIds.map((bookId) => requireById(this.books, bookId, "Book"));
    const targetIds = new Set(uniqueBookIds);
    this.pendingBookRemovalUndo = {
      books: targets.map((book) => structuredClone(book)),
      highlights: this.highlights
        .filter((item) => targetIds.has(item.bookId))
        .map((item) => structuredClone(item)),
      notes: this.notes
        .filter((item) => targetIds.has(item.bookId))
        .map((item) => structuredClone(item)),
      bookmarks: this.bookmarks
        .filter((item) => targetIds.has(item.bookId))
        .map((item) => structuredClone(item)),
      pronunciationEntries: this.pronunciationEntries
        .filter(
          (entry) =>
            entry.bookId !== null && targetIds.has(entry.bookId) && entry.deletedAt === null,
        )
        .map((entry) => structuredClone(entry)),
      narrationSettings: uniqueBookIds.flatMap((bookId) => {
        const settings = this.narrationSettings.get(bookId);
        return settings ? [[bookId, structuredClone(settings)] as [string, NarrationSettings]] : [];
      }),
      spokenPlaces: uniqueBookIds.flatMap((bookId) => {
        const place = this.spokenPlaces.get(bookId);
        return place ? [[bookId, structuredClone(place)] as [string, SpokenPlace]] : [];
      }),
    };
    this.books = this.books.filter((book) => !targetIds.has(book.id));
    this.highlights = this.highlights.filter((item) => !targetIds.has(item.bookId));
    this.notes = this.notes.filter((item) => !targetIds.has(item.bookId));
    this.bookmarks = this.bookmarks.filter((item) => !targetIds.has(item.bookId));
    this.pronunciationEntries = this.pronunciationEntries.filter(
      (entry) => entry.bookId === null || !targetIds.has(entry.bookId) || entry.deletedAt !== null,
    );
    for (const bookId of uniqueBookIds) {
      this.narrationSettings.delete(bookId);
      this.spokenPlaces.delete(bookId);
    }
  }

  async undoLastBookRemoval(): Promise<Book[]> {
    const pending = this.pendingBookRemovalUndo;
    if (!pending) {
      return [];
    }
    const timestamp = this.nowIso();
    const restoredBooks = pending.books.map((book) => structuredClone(book));
    const restoredIds = restoredBooks.map((book) => book.id);
    this.books.push(...restoredBooks);
    for (const highlight of pending.highlights) {
      this.highlights.push({ ...structuredClone(highlight), updatedAt: timestamp });
    }
    for (const note of pending.notes) {
      this.notes.push({ ...structuredClone(note), updatedAt: timestamp });
    }
    for (const bookmark of pending.bookmarks) {
      this.bookmarks.push(structuredClone(bookmark));
    }
    for (const entry of pending.pronunciationEntries) {
      this.pronunciationEntries.push({
        ...structuredClone(entry),
        updatedAt: timestamp,
        deletedAt: null,
        deviceId: "in-memory",
      });
    }
    for (const [bookId, settings] of pending.narrationSettings) {
      this.narrationSettings.set(bookId, structuredClone(settings));
    }
    for (const [bookId, place] of pending.spokenPlaces) {
      this.spokenPlaces.set(bookId, structuredClone(place));
    }
    this.pendingBookRemovalUndo = null;
    return restoredIds.map((bookId) =>
      this.toBookSnapshot(requireById(this.books, bookId, "Book")),
    );
  }

  async getSpokenPlace(bookId: string): Promise<SpokenPlace | null> {
    if (!this.books.some((book) => book.id === bookId)) {
      return null;
    }
    const record = this.spokenPlaces.get(bookId);
    return record ? structuredClone(record) : null;
  }

  async saveSpokenPlace(bookId: string, input: SaveSpokenPlaceInput): Promise<SpokenPlace> {
    const parsed = SaveSpokenPlaceInputSchema.parse(input);
    requireById(this.books, bookId, "Book");
    const record = SpokenPlaceSchema.parse({
      id: bookId,
      bookId,
      cfi: parsed.cfi,
      quote: parsed.quote,
      sectionIndex: parsed.sectionIndex,
    });
    this.spokenPlaces.set(bookId, record);
    return structuredClone(record);
  }

  async clearSpokenPlace(bookId: string): Promise<void> {
    requireById(this.books, bookId, "Book");
    this.spokenPlaces.delete(bookId);
  }

  async getNarrationSettings(bookId: string): Promise<NarrationSettings | null> {
    if (!this.books.some((book) => book.id === bookId)) {
      return null;
    }
    const record = this.narrationSettings.get(bookId);
    return record ? structuredClone(record) : null;
  }

  async updateNarrationSettings(
    bookId: string,
    patch: UpdateNarrationSettingsInput,
  ): Promise<NarrationSettings | null> {
    const parsedPatch = UpdateNarrationSettingsInputSchema.parse(patch);
    requireById(this.books, bookId, "Book");
    const current = this.narrationSettings.get(bookId);
    const next = NarrationSettingsSchema.parse({
      id: bookId,
      bookId,
      providerId:
        parsedPatch.providerId !== undefined
          ? parsedPatch.providerId
          : (current?.providerId ?? null),
      modelId: parsedPatch.modelId !== undefined ? parsedPatch.modelId : (current?.modelId ?? null),
      voiceId: parsedPatch.voiceId !== undefined ? parsedPatch.voiceId : (current?.voiceId ?? null),
      speed: parsedPatch.speed !== undefined ? parsedPatch.speed : (current?.speed ?? null),
      expressiveness:
        parsedPatch.expressiveness !== undefined
          ? parsedPatch.expressiveness
          : (current?.expressiveness ?? null),
    });
    if (!hasNarrationOverrides(next)) {
      this.narrationSettings.delete(bookId);
      return null;
    }
    this.narrationSettings.set(bookId, next);
    return structuredClone(next);
  }

  async clearNarrationSetting(
    bookId: string,
    field: NarrationSettingsField,
  ): Promise<NarrationSettings | null> {
    const parsedField = NarrationSettingsFieldSchema.parse(field);
    switch (parsedField) {
      case "engine":
        return this.updateNarrationSettings(bookId, { providerId: null, modelId: null });
      case "voice":
        return this.updateNarrationSettings(bookId, { voiceId: null });
      case "speed":
        return this.updateNarrationSettings(bookId, { speed: null });
      case "expressiveness":
        return this.updateNarrationSettings(bookId, { expressiveness: null });
    }
  }

  async resetNarrationSettings(bookId: string): Promise<void> {
    requireById(this.books, bookId, "Book");
    this.narrationSettings.delete(bookId);
  }

  async importEpub(filePath?: string): Promise<ImportEpubResult> {
    return ImportEpubResultSchema.parse({
      status: "stub",
      supportedInSprint: 2,
      ...(filePath !== undefined ? { filePath } : {}),
      message: "EPUB file import is stubbed in Sprint 1 and arrives in Sprint 2.",
    });
  }

  async importEpubs(filePaths?: string[]): Promise<ImportEpubBatchResult> {
    if (filePaths !== undefined && filePaths.length === 0) {
      return ImportEpubBatchResultSchema.parse({
        status: "cancelled",
        message: "EPUB import cancelled.",
      });
    }
    const targets = filePaths ?? [undefined];
    const results: ImportEpubResult[] = [];
    for (const filePath of targets) {
      results.push(await this.importEpub(filePath));
    }
    return ImportEpubBatchResultSchema.parse({
      status: "completed",
      results,
      message: "EPUB file import is stubbed in Sprint 1 and arrives in Sprint 2.",
    });
  }

  async lookupDefinition(term: string): Promise<DefinitionLookupResult> {
    const normalized = normalizeDefinitionTerm(term);
    return DefinitionLookupResultSchema.parse(await this.dictionary.lookup(normalized));
  }
}
