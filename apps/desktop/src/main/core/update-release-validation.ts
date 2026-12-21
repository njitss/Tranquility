export const FALLBACK_UPDATE_RELEASE_URL = "https://github.com/njitss/Tranquility/releases";

const STABLE_SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export interface StableSemVer {
  major: bigint;
  minor: bigint;
  patch: bigint;
  normalized: string;
}

export function parseStableSemVer(raw: string): StableSemVer | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const candidate = /^[vV]/.test(trimmed) ? trimmed.slice(1) : trimmed;
  const match = STABLE_SEMVER_PATTERN.exec(candidate);
  if (!match) {
    return null;
  }
  return {
    major: BigInt(match[1] as string),
    minor: BigInt(match[2] as string),
    patch: BigInt(match[3] as string),
    normalized: candidate,
  };
}

export function compareStableSemVer(a: StableSemVer, b: StableSemVer): number {
  if (a.major !== b.major) {
    return a.major > b.major ? 1 : -1;
  }
  if (a.minor !== b.minor) {
    return a.minor > b.minor ? 1 : -1;
  }
  if (a.patch !== b.patch) {
    return a.patch > b.patch ? 1 : -1;
  }
  return 0;
}

export function isAllowedUpdateReleaseUrl(url: string): boolean {
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") {
    return false;
  }
  if (parsed.port !== "" || parsed.username !== "" || parsed.password !== "") {
    return false;
  }
  const authority = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#\\]*)/.exec(trimmed)?.[1];
  if (!authority || authority.toLowerCase() !== "github.com") {
    return false;
  }
  return (
    parsed.pathname === "/njitss/Tranquility/releases" ||
    parsed.pathname.startsWith("/njitss/Tranquility/releases/")
  );
}

export function validateUpdateReleaseUrl(url: unknown): string {
  if (typeof url !== "string") {
    return FALLBACK_UPDATE_RELEASE_URL;
  }
  const trimmed = url.trim();
  return isAllowedUpdateReleaseUrl(trimmed) ? trimmed : FALLBACK_UPDATE_RELEASE_URL;
}
