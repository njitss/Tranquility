export interface LengthResolutionContext {
  rootFontSize?: number;
  fontSize?: number;
  viewportWidth?: number;
  viewportHeight?: number;
}

const UNIT_PATTERN = /^([+-]?(?:\d+\.?\d*|\.\d+))(rem|em|vw|vh|px)?$/;

function splitFunctionArgs(body: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
      if (depth < 0) {
        throw new Error(`Malformed length expression: "${body}"`);
      }
    } else if (char === "," && depth === 0) {
      args.push(body.slice(start, index));
      start = index + 1;
    }
  }
  if (depth !== 0) {
    throw new Error(`Malformed length expression: "${body}"`);
  }
  args.push(body.slice(start));
  return args.map((arg) => arg.trim());
}

function resolveExpression(value: string, context: Required<LengthResolutionContext>): number {
  const expression = value.trim();
  if (expression.length === 0) {
    throw new Error("Length expression cannot be empty.");
  }

  for (const fn of ["min", "max", "clamp"] as const) {
    if (!expression.startsWith(`${fn}(`) || !expression.endsWith(")")) {
      continue;
    }
    const args = splitFunctionArgs(expression.slice(fn.length + 1, -1));
    if (fn === "clamp") {
      if (args.length !== 3) {
        throw new Error(`clamp() requires three arguments: "${value}"`);
      }
      const minimum = resolveExpression(args[0] ?? "", context);
      const preferred = resolveExpression(args[1] ?? "", context);
      const maximum = resolveExpression(args[2] ?? "", context);
      return Math.min(maximum, Math.max(minimum, preferred));
    }
    const expected = fn === "min" ? 2 : 2;
    if (args.length < expected) {
      throw new Error(`${fn}() requires at least two arguments: "${value}"`);
    }
    const numbers = args.map((arg) => resolveExpression(arg, context));
    return fn === "min" ? Math.min(...numbers) : Math.max(...numbers);
  }

  if (expression.includes("(") || expression.includes(")")) {
    throw new Error(`Unsupported length expression: "${value}"`);
  }

  const match = UNIT_PATTERN.exec(expression);
  if (!match) {
    throw new Error(`Unsupported length value: "${value}"`);
  }
  const amount = Number(match[1]);
  const unit = match[2];
  if (!unit) {
    return amount;
  }
  switch (unit) {
    case "rem":
      return amount * context.rootFontSize;
    case "em":
      return amount * context.fontSize;
    case "vw":
      return (amount / 100) * context.viewportWidth;
    case "vh":
      return (amount / 100) * context.viewportHeight;
    case "px":
      return amount;
    default:
      throw new Error(`Unsupported length unit: "${unit}"`);
  }
}

/**
 * Resolves a design-system CSS length token to pixels for JavaScript consumers such as
 * Reading Room pagination and EPUB iframe styling.
 */
export function resolveTokenLength(value: string, context: LengthResolutionContext = {}): number {
  const rootFontSize = context.rootFontSize ?? 16;
  const resolvedContext: Required<LengthResolutionContext> = {
    rootFontSize,
    fontSize: context.fontSize ?? rootFontSize,
    viewportWidth: context.viewportWidth ?? 0,
    viewportHeight: context.viewportHeight ?? 0,
  };
  const result = resolveExpression(value, resolvedContext);
  if (!Number.isFinite(result)) {
    throw new Error(`Length expression resolved to a non-finite value: "${value}"`);
  }
  return result;
}
