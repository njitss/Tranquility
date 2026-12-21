import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const SHA256_RE = /^[a-f0-9]{64}$/;
const ALLOWED_COVER_EXTS = new Set(["jpg", "jpeg", "png", "webp", "gif", "svg", "avif"]);

function assertSha256(sha256: string): string {
  const normalized = sha256.toLowerCase();
  if (!SHA256_RE.test(normalized)) {
    throw new Error(`Invalid SHA-256 digest: ${sha256}`);
  }
  return normalized;
}

export function normalizeCoverExt(ext: string): string {
  const normalized = ext.trim().replace(/^\./, "").toLowerCase();
  if (!ALLOWED_COVER_EXTS.has(normalized)) {
    throw new Error(`Unsupported cover extension: ${ext}`);
  }
  return normalized;
}

function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function writeAtomic(targetPath: string, data: Uint8Array): void {
  if (existsSync(targetPath)) {
    return;
  }
  const tempPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tempPath, data);
    renameSync(tempPath, targetPath);
  } catch (err) {
    try {
      if (existsSync(tempPath)) {
        unlinkSync(tempPath);
      }
    } catch {
      // Best-effort cleanup of temp file on failure.
    }
    throw err;
  }
}

function copyAtomic(targetPath: string, sourcePath: string): void {
  if (existsSync(targetPath)) {
    return;
  }
  const tempPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    copyFileSync(sourcePath, tempPath);
    renameSync(tempPath, targetPath);
  } catch (err) {
    try {
      if (existsSync(tempPath)) {
        unlinkSync(tempPath);
      }
    } catch {
      // Best-effort cleanup of temp file on failure.
    }
    throw err;
  }
}

/**
 * Content-addressed binary store under userData/blobs/{epubs,covers,voices} with atomic writes.
 */
export class BookBlobStore {
  readonly epubsDir: string;
  readonly coversDir: string;
  readonly voicesDir: string;

  constructor(userDataDir: string) {
    this.epubsDir = join(userDataDir, "blobs", "epubs");
    this.coversDir = join(userDataDir, "blobs", "covers");
    this.voicesDir = join(userDataDir, "blobs", "voices");
    mkdirSync(this.epubsDir, { recursive: true });
    mkdirSync(this.coversDir, { recursive: true });
    mkdirSync(this.voicesDir, { recursive: true });
  }

  getEpubPath(sha256: string): string {
    return join(this.epubsDir, `${assertSha256(sha256)}.epub`);
  }

  getCoverPath(sha256: string, ext: string): string {
    return join(this.coversDir, `${assertSha256(sha256)}.${normalizeCoverExt(ext)}`);
  }

  getVoicePath(sha256: string): string {
    return join(this.voicesDir, `${assertSha256(sha256)}.wav`);
  }

  hasEpub(sha256: string): boolean {
    return existsSync(this.getEpubPath(sha256));
  }

  hasCover(sha256: string, ext: string): boolean {
    return existsSync(this.getCoverPath(sha256, ext));
  }

  hasVoice(sha256: string): boolean {
    return existsSync(this.getVoicePath(sha256));
  }

  putEpubFromFile(
    sourcePath: string,
    precomputedSha256?: string,
  ): { sha256: string; path: string } {
    if (precomputedSha256) {
      const sha256 = assertSha256(precomputedSha256);
      const path = this.getEpubPath(sha256);
      copyAtomic(path, sourcePath);
      return { sha256, path };
    }
    const bytes = readFileSync(sourcePath);
    const sha256 = sha256Hex(bytes);
    const path = this.getEpubPath(sha256);
    writeAtomic(path, bytes);
    return { sha256, path };
  }

  putEpubBytes(bytes: Uint8Array): { sha256: string; path: string } {
    const sha256 = sha256Hex(bytes);
    const path = this.getEpubPath(sha256);
    writeAtomic(path, bytes);
    return { sha256, path };
  }

  putCover(bytes: Uint8Array, ext: string): { sha256: string; ext: string; path: string } {
    const normalizedExt = normalizeCoverExt(ext);
    const sha256 = sha256Hex(bytes);
    const path = this.getCoverPath(sha256, normalizedExt);
    writeAtomic(path, bytes);
    return { sha256, ext: normalizedExt, path };
  }

  putCoverFromFile(
    sourcePath: string,
    ext: string,
    precomputedSha256?: string,
  ): { sha256: string; ext: string; path: string } {
    const normalizedExt = normalizeCoverExt(ext);
    const sha256 = precomputedSha256
      ? assertSha256(precomputedSha256)
      : sha256Hex(readFileSync(sourcePath));
    const path = this.getCoverPath(sha256, normalizedExt);
    copyAtomic(path, sourcePath);
    return { sha256, ext: normalizedExt, path };
  }

  putVoiceBytes(bytes: Uint8Array): { sha256: string; path: string } {
    const sha256 = sha256Hex(bytes);
    const path = this.getVoicePath(sha256);
    writeAtomic(path, bytes);
    return { sha256, path };
  }

  putVoiceFromFile(
    sourcePath: string,
    precomputedSha256?: string,
  ): { sha256: string; path: string } {
    if (precomputedSha256) {
      const sha256 = assertSha256(precomputedSha256);
      const path = this.getVoicePath(sha256);
      copyAtomic(path, sourcePath);
      return { sha256, path };
    }
    const bytes = readFileSync(sourcePath);
    const sha256 = sha256Hex(bytes);
    const path = this.getVoicePath(sha256);
    writeAtomic(path, bytes);
    return { sha256, path };
  }

  deleteIfUnreferenced(
    kind: "epub" | "cover" | "voice",
    sha256: string,
    isReferenced: boolean,
    ext?: string,
  ): boolean {
    if (isReferenced) {
      return false;
    }
    const targetPath =
      kind === "epub"
        ? this.getEpubPath(sha256)
        : kind === "voice"
          ? this.getVoicePath(sha256)
          : this.getCoverPath(sha256, ext ?? "");
    if (!existsSync(targetPath)) {
      return false;
    }
    unlinkSync(targetPath);
    return true;
  }
}
