import type { BookCoverTone } from "@tranquility/shared";

export interface CoverToneStyle {
  background: string;
  foreground: string;
  accent: string;
}

export const COVER_TONE_STYLES: Record<BookCoverTone, CoverToneStyle> = {
  sage: {
    background: "var(--tq-palette-greens-sage-green)",
    foreground: "var(--tq-palette-neutrals-off-white)",
    accent: "var(--tq-palette-greens-deep-pine)",
  },
  slate: {
    background: "var(--tq-palette-blues-deep-slate-blue)",
    foreground: "var(--tq-palette-neutrals-off-white)",
    accent: "var(--tq-palette-blues-mist-blue)",
  },
  terracotta: {
    background: "var(--tq-palette-terracottas-warm-terracotta)",
    foreground: "var(--tq-palette-neutrals-off-white)",
    accent: "var(--tq-palette-terracottas-sandstone)",
  },
  plum: {
    background: "var(--tq-palette-purples-dusty-plum)",
    foreground: "var(--tq-palette-neutrals-off-white)",
    accent: "var(--tq-palette-purples-muted-lavender)",
  },
  ochre: {
    background: "var(--tq-palette-yellows-soft-yellow)",
    foreground: "var(--tq-palette-neutrals-obsidian)",
    accent: "var(--tq-palette-yellows-pale-butter)",
  },
  pine: {
    background: "var(--tq-palette-greens-deep-pine)",
    foreground: "var(--tq-palette-neutrals-off-white)",
    accent: "var(--tq-palette-greens-eucalyptus)",
  },
};

export function getBookInitials(title: string): string {
  const words = title
    .split(/\s+/)
    .map((word) => word.replace(/[^a-zA-Z0-9]/g, ""))
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return "BK";
  }
  if (words.length === 1) {
    return words[0]?.slice(0, 2).toUpperCase() ?? "BK";
  }
  return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
}

export function formatAnnotationCount(count: number): string {
  return `${count} ${count === 1 ? "Annotation" : "Annotations"}`;
}
