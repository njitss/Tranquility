import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface BaselineFile {
  readonly version: 1;
  readonly rules: Record<string, Record<string, number>>;
}

export const BASELINE_RELATIVE_PATH = "scripts/oxlint/baselines.json";

const cache = new Map<string, BaselineFile | null>();

export const baselineFilePath = (cwd: string): string => join(cwd, BASELINE_RELATIVE_PATH);

export const loadBaseline = (cwd: string): BaselineFile | null => {
  if (cache.has(cwd)) return cache.get(cwd) ?? null;

  const path = baselineFilePath(cwd);

  if (!existsSync(path)) {
    cache.set(cwd, null);
    return null;
  }

  const parsed = JSON.parse(readFileSync(path, "utf8")) as BaselineFile;

  cache.set(cwd, parsed);
  return parsed;
};

/** The allowed count for a rule/file, or null when no baseline entry applies. */
export const baselineLimit = (ruleId: string, path: string, cwd: string): number | null => {
  if (process.env.TRANQUILITY_BASELINE === "off") return null;

  const baseline = loadBaseline(cwd);
  const count = baseline?.rules[ruleId]?.[path];

  return typeof count === "number" ? count : null;
};
