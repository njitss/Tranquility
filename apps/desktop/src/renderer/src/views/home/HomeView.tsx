import type { Book } from "@tranquility/shared";
import { ClothWireframeHero } from "./ClothWireframeHero.js";
import { HomeHeader } from "./HomeHeader.js";
import { InkConstellationField } from "./InkConstellationField.js";
import { SpaceNavPills } from "./SpaceNavPills.js";

export interface HomeViewProps {
  continueBook: Book | null;
  onOpenLibrary: () => void;
  onOpenVoiceDesign: () => void;
  onOpenBook: (bookId: string) => void;
}

/**
 * Default Home screen mirroring the Tranquility V13 centerpiece: a large 4:3 layered cloth hero
 * vertically centered above the serif title, subtitle, and glass pill entries, with the ink
 * constellation field filling the lower 475px behind the composition.
 */
export function HomeView({
  continueBook,
  onOpenLibrary,
  onOpenVoiceDesign,
  onOpenBook,
}: HomeViewProps) {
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
            <ClothWireframeHero />
          </div>
          <HomeHeader />
        </div>

        <SpaceNavPills
          continueBook={continueBook}
          onOpenLibrary={onOpenLibrary}
          onOpenVoiceDesign={onOpenVoiceDesign}
          onOpenBook={onOpenBook}
        />
      </div>

      <footer aria-hidden="true" className="relative z-10 h-4 w-full" />
    </section>
  );
}
