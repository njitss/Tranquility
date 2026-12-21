export const PRONUNCIATION_LEXICON_DESCRIPTION = "Change how the TTS reader pronounces words";
export const PRONUNCIATION_LEXICON_EMPTY_COPY = "No global pronunciations yet.";
export const PRONUNCIATION_LEXICON_CHOOSE_BOOK_COPY = "Choose a book to manage its overrides.";
export const PRONUNCIATION_LEXICON_NO_BOOKS_COPY = "No books in your Library yet.";
export const PRONUNCIATION_LEXICON_REPLACE_GLOBAL_HINT =
  "This will replace the global respelling for this book.";
export const PRONUNCIATION_LEXICON_OVERRIDES_GLOBAL_COPY = "Overrides global";
export const PRONUNCIATION_LEXICON_LOADING_COPY = "Loading Pronunciation Lexicon…";
export const PRONUNCIATION_LEXICON_LOAD_ERROR_COPY =
  "Couldn’t load the Pronunciation Lexicon. Try again.";
export const PRONUNCIATION_LEXICON_SAVE_ERROR_COPY = "Couldn’t save this entry. Try again.";
export const PRONUNCIATION_LEXICON_DELETE_ERROR_COPY = "Couldn’t remove this entry. Try again.";
export const PRONUNCIATION_LEXICON_LIMIT_COPY = "2,000 entry limit reached.";
export const PRONUNCIATION_LEXICON_MOCK_NOTE =
  "Mock TTS plays a tone instead of spoken pronunciation.";
export const PRONUNCIATION_LEXICON_MATCHING_HELPER =
  "Whole words and phrases match regardless of case; the longest matching phrase wins.";
export const PRONUNCIATION_LEXICON_INFO_COPY =
  "Add pronunciations to words. Pronunciation varies by engine voice and language.";
export const PRONUNCIATION_LEXICON_PAGE_SIZE = 10;

export function globalRemovalCopy(phrase: string): string {
  return `Remove “${phrase}” from the global Pronunciation Lexicon? Per-book overrides for this phrase will stay.`;
}

export function perBookRemovalCopy(
  phrase: string,
  bookTitle: string,
  hasGlobalMatch: boolean,
): string {
  return hasGlobalMatch
    ? `Remove “${phrase}” from ${bookTitle}? The global respelling will apply again.`
    : `Remove “${phrase}” from ${bookTitle}?`;
}

export function perBookEmptyCopy(bookTitle: string): string {
  return `No overrides for ${bookTitle}. Global pronunciations still apply.`;
}
