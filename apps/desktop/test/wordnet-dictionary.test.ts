import { describe, expect, it } from "vitest";
import { createWordNetDictionary } from "../src/main/core/wordnet-dictionary.js";

describe("createWordNetDictionary", () => {
  it("looks up normalized words and simple inflections offline", async () => {
    const dictionary = createWordNetDictionary();

    expect(await dictionary.lookup("  Reflection, ")).toEqual({
      status: "found",
      term: "reflection",
      definition: expect.stringMatching(/calm, lengthy, intent consideration/i),
    });

    expect(await dictionary.lookup("Reflections")).toMatchObject({
      status: "found",
      term: "reflections",
      definition: expect.stringMatching(/consideration/i),
    });
  });

  it("finds small single-sense entries from WordNet index files", async () => {
    const dictionary = createWordNetDictionary();

    expect(await dictionary.lookup("Abacus")).toEqual({
      status: "found",
      term: "abacus",
      definition: expect.stringMatching(/tablet placed horizontally/i),
    });
    expect(await dictionary.lookup("serendipity")).toEqual({
      status: "found",
      term: "serendipity",
      definition: expect.stringMatching(
        /good luck in making unexpected and fortunate discoveries/i,
      ),
    });
  });

  it("resolves plural and comparative/superlative inflections to the right lemmas", async () => {
    const dictionary = createWordNetDictionary();

    expect(await dictionary.lookup("pies")).toMatchObject({
      status: "found",
      term: "pies",
      definition: expect.stringMatching(/dish baked in pastry/i),
    });
    expect(await dictionary.lookup("ties")).toMatchObject({
      status: "found",
      term: "ties",
      definition: expect.stringMatching(/neckwear consisting/i),
    });
    expect(await dictionary.lookup("lies")).toMatchObject({
      status: "found",
      term: "lies",
      definition: expect.stringMatching(/statement that deviates/i),
    });
    expect(await dictionary.lookup("happiest")).toMatchObject({
      status: "found",
      term: "happiest",
      definition: expect.stringMatching(/marked by joy or pleasure/i),
    });
    expect(await dictionary.lookup("biggest")).toMatchObject({
      status: "found",
      term: "biggest",
      definition: expect.stringMatching(/above average in size/i),
    });
  });

  it("keeps primary sense ordering independent of previously cached senses", async () => {
    const cachedDictionary = createWordNetDictionary();
    const freshDictionary = createWordNetDictionary();

    expect(await cachedDictionary.lookup("abdomen")).toMatchObject({
      status: "found",
      term: "abdomen",
      definition: expect.stringMatching(/region of the body/i),
    });

    const cachedStomach = await cachedDictionary.lookup("stomach");
    expect(cachedStomach).toMatchObject({
      status: "found",
      term: "stomach",
      definition: expect.stringMatching(/principal organ of digestion/i),
    });
    expect(cachedStomach).toEqual(await freshDictionary.lookup("stomach"));
  });

  it("looks up normalized multi-word phrases using underscore lemmas", async () => {
    const dictionary = createWordNetDictionary();

    expect(await dictionary.lookup("  Living   Thing  ")).toEqual({
      status: "found",
      term: "living thing",
      definition: expect.stringMatching(/living \(or once living\) entity/i),
    });
  });

  it("returns clean not-found results for unknown terms and rejects blank input", async () => {
    const dictionary = createWordNetDictionary();

    expect(await dictionary.lookup("  Zxyzzyblarg, ")).toEqual({
      status: "not-found",
      term: "zxyzzyblarg",
      definition: null,
    });
    await expect(dictionary.lookup("   ")).rejects.toThrow();
  });

  it("resolves noun, verb, and adjective inflections and preserves punctuation terms", async () => {
    const dictionary = createWordNetDictionary();
    const cases: Array<{ term: string; definition: RegExp | null }> = [
      { term: "running", definition: /play in which a player attempts to carry the ball/i },
      { term: "stopped", definition: /blocked/i },
      { term: "studied", definition: /conscious design or premeditation/i },
      { term: "carried", definition: /act of carrying something/i },
      { term: "tried", definition: /tested and proved useful or correct/i },
      { term: "flies", definition: /space over the stage/i },
      { term: "boxes", definition: /rectangular.*container/i },
      { term: "classes", definition: /things sharing a common attribute/i },
      { term: "happier", definition: /joy or pleasure/i },
      { term: "redder", definition: /red color or pigment/i },
      { term: "reddest", definition: /red color or pigment/i },
      { term: "bigger", definition: /large or big relative to something else/i },
      { term: "making", definition: /act that results in something coming to be/i },
      { term: "taking", definition: /act of someone who picks up or takes something/i },
      { term: "played", definition: /games.*engaged in/i },
      { term: "fixed", definition: /unchanging value/i },
      { term: "watched", definition: /portable timepiece/i },
      { term: "well-known", definition: /widely or fully known/i },
      { term: "don't", definition: null },
    ];
    for (const entry of cases) {
      const result = await dictionary.lookup(entry.term);
      expect(result.term).toBe(entry.term);
      if (entry.definition === null) {
        expect(result).toEqual({ status: "not-found", term: entry.term, definition: null });
      } else {
        expect(result.status).toBe("found");
        expect(result.definition).toMatch(entry.definition);
      }
    }
  });
});
