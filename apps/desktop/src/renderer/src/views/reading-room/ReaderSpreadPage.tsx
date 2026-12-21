import {
  type Chapter,
  type ChapterPage,
  type Highlight,
  type HighlightPaletteEntry,
  resolveHighlightPaletteEntry,
} from "@tranquility/shared";
import type { CSSProperties, ReactNode } from "react";

export interface HighlightMatch {
  start: number;
  end: number;
  highlight: Highlight;
}

export function findParagraphHighlights(
  paragraph: string,
  pageHighlights: readonly Highlight[],
): HighlightMatch[] {
  const candidates: HighlightMatch[] = [];
  for (const highlight of pageHighlights) {
    const quote = highlight.anchor.quote;
    if (!quote) {
      continue;
    }
    const offset = highlight.anchor.textOffset;
    let start = -1;
    if (offset !== undefined && paragraph.slice(offset, offset + quote.length) === quote) {
      start = offset;
    } else {
      start = paragraph.indexOf(quote);
    }
    if (start !== -1) {
      candidates.push({ start, end: start + quote.length, highlight });
    }
  }
  candidates.sort((a, b) => a.start - b.start || a.end - b.end);

  const nonOverlapping: HighlightMatch[] = [];
  let cursor = 0;
  for (const match of candidates) {
    if (match.start < cursor) {
      continue;
    }
    nonOverlapping.push(match);
    cursor = match.end;
  }
  return nonOverlapping;
}

export interface ReaderHighlightMarkProps {
  paragraph: string;
  match: HighlightMatch;
  chapter: Chapter;
  page: ChapterPage;
  paletteEntries: readonly HighlightPaletteEntry[];
  onOpenExistingHighlight: (
    highlight: Highlight,
    chapter: Chapter,
    page: ChapterPage,
    range?: Range,
  ) => void;
}

export function ReaderHighlightMark({
  paragraph,
  match,
  chapter,
  page,
  paletteEntries,
  onOpenExistingHighlight,
}: ReaderHighlightMarkProps) {
  const meta = resolveHighlightPaletteEntry(paletteEntries, match.highlight.color);
  return (
    <mark
      data-highlight-id={match.highlight.id}
      data-highlight-color={match.highlight.color}
      title={meta.isFallback ? meta.label : undefined}
      onClick={(event) => {
        event.stopPropagation();
        const range = document.createRange();
        range.selectNodeContents(event.currentTarget);
        onOpenExistingHighlight(match.highlight, chapter, page, range);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          const range = document.createRange();
          range.selectNodeContents(event.currentTarget);
          onOpenExistingHighlight(match.highlight, chapter, page, range);
        }
      }}
      style={{
        backgroundColor: meta.highlightBg,
        borderColor: meta.highlightBorder,
      }}
      className="rounded-sm border-b-2 border-solid px-0.5 text-inherit cursor-pointer transition-colors duration-state-change"
    >
      {paragraph.slice(match.start, match.end)}
    </mark>
  );
}

export interface ReaderParagraphProps {
  pageNumber: number;
  paragraphIndex: number;
  paragraph: string;
  matches: readonly HighlightMatch[];
  chapter: Chapter | undefined;
  page: ChapterPage;
  paletteEntries: readonly HighlightPaletteEntry[];
  onOpenExistingHighlight: (
    highlight: Highlight,
    chapter: Chapter,
    page: ChapterPage,
    range?: Range,
  ) => void;
}

export function ReaderParagraph({
  pageNumber,
  paragraphIndex,
  paragraph,
  matches,
  chapter,
  page,
  paletteEntries,
  onOpenExistingHighlight,
}: ReaderParagraphProps) {
  const fullMatch =
    matches.length === 1 && matches[0]?.start === 0 && matches[0]?.end === paragraph.length
      ? matches[0]
      : null;
  if (fullMatch && chapter) {
    const meta = resolveHighlightPaletteEntry(paletteEntries, fullMatch.highlight.color);
    return (
      <p
        data-paragraph-index={paragraphIndex}
        data-highlight-id={fullMatch.highlight.id}
        data-highlight-color={fullMatch.highlight.color}
        title={meta.isFallback ? meta.label : undefined}
        onClick={(event) => {
          const range = document.createRange();
          range.selectNodeContents(event.currentTarget);
          onOpenExistingHighlight(fullMatch.highlight, chapter, page, range);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            const range = document.createRange();
            range.selectNodeContents(event.currentTarget);
            onOpenExistingHighlight(fullMatch.highlight, chapter, page, range);
          }
        }}
        style={{
          backgroundColor: meta.highlightBg,
          borderColor: meta.highlightBorder,
        }}
        className="m-0 rounded-sm border-b-2 border-solid px-1 -mx-1 cursor-pointer transition-colors duration-state-change"
      >
        {paragraph}
      </p>
    );
  }

  if (matches.length === 0 || !chapter) {
    return (
      <p data-paragraph-index={paragraphIndex} className="m-0">
        {paragraph}
      </p>
    );
  }

  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.start > cursor) {
      parts.push(paragraph.slice(cursor, match.start));
    }
    parts.push(
      <ReaderHighlightMark
        key={match.highlight.id}
        paragraph={paragraph}
        match={match}
        chapter={chapter}
        page={page}
        paletteEntries={paletteEntries}
        onOpenExistingHighlight={onOpenExistingHighlight}
      />,
    );
    cursor = match.end;
  }
  if (cursor < paragraph.length) {
    parts.push(paragraph.slice(cursor));
  }
  return (
    <p data-paragraph-index={paragraphIndex} className="m-0">
      {parts}
    </p>
  );
}

export interface ReaderSpreadPageProps {
  page: ChapterPage;
  slot: number;
  pageHighlights: readonly Highlight[];
  chapter: Chapter | undefined;
  paletteEntries: readonly HighlightPaletteEntry[];
  proseStyle: CSSProperties;
  onOpenExistingHighlight: (
    highlight: Highlight,
    chapter: Chapter,
    page: ChapterPage,
    range?: Range,
  ) => void;
}

export function ReaderSpreadPage({
  page,
  slot,
  pageHighlights,
  chapter,
  paletteEntries,
  proseStyle,
  onOpenExistingHighlight,
}: ReaderSpreadPageProps) {
  return (
    <article
      data-page-number={page.pageNumber}
      className="flex flex-col justify-between gap-gutter-lg w-full max-w-(--tq-layout-reader-measure) mx-auto"
    >
      <div lang="en" style={proseStyle} className="flex flex-col">
        {page.paragraphs.map((paragraph, pIndex) => {
          const matches = findParagraphHighlights(paragraph, pageHighlights);
          return (
            <ReaderParagraph
              key={`${page.pageNumber}-${pIndex}`}
              pageNumber={page.pageNumber}
              paragraphIndex={pIndex}
              paragraph={paragraph}
              matches={matches}
              chapter={chapter}
              page={page}
              paletteEntries={paletteEntries}
              onOpenExistingHighlight={onOpenExistingHighlight}
            />
          );
        })}
      </div>
    </article>
  );
}
