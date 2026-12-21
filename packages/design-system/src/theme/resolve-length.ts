export interface LengthResolutionContext {
  rootFontSize?: number;
  fontSize?: number;
  viewportWidth?: number;
  viewportHeight?: number;
}

const LENGTH_UNITS = new Set(["", "rem", "em", "vw", "vh", "px"]);

function parseUnitValue(expression: string): { amount: number; unit: string } | null {
  const isDigit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9";
  let cursor = 0;
  if (expression[cursor] === "+" || expression[cursor] === "-") {
    cursor += 1;
  }
  let digitCount = 0;
  while (isDigit(expression[cursor])) {
    cursor += 1;
    digitCount += 1;
  }
  if (expression[cursor] === ".") {
    cursor += 1;
    while (isDigit(expression[cursor])) {
      cursor += 1;
      digitCount += 1;
    }
  }
  if (digitCount === 0) {
    return null;
  }
  const amount = Number(expression.slice(0, cursor));
  const unit = expression.slice(cursor);
  if (!LENGTH_UNITS.has(unit)) {
    return null;
  }
  return { amount, unit };
}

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

function splitTopLevel(expression: string, operators: readonly string[]): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let quote: string | null = null;
  for (let index = 0; index < expression.length; index += 1) {
    const char = expression[index] ?? "";
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (depth === 0 && operators.includes(char)) {
      if ((char === "+" || char === "-") && expression.slice(start, index).trim().length === 0) {
        continue;
      }
      const previous = expression[index - 1] ?? "";
      const next = expression[index + 1] ?? "";
      if ((char === "+" || char === "-") && !/\s/.test(previous) && !/\s/.test(next)) {
        continue;
      }
      parts.push(expression.slice(start, index));
      parts.push(char);
      start = index + 1;
    }
  }
  parts.push(expression.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

function resolveCalc(inner: string, context: Required<LengthResolutionContext>): number {
  const additive = splitTopLevel(inner, ["+", "-"]);
  if (additive.length === 1) {
    const multiplicative = splitTopLevel(inner, ["*", "/"]);
    if (multiplicative.length === 1) {
      return resolveExpression(inner, context);
    }
    let value = resolveExpression(multiplicative[0] ?? "", context);
    for (let index = 1; index < multiplicative.length; index += 2) {
      const operator = multiplicative[index];
      const operand = resolveExpression(multiplicative[index + 1] ?? "", context);
      value = operator === "*" ? value * operand : value / operand;
    }
    return value;
  }
  if (additive.length % 2 === 0) {
    throw new Error(`Malformed calc expression: "${inner}"`);
  }
  let value = resolveCalc(additive[0] ?? "", context);
  for (let index = 1; index < additive.length; index += 2) {
    const operator = additive[index];
    const operand = resolveCalc(additive[index + 1] ?? "", context);
    value = operator === "+" ? value + operand : value - operand;
  }
  return value;
}

function resolveExpression(value: string, context: Required<LengthResolutionContext>): number {
  const expression = value.trim();
  if (expression.length === 0) {
    throw new Error("Length expression cannot be empty.");
  }

  if (expression.startsWith("calc(") && expression.endsWith(")")) {
    return resolveCalc(expression.slice(5, -1), context);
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
    if (args.length < 2) {
      throw new Error(`${fn}() requires at least two arguments: "${value}"`);
    }
    const numbers = args.map((arg) => resolveExpression(arg, context));
    return fn === "min" ? Math.min(...numbers) : Math.max(...numbers);
  }

  if (expression.includes("(") || expression.includes(")")) {
    throw new Error(`Unsupported length expression: "${value}"`);
  }

  const parsed = parseUnitValue(expression);
  if (!parsed) {
    throw new Error(`Unsupported length value: "${value}"`);
  }
  const { amount, unit } = parsed;
  if (unit === "") {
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
