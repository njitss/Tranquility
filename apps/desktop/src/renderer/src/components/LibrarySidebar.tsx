import {
  Badge,
  BookOpen,
  Button,
  ChevronLeft,
  ChevronRight,
  CollapsibleSection,
  Folder,
  Icon,
  Input,
  Library,
  Moon,
  Palette,
  Plus,
  Settings,
  Sun,
  Text,
  cn,
} from "@tranquility/design-system";
import type { AppRoute, AppTheme, Book, Collection } from "@tranquility/shared";
import { type FormEvent, useState } from "react";

const THEME_LABELS: Record<AppTheme, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

const THEME_ICONS = {
  system: Palette,
  light: Sun,
  dark: Moon,
} as const;

export interface LibrarySidebarProps {
  books: readonly Book[];
  collections: readonly Collection[];
  activeRoute: AppRoute;
  activeCollectionId: string | null;
  theme: AppTheme;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onSelectCollection: (collectionId: string | null) => void;
  onCreateCollection: (name: string) => Promise<void> | void;
  onCycleTheme: () => void;
  onOpenSettings: () => void;
}

/**
 * Persistent left navigation rail for the Library, Collections, Appearance, and Settings.
 */
export function LibrarySidebar({
  books,
  collections,
  activeRoute,
  activeCollectionId,
  theme,
  collapsed,
  onToggleCollapsed,
  onSelectCollection,
  onCreateCollection,
  onCycleTheme,
  onOpenSettings,
}: LibrarySidebarProps) {
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [collectionName, setCollectionName] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const openCreationForm = () => {
    setCollectionName("");
    setCreatingCollection(true);
  };

  const closeCreationForm = () => {
    setCollectionName("");
    setCreatingCollection(false);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = collectionName.trim();
    if (!trimmed || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await onCreateCollection(trimmed);
      closeCreationForm();
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <aside
      className={cn(
        "shrink-0 border-r border-outline-variant bg-surface-container-low flex flex-col justify-between transition-all duration-state-change ease-state-change",
        collapsed ? "w-16" : "w-64",
      )}
    >
      <nav
        aria-label="Library navigation"
        className={cn(
          "flex flex-col gap-gutter-md",
          collapsed ? "p-gutter-sm items-center" : "p-gutter-md",
        )}
      >
        <div
          className={cn(
            "flex items-center gap-gutter-sm py-1",
            collapsed ? "flex-col" : "justify-between px-gutter-sm",
          )}
        >
          <div className="flex items-center gap-gutter-sm min-w-0">
            <div className="h-8 w-8 rounded-default bg-primary/12 text-primary flex items-center justify-center shrink-0">
              <Icon icon={BookOpen} size="md" />
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <Text as="p" variant="title-md" className="truncate leading-tight">
                  Tranquility
                </Text>
                <Text as="p" variant="label-sm" tone="muted" className="truncate">
                  Reading Room
                </Text>
              </div>
            )}
          </div>
          <Button
            variant="icon"
            size="icon"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="h-8 w-8 shrink-0"
          >
            <Icon icon={collapsed ? ChevronRight : ChevronLeft} size="sm" />
          </Button>
        </div>

        {!collapsed ? (
          <CollapsibleSection title="E-Books" defaultOpen>
            <div className="flex flex-col gap-gutter-xs">
              <button
                type="button"
                onClick={() => onSelectCollection(null)}
                aria-current={
                  activeRoute === "library" && activeCollectionId === null ? "page" : undefined
                }
                className={cn(
                  "w-full flex items-center justify-between gap-gutter-sm rounded-default px-gutter-sm py-2 text-left",
                  "font-ui text-ui-md transition-colors duration-state-change ease-state-change cursor-pointer",
                  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                  activeRoute === "library" && activeCollectionId === null
                    ? "bg-primary-container text-on-primary-container"
                    : "text-on-surface hover:bg-surface-container",
                )}
              >
                <span className="inline-flex items-center gap-gutter-sm min-w-0">
                  <Icon icon={Library} size="sm" />
                  <span className="truncate">All Books</span>
                </span>
                <Badge
                  variant="count"
                  tone={
                    activeRoute === "library" && activeCollectionId === null ? "primary" : "neutral"
                  }
                >
                  {books.length}
                </Badge>
              </button>

              <div className="pt-gutter-sm flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between px-gutter-sm">
                  <Text as="p" variant="label-sm" tone="muted">
                    Collections
                  </Text>
                  <button
                    type="button"
                    aria-label="New collection"
                    onClick={openCreationForm}
                    className="h-6 w-6 inline-flex items-center justify-center rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <Icon icon={Plus} size="xs" />
                  </button>
                </div>

                {collections.length === 0 && !creatingCollection ? (
                  <div className="flex items-center justify-between gap-gutter-sm px-gutter-sm py-2 rounded-default bg-surface-container/60">
                    <Text as="span" variant="ui-md" tone="muted">
                      No sections yet
                    </Text>
                    <Button variant="tertiary" size="sm" onClick={openCreationForm}>
                      Add
                    </Button>
                  </div>
                ) : null}

                {collections.map((collection) => {
                  const count = books.filter((book) =>
                    book.collectionIds.includes(collection.id),
                  ).length;
                  const isActive =
                    activeRoute === "library" && activeCollectionId === collection.id;
                  return (
                    <button
                      key={collection.id}
                      type="button"
                      onClick={() => onSelectCollection(collection.id)}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "w-full flex items-center justify-between gap-gutter-sm rounded-default px-gutter-sm py-2 text-left",
                        "font-ui text-ui-md transition-colors duration-state-change ease-state-change cursor-pointer",
                        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                        isActive
                          ? "bg-primary-container text-on-primary-container"
                          : "text-on-surface hover:bg-surface-container",
                      )}
                    >
                      <span className="inline-flex items-center gap-gutter-sm min-w-0">
                        <Icon icon={Folder} size="sm" />
                        <span className="truncate">{collection.name}</span>
                      </span>
                      <Badge variant="count" tone={isActive ? "primary" : "neutral"}>
                        {count}
                      </Badge>
                    </button>
                  );
                })}

                {creatingCollection ? (
                  <form
                    onSubmit={(event) => void handleSubmit(event)}
                    className="flex flex-col gap-gutter-xs pt-gutter-xs px-gutter-sm"
                  >
                    <Input
                      aria-label="Collection name"
                      placeholder="Collection name"
                      value={collectionName}
                      onChange={(event) => setCollectionName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          closeCreationForm();
                        }
                      }}
                      autoFocus
                      disabled={submitting}
                    />
                    <div className="flex items-center justify-end gap-gutter-xs">
                      <Button variant="tertiary" size="sm" onClick={closeCreationForm}>
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        disabled={submitting || !collectionName.trim()}
                      >
                        Create
                      </Button>
                    </div>
                  </form>
                ) : null}
              </div>
            </div>
          </CollapsibleSection>
        ) : (
          <Button
            variant="icon"
            size="icon"
            onClick={() => onSelectCollection(null)}
            aria-label="All Books"
            aria-current={
              activeRoute === "library" && activeCollectionId === null ? "page" : undefined
            }
          >
            <Icon icon={Library} size="sm" />
          </Button>
        )}
      </nav>

      <div
        className={cn(
          "border-t border-outline-variant flex flex-col gap-gutter-xs",
          collapsed ? "p-gutter-sm items-center" : "p-gutter-md",
        )}
      >
        <button
          type="button"
          onClick={onCycleTheme}
          aria-label={collapsed ? `Appearance (${THEME_LABELS[theme]})` : undefined}
          className={cn(
            "flex items-center gap-gutter-sm rounded-default text-left font-ui text-ui-md text-on-surface hover:bg-surface-container transition-colors duration-state-change ease-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
            collapsed ? "h-9 w-9 justify-center p-0" : "w-full justify-between px-gutter-sm py-2",
          )}
        >
          <span className="inline-flex items-center gap-gutter-sm min-w-0">
            <Icon icon={THEME_ICONS[theme]} size="sm" />
            {!collapsed && <span>Appearance</span>}
          </span>
          {!collapsed && <Badge variant="status">{THEME_LABELS[theme]}</Badge>}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label={collapsed ? "Settings" : undefined}
          aria-current={activeRoute === "settings" ? "page" : undefined}
          className={cn(
            "flex items-center gap-gutter-sm rounded-default text-left font-ui text-ui-md transition-colors duration-state-change ease-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
            collapsed ? "h-9 w-9 justify-center p-0" : "w-full px-gutter-sm py-2",
            activeRoute === "settings"
              ? "bg-primary-container text-on-primary-container"
              : "text-on-surface hover:bg-surface-container",
          )}
        >
          <Icon icon={Settings} size="sm" />
          {!collapsed && <span>Settings</span>}
        </button>
      </div>
    </aside>
  );
}
