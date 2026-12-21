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
 * Default Home screen: layered wireframe cloth hero, editorial title, space navigation pills,
 * and an interactive ink constellation field filling the lower section.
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
      className="relative flex min-h-full flex-col overflow-hidden bg-background"
    >
      <div className="relative z-10 flex flex-col items-center px-gutter-lg pt-(--tq-layout-home-top-padding) pb-(--tq-layout-home-pills-bottom-gap) text-center">
        <div className="h-(--tq-layout-home-hero-height) w-(--tq-layout-home-hero-width) max-w-full">
          <ClothWireframeHero />
        </div>
        <div className="mt-(--tq-layout-home-hero-header-gap)">
          <HomeHeader />
        </div>
        <div className="mt-(--tq-layout-home-pills-gap)">
          <SpaceNavPills
            continueBook={continueBook}
            onOpenLibrary={onOpenLibrary}
            onOpenVoiceDesign={onOpenVoiceDesign}
            onOpenBook={onOpenBook}
          />
        </div>
      </div>

      <div className="relative z-0 min-h-(--tq-layout-home-ink-min-height) w-full flex-1">
        <div className="absolute inset-0">
          <InkConstellationField />
        </div>
      </div>
    </section>
  );
}
