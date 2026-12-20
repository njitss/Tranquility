export interface ActiveVoiceTake {
  source: "cloned" | "designed";
  wavBytes: Uint8Array;
  durationSec: number;
  description?: string;
  refText?: string;
  language: string;
  originLabel: string;
}
