import type { ESTree, Rule } from "@oxlint/plugins";

const isFunctionExpression = (node: ESTree.Node | undefined): boolean =>
  node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression";

const isSetTimeoutCallee = (callee: ESTree.Node | undefined): boolean => {
  if (callee?.type === "Identifier") return callee.name === "setTimeout";
  if (callee?.type !== "MemberExpression" || callee.computed) return false;

  const object = callee.object;
  const property = callee.property;

  return (
    object.type === "Identifier" &&
    (object.name === "window" || object.name === "globalThis") &&
    property.type === "Identifier" &&
    property.name === "setTimeout"
  );
};

const containsSetTimeout = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(containsSetTimeout);
  if (value === null || typeof value !== "object") return false;

  const record = value as Record<string, unknown>;

  if (record.type === "CallExpression") {
    const callee = record.callee as ESTree.Node | undefined;

    if (isSetTimeoutCallee(callee)) return true;
  }

  for (const [key, child] of Object.entries(record)) {
    if (key === "parent" || key === "loc" || key === "range") continue;
    if (containsSetTimeout(child)) return true;
  }

  return false;
};

const isMemberCall = (
  node: ESTree.CallExpression,
  objectName: string,
  methods: readonly string[],
): boolean => {
  if (node.callee.type !== "MemberExpression" || node.callee.computed) return false;

  const object = node.callee.object;
  const property = node.callee.property;

  return (
    object.type === "Identifier" &&
    object.name === objectName &&
    property.type === "Identifier" &&
    methods.includes(property.name)
  );
};

const isDateObject = (node: ESTree.Node): boolean => {
  if (node.type === "Identifier") return node.name === "Date";
  if (node.type !== "MemberExpression" || node.computed) return false;

  return (
    node.object.type === "Identifier" &&
    (node.object.name === "globalThis" || node.object.name === "window") &&
    node.property.type === "Identifier" &&
    node.property.name === "Date"
  );
};

const isWallClockRead = (node: ESTree.Node): string | undefined => {
  if (node.type === "CallExpression") {
    if (
      node.callee.type === "MemberExpression" &&
      !node.callee.computed &&
      isDateObject(node.callee.object) &&
      node.callee.property.type === "Identifier" &&
      node.callee.property.name === "now"
    ) {
      return "Date.now()";
    }
    return undefined;
  }

  if (node.type === "NewExpression" && isDateObject(node.callee) && node.arguments.length === 0) {
    return "new Date()";
  }

  return undefined;
};

export const testDeterminismRule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid fixed sleeps (promise-wrapped setTimeout delays and Playwright waitForTimeout) in test files, and forbid wall-clock reads (Date.now() and argument-less new Date()) unless the file configures fake timers or fixed system time.",
    },
    messages: {
      fixedSleep:
        "Fixed timed wait in a test delays CI and races the scheduler. Wait for an observable condition with expect.poll/.toPass or an event gate/deferred instead.",
      waitForTimeout:
        "Playwright waitForTimeout is a fixed timed wait. Wait for a condition or assertion (auto-waiting, expect.poll, or toPass) instead.",
      wallClock:
        "{{what}} reads the wall clock, so this test depends on when it runs. Fix the time with vi.useFakeTimers()/vi.setSystemTime(value), or use a fixed date literal.",
    },
  },
  create(context) {
    // File-level syntax heuristic: any vi.useFakeTimers/setSystemTime call in the file exempts
    // wall-clock reads; AST-only rules cannot prove call ordering, reachability, or runtime binding.
    let clockConfigured = false;
    const wallClockNodes: { readonly node: ESTree.Node; readonly what: string }[] = [];

    return {
      NewExpression(node: ESTree.NewExpression) {
        if (isDateObject(node.callee) && node.arguments.length === 0) {
          wallClockNodes.push({ node, what: "new Date()" });
          return;
        }

        if (
          node.callee.type !== "Identifier" ||
          node.callee.name !== "Promise" ||
          node.arguments.length === 0
        ) {
          return;
        }

        const executor = node.arguments[0];

        if (executor === undefined || !isFunctionExpression(executor)) return;
        if (!containsSetTimeout(executor)) return;

        context.report({ node, messageId: "fixedSleep" });
      },
      CallExpression(node: ESTree.CallExpression) {
        if (
          node.callee.type === "MemberExpression" &&
          !node.callee.computed &&
          node.callee.property.type === "Identifier" &&
          node.callee.property.name === "waitForTimeout"
        ) {
          context.report({ node, messageId: "waitForTimeout" });
          return;
        }

        if (isMemberCall(node, "vi", ["useFakeTimers", "setSystemTime"])) {
          clockConfigured = true;
        }

        const wallClock = isWallClockRead(node);

        if (wallClock !== undefined) {
          wallClockNodes.push({ node, what: wallClock });
        }
      },
      "Program:exit"() {
        if (clockConfigured) return;

        for (const entry of wallClockNodes) {
          context.report({
            node: entry.node,
            messageId: "wallClock",
            data: { what: entry.what },
          });
        }
      },
    };
  },
};
