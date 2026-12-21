import type { Plugin } from "@oxlint/plugins";
import { focusVisibleRule } from "./rules/focus-visible.ts";
import { noClickableDivRule } from "./rules/no-clickable-div.ts";
import { noDynamicTailwindClassRule } from "./rules/no-dynamic-tailwind-class.ts";
import { noTransitionAllRule } from "./rules/no-transition-all.ts";
import { noTypeEscapesRule } from "./rules/no-type-escapes.ts";
import { preferDvhRule } from "./rules/prefer-dvh.ts";
import { requiredDialogTitleRule } from "./rules/required-dialog-title.ts";
import { testDeterminismRule } from "./rules/test-determinism.ts";
import { typedSuppressionRule } from "./rules/typed-suppression.ts";

const tranquilityPlugin: Plugin = {
  meta: { name: "tranquility" },
  rules: {
    "no-transition-all": noTransitionAllRule,
    "prefer-dvh": preferDvhRule,
    "focus-visible": focusVisibleRule,
    "required-dialog-title": requiredDialogTitleRule,
    "no-clickable-div": noClickableDivRule,
    "no-dynamic-tailwind-class": noDynamicTailwindClassRule,
    "test-determinism": testDeterminismRule,
    "no-type-escapes": noTypeEscapesRule,
    "typed-suppression": typedSuppressionRule,
  },
};

export default tranquilityPlugin;
