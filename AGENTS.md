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
- **Cold review gate**: Never self-approve completed work. Have a separate cold reviewer run `code-review` (Standards + Spec, reading `CODING_STANDARDS.md`) and `ponytail-review` against the diff and ticket before merging; reviewers report findings and authors fix them.
- **Git & PR workflow**: Implement each issue on a dedicated branch off `ready-for-release` (e.g. `feat/issue-<number>`). After verification and cold review pass, push the issue branch and open a Pull Request targeting `ready-for-release`. Never push or merge directly into `main`; the user merges `ready-for-release` into `main` manually.

### Environment gotchas

- **Apple Silicon Node/pnpm:** Prefix Node/pnpm commands with `PATH="/opt/homebrew/bin:$PATH"` so arm64 native binaries (`@biomejs/cli-darwin-arm64`, `@rollup/rollup-darwin-arm64`) resolve instead of x64 Rosetta binaries.
- **Workspace build dependency:** `@tranquility/shared` exports `./dist/*.js`; run `pnpm --filter @tranquility/shared build` after editing `packages/shared/src` so `apps/desktop` sees the changes.
