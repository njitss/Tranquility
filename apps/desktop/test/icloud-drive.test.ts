import { describe, expect, it, vi } from "vitest";
import { ICLOUD_SETTINGS_URL, openICloudSettings } from "../src/main/core/icloud-drive.js";

describe("iCloud Drive main-process settings action", () => {
  it("opens the macOS iCloud System Settings pane with a constant URL", async () => {
    const openExternal = vi.fn(async (_url: string) => undefined);

    await openICloudSettings({ openExternal });

    expect(ICLOUD_SETTINGS_URL).toBe(
      "x-apple.systempreferences:com.apple.systempreferences.AppleIDSettings?iCloud",
    );
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith(ICLOUD_SETTINGS_URL);
  });

  it("swallows deep-link failures so the user can still open System Settings manually", async () => {
    const openExternal = vi.fn(async () => {
      throw new Error("deep link failed");
    });

    await expect(openICloudSettings({ openExternal })).resolves.toBeUndefined();
    expect(openExternal).toHaveBeenCalledWith(ICLOUD_SETTINGS_URL);
  });
});
