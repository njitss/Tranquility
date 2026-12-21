# Single-Source Design Token Pipeline and Component-Driven Renderer Boundary

All visual design tokens (colors, radii, shadows, glass materials, slider, switch, FAB geometry, and Voice Orb palettes) live in `packages/design-system/tokens/*.json` and compile via `build-tokens.mjs` into `--tq-*` CSS custom properties, Tailwind `@theme` utilities, and TypeScript tokens checked by `check:tokens`. Desktop views in `apps/desktop/src/renderer/src/` consume `@tranquility/design-system` primitives rather than hardcoded hex values or ad-hoc CSS.

## Considered Options

- **Introducing a separate static `tranquility-ui.css` alongside `@tranquility/design-system`**: Rejected because dual token definitions drift between Tailwind classes, CSS variables, and TypeScript runtime constants such as canvas `VoiceOrb` palettes and EPUB iframe theme injection.
- **Allowing per-view Tailwind arbitrary hex or pixel styles**: Rejected because visual tuning across **Library**, **Reading Room**, **Settings**, **Voice Design**, and floating popovers becomes fragmented and inconsistent across Light and Dark themes.

## Consequences

- **Single source of truth**: `packages/design-system/tokens/*.json` drives every visual variable, and `pnpm --filter @tranquility/design-system check:tokens` guards against unregenerated drift in CI.
- **Shared primitives**: Reusable components (`Card` with `nested` variant, `CollapsibleSection`, `Slider`, `Switch`, `Textarea`, `FabPill`, `Modal`, `VoiceOrb`, and borderless utility `Button`) live in `@tranquility/design-system` and are consumed across `apps/desktop`.
- **Iframe token parity**: Dynamic EPUB iframe styling (`FoliateReaderCanvas`) reads resolved `--tq-*` or exported design tokens rather than duplicating raw hex constants.
- **Normative standards and enforcement**: The Design System & UI section of `CODING_STANDARDS.md` is the normative contributor policy for token usage, responsive units, primitive boundaries, and documented exceptions. The standalone `check:ui-tokens` guardrail composes into `pnpm lint` and scans production renderer and design-system sources against a reason-required, shrink-only allowlist.
