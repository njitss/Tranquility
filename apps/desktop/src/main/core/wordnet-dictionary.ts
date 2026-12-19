import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import {
  type DefinitionDictionary,
  type DefinitionLookupResult,
  DefinitionLookupResultSchema,
  normalizeDefinitionTerm,
} from "@tranquility/shared";

const WORDNET_FILES = [
  { indexFile: "index.noun", dataFile: "data.noun" },
  { indexFile: "index.verb", dataFile: "data.verb" },
  { indexFile: "index.adj", dataFile: "data.adj" },
  { indexFile: "index.adv", dataFile: "data.adv" },
] as const;

export interface WordNetDictionaryOptions {
  dictDir?: string;
}

export function resolveWordNetDictDir(): string {
  const require = createRequire(import.meta.url);
  const wordnet = require("wordnet-db") as { path?: string };
  if (!wordnet.path) {
    throw new Error("wordnet-db does not expose a dictionary path.");
  }
  return wordnet.path;
}

function candidateLemmas(normalizedTerm: string): string[] {
  const lemma = normalizedTerm.replace(/\s+/g, "_");
  const candidates = [lemma];
  const add = (candidate: string) => {
    if (candidate.length > 0 && !candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  };

  if (!lemma.includes("_") && !lemma.includes("-") && !lemma.includes("'")) {
    if (lemma.endsWith("ies") && lemma.length > 3) {
      add(`${lemma.slice(0, -3)}y`);
    }
    if (lemma.endsWith("es") && lemma.length > 2) {
      add(lemma.slice(0, -2));
    }
    if (lemma.endsWith("s") && !lemma.endsWith("ss") && lemma.length > 1) {
      add(lemma.slice(0, -1));
    }
    if (lemma.endsWith("ing") && lemma.length > 3) {
      const stem = lemma.slice(0, -3);
      add(stem);
      add(`${stem}e`);
      if (stem.length >= 2 && stem.at(-1) === stem.at(-2)) {
        add(stem.slice(0, -1));
      }
    }
    if (lemma.endsWith("ied") && lemma.length > 3) {
      add(`${lemma.slice(0, -3)}y`);
    }
    if (lemma.endsWith("ed") && lemma.length > 2) {
      const stem = lemma.slice(0, -2);
      add(stem);
      add(`${stem}e`);
      if (stem.length >= 2 && stem.at(-1) === stem.at(-2)) {
        add(stem.slice(0, -1));
      }
    }
    if (lemma.endsWith("ier") && lemma.length > 3) {
      add(`${lemma.slice(0, -3)}y`);
    }
    if (lemma.endsWith("est") && lemma.length > 3) {
      add(`${lemma.slice(0, -3)}y`);
    }
    if (lemma.endsWith("er") && lemma.length > 2) {
      const stem = lemma.slice(0, -2);
      add(stem);
      add(`${stem}e`);
    }
    if (lemma.endsWith("est") && lemma.length > 2) {
      const stem = lemma.slice(0, -3);
      add(stem);
      add(`${stem}e`);
    }
  }

  return candidates;
}

class WordNetDictionary implements DefinitionDictionary {
  private readonly configuredDictDir?: string;
  private resolvedDictDir: string | null = null;
  private readonly indexCache = new Map<string, Map<string, string[]>>();
  private readonly dataCache = new Map<string, Map<string, string>>();

  constructor(options: WordNetDictionaryOptions) {
    this.configuredDictDir = options.dictDir;
  }

  private getDictDir(): string {
    if (!this.resolvedDictDir) {
      this.resolvedDictDir = this.configuredDictDir ?? resolveWordNetDictDir();
    }
    return this.resolvedDictDir;
  }

  private loadIndex(fileName: string): Map<string, string[]> {
    const cached = this.indexCache.get(fileName);
    if (cached) {
      return cached;
    }
    const entries = new Map<string, string[]>();
    const lines = readFileSync(join(this.getDictDir(), fileName), "utf8").split("\n");
    for (const line of lines) {
      if (!line || line.startsWith(" ")) {
        continue;
      }
      const tokens = line.split(/\s+/);
      if (tokens.length < 11) {
        continue;
      }
      const lemma = tokens[0];
      const synsetCount = Number(tokens[2]);
      const pointerCount = Number(tokens[3]);
      if (!lemma || !Number.isInteger(synsetCount) || !Number.isInteger(pointerCount)) {
        continue;
      }
      const offsets = tokens
        .slice(4 + pointerCount + 2, 4 + pointerCount + 2 + synsetCount)
        .filter((token) => /^\d{8}$/.test(token));
      if (offsets.length > 0) {
        entries.set(lemma, offsets);
      }
    }
    this.indexCache.set(fileName, entries);
    return entries;
  }

  private loadData(fileName: string): Map<string, string> {
    const cached = this.dataCache.get(fileName);
    if (cached) {
      return cached;
    }
    const entries = new Map<string, string>();
    const lines = readFileSync(join(this.getDictDir(), fileName), "utf8").split("\n");
    for (const line of lines) {
      const offset = line.slice(0, 8);
      if (!/^\d{8}$/.test(offset) || line[8] !== " ") {
        continue;
      }
      const glossIndex = line.indexOf(" | ");
      if (glossIndex === -1) {
        continue;
      }
      const gloss = line.slice(glossIndex + 3).trim();
      if (gloss) {
        entries.set(offset, gloss);
      }
    }
    this.dataCache.set(fileName, entries);
    return entries;
  }

  async lookup(term: string): Promise<DefinitionLookupResult> {
    const normalized = normalizeDefinitionTerm(term);
    for (const candidate of candidateLemmas(normalized)) {
      for (const { indexFile, dataFile } of WORDNET_FILES) {
        const offsets = this.loadIndex(indexFile).get(candidate);
        if (!offsets) {
          continue;
        }
        const data = this.loadData(dataFile);
        for (const offset of offsets) {
          const definition = data.get(offset);
          if (definition) {
            return DefinitionLookupResultSchema.parse({
              status: "found",
              term: normalized,
              definition,
            });
          }
        }
      }
    }
    return DefinitionLookupResultSchema.parse({
      status: "not-found",
      term: normalized,
      definition: null,
    });
  }
}

export function createWordNetDictionary(
  options: WordNetDictionaryOptions = {},
): DefinitionDictionary {
  return new WordNetDictionary(options);
}
