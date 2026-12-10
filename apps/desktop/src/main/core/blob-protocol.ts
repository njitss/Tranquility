import { existsSync } from "node:fs";
import type { BookBlobStore } from "./book-blob-store.js";

export type BlobProtocolResolution =
  | { ok: true; filePath: string }
  | { ok: false; status: 400 | 403 | 404 };

/**
 * Resolves tranquility-blob://covers/<sha256>.<ext> requests to safe local cover paths.
 */
export function resolveBlobProtocolRequest(
  rawUrl: string,
  blobStore: BookBlobStore,
): BlobProtocolResolution {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, status: 400 };
  }

  if (parsed.protocol !== "tranquility-blob:") {
    return { ok: false, status: 400 };
  }
  if (parsed.hostname !== "covers") {
    return { ok: false, status: 403 };
  }

  const fileName = parsed.pathname.replace(/^\/+/, "");
  const match = /^([a-f0-9]{64})\.([a-z0-9]+)$/i.exec(fileName);
  const sha256 = match?.[1];
  const ext = match?.[2];
  if (!sha256 || !ext) {
    return { ok: false, status: 400 };
  }

  try {
    const filePath = blobStore.getCoverPath(sha256, ext);
    if (!existsSync(filePath)) {
      return { ok: false, status: 404 };
    }
    return { ok: true, filePath };
  } catch {
    return { ok: false, status: 400 };
  }
}
