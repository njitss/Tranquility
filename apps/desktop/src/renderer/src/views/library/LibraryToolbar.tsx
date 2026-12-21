import { Button, Icon, Input, Library, List, Plus, Select, cn } from "@tranquility/design-system";
import type { BookSortBy } from "@tranquility/shared";

export type LibraryViewMode = "grid" | "list";

export const LIBRARY_SORT_OPTIONS: ReadonlyArray<{ value: BookSortBy; label: string }> = [
  { value: "recent", label: "Recent" },
  { value: "title", label: "Title" },
  { value: "author", label: "Author" },
  { value: "progress", label: "Progress" },
];

export interface LibraryToolbarProps {
  sortBy: BookSortBy;
  onSortChange: (sortBy: BookSortBy) => void;
  viewMode: LibraryViewMode;
  viewModeGroupName: string;
  onViewModeChange: (viewMode: LibraryViewMode) => void;
  importing: boolean;
  onImport: () => void;
}

export function LibraryToolbar({
  sortBy,
  onSortChange,
  viewMode,
  viewModeGroupName,
  onViewModeChange,
  importing,
  onImport,
}: LibraryToolbarProps) {
  return (
    <div className="flex items-center justify-end gap-gutter-sm">
      <Select
        aria-label="Sort books"
        value={sortBy}
        onChange={(event) => onSortChange(event.target.value as BookSortBy)}
        className="px-2 py-1 rounded-sm bg-transparent text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface font-label text-label-md border-0 cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary"
      >
        {LIBRARY_SORT_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>

      <div
        role="radiogroup"
        aria-label="Library view mode"
        className="inline-flex items-center p-0.5 rounded-default bg-surface-container-low border border-outline-variant/70"
      >
        {(
          [
            { value: "grid", label: "Cover grid view", icon: Library },
            { value: "list", label: "Editorial list view", icon: List },
          ] as const
        ).map((option) => {
          const selected = viewMode === option.value;
          return (
            <label
              key={option.value}
              htmlFor={`library-view-mode-${option.value}`}
              className={cn(
                "inline-flex items-center justify-center w-7 h-6 rounded-sm transition-colors duration-state-change cursor-pointer focus-within:outline-2 focus-within:outline-primary",
                selected
                  ? "bg-surface-bright text-on-surface shadow-control"
                  : "text-on-surface-variant hover:text-on-surface",
              )}
            >
              <Input
                id={`library-view-mode-${option.value}`}
                type="radio"
                name={viewModeGroupName}
                value={option.value}
                checked={selected}
                aria-label={option.label}
                onChange={() => onViewModeChange(option.value)}
                className="sr-only"
              />
              <Icon icon={option.icon} size="sm" />
            </label>
          );
        })}
      </div>

      <Button
        variant="utility"
        size="sm"
        aria-label="Import EPUB"
        title="Import EPUB"
        onClick={onImport}
        disabled={importing}
        className="gap-gutter-xs px-2 py-1 text-primary hover:bg-surface-container-low"
      >
        <Icon icon={Plus} size="sm" />
        <span>Import</span>
      </Button>
    </div>
  );
}
