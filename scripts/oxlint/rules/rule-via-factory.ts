import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "../define-rule.ts";
import { objectHasKeys } from "../imports.ts";

const EXEMPT_FILES = new Set(["scripts/oxlint/define-rule.ts"]);

export const ruleViaFactoryRule = defineRule({
  name: "rule-via-factory",
  reason: "consistency",
  why: "Every custom Tranquility lint rule must go through the local defineRule factory so its contract cases, bypasses, scoped file kinds, and good example stay type-checked and self-testing.",
  description:
    "Require custom lint rules under scripts/oxlint to be created with defineRule from the local factory; reject raw rule objects, direct @oxlint/plugins defineRule calls, and JavaScript (.js/.jsx/.mjs/.cjs) rule modules.",
  file: "scripts/oxlint/example-rule.ts",
  fileKinds: ["oxlint-rule"],
  goodExample: {
    code: 'import { defineRule } from "../define-rule.ts";\nexport const cleanRule = defineRule({ name: "clean" });',
    file: "scripts/oxlint/rules/example-rule.ts",
  },
  cases: {
    fires: [
      {
        name: "exported raw rule object",
        code: "export const customRule = {\n  meta: { messages: {} },\n  create() {\n    return {};\n  },\n};\n",
        message: "Write custom lint rules with defineRule",
      },
      {
        name: "non-exported raw rule object",
        code: "const helperRule = { meta: { messages: {} }, create: () => ({}) };\nexport const rules = { helperRule };\n",
      },
      {
        name: "raw rule object without optional meta",
        code: "export const bareRule = { create() { return {}; } };\n",
        message: "Write custom lint rules with defineRule",
      },
      {
        name: "direct @oxlint/plugins defineRule call",
        code: 'import { defineRule as definePluginRule } from "@oxlint/plugins";\nexport const raw = definePluginRule({ meta: {}, create: () => ({}) });\n',
      },
      {
        name: "mjs rule module",
        code: "export const value = 1;\n",
        file: "scripts/oxlint/legacy-rule.mjs",
        message: "Write defineRule modules as TypeScript",
      },
      {
        name: "js rule module",
        code: "export const value = 1;\n",
        file: "scripts/oxlint/legacy-rule.js",
      },
    ],
    passes: [
      {
        name: "factory call in TypeScript module",
        code: 'import { defineRule } from "../define-rule.ts";\nexport const cleanRule = defineRule({ name: "clean" });',
        file: "scripts/oxlint/rules/example-rule.ts",
      },
      {
        name: "plugin registry module",
        code: "export const rules = { cleanRule };\n",
        file: "scripts/oxlint/plugin.ts",
      },
      {
        name: "the define-rule factory itself",
        code: "const rule = { meta: {}, create: () => ({}) };\nexport { rule };\n",
        file: "scripts/oxlint/define-rule.ts",
      },
      {
        name: "test file inside scripts/oxlint",
        code: "const fixtureRule = { meta: {}, create: () => ({}) };\nvoid fixtureRule;\n",
        file: "scripts/oxlint/rules.test.ts",
      },
      {
        name: "object outside the rule directory",
        code: "export const thing = { meta: {}, create: () => ({}) };\n",
        file: "apps/desktop/src/main/core/example.ts",
      },
    ],
    bypasses: [
      {
        name: "computed @oxlint/plugins member call still uses a raw rule object",
        code: 'import * as plugins from "@oxlint/plugins";\nexport const raw = plugins["defineRule"]({ meta: {}, create: () => ({}) });\n',
        status: "caught",
      },
    ],
  },
  meta: {
    messages: {
      byHand:
        "Write custom lint rules with defineRule from the local scripts/oxlint factory instead of plain { meta, create } objects or raw @oxlint/plugins defineRule calls.",
      javascriptModule:
        "Write defineRule modules as TypeScript (.ts) under scripts/oxlint instead of JavaScript (.js/.mjs) so contracts stay type-checked.",
    },
  },
  create(context, file) {
    if (EXEMPT_FILES.has(file.path)) return {};

    const rawDefineNames = new Set<string>();
    const factoryNames = new Set<string>();
    const pluginNamespaces = new Set<string>();
    const isJavaScriptModule = /\.(?:js|jsx|mjs|cjs)$/u.test(file.path);

    const importNames = (node: ESTree.ImportDeclaration) => {
      const source = node.source.value;

      for (const specifier of node.specifiers) {
        if (specifier.type === "ImportNamespaceSpecifier") {
          if (source === "@oxlint/plugins") pluginNamespaces.add(specifier.local.name);
          continue;
        }

        if (specifier.type !== "ImportSpecifier") continue;

        const imported = specifier.imported;
        const importedName = imported.type === "Identifier" ? imported.name : imported.value;
        const localName = specifier.local.name;

        if (source === "@oxlint/plugins" && importedName === "defineRule") {
          rawDefineNames.add(localName);
        }

        if (
          (source === "./define-rule.ts" || source.endsWith("/define-rule.ts")) &&
          importedName === "defineRule"
        ) {
          factoryNames.add(localName);
        }
      }
    };

    return {
      Program(node: ESTree.Program) {
        if (isJavaScriptModule) context.report({ node, messageId: "javascriptModule" });
      },
      ImportDeclaration(node: ESTree.ImportDeclaration) {
        importNames(node);
      },
      CallExpression(node: ESTree.CallExpression) {
        if (node.callee.type === "Identifier" && rawDefineNames.has(node.callee.name)) {
          context.report({ node, messageId: "byHand" });
          return;
        }

        if (
          node.callee.type === "MemberExpression" &&
          !node.callee.computed &&
          node.callee.object.type === "Identifier" &&
          pluginNamespaces.has(node.callee.object.name) &&
          node.callee.property.type === "Identifier" &&
          node.callee.property.name === "defineRule"
        ) {
          context.report({ node, messageId: "byHand" });
        }
      },
      ObjectExpression(node: ESTree.ObjectExpression) {
        if (!objectHasKeys(node, ["create"])) return;

        const parent = node.parent;

        if (parent?.type === "CallExpression" && parent.arguments.includes(node)) {
          if (
            parent.callee.type === "Identifier" &&
            (factoryNames.has(parent.callee.name) || rawDefineNames.has(parent.callee.name))
          ) {
            return;
          }
        }

        context.report({ node, messageId: "byHand" });
      },
    };
  },
});
