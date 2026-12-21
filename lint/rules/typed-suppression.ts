import type { ESTree, Rule } from "@oxlint/plugins";

const LINT_DISABLE_DIRECTIVE = /^(?:ox|es)lint-disable(?:-next-line|-line)?(?:\s+(.*))?$/su;
const RULES_AND_REASON = /^([\w@.-]+\/[\w-]+(?:\s*,\s*[\w@.-]+\/[\w-]+)*)\s+--\s+(\S.*)$/su;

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

export const typedSuppressionRule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require every lint-disable comment to name a specific rule and include `-- <reason>`; reject bare and block disable comments.",
    },
    messages: {
      bareDisable:
        "Lint disable comments are not allowed: {{problem}}. Use `// oxlint-disable-next-line <plugin>/<rule> -- <reason>` instead.",
    },
  },
  create(context) {
    return {
      Program(program: ESTree.Program) {
        for (const comment of program.comments ?? []) {
          const body = commentBody(comment.value);
          const directive = LINT_DISABLE_DIRECTIVE.exec(body);

          if (directive === null) continue;

          const valid = RULES_AND_REASON.exec(directive[1]?.trim() ?? "");

          if (valid !== null) continue;

          context.report({
            loc: context.sourceCode.getLocFromIndex(comment.start),
            messageId: "bareDisable",
            data: { problem: "a lint disable needs `<plugin>/<rule> -- <reason>`" },
          });
        }
      },
    };
  },
};
