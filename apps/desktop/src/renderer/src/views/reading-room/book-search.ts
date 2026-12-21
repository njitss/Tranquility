import type { EpubCfi } from "@tranquility/shared";

export const SEARCH_MATCH_CAP = 200;
export const SEARCH_SNIPPET_CONTEXT_GRAPHEMES = 40;

export interface BookSearchContext {
  before: string;
  match: string;
  after: string;
  clippedBefore: boolean;
  clippedAfter: boolean;
}

export interface BookSearchMatch {
  id: string;
  sectionIndex: number;
  sectionHref: string | null;
  chapterId: string | null;
  chapterTitle: string | null;
  cfi: EpubCfi;
  text: string;
  context: BookSearchContext;
  offsets: { start: number; end: number };
}

export interface BookSearchSectionInfo {
  href: string | null;
  chapterId: string | null;
  chapterTitle: string | null;
}

export interface BookSearchFailure {
  sectionIndex: number;
  reason: string;
}

export type BookSearchStatus = "idle" | "searching" | "complete";

export interface BookSearchState {
  query: string;
  status: BookSearchStatus;
  matches: readonly BookSearchMatch[];
  totalSections: number;
  searchedSections: number;
  failedSections: readonly BookSearchFailure[];
  truncated: boolean;
}

export interface BookSearchReaderPort {
  getSectionCount(): number;
  getSectionInfo?: (sectionIndex: number) => BookSearchSectionInfo | null | undefined;
  loadSectionDocument(
    sectionIndex: number,
  ): Promise<{ doc: Document; language?: string | null } | null>;
  getCfiForRange(sectionIndex: number, range: Range): EpubCfi | null;
}

export interface BookSearchOptions {
  signal?: AbortSignal;
  onUpdate?: (state: BookSearchState) => void;
}

const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DIV",
  "DL",
  "DT",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

const SKIP_TAGS = new Set(["HEAD", "MATH", "NOSCRIPT", "SCRIPT", "STYLE", "SVG", "TEMPLATE"]);
const EPUBCFI_RE = /^epubcfi\(.+\)$/;

interface DisplayUnit {
  text: string;
  startNode: number;
  startOffset: number;
  endNode: number;
  endOffset: number;
  isSpace: boolean;
}

interface SegmentedGrapheme {
  segment: string;
  index: number;
}

function resolveLocale(doc: Document, language?: string | null): string {
  const candidate = language || doc.documentElement?.lang || "en";
  try {
    return Intl.getCanonicalLocales(candidate)[0] ?? "en";
  } catch {
    return "en";
  }
}

function createGraphemeSegmenter(locale: string): Intl.Segmenter | null {
  if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") {
    return null;
  }
  try {
    return new Intl.Segmenter(locale, { granularity: "grapheme" });
  } catch {
    try {
      return new Intl.Segmenter("en", { granularity: "grapheme" });
    } catch {
      return null;
    }
  }
}

function* segmentGraphemes(
  text: string,
  segmenter: Intl.Segmenter | null,
): Generator<SegmentedGrapheme> {
  if (!segmenter) {
    let index = 0;
    while (index < text.length) {
      const codePoint = text.codePointAt(index) ?? 0;
      const width = codePoint > 0xffff ? 2 : 1;
      yield { segment: text.slice(index, index + width), index };
      index += width;
    }
    return;
  }
  for (const part of segmenter.segment(text)) {
    yield { segment: part.segment, index: part.index };
  }
}

function foldGrapheme(grapheme: string, locale: string): string {
  const stripped = grapheme.normalize("NFD").replace(/\p{M}+/gu, "");
  try {
    return stripped.toLocaleLowerCase(locale);
  } catch {
    return stripped.toLowerCase();
  }
}

/** Normalizes a query into the same folded form used for section text matching. */
export function normalizeSearchQuery(rawQuery: string, locale = "en"): string {
  const segmenter = createGraphemeSegmenter(locale);
  let folded = "";
  let pendingSpace = false;
  let started = false;
  for (const { segment } of segmentGraphemes(rawQuery, segmenter)) {
    if (/^\s+$/u.test(segment)) {
      if (started) {
        pendingSpace = true;
      }
      continue;
    }
    if (/^\p{Format}+$/u.test(segment)) {
      continue;
    }
    if (pendingSpace) {
      folded += " ";
      pendingSpace = false;
    }
    folded += foldGrapheme(segment, locale);
    started = true;
  }
  return folded;
}

function isWhitespaceOnly(query: string): boolean {
  return query.trim().length === 0;
}

function collectBlockRuns(doc: Document): Text[][] {
  const runs: Text[][] = [];
  let current: Text[] = [];
  const flush = () => {
    if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  };

  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.nodeValue ?? "";
      if (value.length > 0) {
        current.push(node as Text);
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag)) {
      if (BLOCK_TAGS.has(tag)) {
        flush();
      }
      return;
    }
    if (tag === "BR") {
      flush();
      return;
    }
    if (BLOCK_TAGS.has(tag)) {
      flush();
      for (const child of Array.from(element.childNodes)) {
        visit(child);
      }
      flush();
      return;
    }
    for (const child of Array.from(element.childNodes)) {
      visit(child);
    }
  };

  const root = doc.body ?? doc.documentElement;
  if (!root) {
    return runs;
  }
  for (const child of Array.from(root.childNodes)) {
    visit(child);
  }
  flush();
  return runs;
}

function buildRunUnits(
  run: readonly Text[],
  locale: string,
  segmenter: Intl.Segmenter | null,
): DisplayUnit[] {
  const units: DisplayUnit[] = [];
  for (let nodeIndex = 0; nodeIndex < run.length; nodeIndex += 1) {
    const node = run[nodeIndex];
    const value = node?.nodeValue ?? "";
    if (!value) {
      continue;
    }
    for (const { segment, index } of segmentGraphemes(value, segmenter)) {
      const endOffset = index + segment.length;
      if (/^\s+$/u.test(segment)) {
        if (units.length === 0) {
          continue;
        }
        const last = units[units.length - 1];
        if (last?.isSpace) {
          last.endNode = nodeIndex;
          last.endOffset = endOffset;
        } else {
          units.push({
            text: " ",
            startNode: nodeIndex,
            startOffset: index,
            endNode: nodeIndex,
            endOffset,
            isSpace: true,
          });
        }
        continue;
      }
      if (/^\p{Format}+$/u.test(segment)) {
        continue;
      }
      units.push({
        text: segment,
        startNode: nodeIndex,
        startOffset: index,
        endNode: nodeIndex,
        endOffset,
        isSpace: false,
      });
    }
  }
  while (units.length > 0 && units[units.length - 1]?.isSpace) {
    units.pop();
  }
  return units;
}

function buildFoldedStream(
  units: readonly DisplayUnit[],
  locale: string,
): {
  folded: string;
  charUnit: number[];
} {
  let folded = "";
  const charUnit: number[] = [];
  for (let unitIndex = 0; unitIndex < units.length; unitIndex += 1) {
    const unit = units[unitIndex];
    if (!unit) {
      continue;
    }
    const foldedUnit = unit.isSpace ? " " : foldGrapheme(unit.text, locale);
    if (!foldedUnit) {
      continue;
    }
    folded += foldedUnit;
    for (let i = 0; i < foldedUnit.length; i += 1) {
      charUnit.push(unitIndex);
    }
  }
  return { folded, charUnit };
}

function buildSnippetContext(
  units: readonly DisplayUnit[],
  startUnit: number,
  endUnit: number,
): BookSearchContext {
  const beforeStart = Math.max(0, startUnit - SEARCH_SNIPPET_CONTEXT_GRAPHEMES);
  const afterEnd = Math.min(units.length, endUnit + 1 + SEARCH_SNIPPET_CONTEXT_GRAPHEMES);
  const beforeRaw = units
    .slice(beforeStart, startUnit)
    .map((unit) => unit.text)
    .join("");
  const match = units
    .slice(startUnit, endUnit + 1)
    .map((unit) => unit.text)
    .join("");
  const afterRaw = units
    .slice(endUnit + 1, afterEnd)
    .map((unit) => unit.text)
    .join("");
  return {
    before: beforeStart > 0 ? beforeRaw.trimStart() : beforeRaw,
    match,
    after: afterEnd < units.length ? afterRaw.trimEnd() : afterRaw,
    clippedBefore: beforeStart > 0,
    clippedAfter: afterEnd < units.length,
  };
}

function scanSection(
  reader: BookSearchReaderPort,
  doc: Document,
  sectionIndex: number,
  rawQuery: string,
  sectionInfo: BookSearchSectionInfo,
  remaining: number,
  language?: string | null,
): { matches: BookSearchMatch[]; hitLimit: boolean } {
  const locale = resolveLocale(doc, language);
  const foldedQuery = normalizeSearchQuery(rawQuery, locale);
  const matches: BookSearchMatch[] = [];
  if (!foldedQuery || remaining <= 0) {
    return { matches, hitLimit: remaining <= 0 };
  }
  const segmenter = createGraphemeSegmenter(locale);
  const runs = collectBlockRuns(doc);
  let streamOffset = 0;

  for (const run of runs) {
    const units = buildRunUnits(run, locale, segmenter);
    if (units.length === 0) {
      continue;
    }
    const { folded, charUnit } = buildFoldedStream(units, locale);
    if (!folded) {
      continue;
    }
    let searchFrom = 0;
    while (searchFrom <= folded.length - foldedQuery.length) {
      const matchStart = folded.indexOf(foldedQuery, searchFrom);
      if (matchStart === -1) {
        break;
      }
      const matchEnd = matchStart + foldedQuery.length;
      const startUnit = charUnit[matchStart];
      const endUnit = charUnit[matchEnd - 1];
      if (startUnit === undefined || endUnit === undefined) {
        searchFrom = matchEnd;
        continue;
      }
      const startDisplay = units[startUnit];
      const endDisplay = units[endUnit];
      const startText = run[startDisplay?.startNode ?? -1];
      const endText = run[endDisplay?.endNode ?? -1];
      if (!startDisplay || !endDisplay || !startText || !endText) {
        searchFrom = matchEnd;
        continue;
      }
      const range = doc.createRange();
      range.setStart(startText, startDisplay.startOffset);
      range.setEnd(endText, endDisplay.endOffset);
      let cfi: EpubCfi | null = null;
      try {
        cfi = reader.getCfiForRange(sectionIndex, range);
      } catch (error) {
        throw error instanceof Error ? error : new Error(String(error));
      }
      if (typeof cfi !== "string" || !EPUBCFI_RE.test(cfi)) {
        throw new Error("Unable to resolve search match location.");
      }
      const offsetStart = streamOffset + matchStart;
      const offsetEnd = streamOffset + matchEnd;
      matches.push({
        id: `${sectionIndex}:${offsetStart}:${offsetEnd}`,
        sectionIndex,
        sectionHref: sectionInfo.href,
        chapterId: sectionInfo.chapterId,
        chapterTitle: sectionInfo.chapterTitle,
        cfi,
        text: range.toString(),
        context: buildSnippetContext(units, startUnit, endUnit),
        offsets: { start: offsetStart, end: offsetEnd },
      });
      if (matches.length >= remaining) {
        return { matches, hitLimit: true };
      }
      searchFrom = matchEnd;
    }
    streamOffset += folded.length + 1;
  }

  return { matches, hitLimit: false };
}

function resolveSectionInfo(
  reader: BookSearchReaderPort,
  sectionIndex: number,
): BookSearchSectionInfo {
  try {
    const info = reader.getSectionInfo?.(sectionIndex);
    return {
      href: info?.href ?? null,
      chapterId: info?.chapterId ?? null,
      chapterTitle: info?.chapterTitle ?? null,
    };
  } catch {
    return { href: null, chapterId: null, chapterTitle: null };
  }
}

/**
 * Incrementally scans every readable spine section through the injected detached loader.
 * Cancellation is cooperative between sections; stale sessions return null and never publish updates.
 */
export async function runBookSearch(
  reader: BookSearchReaderPort,
  rawQuery: string,
  options: BookSearchOptions = {},
): Promise<BookSearchState | null> {
  const { signal, onUpdate } = options;
  const isCancelled = () => signal?.aborted === true;
  if (isWhitespaceOnly(rawQuery)) {
    return {
      query: rawQuery.trim(),
      status: "idle",
      matches: [],
      totalSections: 0,
      searchedSections: 0,
      failedSections: [],
      truncated: false,
    };
  }

  const totalSections = Math.max(0, Math.floor(reader.getSectionCount()));
  const query = rawQuery.trim();
  const matches: BookSearchMatch[] = [];
  const failedSections: BookSearchFailure[] = [];
  let searchedSections = 0;
  let truncated = false;

  const publish = (status: BookSearchStatus): BookSearchState => {
    const snapshot: BookSearchState = {
      query,
      status,
      matches: [...matches],
      totalSections,
      searchedSections,
      failedSections: [...failedSections],
      truncated,
    };
    onUpdate?.(snapshot);
    return snapshot;
  };

  publish("searching");

  for (let sectionIndex = 0; sectionIndex < totalSections; sectionIndex += 1) {
    if (isCancelled()) {
      return null;
    }
    const remaining = SEARCH_MATCH_CAP - matches.length;
    let sectionResult: { matches: BookSearchMatch[]; hitLimit: boolean };
    try {
      const loaded = await reader.loadSectionDocument(sectionIndex);
      if (isCancelled()) {
        return null;
      }
      if (!loaded?.doc) {
        throw new Error("Section unavailable.");
      }
      sectionResult = scanSection(
        reader,
        loaded.doc,
        sectionIndex,
        rawQuery,
        resolveSectionInfo(reader, sectionIndex),
        remaining,
        loaded.language,
      );
    } catch (error) {
      if (isCancelled()) {
        return null;
      }
      failedSections.push({
        sectionIndex,
        reason: error instanceof Error ? error.message : String(error),
      });
      searchedSections += 1;
      if (isCancelled()) {
        return null;
      }
      publish("searching");
      continue;
    }
    if (isCancelled()) {
      return null;
    }
    searchedSections += 1;
    matches.push(...sectionResult.matches);
    if (sectionResult.hitLimit || matches.length >= SEARCH_MATCH_CAP) {
      truncated = true;
      if (isCancelled()) {
        return null;
      }
      publish("searching");
      break;
    }
    if (isCancelled()) {
      return null;
    }
    publish("searching");
  }

  if (isCancelled()) {
    return null;
  }
  return publish("complete");
}

export function isSearchCatastrophic(state: BookSearchState): boolean {
  return (
    state.status === "complete" &&
    state.totalSections > 0 &&
    state.failedSections.length === state.totalSections
  );
}
