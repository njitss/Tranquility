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
- **Verification**: Run targeted tests and `pnpm typecheck` while iterating, and run the full workspace test suite before committing a completed ticket. When package coverage gates are configured, `pnpm test` also enforces coverage thresholds; never bypass or loosen those gates.
- **Test quality**: Read the Testing section of `CODING_STANDARDS.md` before adding or restructuring tests. Tests assert external behavior at public seams using semantic queries. Do not add Tailwind/CSS class assertions, documentation-prose or source-text regex tests, bare `.skip`/`.only`, weak truthy assertions, or test-only production hooks. Reuse the shared test setup and typed fixture/factory helpers. Every bug fix needs a regression test; every new behavior needs a behavior test with error paths where applicable.
- **Coverage-aware verification**: Run tests with coverage for touched packages and inspect the report for changed code and critical-module floors. Never lower thresholds, add coverage exclusions, weaken or delete meaningful tests, raise timeouts, or add skips to make CI pass; fix the gap or get explicit approval recorded on the issue.
- **Refactors and extractions**: When extracting or moving logic or components, add direct tests for the new module in the same PR and verify it appears in coverage. Refactor PRs must preserve or improve coverage; an untested extracted module is an incomplete refactor.
- **Determinism and test shape**: Keep test files focused by behavior and split oversized suites when touching them. Avoid fixed sleeps and unconfigured wall-clock reads; use deterministic polling, event gates, or fake timers. Restore mocks and DOM state via shared setup.
- **Coverage guardrails**: Treat coverage configuration, thresholds, test-scope exclusions, and critical-module floors as protected repository invariants alongside the lint guardrails. Do not lower a threshold, exclude a module, or weaken a check to make a failure disappear; change the code or ask the user. Cold reviewers must flag any unapproved coverage-policy weakening.
- **Design System & UI**: Before adding or changing UI, read the Design System & UI section of `CODING_STANDARDS.md` and `docs/adr/0004-token-and-component-driven-ui.md`. Consume `@tranquility/design-system` tokens and primitives; use responsive token variables by default and raw `px` only for the documented exceptions. Do not introduce raw hex/rgba, arbitrary pixel typography or sizing, `dark:` token swaps, duplicated class constants, or raw interactive controls. Put new visual values in `packages/design-system/tokens` and regenerate tokens rather than patching values in a view. Run the token/UI guardrail as part of verification.
- **Pipeline hooks**: `pnpm install` runs `prepare` and auto-installs the lefthook pre-commit hook. Hooks run staged-file Biome/Ruff auto-fixes and Oxlint, plus relevant UI/design-token guardrails and custom lint-rule fixture tests; never bypass them with `--no-verify`. Fix the finding or report it.
- **Remote pipeline settings**: Treat [docs/agents/pipeline.md](docs/agents/pipeline.md) as the canonical pipeline reference. GitHub-level settings—branch protection, security features, Dependabot activation, and release secrets—live outside git. Required checks `verify` and `secret-scan` plus admin-enforced protection gate `ready-for-release`; never bypass protections or silently skip admin operations—report missing permissions instead. When changing CI, release, or tooling, or when adding a package or service, update hooks, CI, Dependabot configuration, and `docs/agents/pipeline.md` together, then verify remote state via the GitHub API.
- **Cold review gate**: Never self-approve completed work. Have a separate cold reviewer run `code-review` (Standards + Spec, reading `CODING_STANDARDS.md` and its Testing section) and `ponytail-review` against the diff and ticket before merging; reviewers must inspect the coverage delta and flag new brittle tests, untested extracted modules, skipped tests, timeout raises, or weakened coverage config. Reviewers report findings and authors fix them. The Standards review explicitly checks design-system token, primitive, responsive-unit, and exception-policy compliance, and flags unapproved rule weakening or allowlist/dynamic-style exceptions.
- **Lint gate**: `pnpm lint` is the single lint gate: Biome format/organize-import checks (its linter is disabled), the UI token guardrail, Oxlint directly at error with `--max-warnings 0` and `--report-unused-disable-directives`, standard rule fixture tests, and Ruff. Do not add warning-mode debt.
- **Custom lint rules**: Author custom rules as plain `@oxlint/plugins` `{ meta, create }` objects under `lint/rules/` and register them in `lint/plugin.ts` (no local rule factory, catalogue generator, or contract DSL). Scope rules with native `overrides` globs in `oxlint.config.ts` rather than custom file-classification logic. Keep fixture coverage in `lint/rules.test.ts`; static import boundaries use Oxlint's built-in `no-restricted-imports` overrides.
- **Suppressions**: Every suppression names the specific rule and a reason: `// oxlint-disable-next-line <plugin>/<rule> -- <reason>`. Bare disables, unexplained disables, unused disables (`--report-unused-disable-directives`), and new production `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` directives fail. Prefer fixing the code; a suppression is a reviewed exception, not a shortcut.
- **Shrink-only suppressions**: When a legacy set is too large to fix in the introducing change, generate or update the native `oxlint-suppressions.json` with `oxlint --suppress-all` and prune resolved entries with `oxlint --prune-suppressions`. New files start at zero; suppression file edits are reviewed like any rule change and must not raise counts or add unrelated entries.
- **Guardrail ownership**: Treat the UI token guardrail, its reason-required allowlist, design-token outputs, `biome.json`, `oxlint.config.ts`, the Oxlint rules, native suppression file, and lint overrides as protected repository invariants. Do not weaken rules or add allowlist/dynamic-style/suppression exceptions to hide failures; fix the code or ask the user. Cold reviewers must flag unapproved weakening or exceptions.
- **Git & PR workflow**: Implement each issue on a dedicated branch off `ready-for-release` (e.g. `feat/issue-<number>`). After verification and cold review pass, push the issue branch and open a Pull Request targeting `ready-for-release`. Never push or merge directly into `main`; the user merges `ready-for-release` into `main` manually.

### Environment gotchas

- **Apple Silicon Node/pnpm:** Prefix Node/pnpm commands with `PATH="/opt/homebrew/bin:$PATH"` so arm64 native binaries (`@biomejs/cli-darwin-arm64`, `@rollup/rollup-darwin-arm64`) resolve instead of x64 Rosetta binaries.
- **Workspace build dependency:** `@tranquility/shared` exports `./dist/*.js`; run `pnpm --filter @tranquility/shared build` after editing `packages/shared/src` so `apps/desktop` sees the changes.
- **Python hook prerequisite:** Run `uv sync --directory services/inference` so `uv run --no-sync ruff` works for the Python pre-commit hook.
- **Default branch and releases:** `main` must be refreshed from `ready-for-release` before the tag-only release workflow and Dependabot version updates activate. Releases require the `TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET` repository secret (the maintainer adds it before the first tag release; never commit secret values). The maintainer handles merging `ready-for-release` into `main`.
