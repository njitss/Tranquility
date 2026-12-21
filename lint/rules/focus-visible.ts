import type { Rule } from "@oxlint/plugins";
import { visitClassTokens } from "../class-tokens.ts";

const FOCUS_RESETS = new Set(["outline-none", "ring-0"]);

const isRingOrOutlineUtility = (utility: string): boolean =>
  utility === "ring" ||
  utility.startsWith("ring-") ||
  utility === "outline" ||
  utility.startsWith("outline-");

export const focusVisibleRule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Use focus-visible: instead of focus: for visual ring and outline utilities in production renderer and design-system class strings, while allowing focus:outline-none and focus:ring-0 resets.",
    },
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
};
