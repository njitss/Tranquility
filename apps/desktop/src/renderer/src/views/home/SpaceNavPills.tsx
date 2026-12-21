import { Button } from "@tranquility/design-system";
import type { Book } from "@tranquility/shared";
import { ContinueReadingHoverCard } from "./ContinueReadingHoverCard.js";

export interface SpaceNavPillsProps {
  continueBook: Book | null;
  onOpenLibrary: () => void;
  onOpenVoiceDesign: () => void;
  onOpenBook: (bookId: string) => void;
}

/**
 * Three pill entries into the app's spaces. The Library entry owns the Continue Reading hover card
 * so pointer and keyboard focus reveal it directly beneath the pill.
 */
export function SpaceNavPills({
  continueBook,
  onOpenLibrary,
  onOpenVoiceDesign,
  onOpenBook,
}: SpaceNavPillsProps) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
      <div
        data-testid="home-library-pill-group"
        className="group relative inline-flex justify-center"
      >
        <Button variant="primary" size="lg" onClick={onOpenLibrary}>
          Library
        </Button>
        {continueBook ? (
          <div
            data-testid="home-continue-reading-popover"
            className="pointer-events-none invisible absolute top-full left-1/2 z-30 w-(--tq-layout-home-hover-card-width) -translate-x-1/2 -translate-y-2 pt-gutter-sm opacity-0 transition-[opacity,transform,visibility] duration-surface-enter ease-surface-enter group-hover:visible group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:visible group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100"
          >
            <ContinueReadingHoverCard book={continueBook} onResume={onOpenBook} />
          </div>
        ) : null}
      </div>

      <Button variant="secondary" size="lg" onClick={onOpenVoiceDesign}>
        Voice Design
      </Button>
      <Button variant="secondary" size="lg" disabled aria-disabled="true" title="Coming soon">
        Placeholder
      </Button>
    </div>
  );
}
