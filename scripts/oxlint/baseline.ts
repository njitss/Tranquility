import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BASELINE_RELATIVE_PATH, type BaselineFile, baselineFilePath } from "./baseline-store.ts";
import { repoPath, repoRoot } from "./file-kinds.ts";
import { tranquilityRules } from "./plugin.ts";

interface OxlintDiagnostic {
  readonly code?: string;
  readonly filename?: string;
}

interface CliOptions {
  readonly mode: "check" | "update";
  readonly root: string;
  readonly config: string;
  readonly baseline: string;
}

const parseArgs = (args: readonly string[]): CliOptions => {
  let check = false;
  let update = false;
  let root = repoRoot;
  let config: string | undefined;
  let baseline: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === "--check") check = true;
    else if (arg === "--update") update = true;
    else if (arg === "--root" && args[index + 1] !== undefined) {
      root = resolve(args[index + 1] ?? "");
      index += 1;
    } else if (arg === "--config" && args[index + 1] !== undefined) {
      config = resolve(args[index + 1] ?? "");
      index += 1;
    } else if (arg === "--baseline" && args[index + 1] !== undefined) {
      baseline = resolve(args[index + 1] ?? "");
      index += 1;
    } else {
      throw new Error(
        `unknown argument ${arg ?? ""}; usage: baseline.ts (--check|--update) [--root <dir>] [--config <file>] [--baseline <file>]`,
      );
    }
  }

  if (check === update) {
    throw new Error("baseline.ts requires exactly one of --check or --update");
  }

  return {
    mode: check ? "check" : "update",
    root,
    config: config ?? join(root, "oxlint.config.ts"),
    baseline: baseline ?? baselineFilePath(root),
  };
};

const ruleIdFromCode = (code: string | undefined): string | undefined => {
  if (code === undefined) return undefined;
  if (code.startsWith("tranquility/")) return code;

  const matched = /^tranquility\(([^)]+)\)$/u.exec(code);

  return matched?.[1] === undefined ? undefined : `tranquility/${matched[1]}`;
};

const oxlintBinary = join(repoRoot, "node_modules", ".bin", "oxlint");

const currentCounts = (options: CliOptions): Record<string, Record<string, number>> => {
  if (!existsSync(options.config)) {
    throw new Error(`Oxlint config not found: ${options.config}`);
  }

  const result = spawnSync(oxlintBinary, ["--format", "json", "--config", options.config, "."], {
    cwd: options.root,
    env: { ...process.env, TRANQUILITY_BASELINE: "off" },
    encoding: "utf8",
  });
  const stdout = (result.stdout ?? "").trim();
  const stderr = (result.stderr ?? "").trim();

  if (stdout.length === 0) {
    throw new Error(`oxlint produced no JSON output (exit=${result.status}, stderr=${stderr})`);
  }

  const parsed = JSON.parse(stdout) as { readonly diagnostics?: readonly OxlintDiagnostic[] };
  const counts: Record<string, Record<string, number>> = {};

  for (const diagnostic of parsed.diagnostics ?? []) {
    const ruleId = ruleIdFromCode(diagnostic.code);

    if (ruleId === undefined || diagnostic.filename === undefined) continue;

    const file = repoPath(diagnostic.filename);
    counts[ruleId] ??= {};
    counts[ruleId][file] = (counts[ruleId][file] ?? 0) + 1;
  }

  return counts;
};

const sortedRecord = <T>(record: Record<string, T>): Record<string, T> =>
  Object.fromEntries(
    Object.entries(record).toSorted(([left], [right]) => left.localeCompare(right)),
  );

const normalizeBaseline = (baseline: BaselineFile): BaselineFile => ({
  version: 1,
  rules: Object.fromEntries(
    Object.entries(baseline.rules)
      .toSorted(([left], [right]) => left.localeCompare(right))
      .map(([rule, files]) => [rule, sortedRecord(files)]),
  ),
});

const readBaseline = (path: string, allowMissing: boolean): BaselineFile => {
  if (!existsSync(path)) {
    if (allowMissing) return { version: 1, rules: {} };
    throw new Error(`Baseline file not found: ${path}`);
  }

  return JSON.parse(readFileSync(path, "utf8")) as BaselineFile;
};

const checkBaseline = (
  baseline: BaselineFile,
  counts: Record<string, Record<string, number>>,
  root: string,
  baselinePath: string,
): readonly string[] => {
  const errors: string[] = [];
  const knownRules = new Set(Object.keys(tranquilityRules).map((name) => `tranquility/${name}`));
  let entries = 0;

  for (const [ruleId, files] of Object.entries(baseline.rules)) {
    if (!knownRules.has(ruleId)) {
      errors.push(`missing rule: ${ruleId} is not registered by the tranquility plugin`);
      continue;
    }

    const actual = counts[ruleId] ?? {};

    for (const [file, allowed] of Object.entries(files)) {
      entries += 1;

      if (!existsSync(join(root, file))) {
        errors.push(`stale entry for deleted file: ${ruleId} ${file} (allowed ${allowed})`);
        continue;
      }

      const found = actual[file] ?? 0;

      if (found > allowed) {
        errors.push(`raised: ${ruleId} ${file} allows ${allowed}, found ${found}`);
      } else if (found < allowed) {
        errors.push(`stale: ${ruleId} ${file} allows ${allowed}, found ${found}; run --update`);
      }
    }

    for (const [file, found] of Object.entries(actual)) {
      if (found > 0 && files[file] === undefined) {
        errors.push(`not in baseline: ${ruleId} ${file} found ${found}`);
      }
    }
  }

  for (const [ruleId, files] of Object.entries(counts)) {
    if (baseline.rules[ruleId] !== undefined) continue;

    for (const [file, found] of Object.entries(files)) {
      if (found > 0) {
        errors.push(`not in baseline: ${ruleId} ${file} found ${found}`);
      }
    }
  }

  if (errors.length === 0) {
    console.log(
      `baseline: ${entries} ${entries === 1 ? "entry matches" : "entries match"} (${baselinePath})`,
    );
  }

  return errors;
};

const updateBaseline = (
  baseline: BaselineFile,
  counts: Record<string, Record<string, number>>,
  root: string,
): { readonly next: BaselineFile; readonly lowered: number; readonly removed: number } => {
  const nextRules: Record<string, Record<string, number>> = {};
  let lowered = 0;
  let removed = 0;

  for (const [ruleId, files] of Object.entries(baseline.rules)) {
    const actual = counts[ruleId] ?? {};
    const kept: Record<string, number> = {};

    for (const [file, allowed] of Object.entries(files)) {
      if (!existsSync(join(root, file))) {
        removed += 1;
        continue;
      }

      const found = actual[file] ?? 0;

      if (found === 0) {
        removed += 1;
        continue;
      }

      if (found < allowed) {
        kept[file] = found;
        lowered += 1;
      } else {
        kept[file] = allowed;
      }
    }

    if (Object.keys(kept).length > 0) nextRules[ruleId] = kept;
  }

  return {
    next: normalizeBaseline({ version: 1, rules: nextRules }),
    lowered,
    removed,
  };
};

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  try {
    const options = parseArgs(process.argv.slice(2));

    if (options.mode === "check") {
      const baseline = readBaseline(options.baseline, false);
      const counts = currentCounts(options);
      const errors = checkBaseline(baseline, counts, options.root, options.baseline);

      if (errors.length > 0) {
        for (const error of errors) console.error(error);
        process.exit(1);
      }
    } else {
      const baseline = readBaseline(options.baseline, true);
      const counts = currentCounts(options);
      const result = updateBaseline(baseline, counts, options.root);

      writeFileSync(
        options.baseline,
        `${JSON.stringify(normalizeBaseline(result.next), null, 2)}\n`,
      );
      console.log(
        `baseline updated: lowered ${result.lowered}, removed ${result.removed} (${options.baseline})`,
      );
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

export { checkBaseline, currentCounts, parseArgs, readBaseline, updateBaseline };
export type { CliOptions };
export { BASELINE_RELATIVE_PATH, dirname };
