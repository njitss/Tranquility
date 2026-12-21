import { AudioLines, Button, CirclePlus, Icon, Library } from "@tranquility/design-system";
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
    <nav
      aria-label="Main screens"
      className="flex flex-wrap items-center justify-center gap-gutter-sm"
    >
      <div
        data-testid="home-library-pill-group"
        className="group/library relative inline-flex flex-col items-center"
      >
        <Button
          variant="secondary"
          size="unstyled"
          onClick={onOpenLibrary}
          className="inline-flex items-center gap-2 rounded-full border border-outline-variant bg-surface-container-low px-5 py-2.5 font-label text-label-lg text-on-surface transition-colors duration-state-change ease-state-change hover:border-primary hover:bg-surface-container"
        >
          <Icon icon={Library} size="md" className="text-primary" />
          <span>Library</span>
        </Button>
        {continueBook ? (
          <div
            data-testid="home-continue-reading-popover"
            className="pointer-events-none absolute top-full left-1/2 z-30 w-(--tq-layout-home-hover-card-width) -translate-x-1/2 translate-y-1 pt-2.5 opacity-0 transition-[opacity,transform] duration-state-change ease-state-change group-hover/library:pointer-events-auto group-hover/library:translate-y-0 group-hover/library:opacity-100 group-focus-within/library:pointer-events-auto group-focus-within/library:translate-y-0 group-focus-within/library:opacity-100"
          >
            <ContinueReadingHoverCard book={continueBook} onResume={onOpenBook} />
          </div>
        ) : null}
      </div>

      <Button
        variant="secondary"
        size="unstyled"
        onClick={onOpenVoiceDesign}
        className="inline-flex items-center gap-2 rounded-full border border-outline-variant bg-surface-container-low px-5 py-2.5 font-label text-label-lg text-on-surface transition-colors duration-state-change ease-state-change hover:border-primary hover:bg-surface-container"
      >
        <Icon icon={AudioLines} size="md" className="text-primary" />
        <span>Voice Design</span>
      </Button>

      <Button
        variant="utility"
        size="unstyled"
        disabled
        aria-disabled="true"
        aria-describedby="home-placeholder-hint"
        className="inline-flex items-center gap-2 rounded-full border border-dashed border-outline-variant bg-surface-container-low/50 px-5 py-2.5 font-label text-label-lg text-on-surface-variant opacity-70 disabled:pointer-events-none disabled:opacity-70"
      >
        <Icon icon={CirclePlus} size="md" />
        <span>Placeholder</span>
      </Button>
      <span id="home-placeholder-hint" className="sr-only">
        Coming soon
      </span>
    </nav>
  );
}
