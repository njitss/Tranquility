import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "../define-rule.ts";

const DYNAMIC_CLASS_ATTRIBUTES = new Set(["className", "class"]);

const firstDynamicNode = (node: ESTree.Node | null | undefined): ESTree.Node | undefined => {
  if (node === null || node === undefined) return undefined;

  switch (node.type) {
    case "TemplateLiteral":
      return node.expressions.length > 0 ? node : undefined;
    case "BinaryExpression":
      return node.operator === "+" ? node : undefined;
    case "ConditionalExpression":
      return firstDynamicNode(node.consequent) ?? firstDynamicNode(node.alternate);
    case "LogicalExpression":
      return firstDynamicNode(node.left) ?? firstDynamicNode(node.right);
    case "CallExpression":
      for (const argument of node.arguments) {
        const dynamic = firstDynamicNode(argument);

        if (dynamic !== undefined) return dynamic;
      }
      return undefined;
    case "ArrayExpression":
      for (const element of node.elements) {
        const dynamic = firstDynamicNode(element);

        if (dynamic !== undefined) return dynamic;
      }
      return undefined;
    case "ObjectExpression":
      for (const property of node.properties) {
        if (property.type !== "Property") continue;

        const dynamic = firstDynamicNode(property.value as ESTree.Node);

        if (dynamic !== undefined) return dynamic;
      }
      return undefined;
    default:
      return undefined;
  }
};

export const noDynamicTailwindClassRule = defineRule({
  name: "no-dynamic-tailwind-class",
  reason: "bug",
  why: "Tailwind scans complete, statically visible class strings. Building class names with template interpolation or concatenation can produce classes Tailwind never compiles, leaving elements silently unstyled. Pass complete static class strings instead.",
  description:
    "Require complete statically visible Tailwind class strings in JSX className/class attributes inside production renderer and design-system code.",
  file: "apps/desktop/src/renderer/src/views/library/BookDetailsModal.tsx",
  fileKinds: ["desktop-renderer", "design-system"],
  goodExample: {
    code: 'export const card = <div className={cn("rounded-card", active && "bg-primary")} />;',
  },
  cases: {
    fires: [
      {
        name: "template literal in className",
        code: "export const card = <div className={`p-2 ${extra}`} />;",
        message: "statically visible",
      },
      {
        name: "string concatenation in className",
        code: 'export const card = <div className={"p-2 " + size} />;',
      },
      {
        name: "conditional containing a dynamic template",
        code: 'export const card = <div className={active ? `p-${n}` : "p-2"} />;',
      },
      {
        name: "dynamic template inside a cn-style call",
        code: "export const card = <div className={cn(`p-2 ${extra}`)} />;",
      },
      {
        name: "dynamic template inside an array in a call",
        code: 'export const card = <div className={cn(["p-2", `p-${n}`])} />;',
      },
    ],
    passes: [
      {
        name: "static string className",
        code: 'export const card = <div className="p-2 flex" />;',
      },
      {
        name: "conditional with complete static branches",
        code: 'export const card = <div className={active ? "bg-primary" : "bg-background"} />;',
      },
      {
        name: "cn call and array with static tokens",
        code: 'export const card = <div className={cn("p-2", active && "bg-primary", ["flex"])} />;',
      },
      {
        name: "runtime class variable is not a dynamic construction site",
        code: "export const card = <div className={classes} />;",
      },
      {
        name: "dynamic template in a test file is outside scope",
        code: "export const card = <div className={`p-${n}`} />;",
        file: "apps/desktop/test/example.test.tsx",
      },
    ],
    bypasses: [
      {
        name: "computed object key in a cn-style call",
        code: "export const card = <div className={cn({ [`p-${n}`]: active })} />;",
        status: "gap",
      },
    ],
  },
  meta: {
    messages: {
      dynamicClass:
        "Tailwind class names must be complete and statically visible; do not build them with template interpolation or string concatenation. Use full class strings in a conditional/cn mapping instead.",
    },
  },
  create(context) {
    return {
      JSXAttribute(node: ESTree.JSXAttribute) {
        if (node.name.type !== "JSXIdentifier") return;
        if (!DYNAMIC_CLASS_ATTRIBUTES.has(node.name.name)) return;
        if (node.value?.type !== "JSXExpressionContainer") return;

        const dynamic = firstDynamicNode(node.value.expression);

        if (dynamic === undefined) return;

        context.report({ node: dynamic, messageId: "dynamicClass" });
      },
    };
  },
});
