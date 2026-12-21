import { join } from "node:path";

export interface BrandAssetPathOptions {
  isPackaged: boolean;
  resourcesPath: string;
  appRootDir: string;
}

export function resolveAppIconPath(options: BrandAssetPathOptions): string {
  return options.isPackaged
    ? join(options.resourcesPath, "icon.png")
    : join(options.appRootDir, "resources/icon.png");
}

export function resolveTrayAssetDir(options: BrandAssetPathOptions): string {
  return options.isPackaged
    ? join(options.resourcesPath, "tray")
    : join(options.appRootDir, "resources/tray");
}
