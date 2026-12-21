import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "../define-rule.ts";
import { TS_DIRECTIVE, commentBody, parseSuppression } from "../suppression.ts";

const isTestPath = (path: string): boolean =>
  /(?:^|\/)(?:test|tests|e2e|fixtures)\//u.test(path) ||
  /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(path);

export const typedSuppressionRule = defineRule({
  name: "typed-suppression",
  reason: "consistency",
  why: "Every suppression hides a lint or type check and should explain itself to the next reader. Requiring a specific rule and a reason makes exceptions searchable and reviewable, and bans the type-checker directives that silently hide production errors.",
  description:
    "Require every lint-disable comment to name a specific rule and include `-- <reason>`; reject bare disables and production @ts-ignore/@ts-expect-error/@ts-nocheck directives.",
  file: "apps/desktop/src/main/core/app-controller.ts",
  goodExample: {
    code: "export const ok = true;",
  },
  cases: {
    fires: [
      {
        name: "bare oxlint disable",
        code: "// oxlint-disable-next-line\nexport const x = 1;",
        message: "needs `<plugin>/<rule> -- <reason>`",
      },
      {
        name: "oxlint disable without reason",
        code: "// oxlint-disable-next-line tranquility/no-electron-outside-desktop-shell\nexport const x = 1;",
      },
      {
        name: "eslint disable without reason",
        code: "// eslint-disable-next-line eslint/no-unused-vars\nexport const x = 1;",
      },
      {
        name: "production ts-expect-error",
        code: "// @ts-expect-error -- temporary workaround\nexport const x: number = 1;",
        message: "Do not use @ts-ignore",
      },
      {
        name: "multiline block disable without reason",
        code: "/*\n * oxlint-disable-next-line tranquility/no-electron-outside-desktop-shell\n */\nexport const x = 1;",
      },
    ],
    passes: [
      {
        name: "typed disable with reason",
        code: "// oxlint-disable-next-line tranquility/no-electron-outside-desktop-shell -- preload bridge needs electron\nexport const x = 1;",
      },
      {
        name: "typed eslint disable with reason",
        code: "// eslint-disable-next-line eslint/no-unused-vars -- exported type contract placeholder\nexport const x = 1;",
      },
      {
        name: "ts directive in tests is exempt",
        code: "// @ts-expect-error -- intentional test fixture\nexport const x: number = 1;",
        file: "apps/desktop/test/example.test.ts",
      },
      {
        name: "plain comment mentioning the directive text is not a directive",
        code: "// A normal comment about @ts-expect-error handling\nexport const x = 1;",
      },
    ],
    bypasses: [
      {
        name: "block bare disable",
        code: "/* oxlint-disable */\nexport const x = 1;",
        status: "caught",
      },
    ],
  },
  meta: {
    messages: {
      bareDisable:
        "Lint disable comments are not allowed: {{problem}}. Use `// oxlint-disable-next-line <plugin>/<rule> -- <reason>` instead.",
      forbiddenTsDirective:
        "Do not use @ts-ignore, @ts-expect-error, or @ts-nocheck in production source. Fix the underlying type error instead.",
    },
  },
  create(context, file) {
    return {
      "Program:exit"(program: ESTree.Program) {
        const comments = program.comments ?? [];

        for (const comment of comments) {
          const body = commentBody(comment.value);
          const tsDirective = TS_DIRECTIVE.test(body);
          const parsed = parseSuppression(body);

          if (tsDirective && !isTestPath(file.path)) {
            context.report({
              loc: context.sourceCode.getLocFromIndex(comment.start),
              messageId: "forbiddenTsDirective",
            });
            continue;
          }

          if (parsed.kind === "invalid") {
            context.report({
              loc: context.sourceCode.getLocFromIndex(comment.start),
              messageId: "bareDisable",
              data: { problem: parsed.problem },
            });
          }
        }
      },
    };
  },
});
