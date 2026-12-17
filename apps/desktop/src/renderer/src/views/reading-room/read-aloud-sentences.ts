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

const EPUB_OPS_NS = "http://www.idpf.org/2007/ops";

const SKIP_SEMANTIC_TOKENS = new Set([
  "noteref",
  "footnote",
  "footnotes",
  "endnote",
  "endnotes",
  "rearnote",
  "rearnotes",
  "pagebreak",
  "page-list",
  "doc-noteref",
  "doc-footnote",
  "doc-footnotes",
  "doc-endnote",
  "doc-endnotes",
  "doc-rearnote",
  "doc-pagebreak",
  "doc-pagelist",
]);

const SUP_MARKER_REGEX = /^[\[\(\s]*(?:\d{1,4}|[*†‡§¶a-z])[\]\)\s]*$/i;

function hasSkippedSemanticAttr(raw: string | null): boolean {
  if (!raw) {
    return false;
  }
  for (const token of raw.trim().toLowerCase().split(/\s+/)) {
    if (SKIP_SEMANTIC_TOKENS.has(token)) {
      return true;
    }
  }
  return false;
}

function shouldSkipElement(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (SKIP_TAGS.has(tag)) {
    return true;
  }
  if (
    hasSkippedSemanticAttr(el.getAttribute("epub:type")) ||
    hasSkippedSemanticAttr(el.getAttributeNS(EPUB_OPS_NS, "type")) ||
    hasSkippedSemanticAttr(el.getAttribute("role"))
  ) {
    return true;
  }
  if (tag === "SUP" && SUP_MARKER_REGEX.test((el.textContent ?? "").trim())) {
    return true;
  }
  return false;
}

function filterReadAloudNode(node: Node): number {
  if (node.nodeType === Node.ELEMENT_NODE) {
    return shouldSkipElement(node as Element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
  }
  return NodeFilter.FILTER_ACCEPT;
}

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

function hasBlockDescendant(el: Element): boolean {
  for (const child of Array.from(el.children)) {
    if (shouldSkipElement(child)) {
      continue;
    }
    const tag = child.tagName.toUpperCase();
    if (BLOCK_TAGS.has(tag) || hasBlockDescendant(child)) {
      return true;
    }
  }
  return false;
}

function collectWalkTargets(root: Element, doc: Document): Array<Element | Range> {
  const targets: Array<Element | Range> = [];

  const visit = (el: Element): void => {
    if (shouldSkipElement(el)) {
      return;
    }
    if (!hasBlockDescendant(el)) {
      targets.push(el);
      return;
    }

    let runStart: ChildNode | null = null;
    let runEnd: ChildNode | null = null;
    const flushRun = (): void => {
      if (!runStart || !runEnd) {
        return;
      }
      const range = doc.createRange();
      range.setStartBefore(runStart);
      range.setEndAfter(runEnd);
      if (range.toString().trim().length > 0) {
        targets.push(range);
      }
      runStart = null;
      runEnd = null;
    };

    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const childEl = child as Element;
        const tag = childEl.tagName.toUpperCase();
        if (shouldSkipElement(childEl)) {
          if (BLOCK_TAGS.has(tag) || hasBlockDescendant(childEl)) {
            flushRun();
          }
          continue;
        }
        if (BLOCK_TAGS.has(tag) || hasBlockDescendant(childEl)) {
          flushRun();
          visit(childEl);
          continue;
        }
      }
      if (!runStart) {
        runStart = child;
      }
      runEnd = child;
    }
    flushRun();
  };

  visit(root);
  return targets;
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

function advanceBracketDepth(
  text: string,
  parenDepth: number,
  bracketDepth: number,
): { parenDepth: number; bracketDepth: number } {
  let parens = parenDepth;
  let brackets = bracketDepth;
  for (const ch of text) {
    if (ch === "(") {
      parens += 1;
    } else if (ch === ")") {
      parens = Math.max(0, parens - 1);
    } else if (ch === "[") {
      brackets += 1;
    } else if (ch === "]") {
      brackets = Math.max(0, brackets - 1);
    }
  }
  return { parenDepth: parens, bracketDepth: brackets };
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

  let pendingStartFlat: number | null = null;
  let pendingEndFlat = 0;
  let parenDepth = 0;
  let bracketDepth = 0;

  const flushPending = (): void => {
    if (pendingStartFlat === null || pendingEndFlat <= pendingStartFlat) {
      pendingStartFlat = null;
      return;
    }
    const startPos = locateOffset(lengths, pendingStartFlat, false);
    const endPos = locateOffset(lengths, pendingEndFlat, true);
    const range = makeRange(startPos.nodeIndex, startPos.offset, endPos.nodeIndex, endPos.offset);
    results.push({
      text: fullText.slice(pendingStartFlat, pendingEndFlat).trim().replace(/\s+/g, " "),
      range,
    });
    pendingStartFlat = null;
  };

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
    if (pendingStartFlat === null) {
      pendingStartFlat = startFlat;
    }
    pendingEndFlat = endFlat;
    ({ parenDepth, bracketDepth } = advanceBracketDepth(trimmed, parenDepth, bracketDepth));
    if (parenDepth === 0 && bracketDepth === 0) {
      flushPending();
    }
  }
  flushPending();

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
  const targets = collectWalkTargets(root, doc);
  const sentences: ReadAloudSentence[] = [];

  for (const target of targets) {
    const walked = textWalker(
      target,
      (strs, makeRange) => segmentBlockText(strs, makeRange, segmenter),
      filterReadAloudNode,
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
