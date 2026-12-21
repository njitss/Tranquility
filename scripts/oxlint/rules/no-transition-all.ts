import { visitClassTokens } from "../class-tokens.ts";
import { defineRule } from "../define-rule.ts";

export const noTransitionAllRule = defineRule({
  name: "no-transition-all",
  reason: "consistency",
  why: "transition-all animates every changing property, including layout properties, which causes jank and motion nobody intended. Name the properties that actually change, such as transition-colors, transition-opacity, or transition-transform.",
  description:
    "Forbid the `transition-all` utility in production renderer and design-system class strings.",
  file: "apps/desktop/src/renderer/src/components/OverlayPill.tsx",
  fileKinds: ["desktop-renderer", "design-system"],
  goodExample: {
    code: 'export const buttonClass = "transition-transform duration-state-change ease-state-change";',
  },
  cases: {
    fires: [
      {
        name: "plain transition-all utility",
        code: 'export const buttonClass = "transition-all duration-state-change";',
        message: "transition-all",
      },
      {
        name: "variant transition-all utility",
        code: 'export const buttonClass = "hover:transition-all duration-state-change";',
      },
      {
        name: "important transition-all utility",
        code: 'export const buttonClass = "!transition-all hover:!transition-all";',
        reports: 2,
      },
    ],
    passes: [
      {
        name: "named transition properties",
        code: 'export const buttonClass = "transition-colors transition-transform duration-state-change";',
      },
      {
        name: "transition-all in a test file is outside scope",
        code: 'export const buttonClass = "transition-all duration-state-change";',
        file: "apps/desktop/test/example.test.ts",
      },
      {
        name: "production file outside renderer/design-system",
        code: 'export const buttonClass = "transition-all duration-state-change";',
        file: "apps/desktop/src/main/core/example.ts",
      },
    ],
    bypasses: [
      {
        name: "transition-all embedded in a multi-token template",
        code: "export const buttonClass = `flex transition-all duration-state-change`;",
        status: "caught",
      },
    ],
  },
  meta: {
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
});
