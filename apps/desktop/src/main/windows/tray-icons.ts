import { join } from "node:path";
import { nativeImage } from "electron";

// shortcut: hardcoded 16x16 bitmap placeholder, replace with app asset bundle before release
function createProgrammaticTrayIcon(): Electron.NativeImage {
  const size = 16;
  const raw = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - 7.5;
      const dy = y - 7.5;
      if (Math.sqrt(dx * dx + dy * dy) <= 6.2) {
        const px = (y * size + x) * 4;
        // BGRA byte order for nativeImage.createFromBitmap
        raw[px] = 248;
        raw[px + 1] = 189;
        raw[px + 2] = 56;
        raw[px + 3] = 255;
      }
    }
  }

  return nativeImage.createFromBitmap(raw, { width: size, height: size });
}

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

/**
 * Loads bundled macOS template PNGs (16x16 and 32x32 @2x) through nativeImage so
 * tests can mock Electron's image APIs and verify template marking.
 */
export function createTrayIconFactory(assetDir: string): TrayIconFactory {
  return {
    createAppIcon: () => createProgrammaticTrayIcon(),
    createTemplateIcon: (name) => {
      const image = nativeImage.createFromPath(join(assetDir, `${name}Template.png`));
      image.setTemplateImage(true);
      return image;
    },
  };
}
