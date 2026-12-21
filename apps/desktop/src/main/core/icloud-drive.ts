export const ICLOUD_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.systempreferences.AppleIDSettings?iCloud";

export interface ICloudSettingsExternalPort {
  openExternal(url: string): Promise<void> | void;
}

export async function openICloudSettings(shell: ICloudSettingsExternalPort): Promise<void> {
  try {
    await shell.openExternal(ICLOUD_SETTINGS_URL);
  } catch {
    // Ignore deep-link failures; the user can still open System Settings manually.
  }
}
