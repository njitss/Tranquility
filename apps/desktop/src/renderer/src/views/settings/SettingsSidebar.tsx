import { Button, Icon, Input, type LucideIcon, Search, Text, cn } from "@tranquility/design-system";
import type { SettingsSection } from "@tranquility/shared";
import type { RefObject } from "react";

export interface SettingsShellNavSection {
  section: SettingsSection;
  label: string;
  icon: LucideIcon;
}

export interface SettingsSidebarProps {
  titleId: string;
  sections: readonly SettingsShellNavSection[];
  activeSection: SettingsSection;
  onSelectSection: (section: SettingsSection) => void;
  searchQuery: string;
  searchFocused: boolean;
  searchInputRef: RefObject<HTMLInputElement>;
  onSearchChange: (query: string) => void;
  onSearchFocusChange: (focused: boolean) => void;
  registerNavButton: (section: SettingsSection, node: HTMLButtonElement | null) => void;
}

export function SettingsSidebar({
  titleId,
  sections,
  activeSection,
  onSelectSection,
  searchQuery,
  searchFocused,
  searchInputRef,
  onSearchChange,
  onSearchFocusChange,
  registerNavButton,
}: SettingsSidebarProps) {
  return (
    <aside className="flex w-full shrink-0 flex-col gap-gutter-sm border-b border-outline-variant bg-surface-container-low/60 p-gutter-md sm:w-56 sm:border-b-0 sm:border-r">
      <Text as="h2" id={titleId} variant="headline-md" className="px-0.5">
        Settings
      </Text>
      <div className="relative">
        <Icon
          icon={Search}
          size="xs"
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
        />
        <Input
          ref={searchInputRef}
          aria-label="Search settings"
          aria-keyshortcuts="/"
          placeholder="Search settings"
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          onFocus={() => onSearchFocusChange(true)}
          onBlur={() => onSearchFocusChange(false)}
          className="w-full py-1.5 pl-8 pr-8"
        />
        {!searchFocused && searchQuery.length === 0 ? (
          <span
            data-testid="settings-search-keycap"
            aria-hidden="true"
            className="pointer-events-none absolute right-1.5 top-1/2 inline-flex h-5 min-w-5 -translate-y-1/2 select-none items-center justify-center rounded-sm border border-outline-variant bg-surface-container px-1 font-mono text-mono-sm leading-none text-on-surface-variant"
          >
            /
          </span>
        ) : null}
      </div>
      <nav aria-label="Settings sections" className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
        {sections.map((entry) => {
          const active = entry.section === activeSection;
          const NavIcon = entry.icon;
          return (
            <Button
              size="unstyled"
              variant="utility"
              key={entry.section}
              id={`settings-nav-${entry.section}`}
              ref={(node) => {
                registerNavButton(entry.section, node);
              }}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => onSelectSection(entry.section)}
              className={cn(
                "flex w-full cursor-pointer items-center justify-start gap-2 rounded-default px-2.5 py-2 text-left font-label text-label-lg leading-snug transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary",
                active
                  ? "bg-surface-container font-medium text-on-surface"
                  : "text-on-surface-variant hover:bg-surface-container/70 hover:text-on-surface",
              )}
            >
              <Icon
                icon={NavIcon}
                size="sm"
                className={cn("shrink-0", active ? "text-primary" : "text-on-surface-variant")}
              />
              <span className="truncate">{entry.label}</span>
            </Button>
          );
        })}
      </nav>
    </aside>
  );
}
