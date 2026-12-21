import { type Plugin, definePlugin } from "@oxlint/plugins";
import type { ContractRule } from "./define-rule.ts";
import { noElectronOutsideDesktopShellRule } from "./rules/no-electron-outside-desktop-shell.ts";
import { noNodeBuiltinsInSandboxedCodeRule } from "./rules/no-node-builtins-in-sandboxed-code.ts";
import { noTypeEscapesRule } from "./rules/no-type-escapes.ts";
import { noZodInIpcPreloadRule } from "./rules/no-zod-in-ipc-preload.ts";
import { ruleViaFactoryRule } from "./rules/rule-via-factory.ts";
import { testDeterminismRule } from "./rules/test-determinism.ts";
import { typedSuppressionRule } from "./rules/typed-suppression.ts";

export const tranquilityRules: Record<string, ContractRule> = {
  "rule-via-factory": ruleViaFactoryRule,
  "no-electron-outside-desktop-shell": noElectronOutsideDesktopShellRule,
  "no-node-builtins-in-sandboxed-code": noNodeBuiltinsInSandboxedCodeRule,
  "no-zod-in-ipc-preload": noZodInIpcPreloadRule,
  "no-type-escapes": noTypeEscapesRule,
  "test-determinism": testDeterminismRule,
  "typed-suppression": typedSuppressionRule,
};

export const tranquilityPlugin: Plugin = definePlugin({
  meta: { name: "tranquility" },
  rules: tranquilityRules,
});

export default tranquilityPlugin;
