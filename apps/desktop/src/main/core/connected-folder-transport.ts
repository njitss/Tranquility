import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  type ProviderFileSystem,
  ProviderFsError,
  getProviderErrorCode,
} from "./provider-file-system.js";

export const TRANQUILITY_DIRECTORY_NAME = "Tranquility";
export const DEVICES_DIRECTORY_NAME = "devices";
export const BLOBS_DIRECTORY_NAME = "blobs";
export const EPUB_BLOBS_DIRECTORY_NAME = "epubs";
export const COVER_BLOBS_DIRECTORY_NAME = "covers";
export const VOICE_BLOBS_DIRECTORY_NAME = "voices";

export type BlobKind = "epub" | "cover" | "voice";
export type CoverBlobExtension = "jpg" | "jpeg" | "png" | "webp" | "gif" | "svg" | "avif";

export const COVER_BLOB_EXTENSIONS: readonly CoverBlobExtension[] = [
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
  "svg",
  "avif",
];

const DEVICE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const BLOB_FILENAME_PATTERN = /^([a-f0-9]{64})\.([a-z0-9]+)$/;
const COVER_EXTENSION_SET = new Set<string>(COVER_BLOB_EXTENSIONS);

export type ProviderReadErrorKind = "pending" | "unavailable" | "permission" | "timeout";
export type TransportErrorKind = ProviderReadErrorKind | "write-failed" | "corrupt" | "invalid";

export interface ProviderErrorInfo {
  kind: TransportErrorKind;
  code: string;
}

export interface RemoteSnapshotFile {
  deviceId: string;
  filename: string;
  path: string;
}

export interface RemoteBlobFile {
  kind: BlobKind;
  sha256: string;
  ext: string;
  filename: string;
  path: string;
}

export interface SnapshotScanSuccess {
  ok: true;
  snapshots: RemoteSnapshotFile[];
  ignored: string[];
}

export interface BlobScanSuccess {
  ok: true;
  kind: BlobKind;
  blobs: RemoteBlobFile[];
  ignored: string[];
}

export interface TransportOperationFailure {
  ok: false;
  error: ProviderErrorInfo;
}

export type SnapshotScanResult = SnapshotScanSuccess | TransportOperationFailure;
export type BlobScanResult = BlobScanSuccess | TransportOperationFailure;

export interface SnapshotWriteSuccess {
  ok: true;
  status: "written";
  durableLocally: true;
  cloudUploadConfirmed: false;
  path: string;
  filename: string;
}

export type SnapshotWriteResult = SnapshotWriteSuccess | TransportOperationFailure;

export interface SnapshotReadSuccess {
  ok: true;
  path: string;
  filename: string;
  bytes: Uint8Array;
}

export type SnapshotReadResult = SnapshotReadSuccess | TransportOperationFailure;

export type PutBlobRequest =
  | { kind: "epub"; sha256: string; bytes: Uint8Array }
  | { kind: "cover"; sha256: string; ext: string; bytes: Uint8Array }
  | { kind: "voice"; sha256: string; bytes: Uint8Array };

export type ReadBlobRequest =
  | { kind: "epub"; sha256: string }
  | { kind: "cover"; sha256: string; ext: string }
  | { kind: "voice"; sha256: string };

export interface BlobWriteSuccess {
  ok: true;
  status: "written";
  durableLocally: true;
  cloudUploadConfirmed: false;
  kind: BlobKind;
  sha256: string;
  ext: string;
  filename: string;
  path: string;
}

export interface BlobWriteSkipped {
  ok: true;
  status: "skipped";
  reason: "already-exists";
  durableLocally: true;
  cloudUploadConfirmed: false;
  kind: BlobKind;
  sha256: string;
  ext: string;
  filename: string;
  path: string;
}

export type BlobWriteResult = BlobWriteSuccess | BlobWriteSkipped | TransportOperationFailure;

export interface BlobReadSuccess {
  ok: true;
  kind: BlobKind;
  sha256: string;
  ext: string;
  filename: string;
  path: string;
  bytes: Uint8Array;
}

export type BlobReadResult = BlobReadSuccess | TransportOperationFailure;

export function classifyProviderReadError(error: unknown): ProviderErrorInfo {
  const rawCode = typeof error === "string" ? error : getProviderErrorCode(error);
  const code = rawCode.toUpperCase();
  if (code === "ENOENT") {
    return { kind: "pending", code };
  }
  if (code === "EACCES" || code === "EPERM") {
    return { kind: "permission", code };
  }
  if (code === "ETIMEDOUT" || code === "EDEADLK") {
    return { kind: "timeout", code };
  }
  return { kind: "unavailable", code };
}

function classifyProviderWriteError(error: unknown): ProviderErrorInfo {
  const rawCode = typeof error === "string" ? error : getProviderErrorCode(error);
  const code = rawCode.toUpperCase();
  if (code === "EACCES" || code === "EPERM") {
    return { kind: "permission", code };
  }
  if (code === "ETIMEDOUT" || code === "EDEADLK") {
    return { kind: "timeout", code };
  }
  if (code === "ENOENT" || code === "EIO") {
    return { kind: "unavailable", code };
  }
  return { kind: "write-failed", code };
}

export interface BlobDescriptor {
  kind: BlobKind;
  sha256: string;
  ext: string;
  filename: string;
}

export function descriptorForBlob(kind: BlobKind, sha256: string, ext?: string): BlobDescriptor {
  const digest = normalizeSha256(sha256);
  if (kind === "epub") {
    return { kind, sha256: digest, ext: "epub", filename: `${digest}.epub` };
  }
  if (kind === "voice") {
    return { kind, sha256: digest, ext: "wav", filename: `${digest}.wav` };
  }
  if (!ext) {
    throw new RangeError("Cover blob requires an extension.");
  }
  const normalizedExt = normalizeCoverExtension(ext);
  return {
    kind,
    sha256: digest,
    ext: normalizedExt,
    filename: `${digest}.${normalizedExt}`,
  };
}

function hiddenTempPath(targetPath: string): string {
  return join(dirname(targetPath), `.${basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`);
}

export function snapshotFilename(deviceId: string): string {
  if (!DEVICE_ID_PATTERN.test(deviceId)) {
    throw new RangeError(`Invalid device id for snapshot filename: ${deviceId}`);
  }
  return `${deviceId}.json`;
}

export function parseSnapshotFilename(filename: string): string | null {
  if (!filename.endsWith(".json")) {
    return null;
  }
  const deviceId = filename.slice(0, -".json".length);
  return DEVICE_ID_PATTERN.test(deviceId) ? deviceId : null;
}

function normalizeSha256(sha256: string): string {
  const normalized = sha256.toLowerCase();
  if (!SHA256_HEX_PATTERN.test(normalized)) {
    throw new RangeError(`Invalid SHA-256 digest: ${sha256}`);
  }
  return normalized;
}

function normalizeCoverExtension(ext: string): CoverBlobExtension {
  const normalized = ext.trim().replace(/^\./, "").toLowerCase();
  if (!COVER_EXTENSION_SET.has(normalized)) {
    throw new RangeError(`Unsupported cover extension: ${ext}`);
  }
  return normalized as CoverBlobExtension;
}

export function blobFilename(kind: "epub", sha256: string): string;
export function blobFilename(kind: "cover", sha256: string, ext: string): string;
export function blobFilename(kind: "voice", sha256: string): string;
export function blobFilename(kind: BlobKind, sha256: string, ext?: string): string {
  const digest = normalizeSha256(sha256);
  if (kind === "epub") {
    return `${digest}.epub`;
  }
  if (kind === "voice") {
    return `${digest}.wav`;
  }
  if (!ext) {
    throw new RangeError("Cover blob filename requires an extension.");
  }
  return `${digest}.${normalizeCoverExtension(ext)}`;
}

export function parseBlobFilename(
  filename: string,
  expectedKind?: BlobKind,
): { kind: BlobKind; sha256: string; ext: string } | null {
  const match = BLOB_FILENAME_PATTERN.exec(filename);
  if (!match) {
    return null;
  }
  const sha256 = match[1];
  const ext = match[2];
  if (!sha256 || !ext) {
    return null;
  }
  let kind: BlobKind;
  if (ext === "epub") {
    kind = "epub";
  } else if (ext === "wav") {
    kind = "voice";
  } else if (COVER_EXTENSION_SET.has(ext)) {
    kind = "cover";
  } else {
    return null;
  }
  if (expectedKind && kind !== expectedKind) {
    return null;
  }
  return { kind, sha256, ext };
}

export type ConnectedFolderValidationReason =
  | "invalid-layout"
  | "permission-denied"
  | "unavailable"
  | "timeout"
  | "write-failed";

export interface ConnectedFolderValidationSuccess {
  ok: true;
  canonicalPath: string;
  tranquilityPath: string;
  devicesPath: string;
  blobsPath: string;
  epubsPath: string;
  coversPath: string;
  voicesPath: string;
}

export interface ConnectedFolderValidationFailure {
  ok: false;
  reason: ConnectedFolderValidationReason;
  detail: string;
  code: string;
}

export type ConnectedFolderValidationResult =
  | ConnectedFolderValidationSuccess
  | ConnectedFolderValidationFailure;

export interface ConnectedFolderTransportOptions {
  folderPath: string;
  fs: ProviderFileSystem;
  homeDir?: string;
  userDataDir: string;
  appBundlePath: string;
  operationTimeoutMs?: number;
  probeTimeoutMs?: number;
}

const PACKAGE_EXTENSIONS = new Set([
  ".app",
  ".bundle",
  ".pkg",
  ".mpkg",
  ".framework",
  ".plugin",
  ".appex",
  ".xcodeproj",
  ".xcworkspace",
  ".pages",
  ".numbers",
  ".key",
  ".rtfd",
  ".photoslibrary",
  ".musiclibrary",
  ".tvlibrary",
  ".sparsebundle",
  ".kext",
  ".prefpane",
  ".saver",
  ".qlgenerator",
  ".mdimporter",
  ".workflow",
  ".action",
  ".scptd",
]);

const DANGEROUS_EXACT_ROOTS = [
  "/private",
  "/private/var",
  "/private/tmp",
  "/var",
  "/tmp",
  "/opt",
  "/cores",
  "/Network",
  "/Users",
];

const DANGEROUS_CONTAINED_SYSTEM_ROOTS = [
  "/System",
  "/Library",
  "/Applications",
  "/usr",
  "/bin",
  "/sbin",
  "/etc",
  "/dev",
  "/private/etc",
];

const DEFAULT_OPERATION_TIMEOUT_MS = 5000;
const DEFAULT_PROBE_TIMEOUT_MS = 5000;
const MAX_CLEANUP_TIMEOUT_MS = 250;

function normalizeForCompare(path: string): string {
  const resolved = resolve(path);
  const trimmed = resolved.length > 1 ? resolved.replace(/\/+$/, "") : resolved;
  return trimmed.toLowerCase();
}

function isSameOrInside(target: string, root: string): boolean {
  const rel = relative(root, target);
  if (rel === "") {
    return true;
  }
  if (isAbsolute(rel)) {
    return false;
  }
  return rel !== ".." && !rel.startsWith(`..${sep}`);
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) {
    return false;
  }
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

function isPackageLikePath(path: string): boolean {
  const segments = resolve(path).split(/[\\/]+/);
  return segments.some((segment) => {
    const extension = extname(segment).toLowerCase();
    return extension.length > 0 && PACKAGE_EXTENSIONS.has(extension);
  });
}

export function withTimeout<T>(operation: () => Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    let settled = false;
    const timer = setTimeout(
      () => {
        if (settled) {
          return;
        }
        settled = true;
        rejectPromise(
          new ProviderFsError("ETIMEDOUT", `Provider operation timed out after ${timeoutMs}ms.`),
        );
      },
      Math.max(1, timeoutMs),
    );
    Promise.resolve()
      .then(operation)
      .then(
        (value) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolvePromise(value);
        },
        (error) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          rejectPromise(error);
        },
      );
  });
}

export class ConnectedFolderTransport {
  private readonly inputFolderPath: string;
  private readonly fs: ProviderFileSystem;
  private readonly homeDir: string;
  private readonly userDataDir: string;
  private readonly appBundlePath: string;
  private readonly operationTimeoutMs: number;
  private readonly probeTimeoutMs: number;
  private readonly activeTempPaths = new Set<string>();
  private validated: ConnectedFolderValidationSuccess | null = null;

  constructor(options: ConnectedFolderTransportOptions) {
    this.inputFolderPath = options.folderPath;
    this.fs = options.fs;
    this.homeDir = resolve(options.homeDir ?? homedir());
    this.userDataDir = resolve(options.userDataDir);
    this.appBundlePath = resolve(options.appBundlePath);
    this.operationTimeoutMs = Math.max(
      1,
      options.operationTimeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS,
    );
    this.probeTimeoutMs = Math.max(1, options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS);
  }

  async validateFolder(): Promise<ConnectedFolderValidationResult> {
    this.validated = null;
    if (!this.inputFolderPath || this.inputFolderPath.includes("\0")) {
      return this.validationFailure("invalid-layout", "invalid-path", "EINVAL");
    }
    const resolvedPath = resolve(this.inputFolderPath);

    try {
      const stats = await this.call(() => this.fs.lstat(resolvedPath));
      if (stats.isSymbolicLink) {
        return this.validationFailure("invalid-layout", "symlink", "ELOOP");
      }
      if (!stats.isDirectory) {
        return this.validationFailure("invalid-layout", "not-directory", "ENOTDIR");
      }
    } catch (error) {
      return this.validationFailureFromError(error, "access");
    }

    let canonicalPath: string;
    try {
      canonicalPath = await this.call(() => this.fs.realpath(resolvedPath));
    } catch (error) {
      return this.validationFailureFromError(error, "access");
    }

    if (isPackageLikePath(resolvedPath) || isPackageLikePath(canonicalPath)) {
      return this.validationFailure("invalid-layout", "package", "EINVAL");
    }
    if (await this.isDangerousFolder(canonicalPath)) {
      return this.validationFailure("invalid-layout", "dangerous-root", "EINVAL");
    }

    const paths: ConnectedFolderValidationSuccess = {
      ok: true,
      canonicalPath,
      tranquilityPath: join(canonicalPath, TRANQUILITY_DIRECTORY_NAME),
      devicesPath: join(canonicalPath, TRANQUILITY_DIRECTORY_NAME, DEVICES_DIRECTORY_NAME),
      blobsPath: join(canonicalPath, TRANQUILITY_DIRECTORY_NAME, BLOBS_DIRECTORY_NAME),
      epubsPath: join(
        canonicalPath,
        TRANQUILITY_DIRECTORY_NAME,
        BLOBS_DIRECTORY_NAME,
        EPUB_BLOBS_DIRECTORY_NAME,
      ),
      coversPath: join(
        canonicalPath,
        TRANQUILITY_DIRECTORY_NAME,
        BLOBS_DIRECTORY_NAME,
        COVER_BLOBS_DIRECTORY_NAME,
      ),
      voicesPath: join(
        canonicalPath,
        TRANQUILITY_DIRECTORY_NAME,
        BLOBS_DIRECTORY_NAME,
        VOICE_BLOBS_DIRECTORY_NAME,
      ),
    };

    for (const directory of [
      paths.tranquilityPath,
      paths.devicesPath,
      paths.blobsPath,
      paths.epubsPath,
      paths.coversPath,
      paths.voicesPath,
    ]) {
      const layoutError = await this.ensureDirectory(directory);
      if (layoutError) {
        return layoutError;
      }
    }

    return this.runProbe(paths);
  }

  private validationFailure(
    reason: ConnectedFolderValidationReason,
    detail: string,
    code: string,
  ): ConnectedFolderValidationFailure {
    return { ok: false, reason, detail, code };
  }

  private validationFailureFromError(
    error: unknown,
    phase: "access" | "layout" | "create" | "probe",
  ): ConnectedFolderValidationFailure {
    const code = getProviderErrorCode(error);
    if (code === "EACCES" || code === "EPERM") {
      return this.validationFailure("permission-denied", "permission-denied", code);
    }
    if (code === "ETIMEDOUT" || code === "EDEADLK") {
      return this.validationFailure("timeout", "timeout", code);
    }
    if (code === "EPROBE") {
      return this.validationFailure("write-failed", "probe-mismatch", code);
    }
    if (code === "ENOENT" || code === "EIO") {
      return this.validationFailure("unavailable", `${phase}-unavailable`, code);
    }
    if (phase === "probe" || phase === "create") {
      return this.validationFailure("write-failed", `${phase}-failed`, code);
    }
    return this.validationFailure("unavailable", `${phase}-failed`, code);
  }

  private call<T>(operation: () => Promise<T>): Promise<T> {
    return withTimeout(operation, this.operationTimeoutMs);
  }

  private async canonicalOrResolved(path: string): Promise<string> {
    try {
      return await this.call(() => this.fs.realpath(path));
    } catch {
      return resolve(path);
    }
  }

  private async isDangerousFolder(canonicalPath: string): Promise<boolean> {
    const target = normalizeForCompare(canonicalPath);
    if (target === normalizeForCompare("/")) {
      return true;
    }
    for (const root of DANGEROUS_EXACT_ROOTS) {
      if (target === normalizeForCompare(root)) {
        return true;
      }
    }
    for (const root of DANGEROUS_CONTAINED_SYSTEM_ROOTS) {
      if (isSameOrInside(target, normalizeForCompare(root))) {
        return true;
      }
    }

    const resolvedHome = await this.canonicalOrResolved(this.homeDir);
    const homeCompare = normalizeForCompare(resolvedHome);
    const libraryCompare = normalizeForCompare(join(resolvedHome, "Library"));
    const mobileDocumentsCompare = normalizeForCompare(
      join(resolvedHome, "Library", "Mobile Documents"),
    );
    const cloudStorageCompare = normalizeForCompare(join(resolvedHome, "Library", "CloudStorage"));
    const iCloudCompare = normalizeForCompare(
      join(resolvedHome, "Library", "Mobile Documents", "com~apple~CloudDocs"),
    );

    if (
      target === homeCompare ||
      target === normalizeForCompare(this.homeDir) ||
      target === libraryCompare ||
      target === mobileDocumentsCompare ||
      target === cloudStorageCompare
    ) {
      return true;
    }

    if (isSameOrInside(target, libraryCompare)) {
      const insideICloud = isSameOrInside(target, iCloudCompare);
      const insideCloudStorage =
        isSameOrInside(target, cloudStorageCompare) && target !== cloudStorageCompare;
      if (!insideICloud && !insideCloudStorage) {
        return true;
      }
    }

    const userDataCompare = normalizeForCompare(await this.canonicalOrResolved(this.userDataDir));
    if (isSameOrInside(target, userDataCompare)) {
      return true;
    }
    const appBundleCompare = normalizeForCompare(
      await this.canonicalOrResolved(this.appBundlePath),
    );
    if (isSameOrInside(target, appBundleCompare)) {
      return true;
    }
    return false;
  }

  private async ensureDirectory(
    directory: string,
  ): Promise<ConnectedFolderValidationFailure | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const stats = await this.call(() => this.fs.lstat(directory));
        if (stats.isSymbolicLink || !stats.isDirectory) {
          return this.validationFailure("invalid-layout", "layout-conflict", "EINVAL");
        }
        return null;
      } catch (error) {
        if (getProviderErrorCode(error) !== "ENOENT") {
          return this.validationFailureFromError(error, "layout");
        }
        try {
          await this.call(() => this.fs.mkdir(directory, { recursive: false }));
          return null;
        } catch (mkdirError) {
          if (getProviderErrorCode(mkdirError) === "EEXIST") {
            continue;
          }
          return this.validationFailureFromError(mkdirError, "create");
        }
      }
    }
    return this.validationFailure("invalid-layout", "layout-conflict", "EINVAL");
  }

  private async runProbe(
    paths: ConnectedFolderValidationSuccess,
  ): Promise<ConnectedFolderValidationResult> {
    const probeId = randomUUID();
    const probeA = join(paths.tranquilityPath, `.tranquility-probe-${probeId}-a.tmp`);
    const probeB = join(paths.tranquilityPath, `.tranquility-probe-${probeId}-b.tmp`);
    const payload = new TextEncoder().encode(`tranquility-probe:${probeId}`);
    const deadline = Date.now() + this.probeTimeoutMs;
    const remaining = (): number => {
      const ms = deadline - Date.now();
      if (ms <= 0) {
        throw new ProviderFsError("ETIMEDOUT", "Connected folder probe timed out.");
      }
      return ms;
    };

    try {
      this.activeTempPaths.add(probeA);
      this.activeTempPaths.add(probeB);
      await withTimeout(() => this.fs.writeFile(probeA, payload), remaining());
      await withTimeout(() => this.fs.rename(probeA, probeB), remaining());
      this.activeTempPaths.delete(probeA);
      const read = await withTimeout(() => this.fs.readFile(probeB), remaining());
      if (!bytesEqual(read, payload)) {
        throw new ProviderFsError("EPROBE", "Connected folder probe read did not match write.");
      }
      await withTimeout(() => this.fs.unlink(probeB), remaining());
      this.activeTempPaths.delete(probeB);
      this.validated = paths;
      return paths;
    } catch (error) {
      await this.cleanupProbeFiles([probeA, probeB]);
      return this.validationFailureFromError(error, "probe");
    }
  }

  private async cleanupProbeFiles(paths: string[]): Promise<void> {
    const cleanupTimeout = Math.max(
      1,
      Math.min(this.operationTimeoutMs, this.probeTimeoutMs, MAX_CLEANUP_TIMEOUT_MS),
    );
    for (const path of paths) {
      try {
        await withTimeout(() => this.fs.unlink(path), cleanupTimeout);
        this.activeTempPaths.delete(path);
      } catch (error) {
        if (getProviderErrorCode(error).toUpperCase() === "ENOENT") {
          this.activeTempPaths.delete(path);
        }
        // Best-effort cleanup; stale hidden probe files are ignored by scans.
      }
    }
  }

  async scanSnapshots(): Promise<SnapshotScanResult> {
    const paths = this.validated;
    if (!paths) {
      return {
        ok: false,
        error: { kind: "unavailable", code: "EINVAL" },
      };
    }
    let entries: string[];
    try {
      entries = await this.call(() => this.fs.readdir(paths.devicesPath));
    } catch (error) {
      return { ok: false, error: classifyProviderReadError(error) };
    }

    const snapshots: RemoteSnapshotFile[] = [];
    const ignored: string[] = [];
    for (const filename of [...entries].sort()) {
      const deviceId = parseSnapshotFilename(filename);
      if (!deviceId) {
        ignored.push(filename);
        continue;
      }
      const path = join(paths.devicesPath, filename);
      try {
        const stats = await this.call(() => this.fs.lstat(path));
        if (!stats.isFile || stats.isSymbolicLink) {
          ignored.push(filename);
          continue;
        }
        snapshots.push({ deviceId, filename, path });
      } catch (error) {
        return { ok: false, error: classifyProviderReadError(error) };
      }
    }
    return { ok: true, snapshots, ignored };
  }

  async scanBlobs(kind: BlobKind): Promise<BlobScanResult> {
    const paths = this.validated;
    if (!paths) {
      return {
        ok: false,
        error: { kind: "unavailable", code: "EINVAL" },
      };
    }
    const directory =
      kind === "epub" ? paths.epubsPath : kind === "voice" ? paths.voicesPath : paths.coversPath;
    let entries: string[];
    try {
      entries = await this.call(() => this.fs.readdir(directory));
    } catch (error) {
      return { ok: false, error: classifyProviderReadError(error) };
    }

    const blobs: RemoteBlobFile[] = [];
    const ignored: string[] = [];
    for (const filename of [...entries].sort()) {
      const parsed = parseBlobFilename(filename, kind);
      if (!parsed) {
        ignored.push(filename);
        continue;
      }
      const path = join(directory, filename);
      try {
        const stats = await this.call(() => this.fs.lstat(path));
        if (!stats.isFile || stats.isSymbolicLink) {
          ignored.push(filename);
          continue;
        }
        blobs.push({ ...parsed, filename, path });
      } catch (error) {
        return { ok: false, error: classifyProviderReadError(error) };
      }
    }
    return { ok: true, kind, blobs, ignored };
  }

  async writeSnapshot(
    deviceId: string,
    snapshot: string | Uint8Array,
  ): Promise<SnapshotWriteResult> {
    const filename = snapshotFilename(deviceId);
    const paths = this.validated;
    if (!paths) {
      return { ok: false, error: { kind: "unavailable", code: "EINVAL" } };
    }
    const targetPath = join(paths.devicesPath, filename);
    const bytes = typeof snapshot === "string" ? new TextEncoder().encode(snapshot) : snapshot;
    const failure = await this.writeAtomicFile(targetPath, bytes);
    if (failure) {
      return failure;
    }
    return {
      ok: true,
      status: "written",
      durableLocally: true,
      cloudUploadConfirmed: false,
      path: targetPath,
      filename,
    };
  }

  async readSnapshot(deviceId: string): Promise<SnapshotReadResult> {
    const filename = snapshotFilename(deviceId);
    const paths = this.validated;
    if (!paths) {
      return { ok: false, error: { kind: "unavailable", code: "EINVAL" } };
    }
    const targetPath = join(paths.devicesPath, filename);
    const read = await this.readRegularFile(targetPath);
    if (!read.ok) {
      return read;
    }
    return { ok: true, path: targetPath, filename, bytes: read.bytes };
  }

  async putBlob(request: PutBlobRequest): Promise<BlobWriteResult> {
    const descriptor =
      request.kind === "epub"
        ? descriptorForBlob("epub", request.sha256)
        : request.kind === "voice"
          ? descriptorForBlob("voice", request.sha256)
          : descriptorForBlob("cover", request.sha256, request.ext);
    const actualHash = createHash("sha256").update(request.bytes).digest("hex");
    if (actualHash !== descriptor.sha256) {
      return { ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } };
    }
    const paths = this.validated;
    if (!paths) {
      return { ok: false, error: { kind: "unavailable", code: "EINVAL" } };
    }
    const directory =
      descriptor.kind === "epub"
        ? paths.epubsPath
        : descriptor.kind === "voice"
          ? paths.voicesPath
          : paths.coversPath;
    const targetPath = join(directory, descriptor.filename);
    const skipped = (): BlobWriteSkipped => ({
      ok: true,
      status: "skipped",
      reason: "already-exists",
      durableLocally: true,
      cloudUploadConfirmed: false,
      kind: descriptor.kind,
      sha256: descriptor.sha256,
      ext: descriptor.ext,
      filename: descriptor.filename,
      path: targetPath,
    });

    try {
      await this.call(() => this.fs.lstat(targetPath));
      return skipped();
    } catch (error) {
      if (getProviderErrorCode(error).toUpperCase() !== "ENOENT") {
        return { ok: false, error: classifyProviderReadError(error) };
      }
    }

    const tempPath = hiddenTempPath(targetPath);
    this.activeTempPaths.add(tempPath);
    try {
      await this.call(() => this.fs.writeFile(tempPath, request.bytes));
    } catch (error) {
      await this.cleanupTempFile(tempPath);
      return { ok: false, error: classifyProviderWriteError(error) };
    }

    try {
      await this.call(() => this.fs.lstat(targetPath));
      await this.cleanupTempFile(tempPath);
      return skipped();
    } catch (error) {
      if (getProviderErrorCode(error).toUpperCase() !== "ENOENT") {
        await this.cleanupTempFile(tempPath);
        return { ok: false, error: classifyProviderReadError(error) };
      }
    }

    try {
      await this.call(() => this.fs.rename(tempPath, targetPath));
      this.activeTempPaths.delete(tempPath);
    } catch (error) {
      await this.cleanupTempFile(tempPath);
      return { ok: false, error: classifyProviderWriteError(error) };
    }

    return {
      ok: true,
      status: "written",
      durableLocally: true,
      cloudUploadConfirmed: false,
      kind: descriptor.kind,
      sha256: descriptor.sha256,
      ext: descriptor.ext,
      filename: descriptor.filename,
      path: targetPath,
    };
  }

  async readBlob(request: ReadBlobRequest): Promise<BlobReadResult> {
    const descriptor =
      request.kind === "epub"
        ? descriptorForBlob("epub", request.sha256)
        : request.kind === "voice"
          ? descriptorForBlob("voice", request.sha256)
          : descriptorForBlob("cover", request.sha256, request.ext);
    const paths = this.validated;
    if (!paths) {
      return { ok: false, error: { kind: "unavailable", code: "EINVAL" } };
    }
    const directory =
      descriptor.kind === "epub"
        ? paths.epubsPath
        : descriptor.kind === "voice"
          ? paths.voicesPath
          : paths.coversPath;
    const targetPath = join(directory, descriptor.filename);
    const read = await this.readRegularFile(targetPath);
    if (!read.ok) {
      return read;
    }
    const actualHash = createHash("sha256").update(read.bytes).digest("hex");
    if (actualHash !== descriptor.sha256) {
      return { ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } };
    }
    return {
      ok: true,
      kind: descriptor.kind,
      sha256: descriptor.sha256,
      ext: descriptor.ext,
      filename: descriptor.filename,
      path: targetPath,
      bytes: read.bytes,
    };
  }

  private async readRegularFile(
    targetPath: string,
  ): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; error: ProviderErrorInfo }> {
    let stats: Awaited<ReturnType<ProviderFileSystem["lstat"]>>;
    try {
      stats = await this.call(() => this.fs.lstat(targetPath));
    } catch (error) {
      return { ok: false, error: classifyProviderReadError(error) };
    }
    if (stats.isSymbolicLink) {
      return { ok: false, error: { kind: "invalid", code: "ELOOP" } };
    }
    if (!stats.isFile) {
      return { ok: false, error: { kind: "invalid", code: "EINVAL" } };
    }
    try {
      const bytes = await this.call(() => this.fs.readFile(targetPath));
      return { ok: true, bytes };
    } catch (error) {
      return { ok: false, error: classifyProviderReadError(error) };
    }
  }

  getActiveTempPaths(): string[] {
    return [...this.activeTempPaths];
  }

  async cleanupTempPaths(
    paths: readonly string[],
    fs: ProviderFileSystem = this.fs,
    timeoutMs: number = MAX_CLEANUP_TIMEOUT_MS,
  ): Promise<void> {
    const cleanupTimeout = Math.max(1, Math.min(this.operationTimeoutMs, timeoutMs));
    for (const path of paths) {
      try {
        await withTimeout(() => fs.unlink(path), cleanupTimeout);
      } catch {
        // Best-effort cleanup of hidden temp files; scans ignore any leftovers.
      }
      this.activeTempPaths.delete(path);
    }
  }

  private async writeAtomicFile(
    targetPath: string,
    bytes: Uint8Array,
  ): Promise<TransportOperationFailure | null> {
    const tempPath = hiddenTempPath(targetPath);
    this.activeTempPaths.add(tempPath);
    try {
      await this.call(() => this.fs.writeFile(tempPath, bytes));
    } catch (error) {
      await this.cleanupTempFile(tempPath);
      return { ok: false, error: classifyProviderWriteError(error) };
    }
    try {
      await this.call(() => this.fs.rename(tempPath, targetPath));
      this.activeTempPaths.delete(tempPath);
    } catch (error) {
      await this.cleanupTempFile(tempPath);
      return { ok: false, error: classifyProviderWriteError(error) };
    }
    return null;
  }

  private async cleanupTempFile(path: string): Promise<void> {
    const cleanupTimeout = Math.max(1, Math.min(this.operationTimeoutMs, MAX_CLEANUP_TIMEOUT_MS));
    try {
      await withTimeout(() => this.fs.unlink(path), cleanupTimeout);
      this.activeTempPaths.delete(path);
    } catch (error) {
      if (getProviderErrorCode(error).toUpperCase() === "ENOENT") {
        this.activeTempPaths.delete(path);
      }
      // Best-effort cleanup; keep failed temp paths tracked for dispose cleanup.
    }
  }
}
