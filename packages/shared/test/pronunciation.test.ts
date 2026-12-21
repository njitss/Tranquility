import { describe, expect, it } from "vitest";
import {
  CreatePronunciationEntryInputSchema,
  InMemoryLibraryRepository,
  MAX_PRONUNCIATION_ENTRIES_PER_SCOPE,
  PRONUNCIATION_ERROR_COPY,
  PronunciationEntrySchema,
  UpdatePronunciationEntryInputSchema,
  applyPronunciationLexicon,
  compilePronunciationLexicon,
  duplicatePronunciationMessage,
  findDuplicatePronunciationEntry,
  normalizePronunciationKey,
  normalizePronunciationPhrase,
  normalizePronunciationRespelling,
  pronunciationEntryId,
  validatePronunciationDraft,
  validatePronunciationPhrase,
  validatePronunciationRespelling,
} from "../src/index.js";
import { TEST_BOOKS } from "./fixtures.js";

const entry = (phrase: string, respelling: string, extra: Record<string, unknown> = {}) => ({
  id: pronunciationEntryId(null, phrase),
  bookId: null,
  phrase,
  respelling,
  createdAt: "2026-12-10T09:30:00.000Z",
  updatedAt: "2026-12-10T09:30:00.000Z",
  ...extra,
});

describe("Pronunciation Lexicon shared contracts and validation", () => {
  it("normalizes display phrase and respelling with NFC and trimming", () => {
    expect(normalizePronunciationPhrase("  Siobhan   Ní  Bhriain  ")).toBe("Siobhan Ní Bhriain");
    expect(normalizePronunciationPhrase("Cafe\u0301")).toBe("Café");
    expect(normalizePronunciationRespelling("  Shiv-awn  ")).toBe("Shiv-awn");
    expect(normalizePronunciationRespelling("Ba\u0301chelard")).toBe("Báchelard");
  });

  it("validates allowed phrase forms including digits and internal apostrophes/hyphens", () => {
    for (const phrase of [
      "Siobhan",
      "oneiric",
      "New York",
      "Room 101",
      "don't",
      "John's",
      "well-known",
      "Seán Ó Súilleabháin",
      "東京",
      "Bachelard",
    ]) {
      expect(validatePronunciationPhrase(phrase)).toBeNull();
    }
    expect(
      CreatePronunciationEntryInputSchema.parse({ phrase: "  Siobhan ", respelling: " Shiv-awn " }),
    ).toEqual({
      phrase: "Siobhan",
      respelling: "Shiv-awn",
    });
  });

  it("rejects punctuation other than internal apostrophes/hyphens and enforces phrase length", () => {
    expect(validatePronunciationPhrase("")).toBe(PRONUNCIATION_ERROR_COPY.phraseRequired);
    expect(validatePronunciationPhrase("   ")).toBe(PRONUNCIATION_ERROR_COPY.phraseRequired);
    for (const bad of [
      "Siobhan.",
      ".Siobhan",
      "New, York",
      "New York!",
      "Bachelard?",
      "a/b",
      "co:op",
      "it’s;",
      'say "hi"',
      "'tis",
      "-well",
      "well-",
      "well--known",
      "<speak>word</speak>",
      "東京。",
    ]) {
      expect(validatePronunciationPhrase(bad), bad).toBe(PRONUNCIATION_ERROR_COPY.phraseInvalid);
    }
    expect(validatePronunciationPhrase("é".repeat(100))).toBeNull();
    expect(validatePronunciationPhrase("é".repeat(101))).toBe(
      PRONUNCIATION_ERROR_COPY.phraseTooLong,
    );
  });

  it("validates respelling allowlist, marks, length, and rejects digits/markup/punctuation", () => {
    for (const respelling of [
      "Shiv-awn",
      "oh-nye-rik",
      "ba-shuh-lar",
      "Siobhán",
      "a b",
      "o'neary",
      "o’neary",
    ]) {
      expect(validatePronunciationRespelling(respelling), respelling).toBeNull();
    }
    expect(validatePronunciationRespelling("  ")).toBe(PRONUNCIATION_ERROR_COPY.respellingRequired);
    for (const bad of [
      "Sh1v-awn",
      "Shiv( awn)",
      "[shiv]",
      "<phoneme>shiv</phoneme>",
      'shiv"awn',
      "shiv “awn”",
      "o‘neary",
      "shiv‐awn",
      "shiv‑awn",
      "shiv/awn",
      "shiv: awn",
      "shiv; awn",
      "shiv awn.",
      "shiv, awn",
      "shiv?",
      "shiv!",
      "shiv & awn",
      "---",
    ]) {
      expect(validatePronunciationRespelling(bad), bad).toBe(
        PRONUNCIATION_ERROR_COPY.respellingInvalid,
      );
    }
    expect(validatePronunciationRespelling("a".repeat(120))).toBeNull();
    expect(validatePronunciationRespelling("a".repeat(121))).toBe(
      PRONUNCIATION_ERROR_COPY.respellingTooLong,
    );
  });

  it("derives deterministic ids from scope and case-insensitive normalized key", () => {
    expect(pronunciationEntryId(null, "Siobhan")).toBe(pronunciationEntryId(null, "  SIOBHAN "));
    expect(pronunciationEntryId(null, "don't")).toBe(pronunciationEntryId(null, "Don’t"));
    expect(pronunciationEntryId("book-1", "Siobhan")).toBe(
      pronunciationEntryId("book-1", "siobhan"),
    );
    expect(pronunciationEntryId("book-1", "Siobhan")).not.toBe(
      pronunciationEntryId(null, "Siobhan"),
    );
    expect(normalizePronunciationKey("  New   York ")).toBe("new york");
    expect(pronunciationEntryId(null, "Siobhan")).toBe("pronunciation::global::siobhan");
  });

  it("validates clean renderer records and ledger inputs without exposing sync metadata", () => {
    const valid = entry("Siobhan", "Shiv-awn");
    expect(PronunciationEntrySchema.parse(valid)).toEqual(valid);
    expect(
      PronunciationEntrySchema.safeParse({ ...valid, deviceId: "device-1", deletedAt: null })
        .success,
    ).toBe(false);
    expect(PronunciationEntrySchema.safeParse({ ...valid, id: "manual-id" }).success).toBe(false);
    expect(UpdatePronunciationEntryInputSchema.safeParse({}).success).toBe(false);
    expect(UpdatePronunciationEntryInputSchema.parse({ respelling: "Shiv-awn" })).toEqual({
      respelling: "Shiv-awn",
    });
    expect(MAX_PRONUNCIATION_ENTRIES_PER_SCOPE).toBe(2000);
    expect(PRONUNCIATION_ERROR_COPY.limit).toBe("2,000 entry limit reached.");
  });

  it("finds same-scope duplicates and produces the exact copy", () => {
    const entries = [entry("Siobhan", "Shiv-awn")];
    expect(findDuplicatePronunciationEntry(entries, "SIOBHAN")?.phrase).toBe("Siobhan");
    expect(findDuplicatePronunciationEntry(entries, "Siobhan", entries[0]?.id)).toBeUndefined();
    expect(
      validatePronunciationDraft({ phrase: "siobhan", respelling: "Shiv-awn" }, entries),
    ).toEqual({
      phrase: "“siobhan” already has a respelling here. Edit the existing entry instead.",
    });
    expect(duplicatePronunciationMessage("Siobhan")).toBe(
      "“Siobhan” already has a respelling here. Edit the existing entry instead.",
    );
    expect(
      validatePronunciationDraft(
        { phrase: "Siobhan", respelling: "Shiv-awn" },
        entries,
        entries[0]?.id,
      ),
    ).toEqual({});
  });

  it("scopes duplicate detection and validation by book while allowing cross-scope overrides", () => {
    const globalEntry = entry("Siobhan", "Shiv-awn");
    const bookEntry = entry("Siobhan", "Sho-vawn", {
      id: pronunciationEntryId("book-1", "Siobhan"),
      bookId: "book-1",
    });
    const scoped = [globalEntry, bookEntry];

    expect(findDuplicatePronunciationEntry(scoped, "SIOBHAN")?.id).toBe(globalEntry.id);
    expect(findDuplicatePronunciationEntry(scoped, "SIOBHAN", undefined, "book-1")?.id).toBe(
      bookEntry.id,
    );
    expect(
      findDuplicatePronunciationEntry(scoped, "SIOBHAN", bookEntry.id, "book-1"),
    ).toBeUndefined();
    expect(
      findDuplicatePronunciationEntry([globalEntry], "Siobhan", undefined, "book-1"),
    ).toBeUndefined();
    expect(
      validatePronunciationDraft(
        { phrase: "siobhan", respelling: "Sho-vawn" },
        scoped,
        null,
        "book-1",
      ),
    ).toEqual({
      phrase: "“siobhan” already has a respelling here. Edit the existing entry instead.",
    });
    expect(
      CreatePronunciationEntryInputSchema.parse({
        phrase: "  Siobhan ",
        respelling: " Shiv-awn ",
        bookId: "book-1",
      }),
    ).toEqual({ phrase: "Siobhan", respelling: "Shiv-awn", bookId: "book-1" });
  });

  it("supports per-book scopes in the in-memory repository with scoped IDs and deletion behavior", async () => {
    const repo = new InMemoryLibraryRepository({
      books: TEST_BOOKS,
      collections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    });
    const global = await repo.createPronunciationEntry({
      phrase: "Siobhan",
      respelling: "Shiv-awn",
    });
    const book = await repo.createPronunciationEntry({
      phrase: "Siobhan",
      respelling: "Sho-vawn",
      bookId: "book-sample-1",
    });
    expect(book).toMatchObject({
      id: pronunciationEntryId("book-sample-1", "Siobhan"),
      bookId: "book-sample-1",
      respelling: "Sho-vawn",
    });
    expect(await repo.listPronunciationEntries()).toEqual([global]);
    expect(await repo.listPronunciationEntries("book-sample-1")).toEqual([book]);
    await expect(
      repo.createPronunciationEntry({
        phrase: "SIOBHAN",
        respelling: "Sho-vawn",
        bookId: "book-sample-1",
      }),
    ).rejects.toThrow(/already has a respelling here/);
    await expect(
      repo.createPronunciationEntry({
        phrase: "Orphan",
        respelling: "Or-fan",
        bookId: "missing-book",
      }),
    ).rejects.toThrow(/not found/i);
    const renamed = await repo.updatePronunciationEntry(book.id, {
      phrase: "Siobhan Ní Bhriain",
      respelling: "Sho-vawn nee vree-an",
    });
    expect(renamed.id).toBe(pronunciationEntryId("book-sample-1", "Siobhan Ní Bhriain"));
    expect(await repo.listPronunciationEntries("book-sample-1")).toEqual([renamed]);
    await repo.deletePronunciationEntry(renamed.id);
    expect(await repo.listPronunciationEntries("book-sample-1")).toEqual([]);
    expect(await repo.listPronunciationEntries()).toEqual([global]);
    await repo.removeBook("book-sample-1");
    expect(await repo.listPronunciationEntries("book-sample-1")).toEqual([]);
  });

  it("enforces the per-scope entry cap when an in-memory create would revive a tombstone", async () => {
    const limit = 3;
    const repo = new InMemoryLibraryRepository(
      {
        books: [],
        collections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
      },
      { pronunciationEntryLimit: limit },
    );
    const deleted = await repo.createPronunciationEntry({
      phrase: "Revive Me",
      respelling: "Ree-vive",
    });
    await repo.deletePronunciationEntry(deleted.id);
    for (let index = 0; index < limit; index += 1) {
      await repo.createPronunciationEntry({
        phrase: `Term ${index}`,
        respelling: "Resp-a",
      });
    }
    await expect(
      repo.createPronunciationEntry({ phrase: "Revive Me", respelling: "Ree-vive" }),
    ).rejects.toThrow(PRONUNCIATION_ERROR_COPY.limit);
    expect((await repo.listPronunciationEntries()).length).toBe(limit);
    expect(
      (await repo.listPronunciationEntries()).some((item) => item.phrase === "Revive Me"),
    ).toBe(false);
  });
});

describe("Pure pronunciation lexicon compiler, matcher, and rewriter", () => {
  it("is identity for an empty lexicon and never mutates inputs", () => {
    const frozenEntries = Object.freeze([]);
    const compiled = compilePronunciationLexicon(frozenEntries);
    expect(compiled.entryCount).toBe(0);
    const input = "  Siobhan’s café — unchanged.\n";
    expect(compiled.rewrite(input)).toBe(input);
    const source = Object.freeze([Object.freeze(entry("Siobhan", "Shiv-awn"))]);
    const text = "Siobhan";
    expect(applyPronunciationLexicon(text, source)).toBe("Shiv-awn");
    expect(text).toBe("Siobhan");
    expect(source[0]?.phrase).toBe("Siobhan");
  });

  it("matches NFC and case-insensitively while emitting respelling verbatim and preserving accents", () => {
    const compiled = compilePronunciationLexicon([
      entry("Café", "Ka-FAY"),
      entry("Siobhan", "Shiv-AWN"),
    ]);
    expect(compiled.rewrite("CAFÉ at Cafe\u0301 and café")).toBe("Ka-FAY at Ka-FAY and Ka-FAY");
    expect(compiled.rewrite("SIOBHAN, siobhan, Siobhan!")).toBe("Shiv-AWN, Shiv-AWN, Shiv-AWN!");
    expect(compiled.rewrite("Cafe")).toBe("Cafe");
  });

  it("matches whole Unicode word tokens with strict possessive, contraction, and hyphen behavior", () => {
    const compiled = compilePronunciationLexicon([
      entry("John", "Jon"),
      entry("don", "dawn"),
      entry("well", "wel"),
      entry("well-known", "wel-nohn"),
      entry("don't", "dohnt"),
      entry("John's", "Jonz"),
    ]);
    expect(compiled.rewrite("John John's john’s")).toBe("Jon Jonz Jonz");
    expect(compiled.rewrite("well well-known well‐known")).toBe("wel wel-nohn wel-nohn");
    expect(compiled.rewrite("don don't don’t")).toBe("dawn dohnt dohnt");
    expect(compiled.rewrite("Johnny, wellspring, donor")).toBe("Johnny, wellspring, donor");
  });

  it("matches whitespace-only gaps between phrase tokens and preserves surrounding punctuation/whitespace", () => {
    const compiled = compilePronunciationLexicon([entry("New York", "Noo-York")]);
    expect(compiled.rewrite("  New   York,\nNew\tYork!  ")).toBe("  Noo-York,\nNoo-York!  ");
    expect(compiled.rewrite("New, York and New-York")).toBe("New, York and New-York");
  });

  it("uses leftmost-longest non-overlapping scanning, non-recursive output, and repeated occurrences", () => {
    const compiled = compilePronunciationLexicon([
      entry("New", "N"),
      entry("New York", "NY"),
      entry("York", "Y"),
      entry("foo", "bar"),
      entry("bar", "baz"),
    ]);
    expect(compiled.rewrite("New York, New York; New; York")).toBe("NY, NY; N; Y");
    expect(compiled.rewrite("foo foo bar")).toBe("bar bar baz");
    const overlaps = compilePronunciationLexicon([
      entry("ice", "ICE"),
      entry("ice cream", "ICECREAM"),
      entry("cream", "CREAM"),
    ]);
    expect(overlaps.rewrite("ice cream and ice")).toBe("ICECREAM and ICE");
  });

  it("supports digits in phrases and conservative complete word-run matching for no-space scripts", () => {
    const compiled = compilePronunciationLexicon([
      entry("Room 101", "Room One Oh One"),
      entry("東京", "Toh-kyoh"),
      entry("ไทย", "Thai"),
    ]);
    expect(compiled.rewrite("Room 101, Room 102.")).toBe("Room One Oh One, Room 102.");
    expect(compiled.rewrite("東京、東京都、「東京」。")).toBe("Toh-kyoh、東京都、「Toh-kyoh」。");
    expect(compiled.rewrite("ประเทศไทย")).toBe("ประเทศไทย");
    expect(compiled.rewrite("ไทย")).toBe("Thai");
  });

  it("handles malformed input safely and skips malformed entries", () => {
    const compiled = compilePronunciationLexicon([
      { phrase: "Siobhan", respelling: "Shiv-awn" },
      { phrase: "bad.", respelling: "bad" },
      { phrase: "good", respelling: "bad1" },
      null as unknown as { phrase: string; respelling: string },
    ]);
    const malformed = "Siobhan \uD800 \uDFFF \u0000 !!!";
    expect(() => compiled.rewrite(malformed)).not.toThrow();
    expect(compiled.rewrite(malformed)).toBe("Shiv-awn \uD800 \uDFFF \u0000 !!!");
    expect(compiled.rewrite("")).toBe("");
    expect(compiled.rewrite("   \n\t ")).toBe("   \n\t ");
    expect(() => compilePronunciationLexicon(undefined as never)).not.toThrow();
  });

  it("resolves legacy duplicate normalized keys deterministically independent of input order", () => {
    const older = {
      id: "pronunciation::global::siobhan",
      phrase: "Siobhan",
      respelling: "Old-Respelling",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const newer = {
      id: "pronunciation::global::siobhan",
      phrase: "SIOBHAN",
      respelling: "New-Respelling",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-02T00:00:00.000Z",
    };
    expect(compilePronunciationLexicon([older, newer]).rewrite("Siobhan")).toBe("New-Respelling");
    expect(compilePronunciationLexicon([newer, older]).rewrite("Siobhan")).toBe("New-Respelling");
    const tieA = {
      id: "a",
      phrase: "Term",
      respelling: "Resp-A",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const tieB = {
      id: "b",
      phrase: "term",
      respelling: "Resp-B",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    expect(compilePronunciationLexicon([tieA, tieB]).rewrite("Term")).toBe(
      compilePronunciationLexicon([tieB, tieA]).rewrite("Term"),
    );
  });

  it("breaks legacy duplicate ties by parsed instants rather than timestamp text", () => {
    const earlier = {
      id: "earlier",
      phrase: "Term",
      respelling: "Earlier-Respelling",
      createdAt: "2026-12-01T10:30:00+01:00",
      updatedAt: "2026-12-01T10:30:00+01:00",
    };
    const later = {
      id: "later",
      phrase: "term",
      respelling: "Later-Respelling",
      createdAt: "2026-12-01T10:00:00Z",
      updatedAt: "2026-12-01T10:00:00Z",
    };
    expect(compilePronunciationLexicon([earlier, later]).rewrite("Term")).toBe("Later-Respelling");
    expect(compilePronunciationLexicon([later, earlier]).rewrite("Term")).toBe("Later-Respelling");
  });

  it("provides deterministic cache/version inputs that change only with effective output", () => {
    const a = entry("Siobhan", "Shiv-awn");
    const b = entry("oneiric", "oh-nye-rik");
    const forward = compilePronunciationLexicon([a, b]);
    const reversed = compilePronunciationLexicon([b, a]);
    expect(forward.version).toBe(reversed.version);
    expect(forward.version).toMatch(/^lexicon-v1-2-/);
    const changed = compilePronunciationLexicon([a, { ...b, respelling: "oh-nye-rick" }]);
    expect(changed.version).not.toBe(forward.version);
    const added = compilePronunciationLexicon([a, b, entry("Bachelard", "bah-shuh-lar")]);
    expect(added.version).not.toBe(forward.version);
    expect(compilePronunciationLexicon([a, b]).version).toBe(forward.version);
  });

  it("rewrites within bounded time for large lexicons and long text", () => {
    const letters = (value: number): string => {
      let current = value;
      let result = "";
      do {
        result = String.fromCharCode(97 + (current % 26)) + result;
        current = Math.floor(current / 26) - 1;
      } while (current >= 0);
      return result;
    };
    const entries = Array.from({ length: MAX_PRONUNCIATION_ENTRIES_PER_SCOPE }, (_, index) => ({
      id: pronunciationEntryId(null, `Term ${index}`),
      bookId: null,
      phrase: `Term ${index}`,
      respelling: `Resp-${letters(index)}`,
      createdAt: "2026-12-10T09:30:00.000Z",
      updatedAt: "2026-12-10T09:30:00.000Z",
    }));
    const compiled = compilePronunciationLexicon(entries);
    const text = Array.from({ length: 4000 }, (_, index) => `Term ${index % 2000}.`).join(" ");
    const start = performance.now();
    const rewritten = compiled.rewrite(text);
    const elapsed = performance.now() - start;
    expect(rewritten.startsWith("Resp-a. Resp-b.")).toBe(true);
    expect(rewritten).toContain(`Resp-${letters(1999)}.`);
    expect(elapsed).toBeLessThan(2000);
  });
});
