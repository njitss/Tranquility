import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { SiblingFile } from "./define-rule.ts";
import { repoRoot } from "./file-kinds.ts";
import { tranquilityRules } from "./plugin.ts";

const oxlintBin = join(repoRoot, "node_modules", ".bin", "oxlint");
const pluginPath = fileURLToPath(new URL("./plugin.ts", import.meta.url));

interface OxlintDiagnostic {
  readonly code?: string;
  readonly message?: string;
  readonly filename?: string;
}

interface RuleTarget {
  readonly ruleName: string;
  readonly caseName: string;
  readonly relPath: string;
  readonly absPath: string;
  readonly expectedReports: number;
  readonly expectedMessage?: string;
  readonly expectGoodExample: boolean;
}

const tempWorkspace = mkdtempSync(join(tmpdir(), "tranquility-rules-test-"));

const targets: RuleTarget[] = [];
const overrides: { files: string[]; rules: Record<string, "error"> }[] = [];

const writeWorkspaceFile = (relPath: string, code: string): string => {
  const absPath = join(tempWorkspace, relPath);

  mkdirSync(dirname(absPath), { recursive: true });
  writeFileSync(absPath, code);

  return absPath;
};

const addTarget = (
  ruleName: string,
  bucket: string,
  entry: { file?: string; code: string; siblings?: readonly SiblingFile[] },
  caseName: string,
  expectedReports: number,
  expectedMessage: string | undefined,
  expectGoodExample: boolean,
): void => {
  const defaultFile = tranquilityRules[ruleName]?.contract.file;

  assert.ok(defaultFile, `rule ${ruleName} must declare a default file`);
  const file = entry.file ?? defaultFile;
  const relPath = `${ruleName}/${bucket}/${file}`;
  const absPath = writeWorkspaceFile(relPath, entry.code);

  for (const sibling of entry.siblings ?? []) {
    writeWorkspaceFile(`${ruleName}/${bucket}/${sibling.file}`, sibling.code);
  }

  targets.push({
    ruleName,
    caseName,
    relPath,
    absPath,
    expectedReports,
    ...(expectedMessage === undefined ? {} : { expectedMessage }),
    expectGoodExample,
  });
};

for (const [ruleName, rule] of Object.entries(tranquilityRules)) {
  overrides.push({ files: [`${ruleName}/**`], rules: { [`tranquility/${ruleName}`]: "error" } });

  rule.contract.cases.forEach((entry, index) => {
    addTarget(
      ruleName,
      `case-${index}`,
      entry,
      entry.name,
      entry.reports,
      entry.message,
      entry.reports > 0,
    );
  });

  rule.contract.bypasses.forEach((entry, index) => {
    addTarget(
      ruleName,
      `bypass-${index}`,
      entry,
      `bypass (${entry.status}): ${entry.name}`,
      entry.status === "caught" ? 1 : 0,
      undefined,
      entry.status === "caught",
    );
  });

  const example = rule.contract.examples[0];

  if (example !== undefined) {
    addTarget(
      ruleName,
      "good-example",
      { code: example.code, ...(example.file === undefined ? {} : { file: example.file }) },
      "goodExample",
      0,
      undefined,
      false,
    );
  }
}

const tempConfigPath = join(tempWorkspace, "oxlint.config.json");

writeFileSync(
  tempConfigPath,
  JSON.stringify(
    {
      jsPlugins: [{ name: "tranquility", specifier: pluginPath }],
      categories: {
        correctness: "off",
        suspicious: "off",
        perf: "off",
        pedantic: "off",
        style: "off",
        restriction: "off",
        nursery: "off",
      },
      rules: {},
      overrides,
    },
    null,
    2,
  ),
);

const result = spawnSync(
  oxlintBin,
  ["--format", "json", "--config", tempConfigPath, tempWorkspace],
  { cwd: tempWorkspace, env: process.env, encoding: "utf8" },
);
const stdout = (result.stdout ?? "").trim();
const stderr = (result.stderr ?? "").trim();

assert.ok(
  stdout.length > 0,
  `oxlint produced empty stdout (exit=${result.status}, stderr=${stderr})`,
);

const parsed = JSON.parse(stdout) as { readonly diagnostics?: readonly OxlintDiagnostic[] };
const diagnosticsByFile = new Map<string, OxlintDiagnostic[]>();

for (const diagnostic of parsed.diagnostics ?? []) {
  const filename = (diagnostic.filename ?? "").replaceAll("\\", "/");
  const list = diagnosticsByFile.get(filename);

  if (list === undefined) diagnosticsByFile.set(filename, [diagnostic]);
  else list.push(diagnostic);
}

after(() => {
  rmSync(tempWorkspace, { recursive: true, force: true });
});

describe("tranquility custom oxlint rules", () => {
  for (const [ruleName, rule] of Object.entries(tranquilityRules)) {
    it(`${ruleName} satisfies the rule contract minimums`, () => {
      const fires = rule.contract.cases.filter((entry) => entry.reports > 0);
      const passes = rule.contract.cases.filter((entry) => entry.reports === 0);

      assert.ok(fires.length >= 3, "expected at least 3 firing cases");
      assert.ok(passes.length >= 3, "expected at least 3 passing cases");
      assert.ok(rule.contract.bypasses.length >= 1, "expected at least 1 bypass case");
      assert.ok(rule.contract.examples.length >= 1, "expected a good example");
    });

    for (const target of targets.filter((entry) => entry.ruleName === ruleName)) {
      it(`${ruleName}: ${target.caseName}`, () => {
        const matches = (
          diagnosticsByFile.get(target.absPath.replaceAll("\\", "/")) ??
          diagnosticsByFile.get(target.relPath) ??
          []
        ).filter(
          (diagnostic) =>
            diagnostic.code === `tranquility/${ruleName}` ||
            diagnostic.code === `tranquility(${ruleName})`,
        );

        assert.equal(
          matches.length,
          target.expectedReports,
          matches.map((match) => match.message).join("\n"),
        );

        for (const diagnostic of matches) {
          if (target.expectGoodExample) {
            assert.match(diagnostic.message ?? "", /Good example:/);
          }

          if (target.expectedMessage !== undefined) {
            assert.ok(
              (diagnostic.message ?? "").includes(target.expectedMessage),
              `expected message to include ${JSON.stringify(target.expectedMessage)}, got ${JSON.stringify(diagnostic.message)}`,
            );
          }
        }
      });
    }
  }
});
