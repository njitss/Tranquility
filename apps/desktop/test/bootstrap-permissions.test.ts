import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type PermissionRequestHandler = (
  webContents: { getURL?: () => string } | null,
  permission: string,
  callback: (granted: boolean) => void,
  details?: { mediaTypes?: string[]; isMainFrame?: boolean; requestingUrl?: string },
) => void;

const electronMocks = vi.hoisted(() => {
  let permissionHandler: PermissionRequestHandler | null = null;
  const getMediaAccessStatus = vi.fn((_mediaType: string) => "not-determined");
  const askForMediaAccess = vi.fn(async (_mediaType: string) => true);
  const isTrustedAccessibilityClient = vi.fn((_prompt: boolean) => true);
  const setPermissionRequestHandler = vi.fn((handler: PermissionRequestHandler | null) => {
    permissionHandler = handler;
  });

  return {
    getMediaAccessStatus,
    askForMediaAccess,
    isTrustedAccessibilityClient,
    setPermissionRequestHandler,
    getPermissionHandler: () => permissionHandler,
    resetHandler: () => {
      permissionHandler = null;
    },
  };
});

vi.mock("electron", () => ({
  systemPreferences: {
    getMediaAccessStatus: electronMocks.getMediaAccessStatus,
    askForMediaAccess: electronMocks.askForMediaAccess,
    isTrustedAccessibilityClient: electronMocks.isTrustedAccessibilityClient,
  },
  session: {
    defaultSession: {
      setPermissionRequestHandler: electronMocks.setPermissionRequestHandler,
    },
  },
}));

import { createAdaptersForRuntime } from "../src/main/bootstrap.js";

describe("bootstrap macOS microphone permissions", () => {
  beforeEach(() => {
    electronMocks.getMediaAccessStatus.mockReset();
    electronMocks.getMediaAccessStatus.mockReturnValue("not-determined");
    electronMocks.askForMediaAccess.mockReset();
    electronMocks.askForMediaAccess.mockResolvedValue(true);
    electronMocks.isTrustedAccessibilityClient.mockReset();
    electronMocks.isTrustedAccessibilityClient.mockReturnValue(true);
    electronMocks.setPermissionRequestHandler.mockClear();
    electronMocks.resetHandler();
    Reflect.deleteProperty(process.env, "TRANQUILITY_E2E_HEADLESS");
    Reflect.deleteProperty(process.env, "TRANQUILITY_MIC_PERMISSION");
  });

  afterEach(() => {
    Reflect.deleteProperty(process.env, "TRANQUILITY_E2E_HEADLESS");
    Reflect.deleteProperty(process.env, "TRANQUILITY_MIC_PERMISSION");
  });

  it("wires real macOS systemPreferences and session.defaultSession.setPermissionRequestHandler in live darwin mode", async () => {
    const adapters = createAdaptersForRuntime(false, "darwin");

    expect(electronMocks.setPermissionRequestHandler).toHaveBeenCalledTimes(1);
    const handler = electronMocks.getPermissionHandler();
    expect(handler).toBeTypeOf("function");

    // Status mapping: not-determined -> prompt, granted -> granted, denied/restricted -> denied
    electronMocks.getMediaAccessStatus.mockReturnValueOnce("not-determined");
    await expect(adapters.permissions.checkPermissions()).resolves.toEqual({
      microphone: "prompt",
      accessibility: "granted",
    });

    electronMocks.getMediaAccessStatus.mockReturnValueOnce("restricted");
    electronMocks.isTrustedAccessibilityClient.mockReturnValueOnce(false);
    await expect(adapters.permissions.checkPermissions()).resolves.toEqual({
      microphone: "denied",
      accessibility: "prompt",
    });

    // requestMicrophonePermission calls askForMediaAccess only when not-determined
    electronMocks.getMediaAccessStatus.mockReturnValueOnce("not-determined");
    electronMocks.askForMediaAccess.mockResolvedValueOnce(true);
    await expect(adapters.permissions.requestMicrophonePermission()).resolves.toBe("granted");
    expect(electronMocks.askForMediaAccess).toHaveBeenCalledWith("microphone");

    electronMocks.askForMediaAccess.mockClear();
    electronMocks.getMediaAccessStatus.mockReturnValueOnce("denied");
    await expect(adapters.permissions.requestMicrophonePermission()).resolves.toBe("denied");
    expect(electronMocks.askForMediaAccess).not.toHaveBeenCalled();

    // Session permission handler: allows main-frame trusted file:// or dev-server audio media only
    electronMocks.getMediaAccessStatus.mockReturnValueOnce("not-determined");
    electronMocks.askForMediaAccess.mockResolvedValueOnce(true);
    const appWebContents = { getURL: () => "file:///app/index.html" };
    const audioResult = await new Promise<boolean>((resolve) => {
      handler?.(appWebContents, "media", resolve, {
        mediaTypes: ["audio"],
        isMainFrame: true,
      });
    });
    expect(audioResult).toBe(true);

    // Denies when OS user rejects askForMediaAccess
    electronMocks.getMediaAccessStatus.mockReturnValueOnce("not-determined");
    electronMocks.askForMediaAccess.mockResolvedValueOnce(false);
    const userDeniedResult = await new Promise<boolean>((resolve) => {
      handler?.(appWebContents, "media", resolve, {
        mediaTypes: ["audio"],
        isMainFrame: true,
      });
    });
    expect(userDeniedResult).toBe(false);

    // Rejects subframes (e.g. untrusted EPUB iframes), blob:, https:, mixed audio+video, and empty/missing mediaTypes
    for (const [wc, details] of [
      [appWebContents, { mediaTypes: ["audio"], isMainFrame: false }],
      [
        appWebContents,
        { mediaTypes: ["audio"], isMainFrame: true, requestingUrl: "blob:file:///1" },
      ],
      [
        appWebContents,
        { mediaTypes: ["audio"], isMainFrame: true, requestingUrl: "https://evil.example" },
      ],
      [appWebContents, { mediaTypes: ["audio", "video"], isMainFrame: true }],
      [appWebContents, { mediaTypes: [], isMainFrame: true }],
      [appWebContents, { isMainFrame: true }],
    ] as const) {
      const denied = await new Promise<boolean>((resolve) => {
        handler?.(wc, "media", resolve, details);
      });
      expect(denied).toBe(false);
    }

    const videoResult = await new Promise<boolean>((resolve) => {
      handler?.(appWebContents, "media", resolve, { mediaTypes: ["video"] });
    });
    expect(videoResult).toBe(false);

    const geoResult = await new Promise<boolean>((resolve) => {
      handler?.(appWebContents, "geolocation", resolve);
    });
    expect(geoResult).toBe(false);
  });

  it("retains deterministic mock overrides under mockMode or TRANQUILITY_E2E_HEADLESS without touching macOS prompts", async () => {
    process.env.TRANQUILITY_E2E_HEADLESS = "1";
    process.env.TRANQUILITY_MIC_PERMISSION = "denied";

    const adapters = createAdaptersForRuntime(false, "darwin");
    await expect(adapters.permissions.checkPermissions()).resolves.toEqual({
      microphone: "denied",
      accessibility: "granted",
    });
    await expect(adapters.permissions.requestMicrophonePermission()).resolves.toBe("denied");
    expect(electronMocks.getMediaAccessStatus).not.toHaveBeenCalled();
    expect(electronMocks.askForMediaAccess).not.toHaveBeenCalled();

    const handler = electronMocks.getPermissionHandler();
    const deniedMedia = await new Promise<boolean>((resolve) => {
      handler?.({}, "media", resolve, { mediaTypes: ["audio"] });
    });
    expect(deniedMedia).toBe(false);

    Reflect.deleteProperty(process.env, "TRANQUILITY_E2E_HEADLESS");
    Reflect.deleteProperty(process.env, "TRANQUILITY_MIC_PERMISSION");

    const mockAdapters = createAdaptersForRuntime(true, "darwin");
    await expect(mockAdapters.permissions.requestMicrophonePermission()).resolves.toBe("granted");
    expect(electronMocks.getMediaAccessStatus).not.toHaveBeenCalled();
  });
});
