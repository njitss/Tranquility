import { Button, Icon, Plus, cn } from "@tranquility/design-system";
import type { RefObject } from "react";

export interface ThemeLibraryPickerProps<Theme extends { id: string; name: string }> {
  dataTestId: string;
  ariaLabel: string;
  emptyCopy: string;
  newThemeButtonTitle: string;
  themes: readonly Theme[];
  isPressed: (theme: Theme) => boolean;
  colorFor: (theme: Theme) => string;
  onSelect: (theme: Theme) => void;
  newThemeButtonRef: RefObject<HTMLButtonElement>;
  onNewTheme: () => void;
}

export function ThemeLibraryPicker<Theme extends { id: string; name: string }>({
  dataTestId,
  ariaLabel,
  emptyCopy,
  newThemeButtonTitle,
  themes,
  isPressed,
  colorFor,
  onSelect,
  newThemeButtonRef,
  onNewTheme,
}: ThemeLibraryPickerProps<Theme>) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <fieldset
        data-testid={dataTestId}
        aria-label={ariaLabel}
        className="border-0 p-0 m-0 min-w-0 flex flex-wrap items-center gap-1.5"
      >
        {themes.length === 0 ? (
          <span className="font-ui text-label-md text-on-surface-variant">{emptyCopy}</span>
        ) : (
          themes.map((theme) => {
            const pressed = isPressed(theme);
            return (
              <Button
                size="unstyled"
                variant="utility"
                key={theme.id}
                type="button"
                aria-pressed={pressed}
                onClick={() => onSelect(theme)}
                className={cn(
                  "px-2.5 py-1 rounded-full border font-label text-label-md font-medium flex items-center gap-1.5 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  pressed
                    ? "border-primary bg-primary/10 text-on-surface"
                    : "border-outline-variant/70 bg-surface-container-low text-on-surface-variant hover:text-on-surface",
                )}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full border border-outline-variant/80 shrink-0"
                  style={{ backgroundColor: colorFor(theme) }}
                  aria-hidden="true"
                />
                <span>{theme.name}</span>
              </Button>
            );
          })
        )}
      </fieldset>
      <Button
        size="unstyled"
        variant="utility"
        ref={newThemeButtonRef}
        type="button"
        onClick={onNewTheme}
        title={newThemeButtonTitle}
        className="inline-flex items-center gap-1 rounded-full border-0 bg-transparent px-2.5 py-1 font-label text-label-md font-medium text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <Icon icon={Plus} size="xs" />
        <span>New Theme</span>
      </Button>
    </div>
  );
}
