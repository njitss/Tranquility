import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "../../..");
const readme = readFileSync(join(repoRoot, "README.md"), "utf-8");

describe("release documentation", () => {
  describe("ad-hoc macOS packaging and install guidance", () => {
    it("documents ad-hoc packaging config, fresh-clone build order, artifacts, gates, and non-gates", () => {
      expect(readme).toMatch(/identity:\s*"-"/);
      expect(readme).toMatch(/hardenedRuntime:\s*false/);
      expect(readme).toMatch(/notarize:\s*false/);
      expect(readme).toMatch(/no apple signing credentials or secrets/i);
      expect(readme).toMatch(/fresh clone/i);

      const installPos = readme.indexOf("pnpm install --frozen-lockfile");
      const buildPos = readme.indexOf("pnpm build");
      const distPos = readme.indexOf("pnpm --filter @tranquility/desktop dist:mac");
      expect(installPos).toBeGreaterThan(-1);
      expect(buildPos).toBeGreaterThan(installPos);
      expect(distPos).toBeGreaterThan(buildPos);

      expect(readme).toMatch(/dist\/mac-arm64\/Tranquility\.app/);
      expect(readme).toMatch(/Tranquility-<version>-arm64\.dmg/);
      expect(readme).toMatch(/Tranquility-<version>-arm64-mac\.zip/);
      expect(readme).toMatch(/codesign --verify --deep --strict/);
      expect(readme).toMatch(/Signature=adhoc/);
      expect(readme).toMatch(/TeamIdentifier=not set/);
      expect(readme).toMatch(/lipo -archs/);
      expect(readme).toMatch(/hdiutil verify/);
      expect(readme).toMatch(/unzip -tq/);
      expect(readme).toMatch(/spctl --assess/);
      expect(readme).toMatch(/stapler validate/);
      expect(readme).toMatch(/not verification gates/i);
    });

    it("documents Gatekeeper manual installation and ad-hoc caveats", () => {
      expect(readme).toMatch(/Apple Silicon/);
      expect(readme).toMatch(/Prefer the DMG/i);
      expect(readme).toMatch(/ZIP/);
      expect(readme).toMatch(/Privacy & Security/);
      expect(readme).toMatch(/Open Anyway/);
      expect(readme).toMatch(/xattr -dr com\.apple\.quarantine/);
      expect(readme).toMatch(/Do not disable Gatekeeper globally/i);
      expect(readme).toMatch(/Keychain/);
      expect(readme).toMatch(/TCC/);
      expect(readme).toMatch(/automatic in-app updates are not supported/i);
    });
  });

  describe("manual release cutting", () => {
    it("documents the Cutting a release checklist and tag/version rules", () => {
      expect(readme).toMatch(/## Cutting a release/);
      expect(readme).toMatch(
        /`apps\/desktop\/package\.json` version is the canonical app version/i,
      );
      expect(readme).toMatch(/must match the `vX\.Y\.Z` tag/i);
      expect(readme).toMatch(/version bump is merged (in)?to `main`/i);
      expect(readme).toMatch(/from an up-to-date `main`/i);
      expect(readme).toContain('git tag -a vX.Y.Z -m "Tranquility vX.Y.Z"');
      expect(readme).toContain("git push origin vX.Y.Z");
      expect(readme).toMatch(/Never tag from `ready-for-release` or an unmerged commit/i);
      expect(readme).toMatch(/no release helper script/i);
      expect(readme).toMatch(/no workflow-driven tag creation/i);
      expect(readme).toMatch(/no automated tag ruleset provisioning/i);
    });

    it("documents the prelude convention, workflow token caveat, and release body limit", () => {
      expect(readme).toMatch(/`docs\/releases\/vX\.Y\.Z\.md`/);
      expect(readme).toMatch(/UTF-8 Markdown/i);
      expect(readme).toMatch(/committed at the tagged commit/i);
      expect(readme).toMatch(/trailing whitespace is trimmed|trailing whitespace trimmed/i);
      expect(readme).toMatch(/skipped if absent/i);
      expect(readme).toMatch(/`GITHUB_TOKEN` workflow-file permission caveat/i);
      expect(readme).toMatch(/changes workflow files/i);
      expect(readme).toMatch(/404\/403/);
      expect(readme).toMatch(/future GitHub App\/PAT with workflow permission/i);
      expect(readme).toMatch(/without adding a `workflows` permission key/i);
      expect(readme).toMatch(/125,000-character/);
      expect(readme).toMatch(/two-call `generate-notes` flow/i);
      expect(readme).toMatch(/future fallback/i);
    });
  });

  describe("first v0.1.0 release smoke checklist and ADR 0005", () => {
    it("documents the smoke checklist without automated post-publish jobs or checksum assets", () => {
      expect(readme).toMatch(/## First `v0\.1\.0` release smoke checklist/);
      expect(readme).toMatch(/optional.*prelude/i);
      expect(readme).toMatch(/`docs\/releases\/v0\.1\.0\.md`/);
      expect(readme).toMatch(/Actions run URL/i);
      expect(readme).toMatch(/release page URL/i);
      expect(readme).toMatch(/asset filenames and sizes/i);
      expect(readme).toMatch(/optional `?sha256`?/i);
      expect(readme).toContain("gh release download v0.1.0");
      expect(readme).toContain("Tranquility-0.1.0-arm64.dmg");
      expect(readme).toContain("Tranquility-0.1.0-arm64-mac.zip");
      expect(readme).toMatch(/hdiutil verify/);
      expect(readme).toMatch(/unzip -tq/);
      expect(readme).toMatch(/codesign --verify --deep --strict/);
      expect(readme).toMatch(/fresh arm64 Mac/i);
      expect(readme).toMatch(/quarantine/i);
      expect(readme).toMatch(/exact Gatekeeper alert/i);
      expect(readme).toMatch(/Open Anyway/);
      expect(readme).toMatch(/no automatic post-publish job/i);
      expect(readme).toMatch(/no checksum asset/i);
    });

    it("records ADR 0005 for notify-only public GitHub Releases with ad-hoc macOS builds", () => {
      const adr = readFileSync(
        join(repoRoot, "docs/adr/0005-notify-only-public-releases-ad-hoc-macos-builds.md"),
        "utf-8",
      );

      expect(adr).toMatch(/notify-only/i);
      expect(adr).toMatch(/public GitHub Releases/i);
      expect(adr).toMatch(/ad-hoc/i);
      expect(adr).toMatch(/no Apple Developer Program/i);
      expect(adr).toMatch(/manual Gatekeeper install/i);
      expect(adr).toMatch(/no self-install/i);
      expect(adr).toMatch(/future.*`electron-updater` path/i);
      expect(adr).toMatch(/## Considered Options/);
      expect(adr).toMatch(/## Consequences/);
    });

    it("includes a short v0.1.0 prelude with trimmed trailing whitespace", () => {
      const prelude = readFileSync(join(repoRoot, "docs/releases/v0.1.0.md"), "utf-8");

      expect(prelude.trim().length).toBeGreaterThan(0);
      expect(prelude).not.toMatch(/[ \t]+$/m);
    });
  });
});
