import { z } from "zod";

export const MAX_PRONUNCIATION_PHRASE_CODE_POINTS = 100;
export const MAX_PRONUNCIATION_RESPELLING_CODE_POINTS = 120;
export const MAX_PRONUNCIATION_ENTRIES_PER_SCOPE = 2000;

export const PRONUNCIATION_ERROR_COPY = {
  phraseRequired: "Enter a word or phrase.",
  phraseInvalid:
    "Use whole words or phrases with letters, numbers, spaces, apostrophes, or hyphens.",
  phraseTooLong: "Phrase must be 100 characters or fewer.",
  respellingRequired: "Enter a phonetic respelling.",
  respellingInvalid: "Use only letters, spaces, hyphens, and apostrophes.",
  respellingTooLong: "Respelling must be 120 characters or fewer.",
  limit: "2,000 entry limit reached.",
} as const;

export function duplicatePronunciationMessage(phrase: string): string {
  return `“${phrase}” already has a respelling here. Edit the existing entry instead.`;
}

function codePointLength(value: string): number {
  let count = 0;
  for (const _ of value) {
    count += 1;
  }
  return count;
}

export function normalizePronunciationPhrase(raw: string): string {
  try {
    return raw.normalize("NFC").trim().replace(/\s+/gu, " ");
  } catch {
    return raw.trim().replace(/\s+/gu, " ");
  }
}

export function normalizePronunciationRespelling(raw: string): string {
  try {
    return raw.normalize("NFC").trim();
  } catch {
    return raw.trim();
  }
}

const APOSTROPHES = "['’‘]";
const HYPHENS = "[-‐‑]";
const WORD_CHAR = "[\\p{L}\\p{M}\\p{N}]";
const TOKEN_SOURCE = `${WORD_CHAR}+(?:(?:${APOSTROPHES}|${HYPHENS})${WORD_CHAR}+)*`;
const PHRASE_PATTERN = new RegExp(`^${TOKEN_SOURCE}(?: ${TOKEN_SOURCE})*$`, "u");
const RESPELLING_PATTERN = /^[\p{L}\p{M} '’-]+$/u;
const HAS_LETTER_PATTERN = /\p{L}/u;

export function validatePronunciationPhrase(raw: string): string | null {
  const phrase = normalizePronunciationPhrase(raw);
  if (phrase.length === 0) {
    return PRONUNCIATION_ERROR_COPY.phraseRequired;
  }
  if (codePointLength(phrase) > MAX_PRONUNCIATION_PHRASE_CODE_POINTS) {
    return PRONUNCIATION_ERROR_COPY.phraseTooLong;
  }
  if (!PHRASE_PATTERN.test(phrase)) {
    return PRONUNCIATION_ERROR_COPY.phraseInvalid;
  }
  return null;
}

export function validatePronunciationRespelling(raw: string): string | null {
  const respelling = normalizePronunciationRespelling(raw);
  if (respelling.length === 0) {
    return PRONUNCIATION_ERROR_COPY.respellingRequired;
  }
  if (codePointLength(respelling) > MAX_PRONUNCIATION_RESPELLING_CODE_POINTS) {
    return PRONUNCIATION_ERROR_COPY.respellingTooLong;
  }
  if (!RESPELLING_PATTERN.test(respelling) || !HAS_LETTER_PATTERN.test(respelling)) {
    return PRONUNCIATION_ERROR_COPY.respellingInvalid;
  }
  return null;
}

export function normalizePronunciationKey(phrase: string): string {
  return normalizePronunciationPhrase(phrase)
    .replace(/[‘’]/gu, "'")
    .replace(/[‐‑]/gu, "-")
    .toLowerCase();
}

export function pronunciationEntryId(bookId: string | null | undefined, phrase: string): string {
  const scope = bookId ? `book:${bookId}` : "global";
  return `pronunciation::${scope}::${normalizePronunciationKey(phrase)}`;
}

export const PronunciationPhraseSchema = z
  .string()
  .superRefine((value, ctx) => {
    const message = validatePronunciationPhrase(value);
    if (message) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    }
  })
  .transform(normalizePronunciationPhrase);

export const PronunciationRespellingSchema = z
  .string()
  .superRefine((value, ctx) => {
    const message = validatePronunciationRespelling(value);
    if (message) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    }
  })
  .transform(normalizePronunciationRespelling);

export const PronunciationEntrySchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1).nullable(),
    phrase: PronunciationPhraseSchema,
    respelling: PronunciationRespellingSchema,
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  })
  .strict()
  .refine((value) => value.id === pronunciationEntryId(value.bookId, value.phrase), {
    message: "Pronunciation entry id must be derived from scope and normalized phrase",
    path: ["id"],
  });
export type PronunciationEntry = z.infer<typeof PronunciationEntrySchema>;

export const CreatePronunciationEntryInputSchema = z
  .object({
    phrase: PronunciationPhraseSchema,
    respelling: PronunciationRespellingSchema,
    bookId: z.string().min(1).nullable().optional(),
  })
  .strict();
export type CreatePronunciationEntryInput = z.infer<typeof CreatePronunciationEntryInputSchema>;

export const UpdatePronunciationEntryInputSchema = z
  .object({
    phrase: PronunciationPhraseSchema.optional(),
    respelling: PronunciationRespellingSchema.optional(),
  })
  .strict()
  .refine((value) => value.phrase !== undefined || value.respelling !== undefined, {
    message: "Provide a phrase or respelling to update.",
    path: ["phrase"],
  });
export type UpdatePronunciationEntryInput = z.infer<typeof UpdatePronunciationEntryInputSchema>;

export const PronunciationDraftSchema = z
  .object({
    phrase: PronunciationPhraseSchema,
    respelling: PronunciationRespellingSchema,
  })
  .strict();
export type PronunciationDraft = z.infer<typeof PronunciationDraftSchema>;

export function findDuplicatePronunciationEntry(
  entries: readonly Pick<PronunciationEntry, "id" | "phrase" | "bookId">[],
  phrase: string,
  excludeId?: string | null,
  bookId?: string | null,
): Pick<PronunciationEntry, "id" | "phrase" | "bookId"> | undefined {
  const key = normalizePronunciationKey(phrase);
  const scope = bookId ?? null;
  return entries.find(
    (entry) =>
      entry.id !== excludeId &&
      normalizePronunciationKey(entry.phrase) === key &&
      (entry.bookId ?? null) === scope,
  );
}

export interface PronunciationValidationErrors {
  phrase?: string;
  respelling?: string;
}

export function validatePronunciationDraft(
  draft: { phrase: string; respelling: string },
  entries: readonly Pick<PronunciationEntry, "id" | "phrase" | "bookId">[] = [],
  editingId?: string | null,
  bookId?: string | null,
): PronunciationValidationErrors {
  const errors: PronunciationValidationErrors = {};
  const phraseError = validatePronunciationPhrase(draft.phrase);
  if (phraseError) {
    errors.phrase = phraseError;
  } else {
    const normalizedPhrase = normalizePronunciationPhrase(draft.phrase);
    if (findDuplicatePronunciationEntry(entries, normalizedPhrase, editingId, bookId)) {
      errors.phrase = duplicatePronunciationMessage(normalizedPhrase);
    }
  }
  const respellingError = validatePronunciationRespelling(draft.respelling);
  if (respellingError) {
    errors.respelling = respellingError;
  }
  return errors;
}

export interface PronunciationLexiconSourceEntry {
  readonly id?: string;
  readonly bookId?: string | null;
  readonly phrase: string;
  readonly respelling: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface CompiledPronunciationLexicon {
  readonly version: string;
  readonly entryCount: number;
  rewrite(text: string): string;
}

interface TextToken {
  readonly start: number;
  readonly end: number;
  readonly normalized: string;
}

const TOKEN_PATTERN = new RegExp(TOKEN_SOURCE, "gu");
const WHITESPACE_GAP_PATTERN = /^\s+$/u;

function foldSeparators(value: string): string {
  return value.replace(/[‘’]/gu, "'").replace(/[‐‑]/gu, "-").toLowerCase();
}

function tokenizeText(normalizedText: string): TextToken[] {
  const tokens: TextToken[] = [];
  TOKEN_PATTERN.lastIndex = 0;
  let match = TOKEN_PATTERN.exec(normalizedText);
  while (match !== null) {
    tokens.push({
      start: match.index,
      end: match.index + match[0].length,
      normalized: foldSeparators(match[0]),
    });
    match = TOKEN_PATTERN.exec(normalizedText);
  }
  return tokens;
}

interface CompiledPattern {
  readonly key: string;
  readonly tokens: readonly string[];
  readonly respelling: string;
  readonly updatedAt: string;
  readonly createdAt: string;
  readonly id: string;
}

interface TrieNode {
  readonly children: Map<string, TrieNode>;
  pattern?: CompiledPattern;
}

function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function compareTimestamps(a: string, b: string): number {
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  const aValid = Number.isFinite(aMs);
  const bValid = Number.isFinite(bMs);
  if (aValid && bValid) {
    if (aMs !== bMs) {
      return aMs > bMs ? 1 : -1;
    }
    return 0;
  }
  if (aValid !== bValid) {
    return aValid ? 1 : -1;
  }
  return compareStrings(a, b);
}

function comparePatternCandidates(a: CompiledPattern, b: CompiledPattern): number {
  return (
    compareTimestamps(a.updatedAt, b.updatedAt) ||
    compareTimestamps(a.createdAt, b.createdAt) ||
    compareStrings(a.id, b.id) ||
    compareStrings(a.respelling, b.respelling)
  );
}

function fingerprintPatterns(patterns: readonly CompiledPattern[]): string {
  let hash = 2166136261;
  const push = (value: string): void => {
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
  };
  for (const pattern of patterns) {
    push(pattern.key);
    push("\u0000");
    push(pattern.respelling);
    push("\u0001");
  }
  return `lexicon-v1-${patterns.length}-${hash.toString(16).padStart(8, "0")}`;
}

/**
 * Compiles pronunciation entries into a deterministic, provider-neutral rewriter.
 * Entries are NFC-normalized, duplicates resolve deterministically (latest updatedAt,
 * then createdAt/id/respelling), and the version reflects only the effective output.
 */
export function compilePronunciationLexicon(
  entries: readonly PronunciationLexiconSourceEntry[],
): CompiledPronunciationLexicon {
  const patternsByKey = new Map<string, CompiledPattern>();

  for (const entry of entries ?? []) {
    if (
      !entry ||
      typeof entry.phrase !== "string" ||
      typeof entry.respelling !== "string" ||
      validatePronunciationPhrase(entry.phrase) !== null ||
      validatePronunciationRespelling(entry.respelling) !== null
    ) {
      continue;
    }
    const phrase = normalizePronunciationPhrase(entry.phrase);
    const respelling = normalizePronunciationRespelling(entry.respelling);
    const tokens = tokenizeText(phrase).map((token) => token.normalized);
    if (tokens.length === 0) {
      continue;
    }
    const key = tokens.join(" ");
    const candidate: CompiledPattern = {
      key,
      tokens,
      respelling,
      updatedAt: entry.updatedAt ?? "",
      createdAt: entry.createdAt ?? "",
      id: entry.id ?? "",
    };
    const existing = patternsByKey.get(key);
    if (!existing || comparePatternCandidates(candidate, existing) > 0) {
      patternsByKey.set(key, candidate);
    }
  }

  const patterns = [...patternsByKey.values()].sort((a, b) => compareStrings(a.key, b.key));
  const root: TrieNode = { children: new Map() };
  for (const pattern of patterns) {
    let node = root;
    for (const token of pattern.tokens) {
      let next = node.children.get(token);
      if (!next) {
        next = { children: new Map() };
        node.children.set(token, next);
      }
      node = next;
    }
    node.pattern = pattern;
  }

  const version = fingerprintPatterns(patterns);
  const entryCount = patterns.length;

  return Object.freeze({
    version,
    entryCount,
    rewrite(text: string): string {
      if (typeof text !== "string" || text.length === 0 || entryCount === 0) {
        return text;
      }
      let normalizedText: string;
      try {
        normalizedText = text.normalize("NFC");
      } catch {
        normalizedText = text;
      }
      const tokens = tokenizeText(normalizedText);
      if (tokens.length === 0) {
        return normalizedText;
      }

      let output = "";
      let lastEnd = 0;
      let tokenIndex = 0;
      while (tokenIndex < tokens.length) {
        let node = root;
        let scanIndex = tokenIndex;
        let matchedPattern: CompiledPattern | null = null;
        let matchedEndTokenIndex = tokenIndex;
        while (scanIndex < tokens.length) {
          if (scanIndex > tokenIndex) {
            const previousToken = tokens[scanIndex - 1];
            const nextToken = tokens[scanIndex];
            if (!previousToken || !nextToken) {
              break;
            }
            const gap = normalizedText.slice(previousToken.end, nextToken.start);
            if (!WHITESPACE_GAP_PATTERN.test(gap)) {
              break;
            }
          }
          const token = tokens[scanIndex];
          if (!token) {
            break;
          }
          const next = node.children.get(token.normalized);
          if (!next) {
            break;
          }
          node = next;
          scanIndex += 1;
          if (node.pattern) {
            matchedPattern = node.pattern;
            matchedEndTokenIndex = scanIndex;
          }
        }

        if (matchedPattern) {
          const firstToken = tokens[tokenIndex];
          const lastToken = tokens[matchedEndTokenIndex - 1];
          if (firstToken && lastToken) {
            output += normalizedText.slice(lastEnd, firstToken.start);
            output += matchedPattern.respelling;
            lastEnd = lastToken.end;
          }
          tokenIndex = matchedEndTokenIndex;
        } else {
          tokenIndex += 1;
        }
      }
      output += normalizedText.slice(lastEnd);
      return output;
    },
  });
}

export function rewritePronunciationText(
  text: string,
  lexicon: CompiledPronunciationLexicon,
): string {
  return lexicon.rewrite(text);
}

export function applyPronunciationLexicon(
  text: string,
  entries: readonly PronunciationLexiconSourceEntry[],
): string {
  return compilePronunciationLexicon(entries).rewrite(text);
}
