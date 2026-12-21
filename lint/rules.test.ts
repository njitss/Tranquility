import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import plugin from "./plugin.ts";

const pluginPath = fileURLToPath(new URL("./plugin.ts", import.meta.url));
const repoRoot = resolve(dirname(pluginPath), "..");
const oxlintBin = join(repoRoot, "node_modules", ".bin", "oxlint");
const ruleNames = Object.keys(plugin.rules);

interface RuleCase {
  readonly rule: string;
  readonly name: string;
  readonly file: string;
  readonly code: string;
  readonly reports: number;
  readonly message?: string;
}

const cases: readonly RuleCase[] = [
  {
    rule: "no-transition-all",
    name: "plain transition-all utility",
    file: "src/button.ts",
    code: 'export const buttonClass = "transition-all duration-state-change";',
    reports: 1,
    message: "transition-all",
  },
  {
    rule: "no-transition-all",
    name: "variant transition-all utility",
    file: "src/button.ts",
    code: 'export const buttonClass = "hover:transition-all duration-state-change";',
    reports: 1,
  },
  {
    rule: "no-transition-all",
    name: "important transition-all utilities",
    file: "src/button.ts",
    code: 'export const buttonClass = "!transition-all hover:!transition-all";',
    reports: 2,
  },
  {
    rule: "no-transition-all",
    name: "embedded in a template string",
    file: "src/button.ts",
    code: "export const buttonClass = `flex transition-all duration-state-change`;",
    reports: 1,
  },
  {
    rule: "no-transition-all",
    name: "named transition properties",
    file: "src/button.ts",
    code: 'export const buttonClass = "transition-colors transition-transform duration-state-change";',
    reports: 0,
  },
  {
    rule: "prefer-dvh",
    name: "screen-height utility",
    file: "src/shell.ts",
    code: 'export const shellClass = "relative h-screen overflow-hidden";',
    reports: 1,
    message: "h-screen",
  },
  {
    rule: "prefer-dvh",
    name: "min and max screen-height utilities",
    file: "src/shell.ts",
    code: 'export const shellClass = "min-h-screen max-h-screen";',
    reports: 2,
  },
  {
    rule: "prefer-dvh",
    name: "arbitrary class containing 100vh",
    file: "src/shell.ts",
    code: 'export const popoverClass = "max-h-[min(32rem,calc(100vh-5rem))] overflow-y-auto";',
    reports: 1,
    message: "100vh",
  },
  {
    rule: "prefer-dvh",
    name: "inline style containing 100vh",
    file: "src/shell.ts",
    code: 'export const style = { maxHeight: "calc(100vh - 2rem)" };',
    reports: 1,
  },
  {
    rule: "prefer-dvh",
    name: "variant screen-height utility",
    file: "src/shell.ts",
    code: 'export const shellClass = "md:min-h-screen";',
    reports: 1,
  },
  {
    rule: "prefer-dvh",
    name: "dynamic viewport utilities",
    file: "src/shell.ts",
    code: 'export const shellClass = "h-dvh min-h-dvh max-h-dvh";',
    reports: 0,
  },
  {
    rule: "prefer-dvh",
    name: "arbitrary class using 100dvh",
    file: "src/shell.ts",
    code: 'export const popoverClass = "max-h-[min(32rem,calc(100dvh-5rem))]";',
    reports: 0,
  },
  {
    rule: "prefer-dvh",
    name: "inline style using 100dvh",
    file: "src/shell.ts",
    code: 'export const style = { maxHeight: "calc(100dvh - 2rem)" };',
    reports: 0,
  },
  {
    rule: "focus-visible",
    name: "focus ring utilities",
    file: "src/control.ts",
    code: 'export const controlClass = "focus:ring-2 focus:ring-primary";',
    reports: 2,
    message: "focus-visible:",
  },
  {
    rule: "focus-visible",
    name: "focus outline utilities",
    file: "src/control.ts",
    code: 'export const controlClass = "focus:outline-2 focus:outline-primary";',
    reports: 2,
  },
  {
    rule: "focus-visible",
    name: "stacked variant focus ring",
    file: "src/control.ts",
    code: 'export const controlClass = "dark:focus:ring-2";',
    reports: 1,
  },
  {
    rule: "focus-visible",
    name: "variant focus ring in a template string",
    file: "src/control.ts",
    code: "export const controlClass = `focus:ring-2 ${extra}`;",
    reports: 1,
  },
  {
    rule: "focus-visible",
    name: "focus-visible ring and outline utilities",
    file: "src/control.ts",
    code: 'export const controlClass = "focus-visible:ring-2 focus-visible:outline-2";',
    reports: 0,
  },
  {
    rule: "focus-visible",
    name: "explicit focus resets",
    file: "src/control.ts",
    code: 'export const controlClass = "focus:outline-none focus:ring-0";',
    reports: 0,
  },
  {
    rule: "focus-visible",
    name: "non-ring focus utilities",
    file: "src/control.ts",
    code: 'export const controlClass = "focus:border-primary";',
    reports: 0,
  },
  {
    rule: "required-dialog-title",
    name: "native dialog without a title",
    file: "src/dialog.tsx",
    code: "export const dialog = <dialog open />;",
    reports: 1,
    message: "missing an accessible title",
  },
  {
    rule: "required-dialog-title",
    name: "role dialog without a title",
    file: "src/dialog.tsx",
    code: 'export const dialog = <div role="dialog" aria-modal="true" />;',
    reports: 1,
  },
  {
    rule: "required-dialog-title",
    name: "role alertdialog without a title",
    file: "src/dialog.tsx",
    code: 'export const dialog = <div role="alertdialog" className="modal" />;',
    reports: 1,
  },
  {
    rule: "required-dialog-title",
    name: "Modal component without a title",
    file: "src/dialog.tsx",
    code: "export const dialog = <Modal open onOpenChange={() => {}} />;",
    reports: 1,
  },
  {
    rule: "required-dialog-title",
    name: "empty aria-label",
    file: "src/dialog.tsx",
    code: 'export const dialog = <Modal open onOpenChange={() => {}} aria-label="   " />;',
    reports: 1,
  },
  {
    rule: "required-dialog-title",
    name: "conditional role expression without a title",
    file: "src/dialog.tsx",
    code: 'export const dialog = <div role={active ? "dialog" : "alertdialog"} />;',
    reports: 1,
  },
  {
    rule: "required-dialog-title",
    name: "Modal with aria-label",
    file: "src/dialog.tsx",
    code: 'export const dialog = <Modal open onOpenChange={() => {}} aria-label="Edit Book Details" />;',
    reports: 0,
  },
  {
    rule: "required-dialog-title",
    name: "Modal with aria-labelledby",
    file: "src/dialog.tsx",
    code: 'export const dialog = <Modal open onOpenChange={() => {}} aria-labelledby="edit-title" />;',
    reports: 0,
  },
  {
    rule: "required-dialog-title",
    name: "native dialog with aria-label",
    file: "src/dialog.tsx",
    code: 'export const dialog = <dialog open aria-label="Settings" />;',
    reports: 0,
  },
  {
    rule: "required-dialog-title",
    name: "role alertdialog with aria-label",
    file: "src/dialog.tsx",
    code: 'export const dialog = <div role="alertdialog" aria-label="Delete" />;',
    reports: 0,
  },
  {
    rule: "no-clickable-div",
    name: "div onClick",
    file: "src/action.tsx",
    code: 'export const clickable = <div onClick={() => {}} className="row" />;',
    reports: 1,
    message: "not an interactive element",
  },
  {
    rule: "no-clickable-div",
    name: "span onClick",
    file: "src/action.tsx",
    code: "export const clickable = <span onClick={onClick}>Chip</span>;",
    reports: 1,
  },
  {
    rule: "no-clickable-div",
    name: "li onClick",
    file: "src/action.tsx",
    code: "export const clickable = <li onClick={() => {}}>Item</li>;",
    reports: 1,
  },
  {
    rule: "no-clickable-div",
    name: "div onMouseDown",
    file: "src/action.tsx",
    code: 'export const clickable = <div onMouseDown={() => {}} className="overlay" />;',
    reports: 1,
  },
  {
    rule: "no-clickable-div",
    name: "pointer handler on non-interactive role",
    file: "src/action.tsx",
    code: 'export const clickable = <div role="presentation" onClick={() => {}} />;',
    reports: 1,
  },
  {
    rule: "no-clickable-div",
    name: "interactive role without keyboard support",
    file: "src/action.tsx",
    code: 'export const clickable = <div role="button" onClick={() => {}} />;',
    reports: 1,
    message: "not keyboard-operable",
  },
  {
    rule: "no-clickable-div",
    name: "interactive role without tabIndex",
    file: "src/action.tsx",
    code: 'export const clickable = <div role="button" onClick={() => {}} onKeyDown={() => {}} />;',
    reports: 1,
  },
  {
    rule: "no-clickable-div",
    name: "semantic button",
    file: "src/action.tsx",
    code: 'export const action = <button type="button" onClick={() => {}}>Save</button>;',
    reports: 0,
  },
  {
    rule: "no-clickable-div",
    name: "keyboard-operable interactive role",
    file: "src/action.tsx",
    code: 'export const action = <div role="button" tabIndex={0} onClick={() => {}} onKeyDown={() => {}} />;',
    reports: 0,
  },
  {
    rule: "no-clickable-div",
    name: "pure stopPropagation guard",
    file: "src/action.tsx",
    code: "export const guard = <div onClick={(event) => event.stopPropagation()}>Item</div>;",
    reports: 0,
  },
  {
    rule: "no-clickable-div",
    name: "block-bodied stopPropagation guard",
    file: "src/action.tsx",
    code: "export const guard = <span onClick={(event) => { event.stopPropagation(); }}>Label</span>;",
    reports: 0,
  },
  {
    rule: "no-dynamic-tailwind-class",
    name: "template literal in className",
    file: "src/card.tsx",
    code: "export const card = <div className={`p-2 ${extra}`} />;",
    reports: 1,
    message: "statically visible",
  },
  {
    rule: "no-dynamic-tailwind-class",
    name: "string concatenation in className",
    file: "src/card.tsx",
    code: 'export const card = <div className={"p-2 " + size} />;',
    reports: 1,
  },
  {
    rule: "no-dynamic-tailwind-class",
    name: "conditional containing a dynamic template",
    file: "src/card.tsx",
    code: 'export const card = <div className={active ? `p-${n}` : "p-2"} />;',
    reports: 1,
  },
  {
    rule: "no-dynamic-tailwind-class",
    name: "dynamic template inside a cn-style call",
    file: "src/card.tsx",
    code: "export const card = <div className={cn(`p-2 ${extra}`)} />;",
    reports: 1,
  },
  {
    rule: "no-dynamic-tailwind-class",
    name: "dynamic template inside an array in a call",
    file: "src/card.tsx",
    code: 'export const card = <div className={cn(["p-2", `p-${n}`])} />;',
    reports: 1,
  },
  {
    rule: "no-dynamic-tailwind-class",
    name: "static string className",
    file: "src/card.tsx",
    code: 'export const card = <div className="p-2 flex" />;',
    reports: 0,
  },
  {
    rule: "no-dynamic-tailwind-class",
    name: "conditional with complete static branches",
    file: "src/card.tsx",
    code: 'export const card = <div className={active ? "bg-primary" : "bg-background"} />;',
    reports: 0,
  },
  {
    rule: "no-dynamic-tailwind-class",
    name: "cn call and array with static tokens",
    file: "src/card.tsx",
    code: 'export const card = <div className={cn("p-2", active && "bg-primary", ["flex"])} />;',
    reports: 0,
  },
  {
    rule: "no-dynamic-tailwind-class",
    name: "runtime class variable",
    file: "src/card.tsx",
    code: "export const card = <div className={classes} />;",
    reports: 0,
  },
  {
    rule: "test-determinism",
    name: "promise-wrapped setTimeout sleep",
    file: "test/sample.test.ts",
    code: "export async function wait() {\n  await new Promise((resolve) => setTimeout(resolve, 20));\n}",
    reports: 1,
    message: "Fixed timed wait",
  },
  {
    rule: "test-determinism",
    name: "promise-wrapped zero-delay setTimeout",
    file: "test/sample.test.ts",
    code: "export const tick = () => new Promise((resolve) => setTimeout(resolve, 0));",
    reports: 1,
  },
  {
    rule: "test-determinism",
    name: "promise-wrapped window.setTimeout with block body",
    file: "test/sample.test.ts",
    code: "export const tick = () =>\n  new Promise<void>((resolve) => {\n    window.setTimeout(() => resolve(), 5);\n  });",
    reports: 1,
  },
  {
    rule: "test-determinism",
    name: "Playwright waitForTimeout",
    file: "test/sample.test.ts",
    code: "export const pause = async (page: { waitForTimeout(ms: number): Promise<void> }) => {\n  await page.waitForTimeout(100);\n};",
    reports: 1,
    message: "waitForTimeout",
  },
  {
    rule: "test-determinism",
    name: "wall-clock Date.now without fake timers",
    file: "test/sample.test.ts",
    code: "export const stamp = () => Date.now();",
    reports: 1,
    message: "reads the wall clock",
  },
  {
    rule: "test-determinism",
    name: "wall-clock new Date without argument",
    file: "test/sample.test.ts",
    code: "export const now = () => new Date();",
    reports: 1,
  },
  {
    rule: "test-determinism",
    name: "wall-clock globalThis.Date.now",
    file: "test/sample.test.ts",
    code: "export const stamp = () => globalThis.Date.now();",
    reports: 1,
  },
  {
    rule: "test-determinism",
    name: "function expression executor still catches setTimeout",
    file: "test/sample.test.ts",
    code: "export const tick = () =>\n  new Promise(function (resolve) {\n    setTimeout(() => resolve(undefined), 5);\n  });",
    reports: 1,
  },
  {
    rule: "test-determinism",
    name: "expect.poll waits for a condition",
    file: "test/sample.test.ts",
    code: "export const wait = async (probe: () => Promise<boolean>) => {\n  await expect.poll(probe, { timeout: 1_000 }).toBe(true);\n};",
    reports: 0,
  },
  {
    rule: "test-determinism",
    name: "test.setTimeout is an explicit timeout ceiling",
    file: "test/sample.test.ts",
    code: "test.setTimeout(60_000);\nexport const value = 1;",
    reports: 0,
  },
  {
    rule: "test-determinism",
    name: "fake timers exempt wall-clock reads",
    file: "test/sample.test.ts",
    code: "export const run = () => {\n  vi.useFakeTimers();\n  const stamp = Date.now();\n  vi.useRealTimers();\n  return stamp;\n};",
    reports: 0,
  },
  {
    rule: "test-determinism",
    name: "fixed system time exempts wall-clock reads",
    file: "test/sample.test.ts",
    code: 'export const run = () => {\n  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));\n  return new Date();\n};',
    reports: 0,
  },
  {
    rule: "test-determinism",
    name: "new Date with explicit timestamp",
    file: "test/sample.test.ts",
    code: 'export const since = new Date("2026-01-01T00:00:00Z");',
    reports: 0,
  },
  {
    rule: "no-type-escapes",
    name: "as unknown",
    file: "src/value.ts",
    code: 'export const value = JSON.parse("{\\"ok\\":true}") as unknown;',
    reports: 1,
    message: "Do not use `as unknown`",
  },
  {
    rule: "no-type-escapes",
    name: "as never",
    file: "src/value.ts",
    code: "export const value = 1 as never;",
    reports: 1,
  },
  {
    rule: "no-type-escapes",
    name: "as any",
    file: "src/value.ts",
    code: "export const value = 1 as any;",
    reports: 1,
  },
  {
    rule: "no-type-escapes",
    name: "explicit any annotation",
    file: "src/value.ts",
    code: "export function load(input: any): void {\n  void input;\n}",
    reports: 1,
    message: "Explicit `any` is forbidden",
  },
  {
    rule: "no-type-escapes",
    name: "any array annotation",
    file: "src/value.ts",
    code: "export const rows: any[] = [];",
    reports: 1,
  },
  {
    rule: "no-type-escapes",
    name: "production ts-expect-error directive",
    file: "src/value.ts",
    code: "// @ts-expect-error -- temporary workaround\nexport const value: number = 1;",
    reports: 1,
    message: "Do not use @ts-ignore",
  },
  {
    rule: "no-type-escapes",
    name: "angle bracket unknown assertion",
    file: "src/value.ts",
    code: "export const value = <unknown>1;",
    reports: 1,
  },
  {
    rule: "no-type-escapes",
    name: "chained assertion still reports the unknown cast",
    file: "src/value.ts",
    code: 'export const value = JSON.parse("{}") as unknown as { id: string };',
    reports: 1,
  },
  {
    rule: "no-type-escapes",
    name: "as const literal",
    file: "src/value.ts",
    code: 'export const roles = ["reader", "editor"] as const;',
    reports: 0,
  },
  {
    rule: "no-type-escapes",
    name: "ordinary typed assertion",
    file: "src/value.ts",
    code: 'export const value = JSON.parse("{}") as { id: string };',
    reports: 0,
  },
  {
    rule: "no-type-escapes",
    name: "non-null assertion",
    file: "src/value.ts",
    code: 'export const pair: [string, string] = ["a", "b"];\nexport const first = pair[0]!;',
    reports: 0,
  },
  {
    rule: "no-type-escapes",
    name: "runtime guard narrows unknown",
    file: "src/value.ts",
    code: 'export const readName = (raw: unknown): string => {\n  if (typeof raw !== "string") throw new Error("Expected a string.");\n  return raw;\n};',
    reports: 0,
  },
  {
    rule: "typed-suppression",
    name: "bare oxlint disable",
    file: "src/sample.ts",
    code: "// oxlint-disable-next-line\nexport const x = 1;",
    reports: 1,
    message: "needs `<plugin>/<rule> -- <reason>`",
  },
  {
    rule: "typed-suppression",
    name: "oxlint disable without reason",
    file: "src/sample.ts",
    code: "// oxlint-disable-next-line tranquility/no-transition-all\nexport const x = 1;",
    reports: 1,
  },
  {
    rule: "typed-suppression",
    name: "eslint disable without reason",
    file: "src/sample.ts",
    code: "// eslint-disable-next-line eslint/no-unused-vars\nexport const x = 1;",
    reports: 1,
  },
  {
    rule: "typed-suppression",
    name: "multiline block disable without reason",
    file: "src/sample.ts",
    code: "/*\n * oxlint-disable-next-line tranquility/no-transition-all\n */\nexport const x = 1;",
    reports: 1,
  },
  {
    rule: "typed-suppression",
    name: "block bare disable",
    file: "src/sample.ts",
    code: "/* oxlint-disable */\nexport const x = 1;",
    reports: 1,
  },
  {
    rule: "typed-suppression",
    name: "typed disable with reason",
    file: "src/sample.ts",
    code: "// oxlint-disable-next-line tranquility/no-transition-all -- reviewed exception\nexport const x = 1;",
    reports: 0,
  },
  {
    rule: "typed-suppression",
    name: "typed eslint disable with reason",
    file: "src/sample.ts",
    code: "// eslint-disable-next-line eslint/no-unused-vars -- exported type contract placeholder\nexport const x = 1;",
    reports: 0,
  },
  {
    rule: "typed-suppression",
    name: "plain comment mentioning the directive text",
    file: "src/sample.ts",
    code: "// A normal comment about oxlint-disable-next-line handling\nexport const x = 1;",
    reports: 0,
  },
];

const tempWorkspace = mkdtempSync(join(tmpdir(), "tranquility-rules-test-"));
const configPath = join(tempWorkspace, "oxlint.config.json");
const absoluteFiles = new Map<RuleCase, string>();

for (const [index, entry] of cases.entries()) {
  const relativePath = `${entry.rule}/case-${index}/${entry.file}`;
  const absolutePath = join(tempWorkspace, relativePath);

  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, entry.code);
  absoluteFiles.set(entry, absolutePath);
}

writeFileSync(
  configPath,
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
      overrides: ruleNames.map((name) => ({
        files: [`${name}/**`],
        rules: { [`tranquility/${name}`]: "error" },
      })),
    },
    null,
    2,
  ),
);

interface OxlintDiagnostic {
  readonly code?: string;
  readonly message?: string;
  readonly filename?: string;
}

const result = spawnSync(oxlintBin, ["--format", "json", "--config", configPath, tempWorkspace], {
  cwd: tempWorkspace,
  env: process.env,
  encoding: "utf8",
});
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
  for (const ruleName of ruleNames) {
    const ruleCases = cases.filter((entry) => entry.rule === ruleName);

    it(`${ruleName} has fixture coverage`, () => {
      assert.ok(
        ruleCases.some((entry) => entry.reports > 0),
        "expected a firing fixture",
      );
      assert.ok(
        ruleCases.some((entry) => entry.reports === 0),
        "expected a passing fixture",
      );
    });

    for (const entry of ruleCases) {
      it(`${ruleName}: ${entry.name}`, () => {
        const file = (absoluteFiles.get(entry) ?? "").replaceAll("\\", "/");
        const matches = (diagnosticsByFile.get(file) ?? []).filter(
          (diagnostic) =>
            diagnostic.code === `tranquility/${ruleName}` ||
            diagnostic.code === `tranquility(${ruleName})`,
        );

        assert.equal(
          matches.length,
          entry.reports,
          matches.map((match) => match.message).join("\n"),
        );

        if (entry.message !== undefined) {
          for (const diagnostic of matches) {
            assert.ok(
              (diagnostic.message ?? "").includes(entry.message),
              `expected message to include ${JSON.stringify(entry.message)}, got ${JSON.stringify(diagnostic.message)}`,
            );
          }
        }
      });
    }
  }
});
