import type { Book } from "@tranquility/shared";
import { useState } from "react";
import { HomeHeader } from "./HomeHeader.js";
import { InkConstellationField } from "./InkConstellationField.js";
import { SpaceNavPills } from "./SpaceNavPills.js";
import { HomeHero, type HomeHeroId } from "./heroes/HomeHero.js";

export interface HomeViewProps {
  continueBook: Book | null;
  onOpenLibrary: () => void;
  onOpenVoiceDesign: () => void;
  onOpenBook: (bookId: string) => void;
}

/**
 * Default Home screen mirroring the Tranquility V20 centerpiece: a fixed 4:3 hero frame above the
 * serif title, subtitle, and pill entries, with hover/focus previewing the last selected artwork
 * until Home remounts, and the ink constellation field filling the lower 475px behind the layout.
 */
export function HomeView({
  continueBook,
  onOpenLibrary,
  onOpenVoiceDesign,
  onOpenBook,
}: HomeViewProps) {
  const [activeHero, setActiveHero] = useState<HomeHeroId>("hankies");

  return (
    <section
      aria-labelledby="home-title"
      className="relative flex min-h-full flex-col justify-between overflow-hidden px-gutter-xl py-gutter-lg"
    >
      <InkConstellationField />

      <div aria-hidden="true" className="relative z-10" />

      <div className="relative z-10 mx-auto flex w-full max-w-(--tq-layout-home-center-max-width) flex-col items-center gap-gutter-lg py-gutter-sm">
        <div className="flex w-full flex-col items-center gap-gutter-md">
          <div className="flex aspect-[4/3] w-full max-w-(--tq-layout-home-hero-max-width) items-center justify-center">
            <HomeHero hero={activeHero} />
          </div>
          <HomeHeader />
        </div>

        <SpaceNavPills
          continueBook={continueBook}
          onOpenLibrary={onOpenLibrary}
          onOpenVoiceDesign={onOpenVoiceDesign}
          onOpenBook={onOpenBook}
          onPreviewHero={setActiveHero}
        />
      </div>

      <footer aria-hidden="true" className="relative z-10 h-4 w-full" />
    </section>
  );
}
