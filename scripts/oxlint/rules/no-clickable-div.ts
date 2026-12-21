import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "../define-rule.ts";

const CLICKABLE_ELEMENTS = new Set(["div", "span", "li"]);
const CLICK_HANDLERS = new Set(["onClick", "onMouseDown", "onPointerDown"]);
const KEYBOARD_HANDLERS = new Set(["onKeyDown", "onKeyUp", "onKeyPress"]);
const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "checkbox",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "switch",
  "tab",
  "textbox",
  "combobox",
  "slider",
  "spinbutton",
]);

interface AttributeInfo {
  readonly name: string;
  readonly attribute: ESTree.JSXAttribute;
}

interface HandlerInfo extends AttributeInfo {
  readonly value: ESTree.JSXAttributeValue | null;
}

const attributesOf = (node: ESTree.JSXOpeningElement): readonly AttributeInfo[] =>
  node.attributes.flatMap((attribute) => {
    if (attribute.type !== "JSXAttribute") return [];
    if (attribute.name.type !== "JSXIdentifier") return [];

    return [{ name: attribute.name.name, attribute }];
  });

const elementName = (node: ESTree.JSXOpeningElement): string | undefined =>
  node.name.type === "JSXIdentifier" ? node.name.name : undefined;

const isStopPropagationCall = (expression: ESTree.Node): boolean =>
  expression.type === "CallExpression" &&
  expression.callee.type === "MemberExpression" &&
  !expression.callee.computed &&
  expression.callee.property.type === "Identifier" &&
  expression.callee.property.name === "stopPropagation";

const isStopPropagationGuard = (value: HandlerInfo["value"]): boolean => {
  if (value?.type !== "JSXExpressionContainer") return false;

  const expression = value.expression;

  if (expression.type !== "ArrowFunctionExpression" && expression.type !== "FunctionExpression") {
    return false;
  }

  if (expression.body.type !== "BlockStatement") {
    return isStopPropagationCall(expression.body as ESTree.Node);
  }

  if (expression.body.body.length !== 1) return false;

  const statement = expression.body.body[0];

  return (
    statement?.type === "ExpressionStatement" &&
    isStopPropagationCall(statement.expression as ESTree.Node)
  );
};

const literalRoleName = (role: AttributeInfo | undefined): string | undefined => {
  if (role === undefined) return undefined;

  const value = role.attribute.value;

  if (value?.type === "Literal" && typeof value.value === "string") return value.value;
  if (
    value?.type === "JSXExpressionContainer" &&
    value.expression.type === "Literal" &&
    typeof value.expression.value === "string"
  ) {
    return value.expression.value;
  }

  return undefined;
};

export const noClickableDivRule = defineRule({
  name: "no-clickable-div",
  reason: "bug",
  why: "Click and pointer handlers on plain div, span, or li elements are not keyboard-operable and are not announced as controls. Use a semantic button, link, or interactive component (or an appropriate interactive role with keyboard handling) instead.",
  description:
    "Forbid click and pointer handlers on non-interactive div, span, and li elements unless they are keyboard-operable interactive roles with tabIndex and a keyboard handler; a pure stopPropagation guard is allowed.",
  file: "packages/design-system/src/components/Chip.tsx",
  fileKinds: ["desktop-renderer", "design-system"],
  goodExample: {
    code: 'export const button = <button type="button" onClick={() => {}}>Save</button>;',
  },
  cases: {
    fires: [
      {
        name: "div onClick",
        code: 'export const clickable = <div onClick={() => {}} className="row" />;',
        message: "not an interactive element",
      },
      {
        name: "span onClick",
        code: "export const clickable = <span onClick={onClick}>Chip</span>;",
      },
      {
        name: "li onClick",
        code: "export const clickable = <li onClick={() => {}}>Item</li>;",
      },
      {
        name: "div onMouseDown",
        code: 'export const clickable = <div onMouseDown={() => {}} className="overlay" />;',
      },
      {
        name: "pointer handler on non-interactive role",
        code: 'export const clickable = <div role="presentation" onClick={() => {}} />;',
      },
      {
        name: "interactive role without keyboard support",
        code: 'export const clickable = <div role="button" onClick={() => {}} />;',
        message: "not keyboard-operable",
      },
      {
        name: "interactive role without tabIndex",
        code: 'export const clickable = <div role="button" onClick={() => {}} onKeyDown={() => {}} />;',
      },
    ],
    passes: [
      {
        name: "semantic button",
        code: 'export const action = <button type="button" onClick={() => {}}>Save</button>;',
      },
      {
        name: "keyboard-operable interactive role",
        code: 'export const action = <div role="button" tabIndex={0} onClick={() => {}} onKeyDown={() => {}} />;',
      },
      {
        name: "pure stopPropagation guard",
        code: "export const guard = <div onClick={(event) => event.stopPropagation()}>Item</div>;",
      },
      {
        name: "block-bodied stopPropagation guard",
        code: "export const guard = <span onClick={(event) => { event.stopPropagation(); }}>Label</span>;",
      },
      {
        name: "clickable div in a test file is outside scope",
        code: "export const clickable = <div onClick={() => {}} />;",
        file: "apps/desktop/test/example.test.tsx",
      },
    ],
    bypasses: [
      {
        name: "click handler inherited from spread props",
        code: "const props = { onClick: () => {} };\nexport const clickable = <div {...props} />;",
        status: "gap",
      },
    ],
  },
  meta: {
    messages: {
      clickableDiv:
        "<{{element}}> has {{handlers}} but is not an interactive element. Use a semantic <button>, <a>, or another interactive component; only a pure stopPropagation guard is allowed on a non-interactive element.",
      inaccessibleRole:
        '<{{element}}> has role "{{role}}" with {{handlers}} but is not keyboard-operable. Add tabIndex and a keyboard handler, or use a semantic <button> instead.',
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node: ESTree.JSXOpeningElement) {
        const name = elementName(node);

        if (name === undefined || !CLICKABLE_ELEMENTS.has(name)) return;

        const attributes = attributesOf(node);
        const handlers = attributes.filter(
          (attribute): attribute is HandlerInfo =>
            CLICK_HANDLERS.has(attribute.name) && attribute.name !== undefined,
        );

        if (handlers.length === 0) return;

        const role = attributes.find((attribute) => attribute.name === "role");
        const roleName = literalRoleName(role);
        const handlerNames = handlers.map((handler) => handler.name).join(", ");

        if (roleName !== undefined && INTERACTIVE_ROLES.has(roleName)) {
          const hasTabIndex = attributes.some((attribute) => attribute.name === "tabIndex");
          const hasKeyboardHandler = attributes.some((attribute) =>
            KEYBOARD_HANDLERS.has(attribute.name),
          );

          if (hasTabIndex && hasKeyboardHandler) return;

          context.report({
            node,
            messageId: "inaccessibleRole",
            data: { element: name, role: roleName, handlers: handlerNames },
          });
          return;
        }

        if (handlers.every((handler) => isStopPropagationGuard(handler.attribute.value))) return;

        context.report({
          node,
          messageId: "clickableDiv",
          data: { element: name, handlers: handlerNames },
        });
      },
    };
  },
});
