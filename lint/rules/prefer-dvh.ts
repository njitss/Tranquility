import type { Rule } from "@oxlint/plugins";
import { classTokensOf, stringTextOf } from "../class-tokens.ts";

const SCREEN_HEIGHT_UTILITIES = new Set(["h-screen", "min-h-screen", "max-h-screen"]);
const VH_100 = /\b100vh\b/u;

export const preferDvhRule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Use dynamic viewport height utilities and 100dvh instead of h-screen/min-h-screen/max-h-screen or 100vh in production renderer and design-system code.",
    },
    messages: {
      screenUtility:
        'Avoid "{{token}}" because it uses the full screen viewport. Use the matching dvh utility (h-dvh, min-h-dvh, or max-h-dvh) instead.',
      rawVh: "Avoid 100vh here; use 100dvh so the layout follows the dynamic viewport height.",
    },
  },
  create(context) {
    const handle = (node: Parameters<typeof stringTextOf>[0]) => {
      const text = stringTextOf(node);

      if (text === undefined) return;

      for (const site of classTokensOf(node, text)) {
        if (!SCREEN_HEIGHT_UTILITIES.has(site.utility)) continue;

        context.report({
          node: site.node,
          messageId: "screenUtility",
          data: { token: site.text },
        });
      }

      if (VH_100.test(text)) {
        context.report({ node, messageId: "rawVh" });
      }
    };

    return { Literal: handle, TemplateElement: handle };
  },
};
