import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

export const GOOGLE_DRIVE_TOKEN_FILE_NAME = "google-drive-tokens.enc";

const GoogleDriveTokensSchema = z
  .object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    expiresAt: z.number().int().nonnegative(),
    tokenType: z.literal("Bearer"),
    scope: z.string().min(1).optional(),
  })
  .strict();
export type GoogleDriveTokens = z.infer<typeof GoogleDriveTokensSchema>;

export interface SafeStorageCipher {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export type ElectronSafeStorageLike = SafeStorageCipher;

export function createElectronSafeStorageCipher(
  safeStorage: ElectronSafeStorageLike,
): SafeStorageCipher {
  return {
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    encryptString: (plainText) => safeStorage.encryptString(plainText),
    decryptString: (encrypted) => safeStorage.decryptString(encrypted),
  };
}

export type GoogleDriveTokenStorageErrorCode =
  | "encryption-unavailable"
  | "corrupt"
  | "read-failed"
  | "write-failed";

export class GoogleDriveTokenStorageError extends Error {
  readonly code: GoogleDriveTokenStorageErrorCode;

  constructor(code: GoogleDriveTokenStorageErrorCode, message: string) {
    super(message);
    this.name = "GoogleDriveTokenStorageError";
    this.code = code;
  }
}

export interface GoogleDriveTokenStoreOptions {
  storageDir: string;
  cipher: SafeStorageCipher;
  fileName?: string;
}

/**
 * Encrypts Google Drive OAuth tokens with Electron safeStorage (macOS Keychain)
 * before writing them to a 0600 owner-only file. Never falls back to plaintext.
 */
export class GoogleDriveTokenStore {
  private readonly filePath: string;
  private readonly storageDir: string;
  private readonly cipher: SafeStorageCipher;

  constructor(options: GoogleDriveTokenStoreOptions) {
    this.storageDir = options.storageDir;
    this.filePath = join(options.storageDir, options.fileName ?? GOOGLE_DRIVE_TOKEN_FILE_NAME);
    this.cipher = options.cipher;
  }

  async saveTokens(tokens: GoogleDriveTokens): Promise<void> {
    const parsed = GoogleDriveTokensSchema.parse(tokens);
    if (!this.cipher.isEncryptionAvailable()) {
      throw new GoogleDriveTokenStorageError(
        "encryption-unavailable",
        "Secure token storage is unavailable.",
      );
    }
    let encrypted: Buffer;
    try {
      encrypted = this.cipher.encryptString(JSON.stringify(parsed));
    } catch {
      throw new GoogleDriveTokenStorageError(
        "write-failed",
        "Could not encrypt Google Drive tokens.",
      );
    }
    const tempPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      mkdirSync(this.storageDir, { recursive: true });
      await writeFile(tempPath, encrypted, { mode: 0o600 });
      await rename(tempPath, this.filePath);
    } catch {
      try {
        await unlink(tempPath);
      } catch {
        // Best-effort cleanup of the temporary encrypted payload.
      }
      throw new GoogleDriveTokenStorageError("write-failed", "Could not save Google Drive tokens.");
    }
  }

  async loadTokens(): Promise<GoogleDriveTokens | null> {
    if (!existsSync(this.filePath)) {
      return null;
    }
    if (!this.cipher.isEncryptionAvailable()) {
      throw new GoogleDriveTokenStorageError(
        "encryption-unavailable",
        "Secure token storage is unavailable.",
      );
    }
    let encrypted: Buffer;
    try {
      encrypted = await readFile(this.filePath);
    } catch {
      throw new GoogleDriveTokenStorageError("read-failed", "Could not read Google Drive tokens.");
    }
    let plainText: string;
    try {
      plainText = this.cipher.decryptString(encrypted);
    } catch {
      throw new GoogleDriveTokenStorageError(
        "corrupt",
        "Stored Google Drive tokens are unreadable.",
      );
    }
    try {
      return GoogleDriveTokensSchema.parse(JSON.parse(plainText));
    } catch {
      throw new GoogleDriveTokenStorageError("corrupt", "Stored Google Drive tokens are invalid.");
    }
  }

  async clearTokens(): Promise<void> {
    try {
      await unlink(this.filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw new GoogleDriveTokenStorageError(
        "write-failed",
        "Could not clear Google Drive tokens.",
      );
    }
  }
}
