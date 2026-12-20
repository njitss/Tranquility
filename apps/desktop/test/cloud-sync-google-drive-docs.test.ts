import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "../../..");
const doc = readFileSync(join(repoRoot, "docs/cloud-sync-google-drive.md"), "utf-8");
const readme = readFileSync(join(repoRoot, "README.md"), "utf-8");

describe("Google Drive cloud sync documentation", () => {
  it("documents Google Cloud desktop OAuth client setup, scope, redirect, and env configuration", () => {
    expect(doc).toMatch(/Desktop app/i);
    expect(doc).toMatch(/PKCE/);
    expect(doc).toMatch(/Authorization Code/);
    expect(doc).toMatch(/127\.0\.0\.1/);
    expect(doc).toMatch(/oauth2callback/);
    expect(doc).toMatch(/drive\.appdata/);
    expect(doc).toMatch(/no client secret/i);
    expect(doc).toMatch(/TRANQUILITY_GOOGLE_OAUTH_CLIENT_ID/);
    expect(doc).toMatch(/Google Drive API/);
    expect(doc).toMatch(/OAuth consent screen/i);
    expect(readme).toMatch(/docs\/cloud-sync-google-drive\.md/);
  });

  it("documents safeStorage token handling, appDataFolder layout, and Drive API constraints", () => {
    expect(doc).toMatch(/safeStorage/);
    expect(doc).toMatch(/Keychain/);
    expect(doc).toMatch(/0600/);
    expect(doc).toMatch(/google-drive-tokens\.enc/);
    expect(doc).toMatch(/plaintext/i);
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
  });

  it("records the manual live-account verification gate alongside deterministic CI seams", () => {
    expect(doc).toMatch(/manual verification gate/i);
    expect(doc).toMatch(/no live Google credentials/i);
    expect(doc).toMatch(/external network access/i);
    expect(doc).toMatch(/deterministic fake/i);
  });
});
