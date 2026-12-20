import type { Chapter } from "@tranquility/shared";

export interface ReadAloudChapterInfo {
  chapterKey: string;
  isFinalChapter: boolean;
}

export interface ReadAloudChapterResolverInput {
  chapters: readonly Chapter[];
  hrefByChapterId: ReadonlyMap<string, string>;
  getSectionHref: (sectionIndex: number) => string | null;
  sectionCount: number;
}

function normalizeHref(href: string): string {
  return (href.split("#")[0] ?? href).trim();
}

/**
 * Resolves the TOC chapter containing a spine section. Returns null when TOC hrefs cannot be
 * mapped to sections so the caller can fall back to one chapter per spine section.
 */
export function resolveReadAloudChapterForSection(
  input: ReadAloudChapterResolverInput,
  sectionIndex: number,
): ReadAloudChapterInfo | null {
  const { chapters, hrefByChapterId, getSectionHref, sectionCount } = input;
  if (chapters.length === 0 || sectionCount <= 0) {
    return null;
  }
  const normalizedSectionHrefs: Array<string | null> = [];
  for (let index = 0; index < sectionCount; index += 1) {
    const href = getSectionHref(index);
    normalizedSectionHrefs.push(href ? normalizeHref(href) : null);
  }

  const ordered = [...chapters].sort((a, b) => a.order - b.order);
  const startBySection = new Map<number, string>();
  for (const chapter of ordered) {
    const chapterHref = hrefByChapterId.get(chapter.id);
    if (!chapterHref) {
      continue;
    }
    const normalizedChapterHref = normalizeHref(chapterHref);
    if (!normalizedChapterHref) {
      continue;
    }
    let mappedSection: number | null = null;
    for (let index = 0; index < sectionCount; index += 1) {
      if (normalizedSectionHrefs[index] === normalizedChapterHref) {
        mappedSection = index;
        break;
      }
    }
    if (mappedSection === null) {
      const chapterWithoutFragment = chapterHref.split("#")[0] ?? chapterHref;
      for (let index = 0; index < sectionCount; index += 1) {
        const sectionHref = getSectionHref(index);
        if (!sectionHref) {
          continue;
        }
        if (chapterHref === sectionHref || chapterWithoutFragment === sectionHref) {
          mappedSection = index;
          break;
        }
      }
    }
    if (mappedSection !== null) {
      // Multiple TOC entries anchored inside one spine section cannot be distinguished from
      // section-index audio alone; fall back to spine sections instead of mis-targeting one.
      if (startBySection.has(mappedSection)) {
        return null;
      }
      startBySection.set(mappedSection, chapter.id);
    }
  }

  if (startBySection.size === 0) {
    return null;
  }
  const starts = [...startBySection.entries()].sort((a, b) => a[0] - b[0]);
  let active: [number, string] | null = null;
  for (const entry of starts) {
    if (entry[0] <= sectionIndex) {
      active = entry;
    } else {
      break;
    }
  }
  if (!active) {
    return null;
  }
  const isFinalChapter = !starts.some(([index]) => index > active[0]);
  return { chapterKey: active[1], isFinalChapter };
}
