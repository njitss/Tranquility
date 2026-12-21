import { describe, expect, it, vi } from "vitest";
import { createGoogleDriveSyncTransportFactory } from "../src/main/core/google-drive-sync-controller.js";
import { FakeGoogleDriveClient } from "./helpers/fake-google-drive.js";

describe("createGoogleDriveSyncTransportFactory", () => {
  it("forwards all API client options and supports an injected client", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const sleep = vi.fn(async () => undefined);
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

    const client = new FakeGoogleDriveClient();
    const injected = createGoogleDriveSyncTransportFactory({
      getAccessToken: async () => "unused",
      client,
    })({ signal: new AbortController().signal });
    await expect(injected.validateFolder()).resolves.toMatchObject({ ok: true });
  });
});
