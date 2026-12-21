import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Context,
  type Diagnostic,
  type ESTree,
  type Rule,
  type Visitor,
} from "@oxlint/plugins";
import { baselineLimit } from "./baseline-store.ts";
import {
  type FileKindId,
  classifyFile,
  inSubtree,
  matchesFileKinds,
  repoPath,
  repoRoot,
} from "./file-kinds.ts";

export type Reason =
  | "architecture"
  | "bug"
  | "readability"
  | "consistency"
  | "safety"
  | "preventive";

export interface SiblingFile {
  readonly file: string;
  readonly code: string;
}

interface CaseBase {
  readonly name: string;
  readonly code: string;
  readonly file?: string;
  readonly siblings?: readonly SiblingFile[];
}

export type FiresCase = CaseBase & { readonly reports?: number; readonly message?: string };

export type PassesCase = CaseBase;

export type BypassCase = CaseBase & { readonly status: "caught" | "gap" };

export interface LintedFile {
  readonly filename: string;
  readonly path: string;
  readonly kind: FileKindId | undefined;
  readonly cwd: string;
}

export interface RuleSpec {
  readonly name: string;
  readonly module?: string;
  readonly reason: Reason;
  readonly why: string;
  readonly description: string;
  readonly file: string;
  readonly fileKinds?: readonly FileKindId[];
  readonly subtree?: string | readonly string[];
  readonly goodExample: { readonly code: string; readonly file?: string };
  readonly cases: {
    readonly fires: readonly [FiresCase, FiresCase, FiresCase, ...FiresCase[]];
    readonly passes: readonly [PassesCase, PassesCase, PassesCase, ...PassesCase[]];
    readonly bypasses: readonly [BypassCase, ...BypassCase[]];
  };
  readonly meta: {
    readonly type?: "problem" | "suggestion" | "layout";
    readonly messages: Record<string, string>;
  };
  readonly create: (context: Context, file: LintedFile) => Visitor;
}

export interface DeclaredContract {
  readonly name: string;
  readonly reason: Reason;
  readonly why: string;
  readonly description: string;
  readonly source: string;
  readonly file: string;
  readonly fileKinds?: readonly FileKindId[];
  readonly subtree?: string | readonly string[];
  readonly cases: readonly (CaseBase & { readonly reports: number; readonly message?: string })[];
  readonly bypasses: readonly BypassCase[];
  readonly examples: readonly { readonly code: string; readonly file?: string }[];
}

export type ContractRule = Rule & {
  readonly meta: NonNullable<Rule["meta"]>;
  readonly contract: DeclaredContract;
};

const GOOD_EXAMPLE = " Good example: ";

const withGoodExample = (
  messages: Record<string, string>,
  example: string,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(messages).map(([id, text]) => [
      id,
      text.includes("Good example:") ? text : `${text}${GOOD_EXAMPLE}${example}`,
    ]),
  );

export const appliesTo = (
  { fileKinds, subtree }: Pick<RuleSpec, "fileKinds" | "subtree">,
  filename: string,
): boolean =>
  (fileKinds === undefined || matchesFileKinds(filename, fileKinds)) &&
  (subtree === undefined || inSubtree(filename, subtree));

export function defineRule(spec: RuleSpec): ContractRule {
  const messages = withGoodExample(spec.meta.messages, spec.goodExample.code);
  const rule: Rule = {
    meta: {
      type: spec.meta.type ?? "problem",
      docs: { description: spec.description },
      messages,
    },
    create(context) {
      if (!appliesTo(spec, context.filename)) return {};

      const file: LintedFile = {
        filename: context.filename,
        path: repoPath(context.filename),
        kind: classifyFile(context.filename),
        cwd: context.cwd,
      };
      const pending: Diagnostic[] = [];
      const wrappedContext = Object.create(context, {
        report: {
          value: (diagnostic: Diagnostic) => {
            pending.push(diagnostic);
          },
        },
      }) as Context;
      const visitor = spec.create(wrappedContext, file);
      const originalExit = visitor["Program:exit"] as ((node: ESTree.Program) => void) | undefined;

      return {
        ...visitor,
        "Program:exit": (node: ESTree.Program) => {
          originalExit?.(node);

          const limit = baselineLimit(`tranquility/${spec.name}`, file.path, file.cwd);

          if (limit !== null && pending.length <= limit) return;

          for (const diagnostic of pending) context.report(diagnostic);
        },
      };
    },
  };
  const source = spec.module ? relative(repoRoot, fileURLToPath(spec.module)) : spec.name;
  const contract: DeclaredContract = {
    name: spec.name,
    reason: spec.reason,
    why: spec.why,
    description: spec.description,
    source,
    file: spec.file,
    ...(spec.fileKinds === undefined ? {} : { fileKinds: spec.fileKinds }),
    ...(spec.subtree === undefined ? {} : { subtree: spec.subtree }),
    cases: [
      ...spec.cases.fires.map(({ reports = 1, ...entry }) => ({ ...entry, reports })),
      ...spec.cases.passes.map((entry) => ({ ...entry, reports: 0 })),
    ],
    bypasses: spec.cases.bypasses,
    examples: [spec.goodExample],
  };

  return {
    ...rule,
    meta: rule.meta as NonNullable<Rule["meta"]>,
    contract,
  };
}
