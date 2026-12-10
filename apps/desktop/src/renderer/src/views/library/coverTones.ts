import type { Book, BookCoverTone } from "@tranquility/shared";

export interface CoverToneStyle {
  background: string;
  foreground: string;
  accent: string;
  isLight: boolean;
}

export const BOOK_SPINE_SHADOW_CLASS =
  "shadow-[0_10px_24px_-8px_rgba(29,29,31,0.16),0_2px_6px_-1px_rgba(29,29,31,0.08),inset_4px_0_8px_-2px_rgba(255,255,255,0.35),inset_-1px_0_2px_rgba(0,0,0,0.08)] dark:shadow-[0_14px_32px_-8px_rgba(0,0,0,0.55),inset_4px_0_8px_-2px_rgba(255,255,255,0.08)]";

export const COVER_TONE_STYLES: Record<BookCoverTone, CoverToneStyle> = {
  sage: {
    background: "var(--tq-palette-greens-forest-green)",
    foreground: "#FFFFFF",
    accent: "var(--tq-palette-greens-deep-pine)",
    isLight: false,
  },
  slate: {
    background: "var(--tq-palette-blues-deep-slate-blue)",
    foreground: "#FFFFFF",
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
    foreground: "#FFFFFF",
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
    foreground: "#FFFFFF",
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
