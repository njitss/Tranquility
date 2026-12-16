import type { EpubCfi } from "@tranquility/shared";
import { textWalker } from "../../vendor/foliate-js/text-walker.js";

export interface ReadAloudSentence {
  sectionIndex: number;
  indexInSection: number;
  text: string;
  range: Range;
  cfi: EpubCfi;
}

export interface ExtractSectionSentencesOptions {
  doc: Document;
  sectionIndex: number;
  language?: string | null;
  getCfi: (sectionIndex: number, range: Range) => EpubCfi | null;
}

const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DIV",
  "DT",
  "FIGCAPTION",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "P",
  "PRE",
  "SECTION",
  "TD",
  "TH",
]);

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "MATH"]);

/**
 * Normalizes a BCP-47 / OPF `<dc:language>` value into an ISO 639-1 two-letter lowercase code.
 */
export function normalizeLanguageCode(
  raw: string | readonly string[] | null | undefined,
): string | undefined {
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (typeof first !== "string") {
    return undefined;
  }
  const trimmed = first.trim().toLowerCase();
  if (!trimmed) {
    return undefined;
  }
  const primary = trimmed.split(/[-_]/)[0] ?? "";
  return /^[a-z]{2}$/.test(primary) ? primary : undefined;
}

function resolveSegmenterLocale(doc: Document, language?: string | null): string {
  const candidate = language || doc.documentElement?.lang || "en";
  try {
    return Intl.getCanonicalLocales(candidate)[0] ?? "en";
  } catch {
    return "en";
  }
}

function collectLeafBlocks(root: Element): Element[] {
  const blocks: Element[] = [];
  const visit = (el: Element): boolean => {
    if (SKIP_TAGS.has(el.tagName.toUpperCase())) {
      return false;
    }
    let hasChildBlock = false;
    for (const child of Array.from(el.children)) {
      if (visit(child)) {
        hasChildBlock = true;
      }
    }
    const isBlock = BLOCK_TAGS.has(el.tagName.toUpperCase());
    if (isBlock && !hasChildBlock) {
      blocks.push(el);
    }
    return isBlock || hasChildBlock;
  };

  visit(root);
  return blocks.length > 0 ? blocks : [root];
}

function locateOffset(
  lengths: readonly number[],
  flatOffset: number,
  preferEnd: boolean,
): { nodeIndex: number; offset: number } {
  let cursor = 0;
  for (let i = 0; i < lengths.length; i += 1) {
    const len = lengths[i] ?? 0;
    const next = cursor + len;
    if (preferEnd ? flatOffset <= next : flatOffset < next) {
      return { nodeIndex: i, offset: Math.max(0, flatOffset - cursor) };
    }
    cursor = next;
  }
  const lastIdx = Math.max(0, lengths.length - 1);
  return { nodeIndex: lastIdx, offset: lengths[lastIdx] ?? 0 };
}

function segmentBlockText(
  strs: string[],
  makeRange: (
    startIndex: number,
    startOffset: number,
    endIndex: number,
    endOffset: number,
  ) => Range,
  segmenter: Intl.Segmenter,
): Array<{ text: string; range: Range }> {
  if (strs.length === 0) {
    return [];
  }
  const fullText = strs.join("");
  if (!fullText.trim()) {
    return [];
  }
  const lengths = strs.map((s) => s.length);
  const results: Array<{ text: string; range: Range }> = [];

  for (const part of segmenter.segment(fullText)) {
    const raw = part.segment;
    const leadingWs = raw.length - raw.trimStart().length;
    const trailingWs = raw.length - raw.trimEnd().length;
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const startFlat = part.index + leadingWs;
    const endFlat = part.index + raw.length - trailingWs;
    if (endFlat <= startFlat) {
      continue;
    }
    const startPos = locateOffset(lengths, startFlat, false);
    const endPos = locateOffset(lengths, endFlat, true);
    const range = makeRange(startPos.nodeIndex, startPos.offset, endPos.nodeIndex, endPos.offset);
    results.push({
      text: trimmed.replace(/\s+/g, " "),
      range,
    });
  }

  return results;
}

/**
 * Extracts ordered spoken sentences for an EPUB spine section using `Intl.Segmenter` and `textWalker`.
 */
export function extractSectionSentences({
  doc,
  sectionIndex,
  language,
  getCfi,
}: ExtractSectionSentencesOptions): ReadAloudSentence[] {
  const root = doc.body ?? doc.documentElement;
  if (!root) {
    return [];
  }

  const locale = resolveSegmenterLocale(doc, language);
  const segmenter = new Intl.Segmenter(locale, { granularity: "sentence" });
  const blocks = collectLeafBlocks(root);
  const sentences: ReadAloudSentence[] = [];

  for (const block of blocks) {
    const walked = textWalker(block, (strs, makeRange) =>
      segmentBlockText(strs, makeRange, segmenter),
    );

    for (const item of walked) {
      const cfi = getCfi(sectionIndex, item.range);
      if (!cfi) {
        continue;
      }
      sentences.push({
        sectionIndex,
        indexInSection: sentences.length,
        text: item.text,
        range: item.range,
        cfi,
      });
    }
  }

  return sentences;
}

/**
 * Finds the first sentence intersecting or following `anchorRange` (for Passage or spread start).
 */
export function findSentenceIndexForRange(
  sentences: readonly ReadAloudSentence[],
  anchorRange: Range | null | undefined,
): number {
  if (!anchorRange || sentences.length === 0) {
    return 0;
  }
  for (let i = 0; i < sentences.length; i += 1) {
    const candidate = sentences[i];
    if (!candidate) {
      continue;
    }
    try {
      // Range.START_TO_END compares candidate.end against anchorRange.start (> 0 means candidate ends after anchor starts).
      if (candidate.range.compareBoundaryPoints(Range.START_TO_END, anchorRange) > 0) {
        return i;
      }
    } catch {
      // Different documents or detached range; skip.
    }
  }
  return 0;
}

/**
 * Finds a sentence index by matching its CFI or falling back to normalized quote match.
 */
export function findSentenceIndexForCfiOrQuote(
  sentences: readonly ReadAloudSentence[],
  cfi?: string | null,
  quote?: string | null,
): number {
  if (sentences.length === 0) {
    return 0;
  }
  if (cfi) {
    const exact = sentences.findIndex((s) => s.cfi === cfi);
    if (exact !== -1) {
      return exact;
    }
  }
  if (quote) {
    const normalized = quote.trim().replace(/\s+/g, " ");
    if (normalized) {
      const byQuote = sentences.findIndex(
        (s) => s.text.includes(normalized) || normalized.includes(s.text),
      );
      if (byQuote !== -1) {
        return byQuote;
      }
    }
  }
  return 0;
}
