import type { ESTree, Rule } from "@oxlint/plugins";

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

export const noDynamicTailwindClassRule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require complete statically visible Tailwind class strings in JSX className/class attributes inside production renderer and design-system code.",
    },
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
};
