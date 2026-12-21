import { join } from "node:path";
import { nativeImage } from "electron";

export type TrayTemplateIconName =
  | "play"
  | "pause"
  | "pilcrowLeft"
  | "pilcrowRight"
  | "sentencePrevious"
  | "sentenceNext"
  | "stop";

export interface TrayIconFactory {
  createAppIcon(): Electron.NativeImage;
  createTemplateIcon(name: TrayTemplateIconName): Electron.NativeImage;
}

function loadTemplateIcon(assetDir: string, fileName: string): Electron.NativeImage {
  const image = nativeImage.createFromPath(join(assetDir, fileName));
  image.setTemplateImage(true);
  return image;
}

/**
 * Loads bundled macOS template PNGs (16x16 and 32x32 @2x) through nativeImage so
 * tests can mock Electron's image APIs and verify template marking.
 */
export function createTrayIconFactory(
  assetDir: string,
  platform: NodeJS.Platform = process.platform,
): TrayIconFactory {
  return {
    createAppIcon: () =>
      platform === "darwin"
        ? loadTemplateIcon(assetDir, "appTemplate.png")
        : nativeImage.createFromPath(join(assetDir, "appTile.png")),
    createTemplateIcon: (name) => loadTemplateIcon(assetDir, `${name}Template.png`),
  };
}
