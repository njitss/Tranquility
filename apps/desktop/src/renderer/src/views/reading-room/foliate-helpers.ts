import { tokens } from "@tranquility/design-system";
import type { Chapter, ReaderFontFamily, ReaderFormatting } from "@tranquility/shared";

export interface FoliateTocItem {
  label?: string;
  href?: string;
  subitems?: FoliateTocItem[];
}

export interface FoliatePaginatorAttributes {
  gap: string;
  margin: string;
  maxInlineSize: string;
  maxColumnCount: string;
}

export const FONT_FAMILY_MAP: Record<ReaderFontFamily, string> = {
  gelasio: tokens.fontFamily.serif,
  commissioner: tokens.fontFamily.sans,
  "open-dyslexic": tokens.fontFamily.dyslexic,
  "red-hat-mono": tokens.fontFamily.mono,
};

const HIGHLIGHT_FILL_MAP: Record<string, string> = {
  "botanical-sage": "rgba(89, 125, 88, 0.28)",
  "seafoam-teal": "rgba(74, 149, 146, 0.28)",
  cerulean: "rgba(74, 134, 196, 0.28)",
  "iris-plum": "rgba(138, 102, 168, 0.28)",
  "coral-rose": "rgba(212, 106, 114, 0.28)",
};

export function getHighlightColorCss(color: string): string {
  return HIGHLIGHT_FILL_MAP[color] ?? "rgba(89, 125, 88, 0.28)";
}

/**
 * Maps Tranquility ReaderFormatting settings into stylesheet rules for foliate-js renderer.setStyles().
 */
export function buildFoliateStyles(
  formatting: ReaderFormatting,
  resolvedTheme: "light" | "dark",
): string {
  const isDark = resolvedTheme === "dark";
  const textColor = isDark ? "#EAE7E0" : "#1D1D1F";
  const fontWeight = formatting.fontWeight === "medium" ? "500" : "400";
  const textAlign = formatting.justifyText ? "justify" : "start";
  const hyphens = formatting.autoHyphenation ? "auto" : "none";
  const fontFamilyRule = formatting.publisherFont
    ? ""
    : `font-family: ${FONT_FAMILY_MAP[formatting.fontFamily]} !important;`;

  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    html {
      color-scheme: ${isDark ? "dark" : "light"};
    }
    html, body {
      color: ${textColor} !important;
      background: transparent !important;
      font-size: ${formatting.fontSizePx}px !important;
      line-height: ${formatting.lineHeight} !important;
      font-weight: ${fontWeight} !important;
      ${fontFamilyRule}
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
  `;
}

/**
 * Computes foliate-paginator layout attributes from ReaderFormatting and viewport width.
 * Note: foliate-paginator parses `--_gap` as a percentage (`5%`), not pixels; `renderer.page` is
 * section-relative while `renderer.atStart`/`atEnd` and `location` are book-wide.
 */
export function buildFoliatePaginatorAttributes(
  formatting: ReaderFormatting,
  viewportWidth: number,
): FoliatePaginatorAttributes {
  const isSingleColumn = viewportWidth > 0 && viewportWidth < 760;
  const marginPx = formatting.margins === "tight" ? 32 : formatting.margins === "wide" ? 64 : 48;
  const maxInlineSize =
    formatting.margins === "tight" ? "760px" : formatting.margins === "wide" ? "540px" : "680px";
  const gapPercent =
    viewportWidth > 0
      ? Math.min(12, Math.max(2, Math.round((formatting.columnGapPx / viewportWidth) * 100)))
      : 5;

  return {
    gap: `${gapPercent}%`,
    margin: `${marginPx}px`,
    maxInlineSize,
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
