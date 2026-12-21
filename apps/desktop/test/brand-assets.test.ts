import { describe, expect, it } from "vitest";
import { resolveAppIconPath, resolveTrayAssetDir } from "../src/main/brand-assets.js";

describe("brand asset paths", () => {
  it("resolves the app icon and tray directory for dev and packaged layouts", () => {
    const packaged = {
      isPackaged: true,
      resourcesPath: "/Applications/Tranquility.app/Contents/Resources",
      appRootDir: "/repo/apps/desktop",
    };
    const dev = {
      isPackaged: false,
      resourcesPath: "/unused",
      appRootDir: "/repo/apps/desktop",
    };

    expect(resolveAppIconPath(packaged)).toBe(
      "/Applications/Tranquility.app/Contents/Resources/icon.png",
    );
    expect(resolveAppIconPath(dev)).toBe("/repo/apps/desktop/resources/icon.png");
    expect(resolveTrayAssetDir(packaged)).toBe(
      "/Applications/Tranquility.app/Contents/Resources/tray",
    );
    expect(resolveTrayAssetDir(dev)).toBe("/repo/apps/desktop/resources/tray");
  });
});
