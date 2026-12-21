import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveGoogleOAuthClientSecret } from "../electron.vite.config.js";

describe("electron-vite Google OAuth secret resolution", () => {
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
});
