# Pipeline and Repository Safeguards

Canonical reference for local hooks, CI, repository protections, security features, dependency automation, and release prerequisites. GitHub-level settings live outside version control, so verify them with the commands below after changing the pipeline.

## Pre-commit hooks

- The root workspace depends on `lefthook` and runs `"prepare": "lefthook install"`, so `pnpm install` installs the git pre-commit hook in fresh clones and agent worktrees.
- Run `uv sync --directory services/inference` (or the README setup command) before committing Python changes so the Ruff environment is available.
- `lefthook.yml` runs a sequential, staged-file pre-commit hook:
  - Biome `check --write` fixes/formats staged JavaScript, TypeScript, JSON, and CSS files.
  - Oxlint checks staged JavaScript and TypeScript files with the repository config, `--max-warnings 0`, and `--report-unused-disable-directives`; boundary overrides include built-in `no-restricted-imports` and `no-require-imports`.
  - Ruff `check --fix` followed by `ruff format` fixes/formats staged Python files under `services/inference/`.
  - When relevant files are staged, the UI token guardrail and design-token freshness check run, and custom lint-rule fixture tests run for lint rule/config/suppression changes.
  - Biome and Ruff re-stage fixed files with `stage_fixed: true`; unfixable lint or parse errors reject the commit.
- The hook does not run workspace typecheck, application test suites, e2e, or secret scanning (CI handles those). Never bypass it with `git commit --no-verify`; fix the finding or report the failure.
- Run the hook manually against staged files with `pnpm exec lefthook run pre-commit`.

## CI and action pinning

- `.github/workflows/ci.yml` runs on pushes and pull requests targeting `main` or `ready-for-release`, and is reusable via `workflow_call`.
- Workflow-level permissions are `contents: read`. The `secret-scan` job additionally requests `pull-requests: read` to read pull request commits; PR comments are disabled.
- Workflow concurrency is keyed by workflow and ref with cancellation enabled, so superseded runs stop.
- Jobs:
  - `verify` (Intel macOS `macos-26-intel`, 20-minute timeout): installs JS dependencies with `pnpm install --frozen-lockfile`, syncs Python dependencies with `uv sync --directory services/inference --locked`, runs `pnpm lint`, compiles the macOS helper, rebuilds Electron native dependencies, runs `pnpm typecheck`, `pnpm test`, and `pnpm test:e2e`. The Intel macOS 26 runner label avoids the constrained arm64 macOS GitHub-hosted runner pool while retaining the macOS 26 SDK needed by the modern dictation module; the helper compile remains an arm64 cross-compile smoke.
  - `secret-scan` (Ubuntu, 10-minute timeout): full-history checkout and `gitleaks/gitleaks-action` v3 with `GITLEAKS_ENABLE_COMMENTS: "false"`.
- Required status check contexts are `verify` and `secret-scan`. The release workflow's `verify` job calls `ci.yml`, so both checks gate release builds.
- Every remote action reference in `.github/workflows/ci.yml` and `.github/workflows/release.yml` is pinned to a full 40-character commit SHA with a version comment. Repository setting `sha_pinning_required` is enabled; `allowed_actions` remains `all`.

## Branch and repository protection

- `ready-for-release` is protected:
  - pull requests are required;
  - required status checks are `verify` and `secret-scan`;
  - force pushes and branch deletion are blocked;
  - no approving review is required (sole maintainer);
  - admin enforcement is enabled, so failing checks cannot be bypassed;
  - branches are not required to be up to date before merging.
- Merged head branches are deleted automatically (`delete_branch_on_merge: true`). Auto-merge and update-branch remain disabled.
- `main` branch protection rules are unchanged for now; add required checks on `main` only after CI workflows exist there. The maintainer merges `ready-for-release` into `main` manually; never push or merge directly into `main`.
- Never bypass branch protections or silently skip missing admin operations; report missing permissions instead.

## GitHub-native security features

Enabled through repository settings:

- Secret scanning
- Secret scanning push protection
- Dependabot alerts
- Automated security fixes / Dependabot security updates
- CodeQL default setup for `javascript-typescript` and `python` (`query_suite: default`, weekly schedule)

Plan-limited and currently disabled on this GitHub Free personal account:

- Secret scanning non-provider (generic) patterns
- Secret scanning validity checks

Both require GitHub Team or Enterprise (Secret Protection); the repository update API accepts the request but GitHub leaves them disabled on the Free plan. If the account plan changes, enable them and verify with the commands below.

CodeQL pull-request analysis runs for PRs targeting the default branch or protected branches such as `ready-for-release`, and default setup also runs on a weekly schedule. Dependabot version updates require the default branch; see [Required repository secrets and release prerequisites](#required-repository-secrets-and-release-prerequisites) for activation prerequisites.

## Dependency updates

`.github/dependabot.yml` configures weekly Monday version updates for:

- npm at `/`
- uv at `/services/inference`
- GitHub Actions at `/`

Each entry targets `ready-for-release`, caps open pull requests at 5, and has no auto-merge. Minor and patch updates are grouped by `production` / `development` dependency type for npm and uv; GitHub Actions minor/patch updates share one group. Major updates remain individual pull requests. Dependabot version updates require the config on the default branch (`main`), so they activate after `main` is refreshed. Security-update pull requests target the default branch by GitHub's design.

## Required repository secrets and release prerequisites

- `TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET` is required by the tag release build/package steps and injected at build time. It is the non-confidential installed-app client secret and must never be committed. The repository currently has no Actions secrets; the maintainer must add this before the first tag release. Never print or commit secret values.
- Before a general-user release, confirm the Google OAuth consent screen is **In production** with **basic/brand verification** completed when required; **Testing** status limits sign-in to allowlisted test users (maximum 100) and expires refresh tokens after 7 days. Run the shared live manual verification gate for Google Drive and iCloud Drive in [docs/cloud-sync.md](../cloud-sync.md) and keep Google Cloud setup/release notes in [docs/cloud-sync-google-drive.md](../cloud-sync-google-drive.md) current without committing OAuth secrets.
- `GITHUB_TOKEN` is provided automatically; gitleaks needs no license secret for a personal-account repository. If the repository moves to an organization account, add `GITLEAKS_LICENSE` and wire it into the workflow.
- The release workflow only activates once `.github/workflows/release.yml` exists on `main`. Refresh `main` from `ready-for-release` before tagging so the release workflow and Dependabot version updates are active.
- Release tags must be stable `vX.Y.Z` tags on a commit contained in `origin/main`, and must match `apps/desktop/package.json`.

## Adding a package or service

When adding a package, service, or file type, update all affected layers together:

1. Add hook coverage (globs/commands) in `lefthook.yml` if new files should be auto-fixed.
2. Update `.github/workflows/ci.yml` to install, lint, typecheck, and test the new package or service; update `secret-scan` only if needed.
3. Add the appropriate ecosystem/directory entry to `.github/dependabot.yml`.
4. Update this reference (and `AGENTS.md` if a guardrail or command changes).
5. Verify remote repository settings with the API commands below and report any permission failures.

## Verification commands

```bash
gh api repos/njitss/Tranquility --jq '{delete_branch_on_merge, allow_auto_merge, allow_update_branch, security_and_analysis}'
gh api repos/njitss/Tranquility/actions/permissions
gh api repos/njitss/Tranquility/branches/ready-for-release/protection
gh api repos/njitss/Tranquility/branches/main/protection
gh api repos/njitss/Tranquility/vulnerability-alerts --include
gh api repos/njitss/Tranquility/automated-security-fixes --include
gh api repos/njitss/Tranquility/code-scanning/default-setup
gh secret list --repo njitss/Tranquility
```

`gh api repos/njitss/Tranquility/vulnerability-alerts --include` returns `204 No Content` when Dependabot alerts are enabled and `404` when disabled. `automated-security-fixes --include` returns `200 OK` when automated security fixes are enabled.
