import type { ESTree, Rule } from "@oxlint/plugins";

interface AttributeInfo {
  readonly name: string;
  readonly attribute: ESTree.JSXAttribute;
}

const dialogRoleValues = new Set(["dialog", "alertdialog"]);
const dialogComponents = new Set(["Modal", "Dialog"]);

const attributesOf = (node: ESTree.JSXOpeningElement): readonly AttributeInfo[] =>
  node.attributes.flatMap((attribute) => {
    if (attribute.type !== "JSXAttribute") return [];
    if (attribute.name.type !== "JSXIdentifier") return [];

    return [{ name: attribute.name.name, attribute }];
  });

const elementName = (node: ESTree.JSXOpeningElement): string | undefined => {
  if (node.name.type === "JSXIdentifier") return node.name.name;
  if (node.name.type === "JSXMemberExpression") return node.name.property.name;

  return undefined;
};

const expressionContainsDialogRole = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(expressionContainsDialogRole);
  if (value === null || typeof value !== "object") return false;

  const record = value as Record<string, unknown>;

  if (
    record.type === "Literal" &&
    typeof record.value === "string" &&
    dialogRoleValues.has(record.value)
  ) {
    return true;
  }

  for (const [key, child] of Object.entries(record)) {
    if (key === "parent" || key === "loc" || key === "range") continue;
    if (expressionContainsDialogRole(child)) return true;
  }

  return false;
};

const roleAttributeIsDialog = (role: AttributeInfo | undefined): boolean => {
  if (role === undefined) return false;

  const value = role.attribute.value;

  if (value?.type === "Literal") return dialogRoleValues.has(String(value.value));
  if (value?.type === "JSXExpressionContainer") {
    return expressionContainsDialogRole(value.expression);
  }

  return false;
};

const expressionHasNonEmptyTitle = (expression: ESTree.Node): boolean => {
  if (expression.type === "Literal") {
    return (
      typeof (expression as ESTree.StringLiteral).value === "string" &&
      (expression as ESTree.StringLiteral).value.trim().length > 0
    );
  }

  if (expression.type === "TemplateLiteral") {
    if (expression.expressions.length > 0) return true;

    return expression.quasis.some((quasi) => {
      const cooked = quasi.value.cooked ?? quasi.value.raw;

      return cooked.trim().length > 0;
    });
  }

  if (expression.type === "JSXEmptyExpression") return false;

  // Identifiers, conditionals, calls, and other expressions supply the title at runtime.
  return true;
};

const attributeHasTitle = (attribute: AttributeInfo | undefined): boolean => {
  if (attribute === undefined) return false;

  const value = attribute.attribute.value;

  if (value === null) return false;
  if (value.type === "Literal") {
    return typeof value.value === "string" && value.value.trim().length > 0;
  }
  if (value.type === "JSXExpressionContainer") {
    return expressionHasNonEmptyTitle(value.expression);
  }

  return false;
};

export const requiredDialogTitleRule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require every <dialog>, role='dialog'/'alertdialog', and Modal/Dialog component to expose a non-empty accessible title via aria-label or aria-labelledby.",
    },
    messages: {
      missingDialogTitle:
        "{{target}} is missing an accessible title. Add a non-empty aria-label, aria-labelledby, or a titled dialog header so screen readers can announce it.",
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node: ESTree.JSXOpeningElement) {
        const name = elementName(node);
        const attributes = attributesOf(node);
        const role = attributes.find((attribute) => attribute.name === "role");
        const isDialog =
          name === "dialog" ||
          (name !== undefined && dialogComponents.has(name)) ||
          roleAttributeIsDialog(role);

        if (!isDialog) return;

        const hasTitle =
          attributeHasTitle(attributes.find((attribute) => attribute.name === "aria-label")) ||
          attributeHasTitle(attributes.find((attribute) => attribute.name === "aria-labelledby"));

        if (hasTitle) return;

        const target =
          name === "dialog"
            ? "<dialog>"
            : role !== undefined && roleAttributeIsDialog(role)
              ? 'role="dialog"/"alertdialog" element'
              : `<${name ?? "Dialog"}>`;

        context.report({ node, messageId: "missingDialogTitle", data: { target } });
      },
    };
  },
};
