import { readFile } from "node:fs/promises";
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
  const addWithoutDoubledConsonant = (stem: string) => {
    if (stem.length >= 3 && stem.at(-1) === stem.at(-2)) {
      add(stem.slice(0, -1));
    }
  };

  if (!lemma.includes("_") && !lemma.includes("-") && !lemma.includes("'")) {
    if (lemma.endsWith("s") && !lemma.endsWith("ss") && lemma.length > 1) {
      add(lemma.slice(0, -1));
    }
    if (lemma.endsWith("ies") && lemma.length > 3) {
      add(`${lemma.slice(0, -3)}y`);
    }
    if (lemma.endsWith("es") && lemma.length > 2) {
      add(lemma.slice(0, -2));
    }
    if (lemma.endsWith("ing") && lemma.length > 3) {
      const stem = lemma.slice(0, -3);
      add(stem);
      addWithoutDoubledConsonant(stem);
      add(`${stem}e`);
    }
    if (lemma.endsWith("ied") && lemma.length > 3) {
      add(`${lemma.slice(0, -3)}y`);
    }
    if (lemma.endsWith("ed") && lemma.length > 2) {
      const stem = lemma.slice(0, -2);
      add(stem);
      addWithoutDoubledConsonant(stem);
      add(`${stem}e`);
    }
    const endsWithIest = lemma.endsWith("iest") && lemma.length > 4;
    if (endsWithIest) {
      add(`${lemma.slice(0, -4)}y`);
    }
    if (lemma.endsWith("ier") && lemma.length > 3) {
      add(`${lemma.slice(0, -3)}y`);
    }
    if (lemma.endsWith("est") && !endsWithIest && lemma.length > 3) {
      const stem = lemma.slice(0, -3);
      add(stem);
      addWithoutDoubledConsonant(stem);
      add(`${stem}e`);
    }
    if (lemma.endsWith("er") && lemma.length > 3) {
      const stem = lemma.slice(0, -2);
      add(stem);
      addWithoutDoubledConsonant(stem);
      add(`${stem}e`);
    }
  }

  return candidates;
}

class WordNetDictionary implements DefinitionDictionary {
  private readonly configuredDictDir?: string;
  private resolvedDictDir: string | null = null;
  private readonly indexCache = new Map<string, Promise<Map<string, string[]>>>();
  private readonly definitionCache = new Map<string, string>();

  constructor(options: WordNetDictionaryOptions) {
    this.configuredDictDir = options.dictDir;
  }

  private getDictDir(): string {
    if (!this.resolvedDictDir) {
      this.resolvedDictDir = this.configuredDictDir ?? resolveWordNetDictDir();
    }
    return this.resolvedDictDir;
  }

  private async readIndex(fileName: string): Promise<Map<string, string[]>> {
    const entries = new Map<string, string[]>();
    const content = await readFile(join(this.getDictDir(), fileName), "utf8");
    for (const line of content.split("\n")) {
      if (!line || line.startsWith(" ")) {
        continue;
      }
      const tokens = line.split(/\s+/);
      if (tokens.length < 7) {
        continue;
      }
      const lemma = tokens[0];
      const synsetCount = Number(tokens[2]);
      const pointerCount = Number(tokens[3]);
      if (
        !lemma ||
        !Number.isInteger(synsetCount) ||
        !Number.isInteger(pointerCount) ||
        synsetCount < 1 ||
        pointerCount < 0
      ) {
        continue;
      }
      const offsets = tokens
        .slice(4 + pointerCount + 2, 4 + pointerCount + 2 + synsetCount)
        .filter((token) => /^\d{8}$/.test(token));
      if (offsets.length > 0) {
        entries.set(lemma, offsets);
      }
    }
    return entries;
  }

  private loadIndex(fileName: string): Promise<Map<string, string[]>> {
    const cached = this.indexCache.get(fileName);
    if (cached) {
      return cached;
    }
    const promise = this.readIndex(fileName).catch((error: unknown) => {
      this.indexCache.delete(fileName);
      throw error;
    });
    this.indexCache.set(fileName, promise);
    return promise;
  }

  private async findDefinition(
    dataFile: string,
    offsets: readonly string[],
  ): Promise<string | null> {
    const cacheKeys = offsets.map((offset) => `${dataFile}:${offset}`);
    for (const cacheKey of cacheKeys) {
      const cached = this.definitionCache.get(cacheKey);
      if (cached) {
        return cached;
      }
    }

    const content = await readFile(join(this.getDictDir(), dataFile), "utf8");
    for (let index = 0; index < offsets.length; index += 1) {
      const offset = offsets[index];
      const cacheKey = cacheKeys[index];
      if (!offset || !cacheKey) {
        continue;
      }
      const markerIndex = content.indexOf(`\n${offset} `);
      if (markerIndex === -1) {
        continue;
      }
      const lineStart = markerIndex + 1;
      const lineEnd = content.indexOf("\n", lineStart);
      const line = content.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
      const glossIndex = line.indexOf(" | ");
      if (glossIndex === -1) {
        continue;
      }
      const gloss = line.slice(glossIndex + 3).trim();
      if (gloss) {
        this.definitionCache.set(cacheKey, gloss);
        return gloss;
      }
    }
    return null;
  }

  async lookup(term: string): Promise<DefinitionLookupResult> {
    const normalized = normalizeDefinitionTerm(term);
    for (const candidate of candidateLemmas(normalized)) {
      for (const { indexFile, dataFile } of WORDNET_FILES) {
        const offsets = (await this.loadIndex(indexFile)).get(candidate);
        if (!offsets) {
          continue;
        }
        const definition = await this.findDefinition(dataFile, offsets);
        if (definition) {
          return DefinitionLookupResultSchema.parse({
            status: "found",
            term: normalized,
            definition,
          });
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
