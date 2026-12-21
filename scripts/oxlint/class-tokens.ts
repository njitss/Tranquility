import type { Context, ESTree } from "@oxlint/plugins";

export interface ClassTokenSite {
  readonly node: ESTree.Node;
  readonly text: string;
  readonly variants: readonly string[];
  readonly utility: string;
}

const isImportSource = (node: ESTree.Node): boolean => {
  const parent = node.parent;

  return (
    parent?.type === "ImportDeclaration" ||
    parent?.type === "ExportNamedDeclaration" ||
    parent?.type === "ExportAllDeclaration" ||
    parent?.type === "ImportExpression"
  );
};

export const stringTextOf = (node: ESTree.Node): string | undefined => {
  if (node.type === "Literal" && typeof (node as ESTree.StringLiteral).value === "string") {
    return (node as ESTree.StringLiteral).value;
  }

  if (node.type === "TemplateElement") {
    const value = (node as ESTree.TemplateElement).value;
    return value.cooked ?? value.raw;
  }

  return undefined;
};

export const splitVariantToken = (
  token: string,
): { readonly variants: readonly string[]; readonly utility: string } => {
  const parts: string[] = [];
  let current = "";
  let bracketDepth = 0;

  for (const character of token) {
    if (character === "[") bracketDepth += 1;
    if (character === "]") bracketDepth = Math.max(0, bracketDepth - 1);

    if (character === ":" && bracketDepth === 0) {
      parts.push(current);
      current = "";
      continue;
    }

    current += character;
  }

  parts.push(current);
  const utility = (parts.pop() ?? "").replace(/^!/u, "");

  return { variants: parts, utility };
};

export const classTokensOf = (node: ESTree.Node, text: string): readonly ClassTokenSite[] => {
  if (isImportSource(node)) return [];

  const tokens: ClassTokenSite[] = [];

  for (const raw of text.split(/\s+/u)) {
    const token = raw.replace(/^["'`]+|["'`,;]+$/gu, "");

    if (token.length === 0) continue;

    const { variants, utility } = splitVariantToken(token);

    tokens.push({ node, text: token, variants, utility });
  }

  return tokens;
};

export const visitClassTokens = (
  context: Context,
  onToken: (site: ClassTokenSite, text: string) => void,
): Pick<Record<string, (node: ESTree.Node) => void>, "Literal" | "TemplateElement"> => {
  const handle = (node: ESTree.Node) => {
    const text = stringTextOf(node);

    if (text === undefined) return;

    for (const site of classTokensOf(node, text)) {
      onToken(site, text);
    }
  };

  return {
    Literal: handle,
    TemplateElement: handle,
  };
};
