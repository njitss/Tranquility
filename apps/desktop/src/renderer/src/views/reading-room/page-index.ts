import type { ReaderFormatting } from "@tranquility/shared";
import * as CFI from "../../vendor/foliate-js/epubcfi.js";
import type { FoliatePaginatorAttributes } from "./foliate-helpers.js";

export interface PageViewportBox {
  width: number;
  height: number;
}

/**
 * Deterministic cache key for exact whole-book pagination. Includes only layout-affecting
 * formatting, the exact mounted reader box, and paginator attributes; theme/colors/brightness,
 * page-number visibility, and zen chrome do not reflow text.
 */
export function buildLayoutSignature(
  formatting: ReaderFormatting,
  viewportBox: PageViewportBox,
  attributes: FoliatePaginatorAttributes,
): string {
  return JSON.stringify({
    alignment: formatting.alignment,
    autoHyphenation: formatting.autoHyphenation,
    columnGapPx: formatting.columnGapPx,
    fontFamily: formatting.fontFamily,
    fontSizePx: formatting.fontSizePx,
    fontWeight: formatting.fontWeight,
    lineHeight: formatting.lineHeight,
    margins: formatting.margins,
    paragraphSpacingPx: formatting.paragraphSpacingPx,
    publisherFont: formatting.publisherFont,
    box: {
      width: viewportBox.width,
      height: viewportBox.height,
    },
    attributes: {
      gap: attributes.gap,
      margin: attributes.margin,
      maxInlineSize: attributes.maxInlineSize,
      maxColumnCount: attributes.maxColumnCount,
    },
  });
}

export interface PageIndexSectionLike {
  linear?: string | boolean | null;
}

export interface ResolvedPageTarget {
  key: string;
  sectionIndex: number;
  screen: number;
}

export interface BuildPageIndexInput {
  sections: readonly PageIndexSectionLike[];
  sectionCounts: readonly (number | null | undefined)[];
  targets?: readonly ResolvedPageTarget[];
}

export interface PaginationTarget {
  key: string;
  kind?: "toc" | "annotation";
  href?: string;
  cfi?: string;
}

export interface FoliateTargetBookLike {
  resolveHref?: (href: string) => { index?: number; anchor?: unknown } | null | undefined;
  resolveCFI?: (cfi: string) => { index?: number; anchor?: unknown } | null | undefined;
}

export interface ResolvedPaginationTarget {
  key: string;
  sectionIndex: number;
  anchor: (doc: Document) => unknown;
}

export interface GroupedPaginationTargets {
  bySection: Map<number, ResolvedPaginationTarget[]>;
  unresolvedKeys: string[];
}

function toAnchorResolver(anchor: unknown): (doc: Document) => unknown {
  if (typeof anchor === "function") {
    const anchorFn = anchor as (doc: Document) => unknown;
    return (doc) => anchorFn(doc);
  }
  return () => anchor ?? 0;
}

function collapseAnnotationCfi(cfi: string): string | null {
  if (!/^epubcfi\(\/.+\)$/.test(cfi)) {
    return null;
  }
  try {
    const collapsed = CFI.collapse(cfi, false);
    return /^epubcfi\(\/.+\)$/.test(collapsed) ? collapsed : null;
  } catch {
    return null;
  }
}

/**
 * Resolves TOC hrefs and annotation CFIs (range CFIs collapsed to their start point) into
 * section-grouped targets, deduped by key. Missing/invalid targets are reported so callers keep
 * their persisted fallback page numbers.
 */
export function groupPaginationTargets(
  targets: readonly PaginationTarget[],
  book: FoliateTargetBookLike,
): GroupedPaginationTargets {
  const bySection = new Map<number, ResolvedPaginationTarget[]>();
  const unresolvedKeys: string[] = [];
  const seenKeys = new Set<string>();

  for (const target of targets) {
    if (!target || typeof target.key !== "string" || seenKeys.has(target.key)) {
      continue;
    }
    seenKeys.add(target.key);

    const resolveHref = target.kind === "toc" || (!target.kind && Boolean(target.href));
    let resolved: { index?: number; anchor?: unknown } | null | undefined;
    if (resolveHref) {
      if (!target.href || !book.resolveHref) {
        unresolvedKeys.push(target.key);
        continue;
      }
      try {
        resolved = book.resolveHref(target.href);
      } catch {
        resolved = null;
      }
    } else {
      if (!target.cfi || !book.resolveCFI) {
        unresolvedKeys.push(target.key);
        continue;
      }
      const collapsed = collapseAnnotationCfi(target.cfi);
      if (!collapsed) {
        unresolvedKeys.push(target.key);
        continue;
      }
      try {
        resolved = book.resolveCFI(collapsed);
      } catch {
        resolved = null;
      }
    }

    const sectionIndex = resolved?.index;
    if (
      !resolved ||
      typeof sectionIndex !== "number" ||
      !Number.isInteger(sectionIndex) ||
      sectionIndex < 0
    ) {
      unresolvedKeys.push(target.key);
      continue;
    }

    const groupedTarget: ResolvedPaginationTarget = {
      key: target.key,
      sectionIndex,
      anchor: toAnchorResolver(resolved.anchor),
    };
    const existing = bySection.get(sectionIndex);
    if (existing) {
      existing.push(groupedTarget);
    } else {
      bySection.set(sectionIndex, [groupedTarget]);
    }
  }

  return { bySection, unresolvedKeys };
}

export interface PageIndex {
  sectionCounts: readonly number[];
  sectionPrefix: readonly number[];
  sectionLinear: readonly boolean[];
  totalPages: number;
  targetPages: Readonly<Record<string, number>>;
}

function isLinearSection(section: PageIndexSectionLike | undefined): boolean {
  return section?.linear !== "no" && section?.linear !== false;
}

function normalizeSectionCount(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 1;
  }
  return Math.max(1, Math.floor(value));
}

/**
 * Pure prefix-sum page index over the spine. Non-linear sections stay out of the total and
 * target mapping; missing/failed counts fall back to one screen so totals never become NaN.
 */
export function buildPageIndex({
  sections,
  sectionCounts,
  targets = [],
}: BuildPageIndexInput): PageIndex {
  const counts: number[] = [];
  const prefixes: number[] = [];
  const linear: boolean[] = [];
  let runningPages = 0;

  for (let index = 0; index < sections.length; index += 1) {
    const linearSection = isLinearSection(sections[index]);
    const count = normalizeSectionCount(sectionCounts[index]);
    linear.push(linearSection);
    prefixes.push(runningPages);
    counts.push(count);
    if (linearSection) {
      runningPages += count;
    }
  }

  const totalPages = Math.max(1, runningPages);
  const targetPages: Record<string, number> = {};
  for (const target of targets) {
    if (!target || typeof target.key !== "string" || Object.hasOwn(targetPages, target.key)) {
      continue;
    }
    const { sectionIndex } = target;
    if (!Number.isInteger(sectionIndex) || sectionIndex < 0 || sectionIndex >= sections.length) {
      continue;
    }
    if (!linear[sectionIndex]) {
      continue;
    }
    const sectionCount = counts[sectionIndex] ?? 1;
    const rawScreen =
      typeof target.screen === "number" && Number.isFinite(target.screen)
        ? Math.floor(target.screen)
        : 1;
    const screen = Math.min(sectionCount, Math.max(1, rawScreen));
    const prefix = prefixes[sectionIndex] ?? 0;
    targetPages[target.key] = Math.min(totalPages, Math.max(1, prefix + screen));
  }

  return {
    sectionCounts: counts,
    sectionPrefix: prefixes,
    sectionLinear: linear,
    totalPages,
    targetPages,
  };
}

export function resolveLivePage(
  index: PageIndex | null | undefined,
  sectionIndex: number | null | undefined,
  visibleScreen: number | null | undefined,
): { currentPage: number; totalPages: number } | null {
  if (!index) {
    return null;
  }
  if (typeof sectionIndex !== "number" || !Number.isInteger(sectionIndex)) {
    return null;
  }
  if (sectionIndex < 0 || sectionIndex >= index.sectionCounts.length) {
    return null;
  }
  if (index.sectionLinear?.[sectionIndex] === false) {
    return null;
  }
  if (
    typeof index.totalPages !== "number" ||
    !Number.isFinite(index.totalPages) ||
    index.totalPages <= 0
  ) {
    return null;
  }
  const totalPages = Math.max(1, Math.floor(index.totalPages));
  const sectionCount = normalizeSectionCount(index.sectionCounts[sectionIndex]);
  const rawScreen =
    typeof visibleScreen === "number" && Number.isFinite(visibleScreen)
      ? Math.floor(visibleScreen)
      : 1;
  const screen = Math.min(sectionCount, Math.max(1, rawScreen));
  const prefix = index.sectionPrefix[sectionIndex];
  const safePrefix = typeof prefix === "number" && Number.isFinite(prefix) ? prefix : 0;
  const currentPage = Math.min(totalPages, Math.max(1, safePrefix + screen));
  return { currentPage, totalPages };
}

export interface PageCounterFallback {
  currentPage?: number | null;
  totalPages?: number | null;
}

export function resolvePageCounter(
  index: PageIndex | null | undefined,
  sectionIndex: number | null | undefined,
  visibleScreen: number | null | undefined,
  fallback?: PageCounterFallback | null,
): { currentPage: number; totalPages: number } | null {
  const exact = resolveLivePage(index, sectionIndex, visibleScreen);
  if (exact) {
    return exact;
  }
  if (!fallback) {
    return null;
  }
  const fallbackTotal = fallback.totalPages;
  if (typeof fallbackTotal !== "number" || !Number.isFinite(fallbackTotal) || fallbackTotal <= 0) {
    return null;
  }
  const totalPages = Math.max(1, Math.floor(fallbackTotal));
  const rawCurrent = fallback.currentPage;
  const currentPage =
    typeof rawCurrent === "number" && Number.isFinite(rawCurrent)
      ? Math.min(totalPages, Math.max(1, Math.floor(rawCurrent)))
      : 1;
  return { currentPage, totalPages };
}

export function formatWholeBookPageLabel(currentPage: number, totalPages: number): string {
  const safeTotal =
    typeof totalPages === "number" && Number.isFinite(totalPages) && totalPages > 0
      ? Math.max(1, Math.floor(totalPages))
      : 1;
  const safeCurrent =
    typeof currentPage === "number" && Number.isFinite(currentPage)
      ? Math.min(safeTotal, Math.max(1, Math.floor(currentPage)))
      : 1;
  return `${safeCurrent} of ${safeTotal}`;
}
