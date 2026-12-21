import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GoogleDriveTokenStorageError,
  GoogleDriveTokenStore,
  type GoogleDriveTokens,
  type SafeStorageCipher,
  createElectronSafeStorageCipher,
} from "../src/main/core/google-drive-token-store.js";

const TOKENS: GoogleDriveTokens = {
  accessToken: "ya29.access-token-secret",
  refreshToken: "1//refresh-token-secret",
  expiresAt: 1_800_000_000_000,
  tokenType: "Bearer",
  scope: "https://www.googleapis.com/auth/drive.appdata",
};

function createReversibleCipher(options: { available?: boolean; failEncrypt?: boolean } = {}) {
  let available = options.available ?? true;
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) => {
      if (options.failEncrypt) {
        throw new Error("keychain locked");
      }
      return Buffer.from(`safe:${Buffer.from(plainText, "utf-8").toString("base64")}`, "utf-8");
    },
    decryptString: (encrypted: Buffer) => {
      const raw = encrypted.toString("utf-8");
      if (!raw.startsWith("safe:")) {
        throw new Error("not safe storage ciphertext");
      }
      return Buffer.from(raw.slice("safe:".length), "base64").toString("utf-8");
    },
    setAvailable: (value: boolean) => {
      available = value;
    },
  } satisfies SafeStorageCipher & { setAvailable(value: boolean): void };
}

describe("GoogleDriveTokenStore", () => {
  const dirs: string[] = [];
  const makeTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-google-tokens-"));
    dirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("stores encrypted tokens with owner-only permissions and round-trips load/clear", async () => {
    const dir = makeTempDir();
    const store = new GoogleDriveTokenStore({ storageDir: dir, cipher: createReversibleCipher() });

    await expect(store.loadTokens()).resolves.toBeNull();
    await store.saveTokens(TOKENS);

    const filePath = join(dir, "google-drive-tokens.enc");
    const raw = readFileSync(filePath, "utf-8");
    expect(raw).not.toContain(TOKENS.accessToken);
    expect(raw).not.toContain(TOKENS.refreshToken);
    expect(raw).not.toContain("ya29");
    expect(statSync(filePath).mode & 0o777).toBe(0o600);
    await expect(store.loadTokens()).resolves.toEqual(TOKENS);

    await store.clearTokens();
    expect(existsSync(filePath)).toBe(false);
    await expect(store.loadTokens()).resolves.toBeNull();
    await expect(store.clearTokens()).resolves.toBeUndefined();
  });

  it("refuses to write or read plaintext when safeStorage is unavailable", async () => {
    const dir = makeTempDir();
    const cipher = createReversibleCipher({ available: false });
    const store = new GoogleDriveTokenStore({ storageDir: dir, cipher });

    await expect(store.saveTokens(TOKENS)).rejects.toMatchObject({
      name: "GoogleDriveTokenStorageError",
      code: "encryption-unavailable",
    });
    expect(existsSync(join(dir, "google-drive-tokens.enc"))).toBe(false);

    const availableStore = new GoogleDriveTokenStore({ storageDir: dir, cipher });
    cipher.setAvailable(true);
    await availableStore.saveTokens(TOKENS);
    cipher.setAvailable(false);
    await expect(availableStore.loadTokens()).rejects.toBeInstanceOf(GoogleDriveTokenStorageError);
  });

  it("surfaces corrupt ciphertext, invalid payloads, and write failures without leaking secrets", async () => {
    const dir = makeTempDir();
    const filePath = join(dir, "google-drive-tokens.enc");
    const store = new GoogleDriveTokenStore({ storageDir: dir, cipher: createReversibleCipher() });

    writeFileSync(filePath, "not-encrypted", "utf-8");
    await expect(store.loadTokens()).rejects.toMatchObject({ code: "corrupt" });

    const validCipher = createReversibleCipher();
    const invalidPayloadStore = new GoogleDriveTokenStore({
      storageDir: dir,
      cipher: validCipher,
    });
    await invalidPayloadStore.saveTokens(TOKENS);
    // Re-encrypt a malformed payload through the same cipher to simulate schema drift.
    const malformed = validCipher.encryptString(JSON.stringify({ accessToken: "only-access" }));
    writeFileSync(filePath, malformed);
    await expect(invalidPayloadStore.loadTokens()).rejects.toMatchObject({ code: "corrupt" });

    const failingStore = new GoogleDriveTokenStore({
      storageDir: dir,
      cipher: createReversibleCipher({ failEncrypt: true }),
    });
    await expect(failingStore.saveTokens(TOKENS)).rejects.toMatchObject({
      code: "write-failed",
    });
  });

  it("wraps Electron safeStorage without exposing plaintext fallbacks", () => {
    const encrypted = Buffer.from("encrypted");
    const safeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => {
        expect(value).toBe("secret");
        return encrypted;
      },
      decryptString: (value: Buffer) => {
        expect(value).toBe(encrypted);
        return "secret";
      },
    };
    const cipher = createElectronSafeStorageCipher(safeStorage);
    expect(cipher.isEncryptionAvailable()).toBe(true);
    expect(cipher.encryptString("secret")).toBe(encrypted);
    expect(cipher.decryptString(encrypted)).toBe("secret");
  });
});
