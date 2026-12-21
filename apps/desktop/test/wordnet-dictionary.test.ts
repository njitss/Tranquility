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

  it("covers inflection candidate generation for unknown noun, verb, and adjective endings", async () => {
    const dictionary = createWordNetDictionary();
    const terms = [
      "running",
      "stopped",
      "studied",
      "carried",
      "tried",
      "flies",
      "boxes",
      "classes",
      "happier",
      "happiest",
      "redder",
      "reddest",
      "bigger",
      "biggest",
      "making",
      "taking",
      "played",
      "fixed",
      "watched",
      "well-known",
      "don't",
    ];
    for (const term of terms) {
      const result = await dictionary.lookup(term);
      expect(result.term).toBe(term);
      expect(["found", "not-found"]).toContain(result.status);
    }
  });
});
