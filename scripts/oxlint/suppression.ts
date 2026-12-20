export interface ValidSuppression {
  readonly kind: "valid";
  readonly rules: readonly string[];
  readonly reason: string;
}

export interface InvalidSuppression {
  readonly kind: "invalid";
  readonly problem: string;
}

export const LINT_DISABLE_DIRECTIVE = /^(?:ox|es)lint-disable(?:-next-line|-line)?(?:\s+(.*))?$/su;

const RULES_AND_REASON = /^([\w@.-]+\/[\w-]+(?:\s*,\s*[\w@.-]+\/[\w-]+)*)\s+--\s+(\S.*)$/su;

export const TS_DIRECTIVE = /^@(?:ts-ignore|ts-expect-error|ts-nocheck)\b/u;

export const commentBody = (raw: string): string => {
  const trimmed = raw.trim();

  if (trimmed.startsWith("//")) return trimmed.slice(2).trim();
  if (trimmed.startsWith("/*") && trimmed.endsWith("*/")) {
    return trimmed
      .slice(2, -2)
      .split("\n")
      .map((line) => line.replace(/^\s*\*\s?/u, ""))
      .join("\n")
      .trim();
  }

  return trimmed.replace(/^\*/u, "").trim();
};

export type ParsedSuppression =
  | ValidSuppression
  | InvalidSuppression
  | { readonly kind: "not-a-suppression" };

export const parseSuppression = (body: string): ParsedSuppression => {
  const directive = LINT_DISABLE_DIRECTIVE.exec(body.trim());

  if (directive === null) return { kind: "not-a-suppression" };

  const match = RULES_AND_REASON.exec(directive[1]?.trim() ?? "");

  if (match === null) {
    return {
      kind: "invalid",
      problem: "a lint disable needs `<plugin>/<rule> -- <reason>`",
    };
  }

  return {
    kind: "valid",
    rules: (match[1] ?? "")
      .split(",")
      .map((rule) => rule.trim())
      .filter(Boolean),
    reason: (match[2] ?? "").trim(),
  };
};
