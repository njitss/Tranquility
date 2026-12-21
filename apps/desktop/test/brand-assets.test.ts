import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { resolveAppIconPath, resolveTrayAssetDir } from "../src/main/brand-assets.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function decodeRgbaPng(filePath: string): {
  width: number;
  height: number;
  pixelAlpha(x: number, y: number): number;
} {
  const file = readFileSync(filePath);
  let offset = 8;
  let width = 0;
  let height = 0;
  const imageData: Buffer[] = [];
  while (offset < file.length) {
    const length = file.readUInt32BE(offset);
    const type = file.toString("ascii", offset + 4, offset + 8);
    const data = file.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      expect(data[8]).toBe(8);
      expect(data[9]).toBe(6);
      expect(data[12]).toBe(0);
    } else if (type === "IDAT") {
      imageData.push(data);
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(imageData));
  const stride = width * 4;
  const pixels = Buffer.alloc(stride * height);
  let previousRow = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const filtered = raw.subarray(rowStart + 1, rowStart + 1 + stride);
    const row = Buffer.alloc(stride);
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 4 ? row[x - 4] : 0;
      const up = previousRow[x];
      const upLeft = x >= 4 ? previousRow[x - 4] : 0;
      let value = filtered[x] ?? 0;
      if (filter === 1) value = (value + left) & 255;
      else if (filter === 2) value = (value + up) & 255;
      else if (filter === 3) value = (value + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const leftDistance = Math.abs(estimate - left);
        const upDistance = Math.abs(estimate - up);
        const upLeftDistance = Math.abs(estimate - upLeft);
        const predictor =
          leftDistance <= upDistance && leftDistance <= upLeftDistance
            ? left
            : upDistance <= upLeftDistance
              ? up
              : upLeft;
        value = (value + predictor) & 255;
      } else if (filter !== 0) {
        throw new Error(`Unsupported PNG filter: ${String(filter)}`);
      }
      row[x] = value;
    }
    row.copy(pixels, y * stride);
    previousRow = row;
  }
  return {
    width,
    height,
    pixelAlpha: (x, y) => pixels[(y * width + x) * 4 + 3] ?? 0,
  };
}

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

describe("brand icon assets", () => {
  it("keeps transparent macOS Dock padding around the committed app icon tile", () => {
    for (const relativePath of ["../resources/icon.png", "../build/icons/512x512.png"]) {
      const image = decodeRgbaPng(join(__dirname, relativePath));
      expect(image.width).toBe(image.height);
      let minX = image.width;
      let minY = image.height;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
          if (image.pixelAlpha(x, y) > 0) {
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x);
            maxY = Math.max(maxY, y);
          }
        }
      }
      expect(minX).toBeGreaterThanOrEqual(Math.round(image.width * 0.08));
      expect(maxX).toBeLessThanOrEqual(Math.round(image.width * 0.92));
      expect(minY).toBeGreaterThanOrEqual(Math.round(image.height * 0.08));
      expect(maxY).toBeLessThanOrEqual(Math.round(image.height * 0.92));
      expect(maxX - minX + 1).toBeGreaterThanOrEqual(Math.round(image.width * 0.75));
      expect(maxY - minY + 1).toBeGreaterThanOrEqual(Math.round(image.height * 0.75));
      expect(image.pixelAlpha(0, 0)).toBe(0);
    }
  });
});
