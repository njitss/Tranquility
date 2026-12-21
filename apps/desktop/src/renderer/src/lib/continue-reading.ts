import type { Book } from "@tranquility/shared";

export function pickContinueReadingBook(books: readonly Book[]): Book | null {
  let latest: Book | null = null;
  let latestOpenedAt = "";
  for (const book of books) {
    if (!book.lastOpenedAt) {
      continue;
    }
    if (!latest) {
      latest = book;
      latestOpenedAt = book.lastOpenedAt;
      continue;
    }
    const cmp = book.lastOpenedAt.localeCompare(latestOpenedAt);
    if (cmp > 0 || (cmp === 0 && book.addedAt.localeCompare(latest.addedAt) > 0)) {
      latest = book;
      latestOpenedAt = book.lastOpenedAt;
    }
  }
  return latest;
}

export function formatChapterProgress(book: Book): string {
  const chapter = book.chapters.find((item) => item.id === book.currentChapterId);
  const pageReadout = `p. ${book.currentPage} of ${book.totalPages}`;
  return chapter ? `${chapter.title} · ${pageReadout}` : pageReadout;
}

export function formatHoverCardMetadata(book: Book): string {
  const chapter = book.chapters.find((item) => item.id === book.currentChapterId);
  return chapter ? `${book.author} · ${chapter.title}` : book.author;
}
