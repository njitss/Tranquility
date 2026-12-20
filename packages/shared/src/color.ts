export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

const STRICT_HEX_PATTERN = /^#[0-9a-f]{6}$/;
const ANY_CASE_HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;

export function isStrictHexColor(value: unknown): value is string {
  return typeof value === "string" && STRICT_HEX_PATTERN.test(value);
}

/**
 * Normalizes a 6-digit hex string to lowercase. Uppercase input is accepted for user input
 * normalization, while persisted theme values remain strictly lowercase.
 */
export function normalizeHexColor(value: string): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!ANY_CASE_HEX_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed.toLowerCase();
}

export function parseHexColor(value: string): RgbColor | null {
  if (typeof value !== "string" || !ANY_CASE_HEX_PATTERN.test(value)) {
    return null;
  }
  const red = Number.parseInt(value.slice(1, 3), 16);
  const green = Number.parseInt(value.slice(3, 5), 16);
  const blue = Number.parseInt(value.slice(5, 7), 16);
  return { r: red, g: green, b: blue };
}

export function formatHexColor({ r, g, b }: RgbColor): string {
  const clampChannel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(Number.isFinite(value) ? value : 0)));
  const toHex = (value: number) => clampChannel(value).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function assertAlpha(alpha: number): void {
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) {
    throw new RangeError("Alpha must be a finite number between 0 and 1.");
  }
}

/**
 * Composites a foreground color over an opaque background using the provided alpha.
 */
export function compositeHexColor(foreground: string, background: string, alpha: number): string {
  const fg = parseHexColor(foreground);
  const bg = parseHexColor(background);
  if (!fg || !bg) {
    throw new Error("compositeHexColor requires 6-digit hex colors.");
  }
  assertAlpha(alpha);
  return formatHexColor({
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
  });
}

export function withAlpha(color: string, alpha: number): string {
  const parsed = parseHexColor(color);
  if (!parsed) {
    throw new Error("withAlpha requires a 6-digit hex color.");
  }
  assertAlpha(alpha);
  const normalizedAlpha = Number(alpha.toFixed(3));
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${normalizedAlpha})`;
}

export function relativeLuminance(color: string): number {
  const parsed = parseHexColor(color);
  if (!parsed) {
    throw new Error("relativeLuminance requires a 6-digit hex color.");
  }
  const linearize = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(parsed.r) + 0.7152 * linearize(parsed.g) + 0.0722 * linearize(parsed.b);
}

export function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(foreground);
  const backgroundLuminance = relativeLuminance(background);
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickContrastingTextColor(background: string): "#000000" | "#ffffff" {
  const blackContrast = contrastRatio("#000000", background);
  const whiteContrast = contrastRatio("#ffffff", background);
  return whiteContrast > blackContrast ? "#ffffff" : "#000000";
}
