import {
  type ResolvedReaderRoleColors,
  resolveReaderTheme,
  resolveTokenLength,
  tokens,
} from "@tranquility/design-system";
import {
  type Chapter,
  type HighlightPaletteEntry,
  type ReaderFontFamily,
  type ReaderFormatting,
  createDefaultHighlightPaletteEntries,
  getImageDimmingBrightnessFactor,
  resolveHighlightPaletteEntry,
} from "@tranquility/shared";

export interface FoliateTocItem {
  label?: string;
  href?: string;
  subitems?: FoliateTocItem[];
}

/**
 * Resolves a foliate TOC href to the matching chapter id. Exact hrefs (including their fragment)
 * win so multiple TOC entries sharing one XHTML file stay distinct; a fragment-less href may
 * still match the section-level entry for that file.
 */
export function resolveChapterIdFromHref(
  href: string | undefined,
  hrefByChapterId: ReadonlyMap<string, string>,
): string | null {
  if (!href) {
    return null;
  }
  for (const [chapterId, candidateHref] of hrefByChapterId.entries()) {
    if (candidateHref === href) {
      return chapterId;
    }
  }
  return null;
}

export interface FoliatePaginatorAttributes {
  gap: string;
  margin: string;
  maxInlineSize: string;
  maxColumnCount: string;
}

export interface ViewportPageMetricsInput {
  screenPage?: number;
  screenTotal?: number;
  rendererPage?: number;
  rendererPages?: number;
  sectionIndex?: number;
  sectionSizes?: readonly number[];
  sectionSize?: number;
  totalBookBytes?: number;
  fraction?: number;
  startFraction?: number;
  locationCurrent?: number;
  locationTotal?: number;
}

export interface ViewportPageMetrics {
  chapterCurrentPage: number;
  chapterTotalPages: number;
  pagesLeftInChapter: number;
  currentPage: number;
  totalPages: number;
}

export const FONT_FAMILY_MAP: Record<ReaderFontFamily, string> = {
  gelasio: tokens.fontFamily.serif,
  commissioner: tokens.fontFamily.sans,
  "open-dyslexic": tokens.fontFamily.dyslexic,
  "red-hat-mono": tokens.fontFamily.mono,
};

const DEFAULT_HIGHLIGHT_PALETTE_ENTRIES = createDefaultHighlightPaletteEntries();

export function getHighlightColorCss(
  color: string,
  palette: readonly HighlightPaletteEntry[] = DEFAULT_HIGHLIGHT_PALETTE_ENTRIES,
): string {
  return resolveHighlightPaletteEntry(palette, color).foliateColor;
}

/**
 * Resolves ReaderFormatting.alignment as the authoritative reading text alignment.
 * Legacy justifyText remains persisted for backward compatibility but no longer overrides alignment.
 */
export function resolveReaderTextAlign(
  formatting: Pick<ReaderFormatting, "alignment">,
  { logical = false }: { logical?: boolean } = {},
): "left" | "center" | "right" | "start" {
  if (formatting.alignment === "left" && logical) {
    return "start";
  }
  return formatting.alignment;
}

export function getFallbackReaderColors(resolvedTheme: "light" | "dark"): ResolvedReaderRoleColors {
  return resolveReaderTheme({
    formatting: {
      surfaceTheme: resolvedTheme === "dark" ? "obsidian" : "paper",
      matchSystemTheme: false,
    },
    systemPrefersDark: false,
  }).colors;
}

/**
 * Maps Tranquility ReaderFormatting settings and resolved reader colors into stylesheet rules
 * for foliate-js renderer.setStyles().
 */
export function buildFoliateStyles(
  formatting: ReaderFormatting,
  resolvedTheme: "light" | "dark",
  readerColors?: ResolvedReaderRoleColors,
): string {
  const isDark = resolvedTheme === "dark";
  const colors = readerColors ?? getFallbackReaderColors(resolvedTheme);
  const fontWeight = formatting.fontWeight === "medium" ? "500" : "400";
  const textAlign = resolveReaderTextAlign(formatting, { logical: true });
  const hyphens = formatting.autoHyphenation ? "auto" : "none";
  const fontFamilyRule = formatting.publisherFont
    ? ""
    : `font-family: ${FONT_FAMILY_MAP[formatting.fontFamily]} !important;`;
  const imageDimRule =
    isDark && formatting.dimImagesInDarkMode > 0
      ? `img, svg image {
      filter: brightness(${getImageDimmingBrightnessFactor(formatting.dimImagesInDarkMode)}) !important;
    }`
      : "";

  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    html {
      color-scheme: ${isDark ? "dark" : "light"};
      --tq-reader-page-background: ${colors.pageBackground};
      --tq-reader-page-text: ${colors.pageText};
      --tq-reader-muted-text: ${colors.mutedText};
      --tq-reader-selection: ${colors.selection};
    }
    html, body {
      color: ${colors.pageText} !important;
      background: ${colors.pageBackground} !important;
      font-size: ${formatting.fontSizePx}px !important;
      line-height: ${formatting.lineHeight} !important;
      font-weight: ${fontWeight} !important;
      ${fontFamilyRule}
    }
    ::selection {
      background-color: ${colors.selection} !important;
      color: ${colors.pageText} !important;
    }
    p, li, blockquote, dd {
      line-height: ${formatting.lineHeight} !important;
      text-align: ${textAlign} !important;
      -webkit-hyphens: ${hyphens} !important;
      hyphens: ${hyphens} !important;
      ${fontFamilyRule}
    }
    p {
      margin-bottom: ${formatting.paragraphSpacingPx}px !important;
    }
    ${imageDimRule}
  `;
}

/**
 * Computes foliate-paginator layout attributes from ReaderFormatting and viewport width.
 * Note: foliate-paginator parses `--_gap` as a percentage (`5%`), not pixels; `renderer.page` is
 * section-relative while `renderer.atStart`/`atEnd` and `location` are book-wide.
 */
let cachedRootFontSizePx: number | null = null;

export function readDocumentRootFontSizePx(): number {
  if (cachedRootFontSizePx !== null) {
    return cachedRootFontSizePx;
  }
  let parsed = Number.NaN;
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    parsed = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize);
  }
  cachedRootFontSizePx =
    Number.isFinite(parsed) && parsed > 0 ? parsed : resolveTokenLength("1rem");
  return cachedRootFontSizePx;
}

export interface FoliateHighlightShapeOptions {
  radius: number;
  paddingX: number;
  paddingY: number;
  fillLineGaps: true;
}

export function getHighlightShapeOptions(): FoliateHighlightShapeOptions {
  const context = { rootFontSize: readDocumentRootFontSizePx() };
  return {
    radius: resolveTokenLength(tokens.layout.reader["transient-highlight-radius"], context),
    paddingX: resolveTokenLength(tokens.layout.reader["transient-highlight-padding-x"], context),
    paddingY: resolveTokenLength(tokens.layout.reader["transient-highlight-padding-y"], context),
    fillLineGaps: true,
  };
}

export function buildFoliatePaginatorAttributes(
  formatting: ReaderFormatting,
  viewportWidth: number,
): FoliatePaginatorAttributes {
  const context = { rootFontSize: readDocumentRootFontSizePx(), viewportWidth };
  const singleColumnBreakpoint = resolveTokenLength(
    tokens.layout.reader["foliate-single-column-breakpoint"],
    context,
  );
  const isSingleColumn = viewportWidth > 0 && viewportWidth < singleColumnBreakpoint;
  const marginPx = resolveTokenLength(
    formatting.margins === "tight"
      ? tokens.layout.reader["foliate-margin-tight"]
      : formatting.margins === "wide"
        ? tokens.layout.reader["foliate-margin-wide"]
        : tokens.layout.reader["foliate-margin-standard"],
    context,
  );
  const maxInlineSize = resolveTokenLength(
    formatting.margins === "tight"
      ? tokens.layout.reader["foliate-max-inline-size-tight"]
      : formatting.margins === "wide"
        ? tokens.layout.reader["foliate-max-inline-size-wide"]
        : tokens.layout.reader["foliate-max-inline-size-standard"],
    context,
  );
  const gapPercent =
    viewportWidth > 0
      ? Math.min(12, Math.max(2, Math.round((formatting.columnGapPx / viewportWidth) * 100)))
      : tokens.layout.reader["foliate-gap-default-percent"];

  return {
    gap: `${gapPercent}%`,
    margin: `${marginPx}px`,
    maxInlineSize: `${maxInlineSize}px`,
    maxColumnCount: isSingleColumn ? "1" : "2",
  };
}

/**
 * Maps nested foliate-js TOC items into 2-level TocPopover chapters and an href lookup table.
 */
export function mapFoliateTocToChapters(toc: readonly FoliateTocItem[] | undefined): {
  chapters: Chapter[];
  hrefByChapterId: Map<string, string>;
} {
  const chapters: Chapter[] = [];
  const hrefByChapterId = new Map<string, string>();
  let order = 0;

  const pushItem = (item: FoliateTocItem, parentChapterId: string | null): string => {
    const id = `foliate-toc-${order}`;
    const title = item.label?.trim() || `Section ${order + 1}`;
    const pageNum = order + 1;
    chapters.push({
      id,
      title,
      order: order++,
      startPage: pageNum,
      endPage: pageNum,
      parentChapterId,
      pages: [
        {
          pageNumber: pageNum,
          cfi: "epubcfi(/6/2!/4/2/1:0)",
          paragraphs: [title],
        },
      ],
    });
    if (item.href) {
      hrefByChapterId.set(id, item.href);
    }
    return id;
  };

  for (const root of toc ?? []) {
    const rootId = pushItem(root, null);
    for (const child of root.subitems ?? []) {
      pushItem(child, rootId);
    }
  }

  return { chapters, hrefByChapterId };
}

function resolveVisibleScreenMetrics(input: ViewportPageMetricsInput): {
  chapterCurrentPage: number;
  chapterTotalPages: number;
  canonicalScreen: boolean;
} {
  const hasCanonicalTotal =
    typeof input.screenTotal === "number" &&
    Number.isFinite(input.screenTotal) &&
    input.screenTotal > 0;
  const hasRendererPages =
    typeof input.rendererPages === "number" &&
    Number.isFinite(input.rendererPages) &&
    input.rendererPages > 0;

  // Canonical paginator screen counts already exclude the 2 blank sentinel pages and treat a
  // 2-column spread as one visible screen. Legacy renderer values still subtract those sentinels.
  const chapterTotalPages = hasCanonicalTotal
    ? Math.max(1, Math.round(input.screenTotal ?? 1))
    : Math.max(1, (hasRendererPages ? Math.round(input.rendererPages ?? 0) : 3) - 2);
  const rawCurrent = hasCanonicalTotal
    ? input.screenPage
    : hasRendererPages
      ? input.rendererPage
      : undefined;
  const safeCurrent =
    typeof rawCurrent === "number" && Number.isFinite(rawCurrent) ? rawCurrent : 1;
  return {
    chapterCurrentPage: Math.min(chapterTotalPages, Math.max(1, safeCurrent)),
    chapterTotalPages,
    canonicalScreen: hasCanonicalTotal,
  };
}

/**
 * Computes book-wide progress for the current visible screen from its start boundary, avoiding
 * the end-of-page fraction carried by SectionProgress (which shifts the displayed page ahead).
 */
export function computeViewportProgressFraction(input: ViewportPageMetricsInput): number {
  const { sectionIndex, sectionSizes, sectionSize, totalBookBytes, fraction, startFraction } =
    input;
  const { chapterCurrentPage, chapterTotalPages, canonicalScreen } =
    resolveVisibleScreenMetrics(input);
  if (canonicalScreen) {
    if (
      typeof sectionSize === "number" &&
      sectionSize > 0 &&
      typeof totalBookBytes === "number" &&
      totalBookBytes > 0
    ) {
      let bytesBeforeSection = 0;
      if (typeof sectionIndex === "number" && Array.isArray(sectionSizes)) {
        for (let i = 0; i < sectionIndex && i < sectionSizes.length; i += 1) {
          bytesBeforeSection += sectionSizes[i] ?? 0;
        }
      }
      const withinSectionStartFraction =
        chapterTotalPages > 0 ? (chapterCurrentPage - 1) / chapterTotalPages : 0;
      const progress =
        (bytesBeforeSection + withinSectionStartFraction * sectionSize) / totalBookBytes;
      return Math.min(1, Math.max(0, progress));
    }
    if (typeof startFraction === "number" && Number.isFinite(startFraction)) {
      return Math.min(1, Math.max(0, startFraction));
    }
    return chapterTotalPages > 0
      ? Math.min(1, Math.max(0, (chapterCurrentPage - 1) / chapterTotalPages))
      : 0;
  }
  return typeof fraction === "number" && Number.isFinite(fraction)
    ? Math.min(1, Math.max(0, fraction))
    : 0;
}

/**
 * Computes viewport-adaptive chapter page metrics and estimated book-wide page counts
 * from foliate-paginator visible-screen state (one screen per spread, excluding sentinels).
 */
export function computeViewportPageMetrics(input: ViewportPageMetricsInput): ViewportPageMetrics {
  const { sectionSize, totalBookBytes, locationCurrent, locationTotal } = input;
  const { chapterCurrentPage, chapterTotalPages } = resolveVisibleScreenMetrics(input);
  const pagesLeftInChapter = Math.max(0, chapterTotalPages - chapterCurrentPage);

  const hasRendererPages =
    typeof input.rendererPages === "number" &&
    Number.isFinite(input.rendererPages) &&
    input.rendererPages > 0;
  const hasScreenMetrics =
    typeof input.screenTotal === "number" &&
    Number.isFinite(input.screenTotal) &&
    input.screenTotal > 0;
  const hasLocationTotal =
    typeof locationTotal === "number" && Number.isFinite(locationTotal) && locationTotal > 0;

  if (
    (hasRendererPages || hasScreenMetrics) &&
    typeof sectionSize === "number" &&
    sectionSize > 0 &&
    typeof totalBookBytes === "number" &&
    totalBookBytes > 0
  ) {
    let totalPages: number;
    if (sectionSize >= 1500) {
      const bytesPerRenderedPage = Math.max(200, sectionSize / chapterTotalPages);
      totalPages = Math.max(chapterTotalPages, Math.round(totalBookBytes / bytesPerRenderedPage));
    } else if (hasLocationTotal) {
      totalPages = Math.max(chapterTotalPages, Math.round(locationTotal ?? 0));
    } else {
      totalPages = Math.max(chapterTotalPages, Math.round(totalBookBytes / 1500));
    }
    const currentFraction = computeViewportProgressFraction(input);
    const currentPage = Math.min(
      totalPages,
      Math.max(1, Math.floor(currentFraction * totalPages) + 1),
    );
    return {
      chapterCurrentPage,
      chapterTotalPages,
      pagesLeftInChapter,
      currentPage,
      totalPages,
    };
  }

  if (!hasRendererPages && !hasScreenMetrics && hasLocationTotal) {
    const totalPages = Math.max(1, Math.round(locationTotal ?? 0));
    const safeLocCurrent =
      typeof locationCurrent === "number" && Number.isFinite(locationCurrent) ? locationCurrent : 0;
    const currentPage = Math.min(totalPages, Math.max(1, Math.floor(safeLocCurrent) + 1));
    return {
      chapterCurrentPage,
      chapterTotalPages,
      pagesLeftInChapter,
      currentPage,
      totalPages,
    };
  }

  return {
    chapterCurrentPage,
    chapterTotalPages,
    pagesLeftInChapter,
    currentPage: chapterCurrentPage,
    totalPages: chapterTotalPages,
  };
}
