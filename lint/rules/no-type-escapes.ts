import type { ESTree, Rule } from "@oxlint/plugins";

const CAST_KINDS: Readonly<Record<string, string>> = {
  TSAnyKeyword: "any",
  TSUnknownKeyword: "unknown",
  TSNeverKeyword: "never",
};

const TS_DIRECTIVE = /^@(?:ts-ignore|ts-expect-error|ts-nocheck)\b/u;

const commentBody = (raw: string): string => {
  const trimmed = raw.trim();
  let inner = trimmed;

  if (trimmed.startsWith("//")) inner = trimmed.slice(2);
  else if (trimmed.startsWith("/*") && trimmed.endsWith("*/")) inner = trimmed.slice(2, -2);

  return inner
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/u, "").trim())
    .join("\n")
    .trim();
};

export const noTypeEscapesRule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid `as any`, `as unknown`, `as never`, explicit `any` type annotations, and `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` directives in production source; allow `as const`, ordinary `as SomeType`, and non-null `!` assertions.",
    },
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
      Program(program: ESTree.Program) {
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
};
