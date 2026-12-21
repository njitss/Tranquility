import { isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url)).replaceAll("\\", "/");

export type FileKindId =
  | "test"
  | "generated"
  | "desktop-main"
  | "desktop-preload"
  | "desktop-renderer"
  | "design-system"
  | "shared"
  | "mcp-bridge"
  | "oxlint-rule"
  | "script"
  | "config"
  | "other";

export const PRODUCTION_FILE_KINDS: readonly FileKindId[] = [
  "desktop-main",
  "desktop-preload",
  "desktop-renderer",
  "design-system",
  "shared",
  "mcp-bridge",
];

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const TEST_DIRECTORY = /(?:^|\/)(?:test|tests|__tests__|e2e|fixtures)\//u;
const GENERATED_PATH =
  /(?:^|\/)(?:generated|dist|build|coverage|out|vendor)\/|\.gen\.[cm]?[jt]sx?$|\.d\.ts$/u;
const WORKSPACE_SUFFIX = /(?:^|\/)((?:apps|packages|scripts|services|docs)\/.+)$/u;

/** Normalize a real repo path, relative path, or temp fixture path to repo-relative POSIX form. */
export const repoPath = (filename: string): string => {
  const normalized = filename.replaceAll("\\", "/");

  if (!isAbsolute(filename)) {
    return normalized.replace(/^\.\//u, "");
  }

  const rel = relative(root, normalized).replaceAll("\\", "/");

  if (!rel.startsWith("..") && !isAbsolute(rel)) {
    return rel;
  }

  const matched = WORKSPACE_SUFFIX.exec(normalized);

  return matched?.[1] ?? normalized;
};

export const classifyFile = (filename: string): FileKindId | undefined => {
  const path = repoPath(filename);

  if (GENERATED_PATH.test(path)) return "generated";
  if (TEST_FILE.test(path) || TEST_DIRECTORY.test(path)) return "test";
  if (path.startsWith("apps/desktop/src/main/")) return "desktop-main";
  if (path.startsWith("apps/desktop/src/preload/")) return "desktop-preload";
  if (path.startsWith("apps/desktop/src/renderer/src/")) return "desktop-renderer";
  if (path.startsWith("packages/design-system/src/")) return "design-system";
  if (path.startsWith("packages/shared/src/")) return "shared";
  if (path.startsWith("packages/mcp-bridge/src/")) return "mcp-bridge";
  if (path.startsWith("scripts/oxlint/")) return "oxlint-rule";
  if (path.startsWith("scripts/")) return "script";
  if (/^(?:[^/]+\.config\.[cm]?[jt]s|oxlint\.config\.ts)$/u.test(path)) return "config";

  return "other";
};

export const matchesFileKinds = (filename: string, kinds: readonly FileKindId[]): boolean => {
  const kind = classifyFile(filename);

  return kind !== undefined && kinds.includes(kind);
};

export const inSubtree = (filename: string, subtree: string | readonly string[]): boolean => {
  const path = repoPath(filename);
  const prefixes = typeof subtree === "string" ? [subtree] : subtree;

  return prefixes.some((prefix) => path.startsWith(prefix));
};

export const repoRoot = root;
