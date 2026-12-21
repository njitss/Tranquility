/// <reference types="vite/client" />
import type { TranquilityBridge } from "@tranquility/shared";

declare global {
  interface Window {
    tranquility: TranquilityBridge;
    webkitAudioContext?: typeof AudioContext;
  }
}
