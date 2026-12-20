import type { EpubCfi } from "@tranquility/shared";
import { textWalker } from "../../vendor/foliate-js/text-walker.js";

export interface ReadAloudSentence {
  sectionIndex: number;
  indexInSection: number;
  paragraphIndex: number;
  isParagraphStart: boolean;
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
  "NAV",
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
const NUMERIC_MARKER_REGEX = /^[\[\(\s]*\d{1,4}[\]\)\s]*$/;
const MARKER_TAGS = new Set([
  "SUP",
  "SPAN",
  "A",
  "B",
  "SMALL",
  "I",
  "EM",
  "STRONG",
  "U",
  "S",
  "SUB",
  "MARK",
]);
const NAV_CONTAINER_TAGS = new Set(["NAV", "DIV", "P", "SPAN", "UL", "OL", "LI"]);
const CHAPTER_NAV_TEXT_RE =
  /^\(\s*(?:(?:ch(?:apter)?\.?)\s*\d+(?:\s+\d+)*(?:\s*(?:\.{2,}|…)\s*\d+)?|home)\s*\)$/i;
const NAV_LINK_LABEL_RE =
  /^(?:ch(?:apter)?\.?\s*\d+|\d{1,3}|home|ch(?:apter)?\.?|\.{2,3}|…|prev(?:ious)?|next|back|contents|toc)$/i;

function normalizeWhitespace(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function isInsideHeading(el: Element): boolean {
  let current: Element | null = el;
  while (current) {
    if (/^H[1-6]$/i.test(current.tagName)) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function hasVerseMarkerAttr(el: Element): boolean {
  for (const attrName of ["class", "id", "role"]) {
    const raw = el.getAttribute(attrName);
    if (!raw) {
      continue;
    }
    for (const token of raw.toLowerCase().split(/[\s_-]+/)) {
      if (
        token === "verse" ||
        token === "verses" ||
        token === "versenum" ||
        token === "vnum" ||
        token === "vn" ||
        token === "v" ||
        /^verse(?:num(?:ber)?|no|id|marker|\d+)?$/.test(token) ||
        /^v\d+$/.test(token)
      ) {
        return true;
      }
    }
  }
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase();
    if (name.startsWith("data-") && /verse|vnum/.test(name)) {
      return true;
    }
  }
  return false;
}

function hasVerticalSuperscriptStyle(el: Element): boolean {
  const inlineStyle = el.getAttribute("style") ?? "";
  if (/vertical-align\s*:\s*(?:super|text-top)/i.test(inlineStyle)) {
    return true;
  }
  const view = el.ownerDocument.defaultView;
  if (!view || typeof view.getComputedStyle !== "function") {
    return false;
  }
  const computed = view.getComputedStyle(el);
  return computed.verticalAlign === "super" || computed.verticalAlign === "text-top";
}

function hasSmallerFontSizeStyle(el: Element): boolean {
  const inlineStyle = el.getAttribute("style") ?? "";
  const fontSizeMatch = /font-size\s*:\s*([^;]+)/i.exec(inlineStyle);
  const inlineFontSize = fontSizeMatch?.[1]?.trim().toLowerCase();
  if (inlineFontSize) {
    if (/^(?:xx-small|x-small|small|smaller)$/.test(inlineFontSize)) {
      return true;
    }
    const relative = /^(\d*\.?\d+)(em|rem|%)$/.exec(inlineFontSize);
    if (relative) {
      const value = Number.parseFloat(relative[1] ?? "");
      const unit = relative[2];
      if (Number.isFinite(value) && value < (unit === "%" ? 100 : 1)) {
        return true;
      }
    }
  }
  const view = el.ownerDocument.defaultView;
  if (!view || typeof view.getComputedStyle !== "function") {
    return false;
  }
  const computed = view.getComputedStyle(el);
  const fontSize = Number.parseFloat(computed.fontSize);
  const parent = el.parentElement;
  const parentFontSize = parent
    ? Number.parseFloat(view.getComputedStyle(parent).fontSize)
    : Number.NaN;
  return (
    Number.isFinite(fontSize) &&
    Number.isFinite(parentFontSize) &&
    parentFontSize > 0 &&
    fontSize <= parentFontSize * 0.85
  );
}

function textOutsideAnchors(node: Node): string {
  let text = "";
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += child.nodeValue ?? "";
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const element = child as Element;
      if (element.tagName.toUpperCase() !== "A") {
        text += textOutsideAnchors(element);
      }
    }
  }
  return text;
}

function isNavigationLinkContainer(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (tag === "A" || !NAV_CONTAINER_TAGS.has(tag)) {
    return false;
  }
  const rawText = el.textContent ?? "";
  if (!rawText.trim() || rawText.length > 120) {
    return false;
  }
  const anchors = Array.from(el.getElementsByTagName("a"));
  if (anchors.length === 0) {
    return false;
  }
  const residual = textOutsideAnchors(el).replace(/[()[\]\s·•.,;:|/\-–—…]+/g, "");
  if (residual.length > 0) {
    return false;
  }
  const labels = anchors.map((anchor) => normalizeWhitespace(anchor.textContent ?? ""));
  const allNavLabels = labels.every((label) => NAV_LINK_LABEL_RE.test(label));
  return allNavLabels && (anchors.length > 1 || /^home$/i.test(labels[0] ?? ""));
}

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
  const headingContext = isInsideHeading(el);
  const rawText = el.textContent ?? "";
  if (!headingContext) {
    if (rawText.length <= 200 && CHAPTER_NAV_TEXT_RE.test(normalizeWhitespace(rawText))) {
      return true;
    }
    if (isNavigationLinkContainer(el)) {
      return true;
    }
  }
  if (headingContext || !MARKER_TAGS.has(tag) || rawText.length > 24) {
    return false;
  }
  const normalizedText = normalizeWhitespace(rawText);
  if (!SUP_MARKER_REGEX.test(normalizedText)) {
    return false;
  }
  if (tag === "SUP") {
    return true;
  }
  if (hasVerseMarkerAttr(el) || hasVerticalSuperscriptStyle(el)) {
    return true;
  }
  return NUMERIC_MARKER_REGEX.test(normalizedText) && hasSmallerFontSizeStyle(el);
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
  let paragraphIndex = 0;

  for (const target of targets) {
    const walked = textWalker(
      target,
      (strs, makeRange) => segmentBlockText(strs, makeRange, segmenter),
      filterReadAloudNode,
    );
    let sentencesInParagraph = 0;

    for (const item of walked) {
      const cfi = getCfi(sectionIndex, item.range);
      if (!cfi) {
        continue;
      }
      sentences.push({
        sectionIndex,
        indexInSection: sentences.length,
        paragraphIndex,
        isParagraphStart: sentencesInParagraph === 0,
        text: item.text,
        range: item.range,
        cfi,
      });
      sentencesInParagraph += 1;
    }

    if (sentencesInParagraph > 0) {
      paragraphIndex += 1;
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
 * Finds a sentence index by matching its raw CFI or falling back to a normalized raw quote match.
 * Returns null when the raw saved location cannot be resolved in the current sentence list.
 */
export function findSentenceIndexForCfiOrQuoteMatch(
  sentences: readonly ReadAloudSentence[],
  cfi?: string | null,
  quote?: string | null,
): number | null {
  if (sentences.length === 0) {
    return null;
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
      const byQuote = sentences.findIndex((s) => {
        const raw = s.text.trim().replace(/\s+/g, " ");
        return raw === normalized;
      });
      if (byQuote !== -1) {
        return byQuote;
      }
    }
  }
  return null;
}

/**
 * Finds a sentence index by matching its CFI or falling back to a normalized quote match.
 * Passage selections may be partial quotes, so this retains containment matching.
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
      const byQuote = sentences.findIndex((s) => {
        const raw = s.text.trim().replace(/\s+/g, " ");
        return raw.includes(normalized) || normalized.includes(raw);
      });
      if (byQuote !== -1) {
        return byQuote;
      }
    }
  }
  return 0;
}
