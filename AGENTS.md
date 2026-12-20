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
- **Cold review gate**: Never self-approve completed work. Have a separate cold reviewer run `code-review` (Standards + Spec, reading `CODING_STANDARDS.md` and its Testing section) and `ponytail-review` against the diff and ticket before merging; reviewers must inspect the coverage delta and flag new brittle tests, untested extracted modules, skipped tests, timeout raises, or weakened coverage config. Reviewers report findings and authors fix them.
- **Git & PR workflow**: Implement each issue on a dedicated branch off `ready-for-release` (e.g. `feat/issue-<number>`). After verification and cold review pass, push the issue branch and open a Pull Request targeting `ready-for-release`. Never push or merge directly into `main`; the user merges `ready-for-release` into `main` manually.

### Environment gotchas

- **Apple Silicon Node/pnpm:** Prefix Node/pnpm commands with `PATH="/opt/homebrew/bin:$PATH"` so arm64 native binaries (`@biomejs/cli-darwin-arm64`, `@rollup/rollup-darwin-arm64`) resolve instead of x64 Rosetta binaries.
- **Workspace build dependency:** `@tranquility/shared` exports `./dist/*.js`; run `pnpm --filter @tranquility/shared build` after editing `packages/shared/src` so `apps/desktop` sees the changes.
