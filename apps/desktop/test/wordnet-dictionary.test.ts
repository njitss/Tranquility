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
});
