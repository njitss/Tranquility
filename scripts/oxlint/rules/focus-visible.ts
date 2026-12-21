import { visitClassTokens } from "../class-tokens.ts";
import { defineRule } from "../define-rule.ts";

const FOCUS_RESETS = new Set(["outline-none", "ring-0"]);

const isRingOrOutlineUtility = (utility: string): boolean =>
  utility === "ring" ||
  utility.startsWith("ring-") ||
  utility === "outline" ||
  utility.startsWith("outline-");

export const focusVisibleRule = defineRule({
  name: "focus-visible",
  reason: "consistency",
  why: "Styling ring or outline utilities on raw focus triggers sticky focus rings after mouse clicks. focus-visible shows the indicator for keyboard users without firing on pointer interaction; explicit focus resets stay allowed.",
  description:
    "Use focus-visible: instead of focus: for visual ring and outline utilities in production renderer and design-system class strings, while allowing focus:outline-none and focus:ring-0 resets.",
  file: "apps/desktop/src/renderer/src/components/ReaderSearchPopover.tsx",
  fileKinds: ["desktop-renderer", "design-system"],
  goodExample: {
    code: 'export const controlClass = "focus-visible:outline-2 focus-visible:outline-primary focus:outline-none focus:ring-0";',
  },
  cases: {
    fires: [
      {
        name: "focus ring utility",
        code: 'export const controlClass = "focus:ring-2 focus:ring-primary";',
        message: "focus-visible:",
        reports: 2,
      },
      {
        name: "focus outline utility",
        code: 'export const controlClass = "focus:outline-2 focus:outline-primary";',
        reports: 2,
      },
      {
        name: "stacked variant focus ring",
        code: 'export const controlClass = "dark:focus:ring-2";',
      },
    ],
    passes: [
      {
        name: "focus-visible ring and outline utilities",
        code: 'export const controlClass = "focus-visible:ring-2 focus-visible:outline-2";',
      },
      {
        name: "explicit focus resets",
        code: 'export const controlClass = "focus:outline-none focus:ring-0";',
      },
      {
        name: "non-ring focus utilities",
        code: 'export const controlClass = "focus:border-primary";',
      },
      {
        name: "focus ring in a test file is outside scope",
        code: 'export const controlClass = "focus:ring-2";',
        file: "apps/desktop/test/example.test.ts",
      },
    ],
    bypasses: [
      {
        name: "variant focus ring in a template string",
        code: "export const controlClass = `focus:ring-2 ${extra}`;",
        status: "caught",
      },
    ],
  },
  meta: {
    messages: {
      focusVisible:
        'Use focus-visible: instead of focus: for visual ring/outline utility "{{token}}", so focus rings do not stick after pointer clicks. Keep focus:outline-none and focus:ring-0 resets.',
    },
  },
  create(context) {
    return visitClassTokens(context, (site) => {
      if (!site.variants.includes("focus")) return;
      if (!isRingOrOutlineUtility(site.utility)) return;
      if (FOCUS_RESETS.has(site.utility)) return;

      context.report({
        node: site.node,
        messageId: "focusVisible",
        data: { token: site.text },
      });
    });
  },
});
