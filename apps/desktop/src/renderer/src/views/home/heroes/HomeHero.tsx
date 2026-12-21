import { cn } from "@tranquility/design-system";
import { ClothWireframeHero } from "../ClothWireframeHero.js";
import { AureliusHero } from "./AureliusHero.js";
import { VoiceWaveHero } from "./VoiceWaveHero.js";

export type HomeHeroId = "hankies" | "voice-design" | "aurelius-ai";

export interface HomeHeroProps {
  hero: HomeHeroId;
}

const HERO_LAYER_CLASS = [
  "absolute inset-0 flex items-center justify-center",
  "transition-opacity duration-surface-enter ease-surface-enter",
  "motion-reduce:transition-none",
].join(" ");

/**
 * Owns which Home hero artwork is visible and its opacity crossfade. Every artwork keeps its
 * animation lifecycle inside its own component and pauses whenever it is not the active hero.
 */
export function HomeHero({ hero }: HomeHeroProps) {
  return (
    <div
      data-testid="home-hero"
      data-active-hero={hero}
      className="relative flex h-full w-full items-center justify-center"
    >
      <div
        data-testid="home-hero-hankies"
        aria-hidden={hero !== "hankies"}
        className={cn(
          HERO_LAYER_CLASS,
          hero === "hankies" ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <ClothWireframeHero active={hero === "hankies"} />
      </div>
      <div
        data-testid="home-hero-voice-design"
        aria-hidden={hero !== "voice-design"}
        className={cn(
          HERO_LAYER_CLASS,
          hero === "voice-design" ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <VoiceWaveHero active={hero === "voice-design"} />
      </div>
      <div
        data-testid="home-hero-aurelius"
        aria-hidden={hero !== "aurelius-ai"}
        className={cn(
          HERO_LAYER_CLASS,
          hero === "aurelius-ai" ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <AureliusHero active={hero === "aurelius-ai"} />
      </div>
    </div>
  );
}
