import { type Plugin, definePlugin } from "@oxlint/plugins";
import type { ContractRule } from "./define-rule.ts";
import { focusVisibleRule } from "./rules/focus-visible.ts";
import { noClickableDivRule } from "./rules/no-clickable-div.ts";
import { noDynamicTailwindClassRule } from "./rules/no-dynamic-tailwind-class.ts";
import { noElectronOutsideDesktopShellRule } from "./rules/no-electron-outside-desktop-shell.ts";
import { noNodeBuiltinsInSandboxedCodeRule } from "./rules/no-node-builtins-in-sandboxed-code.ts";
import { noTransitionAllRule } from "./rules/no-transition-all.ts";
import { noTypeEscapesRule } from "./rules/no-type-escapes.ts";
import { noZodInIpcPreloadRule } from "./rules/no-zod-in-ipc-preload.ts";
import { preferDvhRule } from "./rules/prefer-dvh.ts";
import { requiredDialogTitleRule } from "./rules/required-dialog-title.ts";
import { ruleViaFactoryRule } from "./rules/rule-via-factory.ts";
import { testDeterminismRule } from "./rules/test-determinism.ts";
import { typedSuppressionRule } from "./rules/typed-suppression.ts";

export const tranquilityRules: Record<string, ContractRule> = {
  "rule-via-factory": ruleViaFactoryRule,
  "no-electron-outside-desktop-shell": noElectronOutsideDesktopShellRule,
  "no-node-builtins-in-sandboxed-code": noNodeBuiltinsInSandboxedCodeRule,
  "no-zod-in-ipc-preload": noZodInIpcPreloadRule,
  "no-type-escapes": noTypeEscapesRule,
  "no-transition-all": noTransitionAllRule,
  "prefer-dvh": preferDvhRule,
  "focus-visible": focusVisibleRule,
  "required-dialog-title": requiredDialogTitleRule,
  "no-clickable-div": noClickableDivRule,
  "no-dynamic-tailwind-class": noDynamicTailwindClassRule,
  "test-determinism": testDeterminismRule,
  "typed-suppression": typedSuppressionRule,
};

export const tranquilityPlugin: Plugin = definePlugin({
  meta: { name: "tranquility" },
  rules: tranquilityRules,
});

export default tranquilityPlugin;
