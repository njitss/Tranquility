# Main-Only GitHub Release Workflow, Tag Guards, and Generated-Notes Composition

Research ticket: [#146](https://github.com/njitss/Tranquility/issues/146)

## Summary

**Recommendation (Phase 0):** add one tag-only release workflow (`.github/workflows/release.yml`) triggered by `push.tags: ['v*']`, with four ordered jobs:

1. **`guard`** — rejects non-tag, malformed/prerelease tags, commits not contained in `origin/main`, version mismatches, and pre-existing releases.
2. **`verify`** — calls the existing CI verification as a reusable workflow (`.github/workflows/ci.yml` with `workflow_call:` added), rather than copying CI steps.
3. **`build`** — runs on `macos-latest`, builds the signed/notarized DMG + ZIP, verifies the bundle, and uploads only those two files as an artifact.
4. **`publish`** — runs on `ubuntu-latest` with job-level `permissions: contents: write`, downloads the artifact, composes the optional `docs/releases/<tag>.md` prelude + fixed macOS Installation/Gatekeeper section into a notes file, and runs `gh release create --verify-tag --generate-notes --notes-file ... --title "Tranquility $TAG" <dmg> <zip>`.

`--generate-notes` with `--notes-file` is the concise composition mechanism: `gh` sends the file contents as `body` and `generate_release_notes: true`, and GitHub prepends `body` to the generated notes ([gh CLI manual](https://cli.github.com/manual/gh_release_create), [REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release), [gh source](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/create.go)). A two-call alternative using `POST /releases/generate-notes` is documented below for explicit size validation/auditability.

**Key caveat:** GitHub requires workflow-modification permission for release create/edit when the release target commit changes `.github/workflows/` relative to the repository's branches, and the Actions `GITHUB_TOKEN` cannot be granted that permission. This can surface as `404`/`403` if `main` moves with a workflow change during a release run ([REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release), [REST update release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#update-a-release)); see [Pitfalls](#pitfalls-and-open-questions).

---

## 1. Verified Repo Context

These observations are from the isolated worktree at `research/updates-release-workflow` (based on `ready-for-release` at `509fa90`):

- Existing CI is `.github/workflows/ci.yml`: triggers on `push`/`pull_request` for branches `main` and `ready-for-release`, and runs a single `verify` job on `macos-latest` with `actions/checkout@v4` (default depth 1), pnpm 10, Node 22, uv, `pnpm install --frozen-lockfile`, `uv sync --directory services/inference`, Electron native rebuild, typecheck, lint, test, and E2E (`pnpm test:e2e`).
- `apps/desktop/package.json` is version `0.1.0`; its `dist:mac` script is `electron-vite build && electron-builder --mac --arm64`. Workspace packages `@tranquility/shared`, `@tranquility/design-system`, and `@tranquility/mcp-bridge` export `./dist/*` (`packages/*/package.json`), and the root `build` script builds those three before the desktop build; a fresh release build job must build them before `dist:mac` (also flagged in `AGENTS.md` "Workspace build dependency").
- `apps/desktop/electron-builder.yml` sets `directories.output: dist`, `mac.hardenedRuntime: true`, `mac.notarize: true`, and a `beforePack` hook; `apps/desktop/scripts/before-pack.cjs` compiles the Swift helper and bundles the inference runtime. The README documents signing/notarization credential env vars (`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`, or alternatives) and says electron-builder warns and skips notarization when credentials are absent (`README.md`, "Signing, notarization, and verification").
- There is currently no `.github/release.yml`, no `docs/releases/` directory, and no existing release/tag/metadata convention in the repo; `gh release list -R njitss/Tranquility` returned no releases during research.
- At research time, `git merge-base --is-ancestor HEAD origin/main` on the `ready-for-release` worktree exited `1` (HEAD `509fa902673d357f760566a8e88706550d6837d1`, `origin/main` `dfae8108f771e51ca17e9b2ec7dada2b5aadfa4b`; `origin/main` was instead an ancestor of `HEAD`). This is a live example of the ancestor guard preventing an unmerged `ready-for-release` commit from publishing.

---

## 2. Trigger and Guards

### 2.1 Trigger only tag pushes

**Verified:** `on.push` accepts `tags` glob patterns; when only `tags`/`tags-ignore` is defined (and no `branches`/`branches-ignore`), the workflow does not run for branch pushes ([Workflow syntax: `on.push`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushbranchestagsbranches-ignoretags-ignore)). Thus a normal push to `ready-for-release` never triggers the release workflow. Path filters are not evaluated for tag pushes, so do not rely on `paths`/`paths-ignore` for release gating ([Workflow syntax: paths filters](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushpull_requestpull_request_targetpathspaths-ignore)).

```yaml
on:
  push:
    tags:
      - 'v*'
```

**Verified:** `*` matches zero or more characters but not `/`; `v*` matches tags beginning with `v`, including malformed ones such as `v1.2.3-beta` ([Workflow syntax: filter pattern cheat sheet](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#filter-pattern-cheat-sheet)). Non-`v` tags (`1.2.3`) do not trigger the workflow; `v*` tags reach the guard and are rejected unless they match the strict regex.

**Recommendation:** do not add `workflow_dispatch` to this workflow (or if added later, keep the same guards and verify `github.ref_type == 'tag'`). Do not use `workflow_run` from CI: `workflow_run` runs with `GITHUB_SHA` = last commit on the default branch and `GITHUB_REF` = default branch, and requires the workflow file on the default branch ([Events: `workflow_run`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run)). That is the wrong context for a tag commit.

### 2.2 `ready-for-release` can never publish

**Verified facts + design:**

- Only `push.tags` is configured (no `branches` trigger), so pushes to `ready-for-release` never start the workflow ([Workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushbranchestagsbranches-ignoretags-ignore)).
- The guard must check that the checked-out commit (`HEAD`) is an ancestor of `origin/main` using `git merge-base --is-ancestor`; a tag on a commit not yet merged into `main` fails. `git merge-base --is-ancestor A B` exits 0 only if A is an ancestor of B ([git-merge-base](https://git-scm.com/docs/git-merge-base)).
- A tag on a commit that is already in `main` (including a commit that once came through `ready-for-release` and was merged) is indistinguishable from a normal main commit and is allowed by design. The requirement is that the branch `ready-for-release` cannot publish un-merged work.

**Recommendation (optional defense in depth):** restrict who can push `v*` tags with a repository tag ruleset/protection; not required by the mechanics above, but prevents a writer from creating a valid tag before `main` contains the commit. (GitHub docs: [About rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets).)

### 2.3 Guard job: full-history checkout, strict stable-tag regex, ancestor + version checks

**Verified:**

- `actions/checkout@v4` fetches only a single commit by default; `fetch-depth: 0` fetches all history for all branches and tags ([actions/checkout README](https://github.com/actions/checkout/tree/v4#usage)). Full history is needed so `origin/main` and the merge base exist locally for the ancestor check.
- `GITHUB_REF_TYPE` is `branch` or `tag`; `GITHUB_REF_NAME` is the short ref name; `GITHUB_REF` for tags is `refs/tags/<tag_name>` ([Variables reference](https://docs.github.com/en/actions/reference/workflows-and-actions/variables#default-environment-variables), [`github` context](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#github-context)).
- `actions/setup-node@v4` with `node-version: 22` matches the existing CI and guarantees Node for reading `apps/desktop/package.json`; `node -e` extraction was tested locally and returns `0.1.0`.
- Bash regex `^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$` was tested locally: accepts `v0.1.0`, `v1.2.3`; rejects `v01.2.3`, `v1.2`, `v1.2.3-beta`, `v1.2.3+build`, `v1.2.3.4`, `v1.2.3x`.
- `gh` is preinstalled on all GitHub-hosted runners; set `GH_TOKEN` for CLI steps ([Using GitHub CLI in workflows](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-github-cli)).

**Ready-to-adapt `guard` job:**

```yaml
jobs:
  guard:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    env:
      GH_TOKEN: ${{ github.token }}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
          persist-credentials: false

      - uses: actions/setup-node@v4
        with:
          node-version: 22

      - name: Guard release tag
        env:
          TAG: ${{ github.ref_name }}
          REF_TYPE: ${{ github.ref_type }}
        run: |
          set -euo pipefail

          if [[ "$REF_TYPE" != "tag" || "$GITHUB_REF" != "refs/tags/$TAG" ]]; then
            echo "::error::Release workflow must be triggered by a tag push (ref=$GITHUB_REF, type=$REF_TYPE)"
            exit 1
          fi

          if [[ ! "$TAG" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
            echo "::error::Tag '$TAG' is not a stable vX.Y.Z tag; prerelease, build metadata, leading-zero, and malformed tags are not publishable"
            exit 1
          fi

          if ! git rev-parse --verify --quiet refs/remotes/origin/main >/dev/null; then
            echo "::error::refs/remotes/origin/main is missing; checkout must use fetch-depth: 0"
            exit 1
          fi

          if ! git merge-base --is-ancestor HEAD refs/remotes/origin/main; then
            echo "::error::Tagged commit $(git rev-parse HEAD) is not contained in origin/main; refusing to publish"
            exit 1
          fi

          pkg_version="$(node -e "process.stdout.write(JSON.parse(require('node:fs').readFileSync('apps/desktop/package.json','utf8')).version)")"
          if [[ "$TAG" != "v$pkg_version" ]]; then
            echo "::error::Tag $TAG does not match apps/desktop/package.json version $pkg_version"
            exit 1
          fi

          if gh release view "$TAG" --repo "$GITHUB_REPOSITORY" >/dev/null 2>&1; then
            echo "::error::A GitHub Release for $TAG already exists; refusing to overwrite"
            exit 1
          fi
```

**Notes on the guard:**

- **Recommendation:** keep the release-absence check in `guard` (early, cheap) and repeat it in `publish` right before creating the release, because `verify` and `build` take minutes and another run/operator could create the release meanwhile.
- `gh release view` returns non-zero if no release is found; a transient auth/network failure is also treated as "absent" here, and the final create still fails loudly rather than publishing a duplicate. If tighter distinction is needed, parse the REST status code via `gh api` (404 vs other).
- Use `HEAD` from the checked-out tag rather than comparing strings from event payload: checkout checks out the tag ref, so `HEAD` is the peeled commit even for annotated tags ([actions/checkout README](https://github.com/actions/checkout/tree/v4#usage)).
- `persist-credentials: false` is safe here because `fetch-depth: 0` already fetches branches/tags, and the guard only runs read-only git/API operations ([actions/checkout README](https://github.com/actions/checkout/tree/v4#usage)).

---

## 3. Permissions and GitHub Token

**Verified:**

- Set `permissions` explicitly to least privilege. If any permission is specified, unspecified permissions are set to `none` ([Workflow syntax: `permissions`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions)). `contents: write` allows creating a release; `contents: read` allows listing commits and `actions/checkout` recommends `contents: read` ([Workflow syntax: permissions table](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions), [actions/checkout README](https://github.com/actions/checkout/tree/v4#recommended-permissions)).
- The create-release and generate-notes endpoints require `Contents: write` for fine-grained tokens, and the release API requires push access/write to manage releases ([REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release), [REST generate notes](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#generate-release-notes-content-for-a-release), [About releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)).
- Organization owners can restrict write access for `GITHUB_TOKEN` at the repository level; granting `contents: write` in the workflow assumes the org/repo policy allows it ([Workflow syntax: permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions)).
- Events triggered by `GITHUB_TOKEN` do not create new workflow runs (except `workflow_dispatch`/`repository_dispatch` and some PR activity) ([GITHUB_TOKEN](https://docs.github.com/en/actions/concepts/security/github_token)). This does not block publishing a release, but means a release-published workflow would not auto-trigger from a release created with `GITHUB_TOKEN`.
- `GITHUB_TOKEN` is available as `${{ secrets.GITHUB_TOKEN }}` / `${{ github.token }}`; pass it to `gh` via `GH_TOKEN` ([Use GITHUB_TOKEN](https://docs.github.com/en/actions/how-tos/security-for-github-actions/security-guides/automatic-token-authentication), [Using GitHub CLI in workflows](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-github-cli)).

**Recommendation:** set workflow-level `permissions: contents: read`, and put `permissions: contents: write` only on the `publish` job. `guard`, `verify`, and `build` need only `contents: read` (the called CI workflow inherits/reduces permissions; reusable workflow permissions can only be maintained or reduced, not elevated) ([Reusing workflow configurations](https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations#supported-keywords-for-jobs-that-call-a-reusable-workflow)).

### 3.1 Critical workflow-file permission caveat

**Verified from docs:**

- The REST create-release note says: if the commit identified by `target_commitish` (or, when omitted, the latest commit on the default branch) adds or modifies any file under `.github/workflows/` relative to the repository's default branch, the authenticating token must be authorized to modify workflows, otherwise the API returns `404 Not Found` (or `403 Resource not accessible by integration`). OAuth/PAT tokens need the `workflow` scope; fine-grained/App tokens need Workflows repository permission (write). **The `GITHUB_TOKEN` available to GitHub Actions cannot be authorized for this** ([REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release)).
- The same caveat applies to `PATCH /repos/{owner}/{repo}/releases/{release_id}` (which `gh release edit` and `gh release create`'s internal draft-publish step use) ([REST update release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#update-a-release)).
- `target_commitish` is documented as unused if the tag already exists; `gh release create` with an existing tag creates a release for that tag without creating a ref ([REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release), [gh CLI manual](https://cli.github.com/manual/gh_release_create)).
- `gh` itself detects a 404 from create-release without an OAuth `workflow` scope and surfaces a warning that the `workflow` scope may be required ([gh source `create/http.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/http.go)). Its source comments also note the API can allow workflow-file changes without the scope if the same path+contents exists on another branch ([gh source `create/http.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/http.go)).

**Observed/community evidence (not a substitute for docs):** an open schema issue in `github/rest-api-description` reports that the actual comparison may be against workflow files on any branch, not only the default branch; a GitHub App installation token without Workflows permission succeeded when releasing a branch that modified a workflow file, but failed when the workflow file existed on no branch ([rest-api-description#7473](https://github.com/github/rest-api-description/issues/7473)). Community reports likewise describe release create/edit failing when `main` changes workflow files after the release commit ([extenddb#2223](https://github.com/ExtendDB/extenddb/issues/2223)).

**Recommendation for Tranquility with only `GITHUB_TOKEN`:**

1. Trigger the release promptly on tag push (as this workflow does) and keep `verify`/`build` duration reasonable so `main` is less likely to move with a `.github/workflows/*` edit in between.
2. Do not try to "fix" this by adding a `workflows: write` permission key to the workflow: `GITHUB_TOKEN` has no `workflows` permission scope ([Workflow syntax: permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions)).
3. Treat a `404`/`403` from `gh release create` as this condition; rerun the workflow once `main`'s workflow files match the tag commit, or escalate to a GitHub App/PAT with Workflows permission if prompt workflow edits during releases become normal. For Phase 0, document this in the workflow failure message/runbook rather than adding a PAT.

---

## 4. Creating the Release with Generated Notes + Custom Prelude

### 4.1 Verified mechanics

- `gh release create --generate-notes` uses the GitHub Release Notes API. When `--notes-start-tag` is **not** set, `gh` sends `generate_release_notes: true` and, if `--notes`/`--notes-file` was supplied, sends that text as `body`; a `--title` is sent as `name` ([gh source `create.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/create.go)). `gh` help says additional release notes can be prepended to generated notes using `--notes` ([gh CLI manual](https://cli.github.com/manual/gh_release_create)).
- The REST create-release parameter `generate_release_notes` is documented: if `name` is specified it is used instead of the auto-generated name; **if `body` is specified, the body is prepended to the automatically generated notes** ([REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release)).
- `--notes-file` reads raw file content and sets `body` without shell interpolation/escaping of the content; `-` reads stdin ([gh CLI manual](https://cli.github.com/manual/gh_release_create), [gh source `create.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/create.go)). Prefer `--notes-file` over inline `--notes` for Markdown containing backticks, quotes, `$`, and non-ASCII text.
- Generated notes include a list of merged pull requests, contributors, and a link to the full changelog ([Automatically generated release notes](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes)).
- `POST /repos/{owner}/{repo}/releases/generate-notes` generates a `{name, body}` without saving anywhere; parameters include `tag_name` (required), `target_commitish`, `previous_tag_name`, and `configuration_file_path` ([REST generate notes](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#generate-release-notes-content-for-a-release)).
- If `.github/release.yml` or `.github/release.yaml` exists it is used by default unless `configuration_file_path` overrides it; otherwise the default configuration is used ([REST generate notes](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#generate-release-notes-content-for-a-release)).
- `gh` has a separate path for `--generate-notes --notes-start-tag`: it calls the generate-notes endpoint itself and concatenates `body + "\n" + generated.body` client-side; a generate-notes `404` is treated as "not implemented" and can result in no body being sent ([gh source `create.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/create.go)). **Recommendation:** don't use `--notes-start-tag` in Phase 0; let GitHub pick the previous tag automatically unless you need a specific range, in which case use the explicit two-call approach below.

### 4.2 Recommended Phase 0 approach (single `gh release create` with prepend)

Build a notes file containing only the custom top section (optional prelude first, then fixed Installation/Gatekeeper section). Pass it with `--notes-file` and `--generate-notes`; GitHub appends the generated notes after the custom body without clobbering them.

````bash
set -euo pipefail
TAG="${GITHUB_REF_NAME:?TAG must be set to vX.Y.Z}"
notes="$RUNNER_TEMP/release-notes.md"
: > "$notes"

# 1) Optional handwritten prelude committed at the tagged commit.
if [[ -f "docs/releases/$TAG.md" ]]; then
  cat "docs/releases/$TAG.md" >> "$notes"
  printf '\n\n' >> "$notes"
fi

# 2) Fixed top Installation / Gatekeeper section (quoted heredoc = no expansion/escaping).
cat >> "$notes" <<'EOF'
## Installation (macOS)

Tranquility requires an Apple Silicon Mac.

1. Download `Tranquility-<version>-arm64.dmg` below and open it.
2. Drag **Tranquility** into **Applications**, then launch it from **Applications**.

The build is signed and notarized. If macOS Gatekeeper still blocks the first launch
(for example, after the download was modified), open **System Settings → Privacy & Security**,
click **Open Anyway** for Tranquility, and confirm. Alternatively, remove the quarantine flag:

```bash
xattr -dr com.apple.quarantine /Applications/Tranquility.app
```
EOF
````

Replace `<version>` in the fixed block with `$TAG`/`${TAG#v}` if desired; keep the heredoc delimiter quoted (`<<'EOF'`) so Markdown backticks and `$` are literal. `TAG` is already constrained to `vX.Y.Z` by the guard, so `docs/releases/$TAG.md` has no traversal risk; still check `[[ "$TAG" =~ ... ]]` before using it in paths as the guard does.

Then create the release with assets in one call:

```bash
gh release create "$TAG" \
  --repo "$GITHUB_REPOSITORY" \
  --verify-tag \
  --generate-notes \
  --notes-file "$RUNNER_TEMP/release-notes.md" \
  --title "Tranquility $TAG" \
  "${assets[@]}"
```

**Why `--verify-tag`:** without it, `gh` automatically creates a missing tag from the latest default branch if no matching tag exists; `--verify-tag` aborts if the remote tag does not already exist ([gh CLI manual](https://cli.github.com/manual/gh_release_create)). In this workflow the tag already exists (push event), so `--verify-tag` is a safety rail against tag deletion/race and guarantees no new tag is created from `main`.

**Title / draft / prerelease conventions (recommendation):**

- Tag: `vX.Y.Z` only (strict guard).
- Release title: `Tranquility vX.Y.Z` via explicit `--title "Tranquility $TAG"`. `gh`/REST generate an automatic name only if `--title`/`name` is omitted ([gh CLI manual](https://cli.github.com/manual/gh_release_create), [REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release)); explicit title keeps release list deterministic and consistent.
- Draft/prerelease: omit `--draft` and `--prerelease`; `false` is the API default for a published full release ([REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release)). Only stable tags are accepted, so no prerelease should ever be published by this workflow.
- Latest: omit `--latest` for normal forward releases; `make_latest` defaults to `true` for newly published releases and `legacy` computes latest by creation date/semantic version ([REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release), [gh CLI manual](https://cli.github.com/manual/gh_release_create)). If backport releases are introduced later, explicitly set `--latest=false` for old lines.
- `--fail-on-no-commits` is available if you want to fail when no commits exist since the last release (no effect on the first release) ([gh CLI manual](https://cli.github.com/manual/gh_release_create)); not required for Phase 0 because the version/tag check already ties tags to package versions.

### 4.3 Optional auditable/size-safe approach (two API calls)

Use this if you want to inspect generated notes before publishing, enforce the 125,000-character API limit locally, or pin `previous_tag_name`:

```bash
set -euo pipefail
TAG="${GITHUB_REF_NAME:?TAG must be set to vX.Y.Z}"
gen_json="$RUNNER_TEMP/generated-notes.json"
gen_md="$RUNNER_TEMP/generated-notes.md"

gh api --method POST \
  "repos/$GITHUB_REPOSITORY/releases/generate-notes" \
  -f "tag_name=$TAG" > "$gen_json"
# Optional: add `-f "previous_tag_name=$PREVIOUS_TAG"` to fix the comparison base.

node -e '
const fs = require("node:fs");
const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (typeof data.body !== "string") throw new Error("generate-notes response missing body");
fs.writeFileSync(process.argv[2], data.body);
' "$gen_json" "$gen_md"

# `notes` was composed in 4.2 (prelude + fixed Installation section).
cat "$notes" "$gen_md" > "$RUNNER_TEMP/release-notes-full.md"

node -e '
const fs = require("node:fs");
const text = fs.readFileSync(process.argv[1], "utf8");
const chars = Array.from(text).length; // count Unicode code points conservatively
if (chars > 125000) {
  console.error(`::error::Release body is ${chars} characters; GitHub rejects bodies over 125000`);
  process.exit(1);
}
' "$RUNNER_TEMP/release-notes-full.md"

# No --generate-notes here: body is supplied verbatim.
gh release create "$TAG" \
  --repo "$GITHUB_REPOSITORY" \
  --verify-tag \
  --notes-file "$RUNNER_TEMP/release-notes-full.md" \
  --title "Tranquility $TAG" \
  "${assets[@]}"
```

**Verified/observed size limit:** GitHub release bodies are capped at **125,000 characters**; exceeding it returns `422 Validation Failed` / `body is too long (maximum is 125000 characters)`. `gh release create --generate-notes` does not truncate or pre-check generated notes; the limit is enforced server-side ([cli/cli#7705](https://github.com/cli/cli/issues/7705), [cli/cli#7815](https://github.com/cli/cli/issues/7815)). The limit is not listed as a `maxLength` in the REST parameter description fetched during research, but the API error is repeated in multiple reports and tooling. Counting Unicode code points (as above) is conservative versus UTF-16 length; if a release ever approaches the limit, fail in CI or truncate deliberately with a link to the full changelog rather than sending an oversized body.

### 4.4 `.github/release.yml` categories interaction

- **Verified:** generated notes can be customized by `.github/release.yml` with `changelog.exclude.labels`, `changelog.exclude.authors`, and `changelog.categories[*]` entries (`title` required, `labels` required, optional per-category `exclude.labels`/`exclude.authors`). `labels: '*'` is the catch-all for PRs that did not match previous categories; the docs state `'*'` is required to display a catch-all category ([Configuring automatically generated release notes](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes#configuring-automatically-generated-release-notes)). Example labels in the docs include `Semver-Major`, `breaking-change`, `Semver-Minor`, `enhancement`, `dependencies`. The docs' configuration table is the authoritative list; matching category ordering/details are not separately specified there, so verify output after adding a config.
- **Current repo fact:** there is no `.github/release.yml` in the worktree, so generated notes use GitHub's default configuration (flat "What's Changed" style from the docs' description) ([Automatically generated release notes](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes), [REST generate notes](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#generate-release-notes-content-for-a-release)).
- **Recommendation:** if you add `.github/release.yml` later, include a catch-all `labels: ['*']` category so unlabeled PRs are not dropped; use labels that exist in the repo (`enhancement`, `bug`, etc.) or create release labels first. Since the file is read as repository configuration when notes are generated, commit it before cutting release tags; the API does not specify which ref it reads from, so keep the config identical on `main` and the tag (guaranteed by the ancestor guard for newly cut releases). The optional prelude and fixed section in `--notes-file` are unaffected by categories and always appear before the generated categorized sections.

---

## 5. Assets: DMG + ZIP Without Duplicate Failures

### 5.1 Verified constraints and CLI behavior

- Up to **1,000** release assets per release; each file must be **under 2 GiB**; there is no total size or bandwidth limit ([About releases: storage and bandwidth quotas](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases#storage-and-bandwidth-quotas)).
- Uploading an asset with the same filename as an existing asset returns **422** and requires deleting the old asset before re-uploading; GitHub may rename filenames containing special/non-alphanumeric characters or leading/trailing periods ([REST release assets: upload](https://docs.github.com/en/rest/releases/assets?apiVersion=2022-11-28#upload-a-release-asset)).
- `gh release upload` checks existing release assets by sanitized filename and fails with `asset under the same name already exists` unless `--clobber`; `--clobber` deletes existing assets first and the docs warn that if the upload fails the original assets are lost ([gh source `upload.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/upload/upload.go), [gh CLI manual](https://cli.github.com/manual/gh_release_upload)).
- `gh release create` accepts file paths/globs and uploads them itself; when assets are present and `--draft` is not set, it creates a **draft** release first, uploads the assets, and then publishes; on an upload/publish failure `gh` deletes the draft it created ([gh source `create.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/create.go), [gh CLI manual](https://cli.github.com/manual/gh_release_create)). For immutable releases this matches GitHub's recommended draft → attach all assets → publish sequence ([Immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases#best-practices-for-publishing-immutable-releases)).
- With assets and no `--draft`, `gh` checks for an existing published release by tag and fails with `a release with the same tag name already exists: <tag>` before creating; without assets it does not perform that pre-check, so an explicit workflow preflight is still valuable ([gh source `create.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/create.go), [`publishedReleaseExists` in `create/http.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/http.go)).
- `gh` maps `.dmg` to `application/x-apple-diskimage` and `.zip` to `application/zip` automatically based on extension ([gh source `shared/upload.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/shared/upload.go)).

### 5.2 Recommendation: explicit DMG/ZIP globs, count/size preflight, single `gh release create`

`apps/desktop/dist` is electron-builder's output directory and may contain other files/directories (app bundle, blockmaps, metadata) in addition to the requested artifacts; upload only the explicit DMG and ZIP. Use `nullglob` so an unmatched glob does not become a literal argument, assert exactly one DMG + one ZIP for the single `--mac --arm64` build, enforce the 2 GiB limit, and never pass the same path twice.

```bash
set -euo pipefail
TAG="${GITHUB_REF_NAME:?TAG must be set to vX.Y.Z}"
shopt -s nullglob
assets=(apps/desktop/dist/*.dmg apps/desktop/dist/*.zip)

if (( ${#assets[@]} != 2 )); then
  echo "::error::Expected exactly 1 DMG and 1 ZIP in apps/desktop/dist, found ${#assets[@]}"
  printf '  %s\n' "${assets[@]}"
  exit 1
fi

for f in "${assets[@]}"; do
  size="$(wc -c < "$f" | tr -d ' ')"
  if (( size >= 2147483648 )); then
    echo "::error::Asset $f is ${size} bytes; must be under 2 GiB"
    exit 1
  fi
done

if gh release view "$TAG" --repo "$GITHUB_REPOSITORY" >/dev/null 2>&1; then
  echo "::error::Release $TAG already exists; refusing to overwrite"
  exit 1
fi

# Use --verify-tag + --generate-notes + --notes-file as in section 4.2.
gh release create "$TAG" \
  --repo "$GITHUB_REPOSITORY" \
  --verify-tag \
  --generate-notes \
  --notes-file "$RUNNER_TEMP/release-notes.md" \
  --title "Tranquility $TAG" \
  "${assets[@]}"
```

- **Do not pass `apps/desktop/dist/*`** (broad glob): it can include non-release metadata/dirs and `gh`'s `AssetsFromArgs` expects files; explicit `.dmg`/`.zip` globs avoid surprises.
- **Duplicate-release failures:** preflight + `gh` built-in existing-release check + API 422 all prevent duplicate publication; the workflow should fail with a clear message and never delete/replace an existing release automatically.
- **Duplicate-asset failures:** pass each file once to `gh release create` on a fresh release; avoid `gh release upload --clobber` unless intentionally replacing a draft/asset, because `--clobber` deletes first and can lose the old asset on upload failure ([gh CLI manual](https://cli.github.com/manual/gh_release_upload)).
- **Reruns:** if `gh release create` fails during upload/publish, it attempts to delete its draft ([gh source `create.go`](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/create.go)); if a draft remains due a network failure, inspect it manually (`gh release list`) before rerunning, since the guard/preflight intentionally refuses an existing release. Re-running a completed workflow always fails clearly rather than mutating the published release.
- **Disable tag/asset mutation** when immutable releases are enabled: after publish, tags and assets cannot be modified/deleted (title/notes/prerelease/latest can still be edited) ([Immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases)).
- **Concurrency:** add a workflow concurrency group keyed by tag ref with `cancel-in-progress: false` to serialize duplicate events for the same tag; concurrency is supported with `github` context and FIFO queuing ([Workflow syntax: `concurrency`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency)).

---

## 6. Mirroring CI Verification via Job Ordering

### 6.1 Verified facts

- The existing `.github/workflows/ci.yml` does not run on tag pushes: its `push`/`pull_request` filters list only branches `main` and `ready-for-release`, and `paths`/`branches` filters are evaluated against branch refs (tags do not match `branches`) ([Workflow syntax: `on.push`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushbranchestagsbranches-ignoretags-ignore)).
- A local reusable workflow referenced as `./.github/workflows/{filename}` is taken from the same commit as the caller workflow; `$/...` is the recommended same-repo syntax on GitHub.com (not available on GHES) ([Workflow syntax: `jobs.<job_id>.uses`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_iduses), [Reuse workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows#calling-a-reusable-workflow)).
- To be reusable, a workflow's `on` must include `workflow_call`; a calling job can use only a limited keyword set (`uses`, `with`, `secrets`, `needs`, `if`, `permissions`, `strategy`, `concurrency`, etc.) and called permissions can only be reduced, not elevated ([Reuse workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows#creating-a-reusable-workflow), [Reusing workflow configurations](https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations#supported-keywords-for-jobs-that-call-a-reusable-workflow)).
- `jobs.<job_id>.needs` makes downstream jobs wait for successful completion; if a needed job fails or is skipped, dependent jobs are skipped unless they use an `always()` condition ([Workflow syntax: `jobs.<job_id>.needs`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idneeds)).
- `actions/upload-artifact` / `actions/download-artifact` can pass build files between jobs; artifact names/paths need to match. (GitHub Actions docs: [Store and share data with workflow artifacts](https://docs.github.com/en/actions/tutorials/store-and-share-data).)

### 6.2 Recommendation: make `ci.yml` reusable and order jobs

Phase 0 implementation (after this research ticket) should make a minimal change to `.github/workflows/ci.yml`: add `workflow_call:` under `on:` while keeping existing `push`/`pull_request` triggers:

```yaml
on:
  workflow_call:
  push:
    branches: [main, ready-for-release]
  pull_request:
    branches: [main, ready-for-release]
```

Then the release workflow calls it directly and creates a strict dependency graph:

```yaml
name: Release

on:
  push:
    tags:
      - 'v*'

permissions:
  contents: read

concurrency:
  group: release-${{ github.ref }}
  cancel-in-progress: false

jobs:
  guard:
    # Section 2.3

  verify:
    needs: guard
    permissions:
      contents: read
    uses: ./.github/workflows/ci.yml

  build:
    needs: verify
    runs-on: macos-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with:
          version: 10
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - uses: astral-sh/setup-uv@v5
      - name: Install JS dependencies
        run: pnpm install --frozen-lockfile
      - name: Sync inference dependencies
        run: uv sync --directory services/inference
      - name: Rebuild native dependencies for Electron
        run: pnpm --filter @tranquility/desktop rebuild:native
      - name: Build workspace packages needed by desktop
        run: |
          set -euo pipefail
          pnpm --filter @tranquility/shared build
          pnpm --filter @tranquility/design-system build
          pnpm --filter @tranquility/mcp-bridge build
      - name: Build signed and notarized macOS artifacts
        env:
          CSC_LINK: ${{ secrets.CSC_LINK }}
          CSC_KEY_PASSWORD: ${{ secrets.CSC_KEY_PASSWORD }}
          APPLE_API_KEY: ${{ secrets.APPLE_API_KEY }}
          APPLE_API_KEY_ID: ${{ secrets.APPLE_API_KEY_ID }}
          APPLE_API_ISSUER: ${{ secrets.APPLE_API_ISSUER }}
        run: pnpm --filter @tranquility/desktop dist:mac
      - name: Verify signed app
        run: |
          set -euo pipefail
          app="apps/desktop/dist/mac-arm64/Tranquility.app"
          codesign --verify --deep --strict --verbose=2 "$app"
          spctl --assess --type execute --verbose=2 "$app"
          xcrun stapler validate "$app"
      - uses: actions/upload-artifact@v4
        with:
          name: desktop-dist
          path: |
            apps/desktop/dist/*.dmg
            apps/desktop/dist/*.zip
          if-no-files-found: error

  publish:
    needs: build
    runs-on: ubuntu-latest
    permissions:
      contents: write
    env:
      GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/download-artifact@v4
        with:
          name: desktop-dist
          path: apps/desktop/dist
      - name: Compose notes and publish release
        env:
          TAG: ${{ github.ref_name }}
        # Sections 4.2 and 5.2: build notes file, preflight assets/release,
        # then `gh release create "$TAG" ... --verify-tag --generate-notes ...`
        run: |
          echo "See sections 4.2 and 5.2 for the complete script."
```

**Why this structure:**

- `verify` reuses the exact CI job from `ci.yml` at the same commit (the tag commit), so tag pushes run the same typecheck/lint/unit/E2E suite without duplicating fragile logic ([Reuse workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows#calling-a-reusable-workflow)).
- `needs` ensures `build` only runs after verification succeeds and `publish` only after a successful build; any failure skips downstream jobs automatically ([Workflow syntax: `needs`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idneeds)).
- Only `publish` has `contents: write`; `guard`, `verify`, and `build` have read-only tokens, and signing/notarization secrets are only exposed to `build` ([Workflow syntax: permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions)).
- `build` needs only the environment setup steps from `ci.yml` (Node/pnpm/uv/deps + native rebuild), the workspace package builds (because `packages/*` export `./dist/*` and CI's `verify` job and `build` job have separate fresh workspaces), plus `dist:mac`; it does not duplicate test commands. `beforePack` handles Swift helper compilation and inference bundling, and README documents the `codesign`/`spctl`/`stapler` verification commands (`README.md`, `apps/desktop/scripts/before-pack.cjs`, `packages/*/package.json`).
- **Recommendation:** fail early in `build` if required signing/notarization secrets are unset, because electron-builder logs a warning and skips notarization without credentials (`README.md`); a release published unsigned/not-notarized would make the fixed Gatekeeper instructions misleading. Also ensure the workflow checks out the tag commit (checkout default for a tag push is that tag/commit).
- `publish` checks out the tag at depth 1 to read an optional `docs/releases/$TAG.md`; that file must exist at the tagged commit. `download-artifact` places the DMG/ZIP under `apps/desktop/dist` as in section 5.2.

**Why not alternative approaches:**

- **Copying all CI steps into the release workflow** duplicates verification logic and drifts from `ci.yml`; avoid unless reusable workflow changes are unacceptable.
- **`workflow_run` after CI** would run with default-branch `GITHUB_SHA`/`GITHUB_REF` (see section 2.1) and requires adding a tag trigger to CI; it muddies tag guards and adds a privileged-workflow surface. Prefer direct `needs` ordering in one workflow.
- **Doing build/publish in one job** is simpler but gives the entire build job `contents: write` and signing secrets alongside release-write capability; separate jobs keep least privilege.

---

## 7. Pitfalls and Open Questions

| Pitfall | Evidence | Mitigation |
| --- | --- | --- |
| `GITHUB_TOKEN` cannot get `workflows` permission; release create/edit may 404/403 if target commit's workflow files differ from branches | [REST create](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release), [REST update](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#update-a-release), [gh source](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/http.go), [rest-api-description#7473](https://github.com/github/rest-api-description/issues/7473) | Release promptly after tag; avoid workflow edits while a run is in flight; rerun when workflow files match; escalate to App/PAT with Workflows permission only if needed. Document `404`/`403` diagnosis. |
| Release body limit 125,000 characters; `gh --generate-notes` does not truncate/pre-check; server 422 | [cli/cli#7705](https://github.com/cli/cli/issues/7705), [cli/cli#7815](https://github.com/cli/cli/issues/7815) | Keep prelude/fixed section short; use two-call generate-notes approach with local length check if releases grow; fail clearly rather than truncating silently. |
| Duplicate release/tag failures | [gh CLI manual](https://cli.github.com/manual/gh_release_create), [gh source](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/create.go), [REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release) | `--verify-tag`; preflight `gh release view` in guard + publish; never auto-delete existing releases; concurrency group per tag. |
| Duplicate asset filename (422) / broad globs / special chars | [REST upload asset](https://docs.github.com/en/rest/releases/assets?apiVersion=2022-11-28#upload-a-release-asset), [gh upload source](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/upload/upload.go), [gh CLI upload](https://cli.github.com/manual/gh_release_upload) | Pass explicit `*.dmg` + `*.zip` once each to `gh release create`; avoid `--clobber` except deliberate draft replacement; `nullglob` + count/size check; electron-builder filenames are simple. |
| `gh release create` without `--verify-tag` creates a missing tag from default branch | [gh CLI manual](https://cli.github.com/manual/gh_release_create) | Always pass `--verify-tag`. |
| Generated-notes options interplay: `--notes-from-tag` incompatible with `--generate-notes`/`--notes-start-tag`; `--notes-start-tag` changes concatenation path | [gh source](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/create.go), [gh CLI manual](https://cli.github.com/manual/gh_release_create) | Use `--generate-notes --notes-file`; avoid `--notes-start-tag` unless using explicit generate-notes endpoint; never combine `--notes-from-tag` with generate-notes. |
| `.github/release.yml` categories may drop unlabeled PRs if no catch-all; config affects generated notes, not custom prelude | [Configuring generated notes](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes#configuring-automatically-generated-release-notes), [REST generate notes](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#generate-release-notes-content-for-a-release) | Add `labels: ['*']` catch-all if config is added; commit config before tagging; custom prelude/Installation remain before generated sections. |
| Tag filter `v*` matches malformed/prerelease tags; `*` excludes `/`; shell regex is the real guard | [Workflow syntax patterns](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#filter-pattern-cheat-sheet) | Strict bash regex `^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`; fail clearly with `::error::` annotation. |
| `ready-for-release` branch might be mistaken for release trigger; tags on unmerged commits | [Workflow syntax `on.push`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushbranchestagsbranches-ignoretags-ignore), [git-merge-base](https://git-scm.com/docs/git-merge-base) | Tag-only trigger (no branch trigger), no `workflow_dispatch`, full-history checkout + `git merge-base --is-ancestor HEAD origin/main`. |
| `workflow_run` context is default branch, not tag; paths filters ignored on tag pushes | [Events `workflow_run`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run), [Workflow syntax paths](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushpull_requestpull_request_targetpathspaths-ignore) | Avoid `workflow_run` for release; use direct tag-triggered workflow and job `needs`. |
| `GITHUB_TOKEN`-created events do not trigger other workflows; release immutability freezes tags/assets after publish; `--clobber` can lose old assets on failure | [GITHUB_TOKEN](https://docs.github.com/en/actions/concepts/security/github_token), [Immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases), [gh CLI upload](https://cli.github.com/manual/gh_release_upload) | Note for future release-published automation; use draft → attach → publish (gh does this with assets); avoid clobber. |
| API rate limits: `GITHUB_TOKEN` 1,000 requests/hour/repo; release creation secondary limits/notifications | [Rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), [REST create release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release) | Release workflow makes only a handful of API calls; avoid polling loops in workflow. |
| Action supply-chain safety | [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use) | Existing CI uses tag-pinned actions (`actions/checkout@v4`, etc.); optionally pin to full SHA or adopt workflow dependency lockfiles as separate hardening (not required for Phase 0). |

**Open questions to confirm during Phase 0 implementation (not blocking the design):**

- Whether GitHub's release-workflow-file check compares the tag commit's workflow files against default branch or any branch (docs vs community report differ; see section 3.1). Test by cutting a release where `main` has not modified `.github/workflows/*` after the tag, then observe behavior if a workflow PR merges during a run.
- Which ref the API reads `.github/release.yml` from when the tag commit differs from `main`; keep config identical on both to avoid ambiguity. (Not specified in the REST parameter description; default path discovery is documented ([REST generate notes](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#generate-release-notes-content-for-a-release)).)
- First-release generated notes range: with no previous release, verify what GitHub chooses as the comparison base on the first `v0.1.0` release; the docs describe previous-tag behavior via `previous_tag_name` but do not spell out first-release behavior ([REST generate notes](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#generate-release-notes-content-for-a-release)).

---

## Sources

- GitHub Actions workflow syntax (triggers, tags filters, permissions, `needs`, `uses`, concurrency): <https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax>
- GitHub Actions contexts and default variables (`github.ref_type`, `github.ref_name`, `GITHUB_REF`, `GITHUB_SHA`): <https://docs.github.com/en/actions/reference/workflows-and-actions/contexts> and <https://docs.github.com/en/actions/reference/workflows-and-actions/variables>
- Events that trigger workflows (`push`, `workflow_run`): <https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows>
- GITHUB_TOKEN concepts and auth tutorial: <https://docs.github.com/en/actions/concepts/security/github_token> and <https://docs.github.com/en/actions/how-tos/security-for-github-actions/security-guides/automatic-token-authentication>
- Reuse workflows / reusing workflow configurations: <https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows> and <https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations>
- Using GitHub CLI in workflows: <https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-github-cli>
- `actions/checkout@v4` README (`fetch-depth`, permissions): <https://github.com/actions/checkout/tree/v4>
- GitHub REST Releases API (create release, generate notes, update release, permissions/workflow caveat): <https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28>
- GitHub REST Release Assets API (upload, duplicate asset 422): <https://docs.github.com/en/rest/releases/assets?apiVersion=2022-11-28>
- Automatically generated release notes and `.github/release.yml`: <https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes>
- About releases (asset limits): <https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases>
- Managing releases / immutable releases: <https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository> and <https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases>
- GitHub CLI manual and source (`release create`, `release upload`, `release edit`):
  - <https://cli.github.com/manual/gh_release_create>
  - <https://cli.github.com/manual/gh_release_upload>
  - <https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/create.go>
  - <https://github.com/cli/cli/blob/trunk/pkg/cmd/release/create/http.go>
  - <https://github.com/cli/cli/blob/trunk/pkg/cmd/release/upload/upload.go>
  - <https://github.com/cli/cli/blob/trunk/pkg/cmd/release/shared/upload.go>
- `gh` issues on 125,000-character generated notes: <https://github.com/cli/cli/issues/7705> and <https://github.com/cli/cli/issues/7815>
- Community reports on workflow-file permission check: <https://github.com/github/rest-api-description/issues/7473> and <https://github.com/ExtendDB/extenddb/issues/2223>
- `git merge-base --is-ancestor`: <https://git-scm.com/docs/git-merge-base>
- Secure use reference: <https://docs.github.com/en/actions/reference/security/secure-use>
- REST rate limits: <https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api>
- Repo files used: `.github/workflows/ci.yml`, `apps/desktop/package.json`, `apps/desktop/electron-builder.yml`, `apps/desktop/scripts/before-pack.cjs`, `README.md` (in the `research/updates-release-workflow` worktree at commit `509fa90`).
