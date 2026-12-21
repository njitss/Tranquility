import type { ESTree } from "@oxlint/plugins";

export interface ModuleReference {
  readonly specifier: string;
  readonly node: ESTree.Node;
}

const stringValue = (node: ESTree.Node | null | undefined): string | undefined => {
  if (node?.type === "Literal" && typeof (node as ESTree.StringLiteral).value === "string") {
    return (node as ESTree.StringLiteral).value;
  }

  return undefined;
};

const literalPropertyName = (node: ESTree.Node): string | undefined => {
  if (node.type === "Identifier") return node.name;
  if (node.type === "Literal" && typeof (node as ESTree.StringLiteral).value === "string") {
    return (node as ESTree.StringLiteral).value;
  }

  return undefined;
};

/** The module specifier of an import, re-export, dynamic import, or require call. */
export const moduleReference = (node: ESTree.Node): ModuleReference | undefined => {
  switch (node.type) {
    case "ImportDeclaration": {
      const specifier = stringValue(node.source);
      return specifier === undefined ? undefined : { specifier, node: node.source };
    }
    case "ExportNamedDeclaration": {
      const specifier = stringValue(node.source);
      return specifier === undefined ? undefined : { specifier, node: node.source ?? node };
    }
    case "ExportAllDeclaration": {
      const specifier = stringValue(node.source);
      return specifier === undefined ? undefined : { specifier, node: node.source };
    }
    case "ImportExpression": {
      const specifier = stringValue(node.source);
      return specifier === undefined ? undefined : { specifier, node: node.source };
    }
    case "CallExpression": {
      if (node.callee.type !== "Identifier" || node.callee.name !== "require") return undefined;

      const first = node.arguments[0];
      const specifier = stringValue(first);

      return specifier === undefined ? undefined : { specifier, node: first ?? node.callee };
    }
    case "TSImportEqualsDeclaration": {
      const reference = node.moduleReference;

      if (reference.type !== "TSExternalModuleReference") return undefined;

      const specifier = stringValue(reference.expression);

      return specifier === undefined
        ? undefined
        : { specifier, node: reference.expression ?? reference };
    }
    case "ObjectExpression": {
      return undefined;
    }
    default:
      return undefined;
  }
};

export const objectHasKeys = (node: ESTree.ObjectExpression, keys: readonly string[]): boolean => {
  const present = new Set<string>();

  for (const property of node.properties) {
    if (property.type !== "Property" || property.computed) continue;

    const name = literalPropertyName(property.key);

    if (name !== undefined) present.add(name);
  }

  return keys.every((key) => present.has(key));
};
