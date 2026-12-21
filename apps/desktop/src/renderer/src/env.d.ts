/// <reference types="vite/client" />
import type { TranquilityBridge } from "@tranquility/shared";

declare module "unicode-emoji-json/data-by-emoji.json" {
  const emojiData: Record<
    string,
    {
      name: string;
      slug: string;
      group: string;
      emoji_version: string;
      unicode_version: string;
      skin_tone_support: boolean;
    }
  >;
  export default emojiData;
}

declare global {
  interface Window {
    tranquility: TranquilityBridge;
    webkitAudioContext?: typeof AudioContext;
  }
}
