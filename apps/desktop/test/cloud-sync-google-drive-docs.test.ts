import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resolveGoogleOAuthClientSecret } from "../electron.vite.config.js";
import { DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_ID } from "../src/main/core/google-drive-oauth.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "../../..");
const doc = readFileSync(join(repoRoot, "docs/cloud-sync-google-drive.md"), "utf-8");
const sharedDoc = readFileSync(join(repoRoot, "docs/cloud-sync.md"), "utf-8");
const readme = readFileSync(join(repoRoot, "README.md"), "utf-8");
const pipelineDoc = readFileSync(join(repoRoot, "docs/agents/pipeline.md"), "utf-8");
const viteConfig = readFileSync(join(__dirname, "../electron.vite.config.ts"), "utf-8");
const vitestConfig = readFileSync(join(__dirname, "../vitest.config.ts"), "utf-8");
const envExample = readFileSync(join(repoRoot, "apps/desktop/.env.example"), "utf-8");
const ciWorkflow = readFileSync(join(repoRoot, ".github/workflows/ci.yml"), "utf-8");
const releaseWorkflow = readFileSync(join(repoRoot, ".github/workflows/release.yml"), "utf-8");

describe("Google Drive cloud sync documentation", () => {
  it("documents the bundled Desktop OAuth client ID and build-injected installed-app client secret, out-of-box behavior, optional env overrides, scope, and redirect", () => {
    expect(doc).toMatch(/Desktop app/i);
    expect(doc).toMatch(/PKCE/);
    expect(doc).toMatch(/Authorization Code/);
    expect(doc).toMatch(/127\.0\.0\.1/);
    expect(doc).toMatch(/oauth2callback/);
    expect(doc).toMatch(/drive\.appdata/);
    expect(doc).toMatch(/installed-app client secret/i);
    expect(doc).toMatch(/non-confidential app config/i);
    expect(doc).toMatch(/injected into the .*main.* bundle at build time/i);
    expect(doc).toMatch(/even with (Authorization Code \+ )?PKCE/i);
    expect(doc).not.toMatch(/no client secret/i);
    expect(doc).toContain(DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_ID);
    expect(doc).toMatch(/out of the box/i);
    expect(doc).toMatch(/no environment variable/i);
    expect(doc).toMatch(/optional development\/test overrides/i);
    expect(doc).toMatch(/non-empty value overrides the bundled public client ID/i);
    expect(doc).toMatch(/TRANQUILITY_GOOGLE_OAUTH_CLIENT_ID/);
    expect(doc).toMatch(/TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET/);
    expect(doc).toMatch(/blank or whitespace falls back to the build-injected default/i);
    expect(doc).toMatch(/apps\/desktop\/\.env\.local/);
    expect(doc).toMatch(/GitHub Actions repository secret/i);
    expect(doc).toMatch(/fails before packaging if it is empty/i);
    expect(doc).toMatch(/never committed/i);
    expect(doc).toMatch(/no live secret|no real secret/i);
    expect(doc).not.toMatch(/not-configured/);
    expect(doc).not.toMatch(/GOCSPX/);
    expect(doc).toMatch(/Google Drive API/);
    expect(doc).toMatch(/OAuth consent screen/i);

    expect(readme).not.toContain(DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_ID);
    expect(readme).toMatch(/installed-app client secret/i);
    expect(readme).toMatch(/non-confidential/i);
    expect(readme).toMatch(/out of the box/i);
    expect(readme).toMatch(/optional development\/test overrides/i);
    expect(readme).toMatch(/TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET/);
    expect(readme).toMatch(/apps\/desktop\/\.env\.local/);
    expect(readme).toMatch(/deterministic fake placeholder/i);
    expect(readme).toMatch(/never committed/i);
    expect(readme).not.toMatch(/Supply the public client ID with/);
    expect(readme).not.toMatch(/no client secret/i);
    expect(readme).not.toMatch(/GOCSPX/);
    expect(readme).toMatch(/google-drive-tokens\.enc/);
    expect(readme).toMatch(/docs\/cloud-sync-google-drive\.md/);
  });

  it("wires build-time secret injection without committing a real secret", () => {
    expect(viteConfig).toMatch(/TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET/);
    expect(viteConfig).toMatch(/loadEnv\(mode, envDir, ""\)/);
    expect(viteConfig).toMatch(/__TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET__/);
    expect(viteConfig).not.toMatch(/GOCSPX/);

    expect(vitestConfig).toMatch(/__TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET__/);
    expect(vitestConfig).toMatch(/test-installed-app-client-secret/);
    expect(vitestConfig).not.toMatch(/GOCSPX/);

    expect(envExample).toMatch(/TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET=/);
    expect(envExample).not.toMatch(/GOCSPX/);

    expect(releaseWorkflow).toMatch(
      /TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET: \$\{\{ secrets\.TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET \}\}/,
    );
    expect(releaseWorkflow).toMatch(
      /Missing TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET repository secret/,
    );
    expect(releaseWorkflow).not.toMatch(/GOCSPX/);
  });

  it("resolves build-time client secret with non-empty process env priority and .env.local fallback when shell env is blank", () => {
    const envDir = mkdtempSync(join(tmpdir(), "tranquility-google-oauth-env-"));
    const emptyDir = mkdtempSync(join(tmpdir(), "tranquility-google-oauth-empty-"));
    const previous = process.env.TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET;
    try {
      writeFileSync(
        join(envDir, ".env.local"),
        "TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET=fake-local-client-secret\n",
      );

      process.env.TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET = "   ";
      expect(resolveGoogleOAuthClientSecret("test", envDir)).toBe("fake-local-client-secret");

      process.env.TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET = "fake-env-client-secret";
      expect(resolveGoogleOAuthClientSecret("test", envDir)).toBe("fake-env-client-secret");

      Reflect.deleteProperty(process.env, "TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET");
      expect(resolveGoogleOAuthClientSecret("test", envDir)).toBe("fake-local-client-secret");
      expect(resolveGoogleOAuthClientSecret("test", emptyDir)).toBe("");
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(process.env, "TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET");
      } else {
        process.env.TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET = previous;
      }
      rmSync(envDir, { recursive: true, force: true });
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it("documents safeStorage token handling, appDataFolder layout, and Drive API constraints", () => {
    expect(doc).toMatch(/safeStorage/);
    expect(doc).toMatch(/Keychain/);
    expect(doc).toMatch(/0600/);
    expect(doc).toMatch(/google-drive-tokens\.enc/);
    expect(doc).toMatch(/plaintext/i);
    expect(doc).toMatch(/per-user access and refresh tokens remain secret/i);
    expect(doc).toMatch(/never in git, docs, logs, settings, snapshots, or backups/i);
    expect(doc).toMatch(/appDataFolder/);
    expect(doc).toMatch(/Tranquility\/devices/);
    expect(doc).toMatch(/Tranquility\/blobs/);
    expect(doc).toMatch(/Never place SQLite|SQLite databases are never placed/i);
    expect(doc).toMatch(/trashed/i);
    expect(doc).toMatch(/Retry-After/);
    expect(doc).toMatch(/Change tokens|Changes API/);
    expect(doc).toMatch(/resumable/i);
    expect(doc).toMatch(/revoke/i);
    expect(doc).toMatch(/never deletes remote Tranquility data/i);
    expect(doc).toMatch(/Read-only Remote Books view/i);
    expect(doc).toMatch(/Remote Books/);
    expect(doc).toMatch(/See books stored in the cloud/);
    expect(doc).toMatch(/Title — Author/);
    expect(doc).not.toMatch(/Remote files/);
    expect(doc).toMatch(/read-only/i);
    expect(doc).toMatch(/every connected \*\*Sync Provider\*\*/i);
    expect(doc).toMatch(/iCloud Drive and Another Folder/i);
    expect(doc).toMatch(/never creates? folders|never creates directories|no directory creation/i);
    expect(readme).toMatch(/Remote Books/);
    expect(readme).toMatch(/See books stored in the cloud/);
    expect(readme).toMatch(/Title — Author/);
    expect(readme).not.toMatch(/Remote files/);
    expect(readme).toMatch(/read-only/i);
    expect(readme).toMatch(/every connected \*\*Sync Provider\*\*/i);
    expect(readme).toMatch(/iCloud Drive and Another Folder/i);
  });

  it("documents the guided iCloud Drive local-folder flow and ADR 0006", () => {
    expect(doc).toMatch(/0006-icloud-drive-sync-uses-local-folder/);
    expect(doc).toMatch(/com~apple~CloudDocs/);
    expect(doc).toMatch(/System Settings → Apple Account → iCloud/);
    expect(doc).toMatch(/Open iCloud Settings/);
    expect(doc).toMatch(/x-apple\.systempreferences:/);
    expect(doc).toMatch(/Check again/);
    expect(doc).toMatch(/refocus|focus/i);
    expect(doc).toMatch(/Sign in with Apple/);
    expect(doc).toMatch(/no in-app Apple ID|never presents an account form/i);
    expect(doc).toMatch(/iCloud-specific|iCloud Drive isn’t available/i);
    expect(readme).toMatch(/com~apple~CloudDocs/);
    expect(readme).toMatch(/System Settings → Apple Account → iCloud/);
    expect(readme).toMatch(/Open iCloud Settings/);
    expect(readme).toMatch(/Check again/);
    expect(readme).toMatch(/0006-icloud-drive-sync-uses-local-folder|ADR 0006/);
    expect(readme).toMatch(/no in-app Apple ID|without an account login/i);
  });

  it("records the manual live-account verification gate alongside deterministic CI seams", () => {
    expect(doc).toMatch(/manual verification gate/i);
    expect(doc).toMatch(/no live Google credentials/i);
    expect(doc).toMatch(/external network access/i);
    expect(doc).toMatch(/deterministic fake/i);
    expect(doc).toMatch(/bundled public Desktop OAuth client/i);
    expect(doc).toMatch(/no `TRANQUILITY_GOOGLE_OAUTH_\*` environment variables/i);
    expect(doc).toMatch(/no user tokens or per-user secrets are present/i);
    expect(doc).not.toMatch(/no client secret appears in source or the packaged app/i);
  });

  it("documents Google OAuth Testing limits, production readiness, and the shared Google Drive + iCloud Drive manual verification gate", () => {
    expect(doc).toMatch(/Testing/);
    expect(doc).toMatch(/allowlisted test users/i);
    expect(doc).toMatch(/100/);
    expect(doc).toMatch(/7 days/i);
    expect(doc).toMatch(/In production/);
    expect(doc).toMatch(/basic\/brand verification/i);
    expect(doc).toMatch(/cloud-sync\.md/);
    expect(readme).toMatch(/docs\/cloud-sync\.md/);

    expect(sharedDoc).toMatch(/manual verification gate/i);
    expect(sharedDoc).toMatch(/no live (Google|Apple).*credentials/i);
    expect(sharedDoc).toMatch(/external network access/i);
    expect(sharedDoc).toMatch(/TRANQUILITY_REAL_PROVIDER_CHECK=1/);
    expect(sharedDoc).toMatch(/Google Drive/);
    expect(sharedDoc).toMatch(/iCloud Drive/);
    expect(sharedDoc).toMatch(/Another Folder/);
    expect(sharedDoc).toMatch(/Connect Google Drive/);
    expect(sharedDoc).toMatch(/Connect iCloud Drive/);
    expect(sharedDoc).toMatch(/OAuth consent screen/i);
    expect(sharedDoc).toMatch(/In production/);
    expect(sharedDoc).toMatch(/basic\/brand verification/i);
    expect(sharedDoc).toMatch(/7 days/i);
    expect(sharedDoc).toMatch(/allowlisted test users/i);
    expect(sharedDoc).toMatch(/100/);
    for (const entity of [
      /books/i,
      /collections/i,
      /book[–-]collection associations/i,
      /highlights/i,
      /notes/i,
      /bookmarks/i,
      /Highlight palette/i,
      /pronunciation entries/i,
      /Narration Settings/i,
      /spoken places/i,
      /EPUB.*cover blobs/i,
    ]) {
      expect(sharedDoc).toMatch(entity);
    }
    expect(sharedDoc).toMatch(/create \/ edit \/ delete/i);
    expect(sharedDoc).toMatch(/two Macs|second Mac/i);
    expect(sharedDoc).toMatch(/deterministic(?:ally)? merge|merges? deterministically/i);
    expect(sharedDoc).toMatch(/tombstone/i);
    expect(sharedDoc).toMatch(
      /never (?:deletes?|remote-degrades?|remote-deletes?|deletes? remote)/i,
    );
    expect(sharedDoc).toMatch(/Disconnect/i);
    expect(sharedDoc).toMatch(/Pause/);
    expect(sharedDoc).toMatch(/Resume/);
    expect(sharedDoc).toMatch(/Sync now/);
    expect(sharedDoc).toMatch(/offline/i);
    expect(sharedDoc).toMatch(/\bauth/i);
    expect(sharedDoc).toMatch(/corrupt/i);
    expect(sharedDoc).toMatch(/newer-format|newer format/i);
    expect(sharedDoc).toMatch(/retry/i);
    expect(sharedDoc).toMatch(/restart/i);
    expect(sharedDoc).toMatch(/reconnect/i);
    expect(sharedDoc).toMatch(/Remote Books/);
    expect(sharedDoc).toMatch(/lazy[- ]upload/i);
    expect(sharedDoc).toMatch(/placeholder|File Provider/i);
    expect(sharedDoc).toMatch(/Tranquility\/devices/);
    expect(sharedDoc).toMatch(/Tranquility\/blobs/);
  });

  it("covers guided iCloud connect, Remote Books for every Sync Provider, release-checklist cross-links, and no-live-credential guarantees", () => {
    expect(sharedDoc).toMatch(/Open iCloud Settings/);
    expect(sharedDoc).toMatch(/Check again/);
    expect(sharedDoc).toMatch(/iCloud Drive isn’t available on this Mac/i);
    expect(sharedDoc).toMatch(/File Provider/);
    expect(sharedDoc).toMatch(/dataless/i);

    const remoteBooksRow =
      sharedDoc.split("\n").find((line) => line.includes("**Remote Books:**")) ?? "";
    expect(remoteBooksRow).toMatch(/Google Drive/);
    expect(remoteBooksRow).toMatch(/iCloud Drive/);
    expect(remoteBooksRow).toMatch(/Another Folder/);
    expect(remoteBooksRow).toMatch(/Title — Author/);
    expect(remoteBooksRow).toMatch(/read-only/i);

    const releaseSection = readme.slice(
      readme.indexOf("## Cutting a release"),
      readme.indexOf("## First `v0.1.0` release smoke checklist"),
    );
    expect(releaseSection).toMatch(/In production/);
    expect(releaseSection).toMatch(/basic\/brand verification/);
    expect(releaseSection).toMatch(/Testing/);
    expect(releaseSection).toMatch(/allowlisted test users/i);
    expect(releaseSection).toMatch(/7 days/i);
    expect(releaseSection).toMatch(/docs\/cloud-sync-google-drive\.md/);
    expect(releaseSection).toMatch(/docs\/cloud-sync\.md/);

    expect(pipelineDoc).toMatch(/In production/);
    expect(pipelineDoc).toMatch(/basic\/brand verification/);
    expect(pipelineDoc).toMatch(/docs\/cloud-sync\.md/);

    expect(ciWorkflow).not.toMatch(/TRANQUILITY_REAL_PROVIDER_CHECK/);
    expect(releaseWorkflow).not.toMatch(/TRANQUILITY_REAL_PROVIDER_CHECK/);
    expect(sharedDoc).not.toMatch(/GOCSPX|ya29\./);
    expect(readme).not.toMatch(/GOCSPX|ya29\./);
    expect(pipelineDoc).not.toMatch(/GOCSPX|ya29\./);
  });
});
