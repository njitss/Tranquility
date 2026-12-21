import { classTokensOf, stringTextOf } from "../class-tokens.ts";
import { defineRule } from "../define-rule.ts";

const SCREEN_HEIGHT_UTILITIES = new Set(["h-screen", "min-h-screen", "max-h-screen"]);
const VH_100 = /\b100vh\b/u;

export const preferDvhRule = defineRule({
  name: "prefer-dvh",
  reason: "bug",
  why: "100vh and screen-height utilities ignore browser or window chrome on dynamic viewports, so content can be clipped or pushed behind toolbars. Dynamic viewport units (dvh) track the real visible area.",
  description:
    "Use dynamic viewport height utilities and 100dvh instead of h-screen/min-h-screen/max-h-screen or 100vh in production renderer and design-system code.",
  file: "apps/desktop/src/renderer/src/AppShell.tsx",
  fileKinds: ["desktop-renderer", "design-system"],
  goodExample: {
    code: 'export const shellClass = "relative h-dvh overflow-hidden bg-background";\nexport const style = { maxHeight: "calc(100dvh - 2rem)" };',
  },
  cases: {
    fires: [
      {
        name: "h-screen utility",
        code: 'export const shellClass = "relative h-screen overflow-hidden";',
        message: "h-screen",
      },
      {
        name: "min-h-screen and max-h-screen utilities",
        code: 'export const shellClass = "min-h-screen max-h-screen";',
        reports: 2,
      },
      {
        name: "arbitrary class containing 100vh",
        code: 'export const popoverClass = "max-h-[min(32rem,calc(100vh-5rem))] overflow-y-auto";',
        message: "100vh",
      },
      {
        name: "inline style containing 100vh",
        code: 'export const style = { maxHeight: "calc(100vh - 2rem)" };',
      },
      {
        name: "variant screen height utility",
        code: 'export const shellClass = "md:min-h-screen";',
      },
    ],
    passes: [
      {
        name: "dynamic viewport utilities",
        code: 'export const shellClass = "h-dvh min-h-dvh max-h-dvh";',
      },
      {
        name: "arbitrary class using 100dvh",
        code: 'export const popoverClass = "max-h-[min(32rem,calc(100dvh-5rem))]";',
      },
      {
        name: "inline style using 100dvh",
        code: 'export const style = { maxHeight: "calc(100dvh - 2rem)" };',
      },
      {
        name: "h-screen in a test file is outside scope",
        code: 'export const shellClass = "h-screen";',
        file: "apps/desktop/test/example.test.ts",
      },
    ],
    bypasses: [
      {
        name: "100vh at token boundary in a template string",
        code: "export const style = `calc(100vh - 2rem)`;",
        status: "caught",
      },
    ],
  },
  meta: {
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
});
