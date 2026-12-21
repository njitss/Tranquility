export interface ProviderFileStats {
  isDirectory: boolean;
  isFile: boolean;
  isSymbolicLink: boolean;
  size: number;
}

export class ProviderFsError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProviderFsError";
    this.code = code;
  }
}

export function getProviderErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0) {
      return code;
    }
    if (typeof code === "number") {
      return String(code);
    }
  }
  return "EUNKNOWN";
}

export interface ProviderFileSystem {
  realpath(path: string): Promise<string>;
  lstat(path: string): Promise<ProviderFileStats>;
  stat(path: string): Promise<ProviderFileStats>;
  readdir(path: string): Promise<string[]>;
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  rename(fromPath: string, toPath: string): Promise<void>;
  unlink(path: string): Promise<void>;
}
