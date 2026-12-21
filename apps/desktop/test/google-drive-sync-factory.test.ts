import { describe, expect, it, vi } from "vitest";
import { createGoogleDriveSyncTransportFactory } from "../src/main/core/google-drive-sync-controller.js";
import { FakeGoogleDriveClient } from "./helpers/fake-google-drive.js";

const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

function parseListedName(url: URL): string | null {
  const query = url.searchParams.get("q") ?? "";
  const match = /name = '([^']+)'/.exec(query);
  return match?.[1] ?? null;
}

describe("createGoogleDriveSyncTransportFactory", () => {
  it("forwards all API client options through real requests and supports an injected client", async () => {
    let listAttempts = 0;
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input : input.url,
      );
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      );
      expect(headers.get("Authorization")).toBe("Bearer token");
      if (url.pathname.startsWith("/upload/")) {
        expect(url.origin).toBe("https://upload.example.test");
        expect(init?.method).toBe("POST");
        return new Response(
          JSON.stringify({
            id: "uploaded-snapshot",
            name: "device-a.json",
            mimeType: "application/json",
            parents: ["devices-id"],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      expect(url.origin).toBe("https://drive.example.test");
      if (listAttempts === 0) {
        listAttempts += 1;
        return new Response("service unavailable", { status: 503 });
      }
      const name = parseListedName(url);
      if (name === "device-a.json") {
        return new Response(JSON.stringify({ files: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          files: [
            {
              id: `${name}-id`,
              name,
              mimeType: FOLDER_MIME_TYPE,
              parents: ["appDataFolder"],
              trashed: false,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const sleep = vi.fn(async (_ms: number) => undefined);
    const factory = createGoogleDriveSyncTransportFactory({
      getAccessToken: async () => "token",
      fetch: fetchMock,
      baseUrl: "https://drive.example.test/",
      uploadBaseUrl: "https://upload.example.test/",
      timeoutMs: 25,
      maxAttempts: 2,
      retryDelayMs: 5,
      sleep,
    });
    const transport = factory({ signal: new AbortController().signal });
    expect(transport.validateFolder).toBeTypeOf("function");
    expect(transport.writeSnapshot).toBeTypeOf("function");
    expect(transport.dispose).toBeTypeOf("function");

    await expect(transport.validateFolder()).resolves.toMatchObject({ ok: true });
    expect(sleep).toHaveBeenCalledWith(5);
    await expect(transport.writeSnapshot("device-a", "{}")).resolves.toMatchObject({
      ok: true,
      status: "written",
    });
    expect(
      fetchMock.mock.calls.some(([input]) => {
        const raw =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return raw.startsWith("https://upload.example.test/upload/drive/v3/files");
      }),
    ).toBe(true);

    const client = new FakeGoogleDriveClient();
    const injected = createGoogleDriveSyncTransportFactory({
      getAccessToken: async () => "unused",
      client,
    })({ signal: new AbortController().signal });
    await expect(injected.validateFolder()).resolves.toMatchObject({ ok: true });
  });
});
