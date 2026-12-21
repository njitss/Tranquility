import type { Book, BookCoverTone } from "@tranquility/shared";

export interface CoverToneStyle {
  background: string;
  foreground: string;
  accent: string;
  isLight: boolean;
}

export const BOOK_SPINE_SHADOW_CLASS = "shadow-card";

export const COVER_TONE_STYLES: Record<BookCoverTone, CoverToneStyle> = {
  sage: {
    background: "var(--tq-palette-greens-forest-green)",
    foreground: "var(--tq-palette-neutrals-off-white)",
    accent: "var(--tq-palette-greens-deep-pine)",
    isLight: false,
  },
  slate: {
    background: "var(--tq-palette-blues-deep-slate-blue)",
    foreground: "var(--tq-palette-neutrals-off-white)",
    accent: "var(--tq-palette-blues-mist-blue)",
    isLight: false,
  },
  terracotta: {
    background: "var(--tq-palette-terracottas-warm-terracotta)",
    foreground: "var(--tq-palette-neutrals-obsidian)",
    accent: "var(--tq-palette-terracottas-sandstone)",
    isLight: true,
  },
  plum: {
    background: "var(--tq-palette-purples-dusty-plum)",
    foreground: "var(--tq-palette-neutrals-off-white)",
    accent: "var(--tq-palette-purples-muted-lavender)",
    isLight: false,
  },
  ochre: {
    background: "var(--tq-palette-yellows-soft-yellow)",
    foreground: "var(--tq-palette-neutrals-obsidian)",
    accent: "var(--tq-palette-yellows-pale-butter)",
    isLight: true,
  },
  pine: {
    background: "var(--tq-palette-greens-deep-pine)",
    foreground: "var(--tq-palette-neutrals-off-white)",
    accent: "var(--tq-palette-greens-eucalyptus)",
    isLight: false,
  },
};

export function formatAnnotationCount(count: number): string {
  return `${count} ${count === 1 ? "Annotation" : "Annotations"}`;
}

export function getBookCoverUrl(book: Pick<Book, "coverSha256" | "coverExt">): string | null {
  if (!book.coverSha256 || !book.coverExt) {
    return null;
  }
  return `tranquility-blob://covers/${book.coverSha256}.${book.coverExt}`;
}
