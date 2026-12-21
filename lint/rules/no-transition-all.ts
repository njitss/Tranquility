import type { Rule } from "@oxlint/plugins";
import { visitClassTokens } from "../class-tokens.ts";

export const noTransitionAllRule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid the `transition-all` utility in production renderer and design-system class strings.",
    },
    messages: {
      transitionAll:
        'Avoid "{{token}}" because it animates every property. Use transition-colors, transition-opacity, transition-transform, or another named transition utility instead.',
    },
  },
  create(context) {
    return visitClassTokens(context, (site) => {
      if (site.utility !== "transition-all") return;
      context.report({ node: site.node, messageId: "transitionAll", data: { token: site.text } });
    });
  },
};
