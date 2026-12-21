import {
  AudioLines,
  Button,
  Icon,
  Library,
  Sparkles,
  Tooltip,
  cn,
} from "@tranquility/design-system";
import type { Book } from "@tranquility/shared";
import { ContinueReadingHoverCard } from "./ContinueReadingHoverCard.js";
import type { HomeHeroId } from "./heroes/HomeHero.js";

const SPACE_PILL_CLASS =
  "inline-flex items-center gap-2 rounded-full border border-outline-variant px-5 py-2.5 font-label text-label-lg text-on-surface";
const INTERACTIVE_SPACE_PILL_CLASS = cn(
  SPACE_PILL_CLASS,
  "bg-surface-container-low transition-colors duration-state-change ease-state-change hover:border-primary hover:bg-surface-container",
);

export interface SpaceNavPillsProps {
  continueBook: Book | null;
  onOpenLibrary: () => void;
  onOpenVoiceDesign: () => void;
  onOpenBook: (bookId: string) => void;
  onPreviewHero: (hero: HomeHeroId) => void;
}

/**
 * Three pill entries into the app's spaces. Hovering or focusing a pill previews its Home hero;
 * the Library entry also owns the Continue Reading hover card.
 */
export function SpaceNavPills({
  continueBook,
  onOpenLibrary,
  onOpenVoiceDesign,
  onOpenBook,
  onPreviewHero,
}: SpaceNavPillsProps) {
  return (
    <nav
      aria-label="Main screens"
      className="flex flex-wrap items-center justify-center gap-gutter-sm"
    >
      <div
        data-testid="home-library-pill-group"
        className="group/library relative inline-flex flex-col items-center"
        onMouseEnter={() => onPreviewHero("hankies")}
        onFocus={() => onPreviewHero("hankies")}
      >
        <Button
          variant="secondary"
          size="unstyled"
          onClick={onOpenLibrary}
          className={INTERACTIVE_SPACE_PILL_CLASS}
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
        onMouseEnter={() => onPreviewHero("voice-design")}
        onFocus={() => onPreviewHero("voice-design")}
        className={INTERACTIVE_SPACE_PILL_CLASS}
      >
        <Icon icon={AudioLines} size="md" className="text-primary" />
        <span>Voice Design</span>
      </Button>

      <Tooltip content="Coming soon">
        <Button
          variant="secondary"
          size="unstyled"
          aria-disabled="true"
          onMouseEnter={() => onPreviewHero("aurelius-ai")}
          onFocus={() => onPreviewHero("aurelius-ai")}
          className={cn(
            SPACE_PILL_CLASS,
            "cursor-not-allowed bg-surface-container-low opacity-55 hover:bg-surface-container-low active:scale-100",
          )}
        >
          <Icon icon={Sparkles} size="md" className="text-primary" />
          <span>Aurelius AI</span>
        </Button>
      </Tooltip>
    </nav>
  );
}
