## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`njitss/Tranquility`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

## Execution rules

These rules apply to the main agent and every subagent or swarm worker operating in this repository:

- **Domain language**: Read `GLOSSARY.md` (and any relevant `docs/adr/` files) before naming types, components, issues, or tests. Use canonical terms and avoid listed synonyms.
- **TDD (vertical slices)**: Read and follow the `tdd` skill. Write one failing test at a locked public seam, implement the minimal code to pass, and repeat. Never dump horizontal test suites ahead of implementation or couple tests to internals.
- **Ponytail discipline**: Ship the smallest complete change that solves the ticket. No speculative abstractions, wrappers, config knobs, or unrequested features. Keep existing package boundaries and conventions.
- **Verification**: Run targeted tests and `pnpm typecheck` while iterating, and run the full workspace test suite before committing a completed ticket.
- **Design System & UI**: Before adding or changing UI, read the Design System & UI section of `CODING_STANDARDS.md` and `docs/adr/0004-token-and-component-driven-ui.md`. Consume `@tranquility/design-system` tokens and primitives; use responsive token variables by default and raw `px` only for the documented exceptions. Do not introduce raw hex/rgba, arbitrary pixel typography or sizing, `dark:` token swaps, duplicated class constants, or raw interactive controls. Put new visual values in `packages/design-system/tokens` and regenerate tokens rather than patching values in a view. Run the token/UI guardrail as part of verification.
- **Guardrail ownership**: Treat the UI token guardrail, its reason-required allowlist, and design-token outputs as protected repository invariants. Do not weaken rules or add allowlist/dynamic-style exceptions to hide failures; fix the code or ask the user. Cold reviewers must flag unapproved weakening or exceptions.
- **Pipeline hooks**: `pnpm install` runs `prepare` and auto-installs the lefthook pre-commit hook. Hooks run staged-only Biome/Ruff auto-fixes and re-stage fixed files; never bypass them with `--no-verify`. Fix the finding or report it.
- **Remote pipeline settings**: Treat [docs/agents/pipeline.md](docs/agents/pipeline.md) as the canonical pipeline reference. GitHub-level settings—branch protection, security features, Dependabot activation, and release secrets—live outside git. Required checks `verify` and `secret-scan` plus admin-enforced protection gate `ready-for-release`; never bypass protections or silently skip admin operations—report missing permissions instead. When changing CI, release, or tooling, or when adding a package or service, update hooks, CI, Dependabot configuration, and `docs/agents/pipeline.md` together, then verify remote state via the GitHub API.
- **Cold review gate**: Never self-approve completed work. Have a separate cold reviewer run `code-review` (Standards + Spec, reading `CODING_STANDARDS.md`) and `ponytail-review` against the diff and ticket before merging; reviewers report findings and authors fix them. The Standards review explicitly checks design-system token, primitive, responsive-unit, and exception-policy compliance, and flags unapproved rule weakening or allowlist/dynamic-style exceptions.
- **Lint gate**: `pnpm lint` is the single lint gate: Biome format/organize-import checks (its linter is disabled), Oxlint at error with `--max-warnings 0` and `--report-unused-disable-directives` (built-in correctness, React hooks, and `tranquility/*` rules), the generated rule catalogue check, typed-escape scan, real-Oxlint rule fixture suite, and Ruff. Do not add warning-mode debt.
- **Custom lint rules**: Author rules under `scripts/oxlint/` through the local TypeScript `defineRule` factory (no Effect dependency, no raw `{ meta, create }` rule objects, no `.mjs` rule modules). Each rule needs a reason/rationale, scope, good example, at least three firing cases, three passing cases, and a caught bypass case; test through the real Oxlint CLI fixture harness and regenerate `scripts/oxlint/RULES.md`. The `tranquility/rule-via-factory` rule enforces this.
- **Suppressions**: Every suppression names the specific rule and a reason: `// oxlint-disable-next-line <plugin>/<rule> -- <reason>`. Bare disables, unexplained disables, unused disables, and new production `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` directives fail. Prefer fixing the code; a suppression is a reviewed exception, not a shortcut.
- **Shrink-only baselines**: When a legacy set is too large to fix in the introducing change, add it to `scripts/oxlint/baselines.json` keyed by rule and repo-relative file. New files start at zero; update mode may only lower counts and never raises or adds entries; check mode fails raised, stale, deleted-file, missing-rule, and non-baseline findings. Baseline edits are reviewed like any rule change.
- **Guardrail ownership**: Treat the UI token guardrail, its reason-required allowlist, design-token outputs, `biome.json`, `oxlint.config.ts`, the Oxlint rules, suppression scanning, and baselines as protected repository invariants. Do not weaken rules or add allowlist/dynamic-style/suppression exceptions to hide failures; fix the code or ask the user. Cold reviewers must flag unapproved weakening or exceptions.
- **Cold review gate**: Never self-approve completed work. Have a separate cold reviewer run `code-review` (Standards + Spec, reading `CODING_STANDARDS.md`) and `ponytail-review` against the diff and ticket before merging; reviewers report findings and authors fix them. The Standards review explicitly checks design-system token, primitive, responsive-unit, and exception-policy compliance, and flags unapproved rule weakening or allowlist/dynamic-style exceptions.
- **Git & PR workflow**: Implement each issue on a dedicated branch off `ready-for-release` (e.g. `feat/issue-<number>`). After verification and cold review pass, push the issue branch and open a Pull Request targeting `ready-for-release`. Never push or merge directly into `main`; the user merges `ready-for-release` into `main` manually.

### Environment gotchas

- **Apple Silicon Node/pnpm:** Prefix Node/pnpm commands with `PATH="/opt/homebrew/bin:$PATH"` so arm64 native binaries (`@biomejs/cli-darwin-arm64`, `@rollup/rollup-darwin-arm64`) resolve instead of x64 Rosetta binaries.
- **Workspace build dependency:** `@tranquility/shared` exports `./dist/*.js`; run `pnpm --filter @tranquility/shared build` after editing `packages/shared/src` so `apps/desktop` sees the changes.
- **Python hook prerequisite:** Run `uv sync --directory services/inference` so `uv run --no-sync ruff` works for the Python pre-commit hook.
- **Default branch and releases:** `main` must be refreshed from `ready-for-release` before the tag-only release workflow and Dependabot version updates activate. Releases require the `TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET` repository secret (the maintainer adds it before the first tag release; never commit secret values). The maintainer handles merging `ready-for-release` into `main`.
