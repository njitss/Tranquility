import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { repoRoot } from "./file-kinds.ts";
import { TS_DIRECTIVE, commentBody, parseSuppression } from "./suppression.ts";

export type EscapeKind = "oxlint" | "ts-directive";

export interface TypedEscape {
  readonly kind: EscapeKind;
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly reason: string;
}

export interface UnparseableEscape {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly problem: string;
}

export interface ScanResult {
  readonly escapes: readonly TypedEscape[];
  readonly unparseable: readonly UnparseableEscape[];
}

const IGNORED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  "out",
  "test-results",
  "playwright-report",
  ".venv",
  "generated",
  "vendor",
  ".turbo",
]);

const SOURCE_EXTENSION = /\.(?:[cm]?[jt]sx?)$/u;

const sourceFiles = (dir: string): string[] => {
  const found: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".eslintrc") continue;

    const path = join(dir, entry.name);

    if (entry.isDirectory()) {
      if (IGNORED_DIRECTORIES.has(entry.name)) continue;
      found.push(...sourceFiles(path));
      continue;
    }

    if (!entry.isFile() || !SOURCE_EXTENSION.test(entry.name) || entry.name.endsWith(".d.ts")) {
      continue;
    }

    found.push(path);
  }

  return found.toSorted();
};

const lineAt = (text: string, position: number): number => {
  let line = 1;

  for (let index = 0; index < position; index += 1) {
    if (text[index] === "\n") line += 1;
  }

  return line;
};

const singleLine = (text: string): string => text.replaceAll(/\s+/gu, " ").trim();

type ScannerComment = { readonly text: string; readonly position: number };

const commentsIn = (file: string, text: string): readonly ScannerComment[] => {
  const variant =
    file.endsWith(".tsx") || file.endsWith(".jsx") || file.endsWith(".mts")
      ? ts.LanguageVariant.JSX
      : ts.LanguageVariant.Standard;
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, variant, text);
  const comments: ScannerComment[] = [];
  let token = scanner.scan();

  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      comments.push({ text: scanner.getTokenText(), position: scanner.getTokenPos() });
    }

    token = scanner.scan();
  }

  return comments;
};

export const scanSource = (path: string, text: string): ScanResult => {
  const file = path.replaceAll("\\", "/");
  const escapes: TypedEscape[] = [];
  const unparseable: UnparseableEscape[] = [];

  for (const comment of commentsIn(file, text)) {
    const body = commentBody(comment.text);
    const line = lineAt(text, comment.position);
    const parsed = parseSuppression(body);

    if (parsed.kind === "invalid") {
      unparseable.push({
        file,
        line,
        text: singleLine(comment.text),
        problem: parsed.problem,
      });
      continue;
    }

    if (parsed.kind === "valid") {
      for (const rule of parsed.rules) {
        escapes.push({ kind: "oxlint", file, line, rule, reason: singleLine(parsed.reason) });
      }
      continue;
    }

    if (TS_DIRECTIVE.test(body)) {
      const [, ...rest] = body.split(/\s+/u);
      const reason = rest
        .join(" ")
        .replace(/^--\s*/u, "")
        .trim();

      escapes.push({
        kind: "ts-directive",
        file,
        line,
        rule: "ts-directive",
        reason: reason.length > 0 ? singleLine(reason) : "(no reason)",
      });
    }
  }

  return { escapes, unparseable };
};

export const scanRepository = (root: string): ScanResult => {
  const escapes: TypedEscape[] = [];
  const unparseable: UnparseableEscape[] = [];

  for (const absolute of sourceFiles(root)) {
    const file = relative(root, absolute).replaceAll("\\", "/");
    const result = scanSource(file, readFileSync(absolute, "utf8"));

    escapes.push(...result.escapes);
    unparseable.push(...result.unparseable);
  }

  return { escapes, unparseable };
};

const markdownCell = (text: string): string => text.replaceAll("|", "\\|");

export const formatEscapes = (escapes: readonly TypedEscape[]): string => {
  const byRule = new Map<string, TypedEscape[]>();

  for (const escape of escapes.toSorted(
    (left, right) => left.file.localeCompare(right.file) || left.line - right.line,
  )) {
    byRule.set(escape.rule, [...(byRule.get(escape.rule) ?? []), escape]);
  }

  const ruleCount = `${byRule.size} ${byRule.size === 1 ? "rule" : "rules"}`;
  const sections = [...byRule]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([rule, ruleEscapes]) =>
      [
        `## ${rule} (${ruleEscapes.length})`,
        "",
        "| Location | Reason |",
        "| --- | --- |",
        ...ruleEscapes.map(
          (escape) => `| \`${escape.file}:${escape.line}\` | ${markdownCell(escape.reason)} |`,
        ),
      ].join("\n"),
    );

  return [`## Typed escapes: ${escapes.length} in ${ruleCount}`, ...sections].join("\n\n");
};

interface CliOptions {
  readonly root: string;
  readonly json: boolean;
}

const parseArgs = (args: readonly string[]): CliOptions => {
  let root = repoRoot;
  let json = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === "--json") json = true;
    else if (arg === "--root" && args[index + 1] !== undefined) {
      root = resolve(args[index + 1] ?? "");
      index += 1;
    } else {
      throw new Error(`unknown argument ${arg ?? ""}; usage: escapes.ts [--root <dir>] [--json]`);
    }
  }

  return { root, json };
};

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const result = scanRepository(options.root);

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatEscapes(result.escapes));
    }

    for (const entry of result.unparseable) {
      console.error(`${entry.file}:${entry.line}  ${entry.problem}: ${entry.text}`);
    }

    if (result.unparseable.length > 0) process.exit(1);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

export { parseArgs as parseEscapesArgs };
