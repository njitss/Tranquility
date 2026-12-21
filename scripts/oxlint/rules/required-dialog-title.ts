import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "../define-rule.ts";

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

export const requiredDialogTitleRule = defineRule({
  name: "required-dialog-title",
  reason: "bug",
  why: "A dialog without an accessible title is announced as an unnamed dialog by screen readers and fails the ARIA dialog pattern. Every dialog, alertdialog role, and Modal/Dialog component needs a non-empty aria-label or aria-labelledby.",
  description:
    "Require every <dialog>, role='dialog'/'alertdialog', and Modal/Dialog component to expose a non-empty accessible title via aria-label or aria-labelledby.",
  file: "apps/desktop/src/renderer/src/views/library/BookDetailsModal.tsx",
  fileKinds: ["desktop-renderer", "design-system"],
  goodExample: {
    code: 'export const dialog = <Modal open onOpenChange={() => {}} aria-labelledby="edit-title" />;',
  },
  cases: {
    fires: [
      {
        name: "native dialog without a title",
        code: "export const dialog = <dialog open />;",
        message: "missing an accessible title",
      },
      {
        name: "role dialog without a title",
        code: 'export const dialog = <div role="dialog" aria-modal="true" />;',
      },
      {
        name: "role alertdialog without a title",
        code: 'export const dialog = <div role="alertdialog" className="modal" />;',
      },
      {
        name: "Modal component without a title",
        code: "export const dialog = <Modal open onOpenChange={() => {}} />;",
      },
      {
        name: "empty aria-label",
        code: 'export const dialog = <Modal open onOpenChange={() => {}} aria-label="   " />;',
      },
      {
        name: "conditional role expression without a title",
        code: 'export const dialog = <div role={active ? "dialog" : "alertdialog"} />;',
      },
    ],
    passes: [
      {
        name: "Modal with aria-label",
        code: 'export const dialog = <Modal open onOpenChange={() => {}} aria-label="Edit Book Details" />;',
      },
      {
        name: "Modal with aria-labelledby",
        code: 'export const dialog = <Modal open onOpenChange={() => {}} aria-labelledby="edit-title" />;',
      },
      {
        name: "native dialog with aria-label",
        code: 'export const dialog = <dialog open aria-label="Settings" />;',
      },
      {
        name: "role dialog with aria-labelledby",
        code: 'export const dialog = <div role="dialog" aria-labelledby="title-id" />;',
      },
      {
        name: "role alertdialog with aria-label",
        code: 'export const dialog = <div role="alertdialog" aria-label="Delete" />;',
      },
      {
        name: "dialog in a test file is outside scope",
        code: "export const dialog = <dialog open />;",
        file: "apps/desktop/test/example.test.tsx",
      },
    ],
    bypasses: [
      {
        name: "template aria-label counts as a title",
        code: "export const dialog = <Modal open onOpenChange={() => {}} aria-label={`Edit ${name}`} />;",
        status: "gap",
      },
      {
        name: "dynamic role prop cannot be proven to be a dialog role",
        code: "export const shell = <div role={role} aria-modal={modal} />;",
        status: "gap",
      },
      {
        name: "undefined aria-label expression is not statically proven empty",
        code: "export const dialog = <Modal open onOpenChange={() => {}} aria-label={undefined} />;",
        status: "gap",
      },
    ],
  },
  meta: {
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
});
