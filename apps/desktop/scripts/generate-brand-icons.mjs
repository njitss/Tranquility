#!/usr/bin/env node
/**
 * Regenerates the placeholder Tranquility brand icon assets from
 * `build/brand/tranquility-mark.svg`.
 *
 * Requires macOS standard tools (`sips` and `iconutil`). Generated files are
 * committed so normal builds need no extra icon-generation tooling.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(scriptDir, "..");
const masterPath = join(desktopDir, "build/brand/tranquility-mark.svg");
const masterSvg = readFileSync(masterPath, "utf-8");
const markBody = masterSvg
  .replace(/^[\s\S]*?<svg[^>]*>/u, "")
  .replace(/<\/svg>\s*$/u, "")
  .trim();

const INK = "#17181B";
const TILE = "#F6F4EE";
const LINUX_ICON_SIZES = [16, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const APP_ICON_TILE = { x: 9.8, y: 9.8, width: 80.4, height: 80.4, rx: 18.1, markScale: 0.58 };
const TRAY_TILE = { x: 0, y: 0, width: 100, height: 100, rx: 22, markScale: 0.72 };

function wrapSvg(size, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">${body}</svg>`;
}

function templateSvg(size) {
  return wrapSvg(size, markBody.replaceAll("currentColor", "#000000"));
}

function tileSvg(size, tile) {
  const mark = markBody.replaceAll("currentColor", INK);
  return wrapSvg(
    size,
    `<rect x="${tile.x}" y="${tile.y}" width="${tile.width}" height="${tile.height}" rx="${tile.rx}" fill="${TILE}"/><g transform="translate(50 50) scale(${tile.markScale}) translate(-50 -50)">${mark}</g>`,
  );
}

function appIconSvg(size) {
  return tileSvg(size, APP_ICON_TILE);
}

function trayTileSvg(size) {
  return tileSvg(size, TRAY_TILE);
}

const tempDir = mkdtempSync(join(tmpdir(), "tranquility-brand-icons-"));

function renderPng(name, svg, outputPath) {
  const svgPath = join(tempDir, `${name}.svg`);
  writeFileSync(svgPath, svg, "utf-8");
  mkdirSync(dirname(outputPath), { recursive: true });
  execFileSync("sips", ["-s", "format", "png", svgPath, "--out", outputPath], {
    stdio: "ignore",
  });
}

function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    const dimension = size === 256 ? 0 : size;
    entry.writeUInt8(dimension, 0);
    entry.writeUInt8(dimension, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

try {
  for (const size of LINUX_ICON_SIZES) {
    renderPng(
      `icon-${size}`,
      appIconSvg(size),
      join(desktopDir, `build/icons/${size}x${size}.png`),
    );
  }
  renderPng("app-icon-1024", appIconSvg(1024), join(desktopDir, "resources/icon.png"));

  const iconsetDir = join(tempDir, "icon.iconset");
  mkdirSync(iconsetDir, { recursive: true });
  const iconsetEntries = [
    ["icon_16x16.png", 16],
    ["icon_16x16@2x.png", 32],
    ["icon_32x32.png", 32],
    ["icon_32x32@2x.png", 64],
    ["icon_128x128.png", 128],
    ["icon_128x128@2x.png", 256],
    ["icon_256x256.png", 256],
    ["icon_256x256@2x.png", 512],
    ["icon_512x512.png", 512],
    ["icon_512x512@2x.png", 1024],
  ];
  for (const [fileName, size] of iconsetEntries) {
    renderPng(`icns-${size}`, appIconSvg(size), join(iconsetDir, fileName));
  }
  execFileSync("iconutil", ["-c", "icns", iconsetDir, "-o", join(desktopDir, "build/icon.icns")], {
    stdio: "ignore",
  });

  const icoImages = ICO_SIZES.map((size) => {
    const filePath = join(tempDir, `ico-${size}.png`);
    renderPng(`ico-${size}`, appIconSvg(size), filePath);
    return { size, data: readFileSync(filePath) };
  });
  writeFileSync(join(desktopDir, "build/icon.ico"), buildIco(icoImages));

  const trayDir = join(desktopDir, "resources/tray");
  renderPng("appTemplate-16", templateSvg(16), join(trayDir, "appTemplate.png"));
  renderPng("appTemplate-32", templateSvg(32), join(trayDir, "appTemplate@2x.png"));
  renderPng("appTile-16", trayTileSvg(16), join(trayDir, "appTile.png"));
  renderPng("appTile-32", trayTileSvg(32), join(trayDir, "appTile@2x.png"));
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

console.log("Generated Tranquility app and tray icon assets.");
