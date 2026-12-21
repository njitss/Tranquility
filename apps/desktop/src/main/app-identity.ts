import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";

export const APP_NAME = "Tranquility";
export const LEGACY_DEV_USER_DATA_DIR_NAME = "@tranquility/desktop";

export type LegacyUserDataMigrationResult =
  | "migrated"
  | "skipped-packaged"
  | "skipped-override"
  | "skipped-missing-legacy"
  | "skipped-existing-target"
  | "failed";

export interface LegacyUserDataMigrationOptions {
  isPackaged: boolean;
  env: { TRANQUILITY_USER_DATA_DIR?: string };
  appDataDir: string;
  exists?: (path: string) => boolean;
  rename?: (oldPath: string, newPath: string) => void;
  logError?: (message: string) => void;
}

export interface AppIdentityTarget {
  setName(name: string): void;
}

export function applyAppIdentity(
  appLike: AppIdentityTarget,
  processLike: Pick<NodeJS.Process, "title"> = process,
): void {
  appLike.setName(APP_NAME);
  processLike.title = APP_NAME;
}

export interface RuntimeAppIdentityTarget<Image> {
  dock?: { setIcon(icon: Image): void };
  getVersion(): string;
  setAboutPanelOptions(options: { applicationName: string; applicationVersion: string }): void;
}

export interface RuntimeAppIdentityOptions<Image> {
  platform: NodeJS.Platform;
  app: RuntimeAppIdentityTarget<Image>;
  iconPath: string;
  loadImage: (path: string) => Image;
}

export function applyRuntimeAppIdentity<Image>({
  platform,
  app,
  iconPath,
  loadImage,
}: RuntimeAppIdentityOptions<Image>): void {
  if (platform === "darwin" && app.dock) {
    app.dock.setIcon(loadImage(iconPath));
  }
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion(),
  });
}

export function migrateLegacyDevUserData(
  options: LegacyUserDataMigrationOptions,
): LegacyUserDataMigrationResult {
  if (options.isPackaged) {
    return "skipped-packaged";
  }
  if (options.env.TRANQUILITY_USER_DATA_DIR) {
    return "skipped-override";
  }

  const targetDir = join(options.appDataDir, APP_NAME);
  const legacyDir = join(options.appDataDir, LEGACY_DEV_USER_DATA_DIR_NAME);
  const exists = options.exists ?? existsSync;
  const rename = options.rename ?? renameSync;

  if (!exists(legacyDir)) {
    return "skipped-missing-legacy";
  }
  if (exists(targetDir)) {
    return "skipped-existing-target";
  }

  try {
    rename(legacyDir, targetDir);
    return "migrated";
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const logError =
      options.logError ?? ((message: string) => process.stderr.write(`${message}\n`));
    logError(
      `${APP_NAME}: could not migrate legacy dev userData from ${legacyDir} to ${targetDir}: ${detail}`,
    );
    return "failed";
  }
}
