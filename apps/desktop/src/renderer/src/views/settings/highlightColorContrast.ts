import { evaluateHighlightPaletteContrast } from "@tranquility/shared";

export function getLowContrastWarningLines(color: string): string[] {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
    return [];
  }
  return evaluateHighlightPaletteContrast(color).failingSurfaces.map((surface) => {
    const ratio = surface.textPasses ? surface.tintContrastRatio : surface.textContrastRatio;
    return `Low contrast on ${surface.label} (${ratio.toFixed(1)}:1). Warnings don’t block changes.`;
  });
}
