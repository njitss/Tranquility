import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { tokens } from "../generated/tokens.js";

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: Object.keys(tokens.typography),
      font: ["display", "headline", "body", "title", "ui", "label", "mono", "dyslexic"],
      spacing: Object.keys(tokens.spacing),
      radius: Object.keys(tokens.radii),
      shadow: ["ambient", "glass", "card", "control"],
      ease: Object.keys(tokens.motion),
    },
    classGroups: {
      duration: [{ duration: Object.keys(tokens.motion) }],
    },
  },
});

/**
 * Merge conditional class names cleanly while preserving Tranquility's custom theme tokens.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
