import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "../define-rule.ts";
import { PRODUCTION_FILE_KINDS } from "../file-kinds.ts";
import { TS_DIRECTIVE, commentBody } from "../suppression.ts";

const CAST_KINDS: Readonly<Record<string, string>> = {
  TSAnyKeyword: "any",
  TSUnknownKeyword: "unknown",
  TSNeverKeyword: "never",
};

export const noTypeEscapesRule = defineRule({
  name: "no-type-escapes",
  reason: "safety",
  why: "Production type escapes step around the compiler instead of modelling the contract. `as any`, `as unknown`, and `as never` erase useful types; explicit `any` annotations spread that erasure; and `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` hide real errors. Use typed guards, interfaces, or narrow wrappers instead.",
  description:
    "Forbid `as any`, `as unknown`, `as never`, explicit `any` type annotations, and `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` directives in production source; allow `as const`, ordinary `as SomeType`, and non-null `!` assertions. Test files are exempt.",
  file: "apps/desktop/src/main/core/app-controller.ts",
  fileKinds: PRODUCTION_FILE_KINDS,
  goodExample: {
    code: 'export const roles = ["reader", "editor"] as const;\nexport const readName = (raw: unknown): string => {\n  if (typeof raw !== "string") {\n    throw new Error("Expected a string.");\n  }\n  return raw;\n};',
  },
  cases: {
    fires: [
      {
        name: "as unknown",
        code: 'export const value = JSON.parse("{\\"ok\\":true}") as unknown;',
        message: "Do not use `as unknown`",
      },
      {
        name: "as never",
        code: "export const value = 1 as never;",
        message: "Do not use `as never`",
      },
      {
        name: "as any",
        code: "export const value = 1 as any;",
        message: "Do not use `as any`",
      },
      {
        name: "explicit any annotation",
        code: "export function load(input: any): void {\n  void input;\n}",
        message: "Explicit `any` is forbidden",
      },
      {
        name: "any array annotation",
        code: "export const rows: any[] = [];",
      },
      {
        name: "production ts-expect-error directive",
        code: "// @ts-expect-error -- temporary workaround\nexport const value: number = 1;",
        message: "Do not use @ts-ignore",
      },
      {
        name: "angle bracket unknown assertion",
        code: "export const value = <unknown>1;",
      },
    ],
    passes: [
      {
        name: "as const literal",
        code: 'export const roles = ["reader", "editor"] as const;',
      },
      {
        name: "ordinary typed assertion",
        code: 'export const value = JSON.parse("{}") as { id: string };',
      },
      {
        name: "non-null assertion",
        code: 'export const pair: [string, string] = ["a", "b"];\nexport const first = pair[0]!;',
      },
      {
        name: "test files are exempt",
        code: 'export const value = ("raw" as unknown) as string;\n// @ts-expect-error -- intentional test fixture\nexport const count: number = 1;',
        file: "apps/desktop/test/example.test.ts",
      },
      {
        name: "runtime guard narrows unknown",
        code: 'export const readName = (raw: unknown): string => {\n  if (typeof raw !== "string") throw new Error("Expected a string.");\n  return raw;\n};',
      },
    ],
    bypasses: [
      {
        name: "chained assertion still reports the unknown cast",
        code: 'export const value = JSON.parse("{}") as unknown as { id: string };',
        status: "caught",
      },
      {
        name: "computed type annotation is not an AST any keyword",
        code: "const key = 'any' as const;\nexport const value: Record<string, string> = { [key]: 'ok' };",
        status: "gap",
      },
    ],
  },
  meta: {
    messages: {
      forbiddenCast:
        "Do not use `as {{kind}}` in production source; model the value with a typed guard, interface, or narrow wrapper instead.",
      forbiddenAny:
        "Explicit `any` is forbidden in production source; use a concrete type, a generic, or `unknown` with runtime validation.",
      forbiddenTsDirective:
        "Do not use @ts-ignore, @ts-expect-error, or @ts-nocheck in production source. Fix the underlying type error instead.",
    },
  },
  create(context) {
    const isCastType = (node: ESTree.Node): boolean =>
      node.type === "TSAsExpression" || node.type === "TSTypeAssertion";

    const reportCast = (node: ESTree.TSAsExpression | ESTree.TSTypeAssertion): void => {
      const kind = CAST_KINDS[node.typeAnnotation?.type];

      if (kind === undefined) return;
      context.report({ node, messageId: "forbiddenCast", data: { kind } });
    };

    return {
      TSAsExpression: reportCast,
      TSTypeAssertion: reportCast,
      TSAnyKeyword(node: ESTree.Node) {
        const parent = node.parent;

        if (parent !== null && parent !== undefined && isCastType(parent)) return;
        context.report({ node, messageId: "forbiddenAny" });
      },
      "Program:exit"(program: ESTree.Program) {
        for (const comment of program.comments ?? []) {
          const body = commentBody(comment.value);

          if (!TS_DIRECTIVE.test(body)) continue;
          context.report({
            loc: context.sourceCode.getLocFromIndex(comment.start),
            messageId: "forbiddenTsDirective",
          });
        }
      },
    };
  },
});
