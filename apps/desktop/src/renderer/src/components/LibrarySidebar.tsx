import {
  Badge,
  BookOpen,
  Button,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  House,
  Icon,
  IconButton,
  Library,
  Mic,
  Moon,
  Palette,
  Plus,
  Settings,
  Sun,
  Text,
  cn,
} from "@tranquility/design-system";
import type { AppRoute, AppTheme, Book, Collection, CollectionIcon } from "@tranquility/shared";
import {
  type DragEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  buildCollectionTree,
  canCreateCollectionInside,
  canMoveCollectionToParent,
} from "../lib/collection-tree.js";
import { CollectionIconPickerModal } from "./CollectionIconPickerModal.js";
import { CollectionTree } from "./library/CollectionTree.js";
import { DeleteCollectionDialog } from "./library/DeleteCollectionDialog.js";
import { InlineCollectionComposer } from "./library/InlineCollectionComposer.js";
import { MoveCollectionDialog } from "./library/MoveCollectionDialog.js";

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

type CollectionDragTarget =
  | { kind: "collection"; collectionId: string; valid: boolean }
  | { kind: "top-level"; valid: boolean };

const COLLECTION_HOVER_EXPAND_DELAY_MS = 500;

function collectAncestorIds(
  collectionId: string,
  parents: ReadonlyMap<string, string | null>,
): string[] {
  const ancestors: string[] = [];
  const visited = new Set<string>([collectionId]);
  let parentId = parents.get(collectionId) ?? null;
  while (parentId !== null && !visited.has(parentId)) {
    ancestors.push(parentId);
    visited.add(parentId);
    parentId = parents.get(parentId) ?? null;
  }
  return ancestors;
}

export interface MoveCollectionOptions {
  surfaceFailureFeedback?: boolean;
}

export interface LibrarySidebarProps {
  books: readonly Book[];
  collections: readonly Collection[];
  activeRoute: AppRoute;
  settingsOpen?: boolean;
  activeCollectionId: string | null;
  theme: AppTheme;
  primaryColor: string;
  customThemeActive?: boolean;
  collapsed: boolean;
  hasUpdateAvailable?: boolean;
  onToggleCollapsed: () => void;
  onOpenHome: () => void;
  onSelectCollection: (collectionId: string | null) => void;
  onCreateCollection: (
    name: string,
    parentId?: string | null,
    icon?: CollectionIcon | null,
  ) => Promise<void> | void;
  onRenameCollection: (
    collectionId: string,
    name: string,
    icon?: CollectionIcon | null,
  ) => Promise<void> | void;
  onUpdateCollectionIcon: (
    collectionId: string,
    icon: CollectionIcon | null,
  ) => Promise<void> | void;
  onMoveCollection: (
    collectionId: string,
    parentId: string | null,
    options?: MoveCollectionOptions,
  ) => Promise<void> | void;
  onDeleteCollection: (collectionId: string) => Promise<void> | void;
  draggingBookIds?: readonly string[] | null;
  onCancelBookDrag?: () => void;
  onDropBooksOnCollection?: (
    collectionId: string,
    bookIds: readonly string[],
  ) => Promise<void> | void;
  onOpenVoiceDesign?: () => void;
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
  settingsOpen = false,
  activeCollectionId,
  theme,
  primaryColor,
  customThemeActive = false,
  collapsed,
  hasUpdateAvailable = false,
  onToggleCollapsed,
  onOpenHome,
  onSelectCollection,
  onCreateCollection,
  onRenameCollection,
  onUpdateCollectionIcon,
  onMoveCollection,
  onDeleteCollection,
  draggingBookIds = null,
  onCancelBookDrag,
  onDropBooksOnCollection,
  onOpenVoiceDesign,
  onCycleTheme,
  onOpenSettings,
}: LibrarySidebarProps) {
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [creatingParentId, setCreatingParentId] = useState<string | null>(null);
  const [collectionName, setCollectionName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [renamingCollectionId, setRenamingCollectionId] = useState<string | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameIcon, setRenameIcon] = useState<CollectionIcon | null>(null);
  const [renameIconTouched, setRenameIconTouched] = useState(false);
  const [createIcon, setCreateIcon] = useState<CollectionIcon | null>(null);
  const [formIconPickerTarget, setFormIconPickerTarget] = useState<"create" | "rename" | null>(
    null,
  );
  const [renaming, setRenaming] = useState(false);
  const [deletingCollection, setDeletingCollection] = useState<Collection | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [iconPickerCollectionId, setIconPickerCollectionId] = useState<string | null>(null);
  const [movingCollection, setMovingCollection] = useState<Collection | null>(null);
  const [moveDestination, setMoveDestination] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState(false);
  const [pendingMoveFocusId, setPendingMoveFocusId] = useState<string | null>(null);
  const moveDestinationGroupName = useId();
  const [collapsedCollectionIds, setCollapsedCollectionIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [draggingCollectionId, setDraggingCollectionId] = useState<string | null>(null);
  const [dragTarget, setDragTarget] = useState<CollectionDragTarget | null>(null);
  const [dragMoveInFlight, setDragMoveInFlight] = useState(false);
  const draggingBooksActive = (draggingBookIds?.length ?? 0) > 0;
  const creationInputRef = useRef<HTMLInputElement | null>(null);
  const collectionTriggerRefs = useRef(new Map<string, HTMLButtonElement>());
  const hoverExpandTimerRef = useRef<{
    collectionId: string;
    timeoutId: ReturnType<typeof setTimeout>;
  } | null>(null);

  const registerCollectionTrigger = useCallback(
    (collectionId: string, node: HTMLButtonElement | null) => {
      if (node) {
        collectionTriggerRefs.current.set(collectionId, node);
      } else {
        collectionTriggerRefs.current.delete(collectionId);
      }
    },
    [],
  );

  const collectionTree = useMemo(() => buildCollectionTree(collections), [collections]);
  const iconPickerCollection = useMemo(
    () =>
      iconPickerCollectionId === null
        ? null
        : (collections.find((collection) => collection.id === iconPickerCollectionId) ?? null),
    [collections, iconPickerCollectionId],
  );
  const renamingCollection = useMemo(
    () =>
      renamingCollectionId === null
        ? null
        : (collections.find((collection) => collection.id === renamingCollectionId) ?? null),
    [collections, renamingCollectionId],
  );
  const collectionParents = useMemo(
    () => new Map(collections.map((collection) => [collection.id, collection.parentId])),
    [collections],
  );

  const expandCollection = (collectionId: string) => {
    const targetIds = [collectionId, ...collectAncestorIds(collectionId, collectionParents)];
    setCollapsedCollectionIds((prev) => {
      if (!targetIds.some((id) => prev.has(id))) {
        return prev;
      }
      const next = new Set(prev);
      for (const id of targetIds) {
        next.delete(id);
      }
      return next;
    });
  };

  const activeAncestorIdsKey = useMemo(
    () =>
      activeCollectionId
        ? collectAncestorIds(activeCollectionId, collectionParents).join("\u0000")
        : "",
    [activeCollectionId, collectionParents],
  );

  useEffect(() => {
    if (!activeCollectionId || !activeAncestorIdsKey) {
      return;
    }
    const ancestorIds = activeAncestorIdsKey.split("\u0000");
    setCollapsedCollectionIds((prev) => {
      if (!ancestorIds.some((id) => prev.has(id))) {
        return prev;
      }
      const next = new Set(prev);
      for (const id of ancestorIds) {
        next.delete(id);
      }
      return next;
    });
  }, [activeCollectionId, activeAncestorIdsKey]);

  useEffect(() => {
    if (creatingCollection && creatingParentId !== null) {
      creationInputRef.current?.focus();
    }
  }, [creatingCollection, creatingParentId]);

  useEffect(() => {
    if (!pendingMoveFocusId || movingCollection) {
      return;
    }
    const trigger = collectionTriggerRefs.current.get(pendingMoveFocusId);
    if (!trigger) {
      return;
    }
    trigger.focus();
    setPendingMoveFocusId(null);
  }, [pendingMoveFocusId, movingCollection]);

  const toggleCollectionExpanded = (collectionId: string) => {
    setCollapsedCollectionIds((prev) => {
      const next = new Set(prev);
      if (next.has(collectionId)) {
        next.delete(collectionId);
      } else {
        next.add(collectionId);
      }
      return next;
    });
  };

  const openCreationForm = (parentId: string | null = null) => {
    if (parentId !== null && !canCreateCollectionInside(collections, parentId)) {
      return;
    }
    setRenamingCollectionId(null);
    setRenameName("");
    setRenameIcon(null);
    setRenameIconTouched(false);
    setCreateIcon(null);
    setCollectionName("");
    setCreatingParentId(parentId);
    setCreatingCollection(true);
    if (parentId !== null) {
      expandCollection(parentId);
    }
  };

  const closeCreationForm = () => {
    setCollectionName("");
    setCreateIcon(null);
    setCreatingCollection(false);
    setCreatingParentId(null);
    setFormIconPickerTarget((previous) => (previous === "create" ? null : previous));
  };

  const openRenameForm = (collection: Collection) => {
    closeCreationForm();
    setRenameName(collection.name);
    setRenameIcon(collection.icon);
    setRenameIconTouched(false);
    setRenamingCollectionId(collection.id);
  };

  const closeRenameForm = () => {
    setRenamingCollectionId(null);
    setRenameName("");
    setRenameIcon(null);
    setRenameIconTouched(false);
    setFormIconPickerTarget((previous) => (previous === "rename" ? null : previous));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = collectionName.trim();
    if (!trimmed || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await onCreateCollection(trimmed, creatingParentId, createIcon);
      closeCreationForm();
    } catch {
      // Caller surfaces non-blocking error feedback; keep the form open.
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenameSubmit = async (event: FormEvent<HTMLFormElement>, collectionId: string) => {
    event.preventDefault();
    const trimmed = renameName.trim();
    if (!trimmed || renaming) {
      return;
    }
    setRenaming(true);
    try {
      await onRenameCollection(collectionId, trimmed, renameIconTouched ? renameIcon : undefined);
      closeRenameForm();
    } catch {
      // Caller surfaces non-blocking error feedback; keep the form open.
    } finally {
      setRenaming(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingCollection || deleting) {
      return;
    }
    setDeleting(true);
    try {
      await onDeleteCollection(deletingCollection.id);
    } catch {
      // Caller surfaces non-blocking error feedback.
    } finally {
      setDeleting(false);
      setDeletingCollection(null);
    }
  };

  const openMoveModal = (collection: Collection) => {
    setMoving(false);
    setMoveError(false);
    setMoveDestination(collection.parentId ?? null);
    setMovingCollection(collection);
  };

  const closeMoveModal = () => {
    if (moving) {
      return;
    }
    setMovingCollection(null);
    setMoveDestination(null);
    setMoveError(false);
  };

  const handleConfirmMove = async () => {
    if (!movingCollection || moving) {
      return;
    }
    const destination = moveDestination;
    if (destination === (movingCollection.parentId ?? null)) {
      return;
    }
    if (!canMoveCollectionToParent(collections, movingCollection.id, destination)) {
      return;
    }
    const movedCollectionId = movingCollection.id;
    setMoving(true);
    setMoveError(false);
    try {
      await onMoveCollection(movedCollectionId, destination);
      if (destination !== null) {
        expandCollection(destination);
      }
      setMovingCollection(null);
      setMoveDestination(null);
      setPendingMoveFocusId(movedCollectionId);
    } catch {
      setMoveError(true);
    } finally {
      setMoving(false);
    }
  };

  const cancelHoverExpand = useCallback(() => {
    const pending = hoverExpandTimerRef.current;
    if (pending) {
      clearTimeout(pending.timeoutId);
      hoverExpandTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      const pending = hoverExpandTimerRef.current;
      if (pending) {
        clearTimeout(pending.timeoutId);
      }
    },
    [],
  );

  useEffect(() => {
    if (draggingBooksActive) {
      return;
    }
    cancelHoverExpand();
    setDragTarget((prev) => (prev?.kind === "collection" ? null : prev));
  }, [cancelHoverExpand, draggingBooksActive]);

  const scheduleHoverExpand = (collectionId: string) => {
    if (hoverExpandTimerRef.current?.collectionId === collectionId) {
      return;
    }
    cancelHoverExpand();
    const timeoutId = setTimeout(() => {
      hoverExpandTimerRef.current = null;
      setCollapsedCollectionIds((prev) => {
        if (!prev.has(collectionId)) {
          return prev;
        }
        const next = new Set(prev);
        next.delete(collectionId);
        return next;
      });
    }, COLLECTION_HOVER_EXPAND_DELAY_MS);
    hoverExpandTimerRef.current = { collectionId, timeoutId };
  };

  const clearCollectionDrag = () => {
    cancelHoverExpand();
    setDraggingCollectionId(null);
    setDragTarget(null);
  };

  const canDragCollectionToParent = (
    sourceId: string,
    destinationParentId: string | null,
  ): boolean => {
    const sourceCollection = collections.find((collection) => collection.id === sourceId);
    if (!sourceCollection) {
      return false;
    }
    if (
      destinationParentId === sourceId ||
      destinationParentId === (sourceCollection.parentId ?? null)
    ) {
      return false;
    }
    return canMoveCollectionToParent(collections, sourceId, destinationParentId);
  };

  const moveCollectionFromDrag = async (collectionId: string, parentId: string | null) => {
    if (dragMoveInFlight) {
      return;
    }
    setDragMoveInFlight(true);
    try {
      await onMoveCollection(collectionId, parentId, { surfaceFailureFeedback: true });
      if (parentId !== null) {
        expandCollection(parentId);
      }
    } catch {
      // Caller surfaces non-blocking error feedback.
    } finally {
      setDragMoveInFlight(false);
    }
  };

  const handleCollectionDragStart = (
    event: DragEvent<HTMLFieldSetElement>,
    collectionId: string,
  ) => {
    if (movingCollection || moving || dragMoveInFlight) {
      return;
    }
    event.stopPropagation();
    cancelHoverExpand();
    onCancelBookDrag?.();
    setDraggingCollectionId(collectionId);
    setDragTarget(null);
    const dataTransfer = event.dataTransfer;
    if (dataTransfer) {
      dataTransfer.effectAllowed = "move";
      dataTransfer.setData("text/plain", collectionId);
    }
  };

  const setCollectionDropTarget = (collectionId: string, valid: boolean) => {
    setDragTarget((prev) =>
      prev?.kind === "collection" && prev.collectionId === collectionId && prev.valid === valid
        ? prev
        : { kind: "collection", collectionId, valid },
    );
  };

  const handleCollectionDragOver = (
    event: DragEvent<HTMLFieldSetElement>,
    collectionId: string,
    hasChildren: boolean,
    expanded: boolean,
  ) => {
    if (draggingBooksActive) {
      event.stopPropagation();
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "copy";
      }
      setCollectionDropTarget(collectionId, true);
      if (hasChildren && !expanded) {
        scheduleHoverExpand(collectionId);
      } else {
        cancelHoverExpand();
      }
      return;
    }
    if (!draggingCollectionId || dragMoveInFlight) {
      return;
    }
    event.stopPropagation();
    const allowed = canDragCollectionToParent(draggingCollectionId, collectionId);
    if (!allowed) {
      cancelHoverExpand();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "none";
      }
      setCollectionDropTarget(collectionId, false);
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    setCollectionDropTarget(collectionId, true);
    if (hasChildren && !expanded) {
      scheduleHoverExpand(collectionId);
    } else {
      cancelHoverExpand();
    }
  };

  const handleCollectionDragLeave = (
    event: DragEvent<HTMLFieldSetElement>,
    collectionId: string,
  ) => {
    if (!draggingCollectionId && !draggingBooksActive) {
      return;
    }
    event.stopPropagation();
    const relatedTarget = event.relatedTarget;
    if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) {
      return;
    }
    cancelHoverExpand();
    setDragTarget((prev) =>
      prev?.kind === "collection" && prev.collectionId === collectionId ? null : prev,
    );
  };

  const handleCollectionDrop = (event: DragEvent<HTMLFieldSetElement>, destinationId: string) => {
    if (draggingBooksActive) {
      event.stopPropagation();
      event.preventDefault();
      const bookIds = draggingBookIds ?? [];
      cancelHoverExpand();
      setDragTarget((prev) =>
        prev?.kind === "collection" && prev.collectionId === destinationId ? null : prev,
      );
      if (bookIds.length > 0) {
        void onDropBooksOnCollection?.(destinationId, bookIds);
      }
      return;
    }
    if (!draggingCollectionId || dragMoveInFlight) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    const sourceId = draggingCollectionId;
    const allowed = canDragCollectionToParent(sourceId, destinationId);
    clearCollectionDrag();
    if (!allowed) {
      return;
    }
    void moveCollectionFromDrag(sourceId, destinationId);
  };

  const handleCollectionDragEnd = (event: DragEvent<HTMLFieldSetElement>) => {
    event.stopPropagation();
    clearCollectionDrag();
  };

  const canDropDraggedCollectionOnTopLevel = () =>
    draggingCollectionId !== null && canDragCollectionToParent(draggingCollectionId, null);

  const handleTopLevelDragOver = (event: DragEvent<HTMLFieldSetElement>) => {
    if (!draggingCollectionId || dragMoveInFlight) {
      return;
    }
    event.stopPropagation();
    if (!canDropDraggedCollectionOnTopLevel()) {
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "none";
      }
      setDragTarget((prev) =>
        prev?.kind === "top-level" && !prev.valid ? prev : { kind: "top-level", valid: false },
      );
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    setDragTarget((prev) =>
      prev?.kind === "top-level" && prev.valid ? prev : { kind: "top-level", valid: true },
    );
  };

  const handleTopLevelDragLeave = (event: DragEvent<HTMLFieldSetElement>) => {
    if (!draggingCollectionId) {
      return;
    }
    event.stopPropagation();
    const relatedTarget = event.relatedTarget;
    if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) {
      return;
    }
    setDragTarget((prev) => (prev?.kind === "top-level" ? null : prev));
  };

  const handleTopLevelDrop = (event: DragEvent<HTMLFieldSetElement>) => {
    if (!draggingCollectionId || dragMoveInFlight) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    const sourceId = draggingCollectionId;
    const allowed = canDropDraggedCollectionOnTopLevel();
    clearCollectionDrag();
    if (!allowed) {
      return;
    }
    void moveCollectionFromDrag(sourceId, null);
  };

  const topLevelDropState =
    draggingCollectionId !== null && dragTarget?.kind === "top-level"
      ? dragTarget.valid
        ? "valid"
        : "invalid"
      : null;

  return (
    <aside
      aria-label="Library sidebar"
      className={cn(
        "relative z-20 h-full shrink-0 border-r border-outline-variant bg-surface-low flex flex-col justify-between overflow-hidden pt-(--tq-layout-window-titlebar-height) transition-[width] duration-state-change ease-state-change",
        collapsed ? "w-16" : "w-64",
      )}
    >
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-(--tq-layout-window-titlebar-height) [-webkit-app-region:drag]"
      />
      <div
        className={cn(
          "shrink-0 border-b border-outline-variant/80 flex items-center gap-gutter-sm [-webkit-app-region:drag]",
          collapsed
            ? "flex-col px-gutter-sm pb-gutter-md"
            : "justify-between px-gutter-md pb-gutter-md",
        )}
      >
        <div className="flex items-center gap-gutter-sm min-w-0">
          <div className="w-9 h-9 rounded-sm bg-primary text-on-primary flex items-center justify-center shrink-0">
            <Icon icon={BookOpen} size="lg" />
          </div>
          {!collapsed && (
            <div className="flex flex-col min-w-0">
              <Text as="p" variant="title-md" className="truncate">
                Tranquility
              </Text>
              <Text as="p" variant="label-md" tone="muted" className="truncate">
                Reading Room
              </Text>
            </div>
          )}
        </div>
        <IconButton
          variant="ghost"
          size="md"
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary [-webkit-app-region:no-drag]"
        >
          <Icon icon={collapsed ? ChevronRight : ChevronLeft} size="sm" />
        </IconButton>
      </div>

      <nav
        aria-label="Library navigation"
        className={cn(
          "flex-1 min-h-0 overflow-y-auto p-gutter-sm flex flex-col gap-gutter-xs",
          collapsed && "items-center",
        )}
      >
        {!collapsed ? (
          <div className="flex flex-col gap-gutter-xs">
            <Button
              size="unstyled"
              variant="utility"
              type="button"
              onClick={onOpenHome}
              aria-current={activeRoute === "home" ? "page" : undefined}
              className={cn(
                "w-full px-gutter-sm py-2 rounded-default flex items-center justify-start gap-gutter-sm font-label text-label-lg transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                activeRoute === "home"
                  ? "bg-primary text-on-primary hover:bg-primary hover:text-on-primary"
                  : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface",
              )}
            >
              <Icon icon={House} size="md" />
              <span className="truncate">Home</span>
            </Button>
            <Button
              size="unstyled"
              variant="utility"
              type="button"
              onClick={() => setLibraryOpen((prev) => !prev)}
              aria-expanded={libraryOpen}
              className={cn(
                "w-full px-gutter-sm py-2 rounded-default flex items-center justify-between gap-gutter-sm transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                activeRoute === "library"
                  ? "bg-primary text-on-primary"
                  : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface",
              )}
            >
              <span className="flex items-center gap-gutter-sm min-w-0">
                <Icon icon={Library} size="md" />
                <span className="font-label text-label-lg truncate">Library</span>
              </span>
              <Icon icon={libraryOpen ? ChevronDown : ChevronRight} size="md" />
            </Button>

            {libraryOpen ? (
              <div className="pl-gutter-md pt-gutter-xs pb-gutter-xs flex flex-col gap-gutter-xs">
                <Button
                  size="unstyled"
                  variant="utility"
                  type="button"
                  onClick={() => onSelectCollection(null)}
                  aria-current={
                    activeRoute === "library" && activeCollectionId === null ? "page" : undefined
                  }
                  className={cn(
                    "w-full px-gutter-sm py-1.5 rounded-sm flex items-center justify-between gap-gutter-sm transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                    activeRoute === "library" && activeCollectionId === null
                      ? "bg-surface-container text-on-surface"
                      : "text-on-surface-variant hover:bg-surface-container/70 hover:text-on-surface",
                  )}
                >
                  <span className="flex items-center gap-gutter-sm min-w-0">
                    <Icon
                      icon={Library}
                      size="sm"
                      className={
                        activeRoute === "library" && activeCollectionId === null
                          ? "text-primary"
                          : undefined
                      }
                    />
                    <span className="font-ui text-ui-md truncate">All Books</span>
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                    {books.length}
                  </span>
                </Button>

                <div className="pt-gutter-xs flex flex-col gap-0.5">
                  <div className="relative">
                    <div
                      className={cn(
                        "px-gutter-sm py-1 flex items-center justify-between gap-gutter-xs",
                        draggingCollectionId && "invisible",
                      )}
                    >
                      <span className="font-label text-label-sm uppercase text-on-surface-variant">
                        Collections
                      </span>
                      <IconButton
                        variant="ghost"
                        size="sm"
                        type="button"
                        aria-label="New collection"
                        onClick={() => openCreationForm(null)}
                        className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <Icon icon={Plus} size="sm" />
                      </IconButton>
                    </div>

                    {draggingCollectionId ? (
                      <fieldset
                        aria-label="Top level drop target"
                        data-drop-target={topLevelDropState ?? undefined}
                        onDragOver={handleTopLevelDragOver}
                        onDragLeave={handleTopLevelDragLeave}
                        onDrop={handleTopLevelDrop}
                        className={cn(
                          "absolute inset-x-0 top-0 z-10 m-0 min-w-0 px-gutter-sm py-1 rounded-sm border border-dashed flex items-center gap-gutter-sm font-label text-label-md transition-colors duration-state-change",
                          topLevelDropState === "valid"
                            ? "border-primary bg-primary/10 text-on-surface"
                            : topLevelDropState === "invalid"
                              ? "border-error/50 bg-error-container/40 text-on-surface-variant"
                              : "border-outline-variant text-on-surface-variant",
                        )}
                      >
                        <Icon
                          icon={Folder}
                          size="xs"
                          className={topLevelDropState === "valid" ? "text-primary" : undefined}
                        />
                        <span className="truncate">Top level</span>
                      </fieldset>
                    ) : null}
                  </div>

                  {collections.length === 0 && !creatingCollection ? (
                    <div className="px-gutter-sm py-1.5 rounded-sm border border-dashed border-outline-variant flex items-center justify-between gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface-variant">
                        No collections yet
                      </span>
                      <Button
                        size="unstyled"
                        variant="utility"
                        type="button"
                        onClick={() => openCreationForm(null)}
                        className="font-label text-label-md text-primary hover:underline cursor-pointer"
                      >
                        Add
                      </Button>
                    </div>
                  ) : null}

                  {collectionTree.length > 0 ? (
                    <ul
                      aria-label="Collections"
                      className="m-0 p-0 list-none flex flex-col gap-0.5"
                    >
                      <CollectionTree
                        nodes={collectionTree}
                        activeRoute={activeRoute}
                        activeCollectionId={activeCollectionId}
                        renamingCollectionId={renamingCollectionId}
                        renameName={renameName}
                        renaming={renaming}
                        creatingCollection={creatingCollection}
                        creatingParentId={creatingParentId}
                        collectionName={collectionName}
                        submitting={submitting}
                        collapsedCollectionIds={collapsedCollectionIds}
                        draggingCollectionId={draggingCollectionId}
                        draggingBooksActive={draggingBooksActive}
                        dragTarget={dragTarget}
                        movingCollection={movingCollection}
                        moving={moving}
                        dragMoveInFlight={dragMoveInFlight}
                        creationInputRef={creationInputRef}
                        onSelectCollection={onSelectCollection}
                        onToggleCollectionExpanded={toggleCollectionExpanded}
                        onRenameNameChange={setRenameName}
                        onRenameSubmit={handleRenameSubmit}
                        onCloseRenameForm={closeRenameForm}
                        onOpenIconPicker={setIconPickerCollectionId}
                        createIcon={createIcon}
                        renameIcon={renameIcon}
                        onOpenCreateIconPicker={() => setFormIconPickerTarget("create")}
                        onOpenRenameIconPicker={() => setFormIconPickerTarget("rename")}
                        onOpenRenameForm={openRenameForm}
                        onOpenCreationForm={openCreationForm}
                        onCloseCreationForm={closeCreationForm}
                        onCollectionNameChange={setCollectionName}
                        onCreateSubmit={handleSubmit}
                        onOpenMoveModal={openMoveModal}
                        onDeleteCollection={setDeletingCollection}
                        registerCollectionTrigger={registerCollectionTrigger}
                        onCollectionDragStart={handleCollectionDragStart}
                        onCollectionDragOver={handleCollectionDragOver}
                        onCollectionDragLeave={handleCollectionDragLeave}
                        onCollectionDrop={handleCollectionDrop}
                        onCollectionDragEnd={handleCollectionDragEnd}
                      />
                    </ul>
                  ) : null}

                  {creatingCollection && creatingParentId === null ? (
                    <InlineCollectionComposer
                      variant="top-level"
                      value={collectionName}
                      submitting={submitting}
                      icon={createIcon}
                      onChooseIcon={() => setFormIconPickerTarget("create")}
                      onChange={setCollectionName}
                      onSubmit={handleSubmit}
                      onCancel={closeCreationForm}
                    />
                  ) : null}
                </div>
              </div>
            ) : null}
            <Button
              size="unstyled"
              variant="utility"
              type="button"
              onClick={onOpenVoiceDesign}
              aria-current={activeRoute === "voice-design" ? "page" : undefined}
              className={cn(
                "w-full px-gutter-sm py-2 rounded-default flex items-center justify-start gap-gutter-sm font-label text-label-lg transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                activeRoute === "voice-design"
                  ? "bg-primary text-on-primary"
                  : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface",
              )}
            >
              <Icon icon={Mic} size="md" />
              <span className="truncate">Voice Design</span>
            </Button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-gutter-xs">
            <Button
              variant="icon"
              size="icon"
              onClick={onOpenHome}
              aria-label="Home"
              aria-current={activeRoute === "home" ? "page" : undefined}
              className={
                activeRoute === "home"
                  ? "border-primary bg-primary text-on-primary hover:bg-primary hover:text-on-primary"
                  : undefined
              }
            >
              <Icon icon={House} size="sm" />
            </Button>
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
            <Button
              variant="icon"
              size="icon"
              onClick={onOpenVoiceDesign}
              aria-label="Voice Design"
              aria-current={activeRoute === "voice-design" ? "page" : undefined}
            >
              <Icon icon={Mic} size="sm" />
            </Button>
          </div>
        )}
      </nav>

      <div
        className={cn(
          "shrink-0 p-gutter-sm border-t border-outline-variant/80 flex flex-col gap-gutter-xs",
          collapsed && "items-center",
        )}
      >
        <Button
          size="unstyled"
          variant="utility"
          type="button"
          onClick={onCycleTheme}
          aria-label={
            collapsed
              ? `Appearance (${customThemeActive ? "Custom" : THEME_LABELS[theme]})`
              : undefined
          }
          className={cn(
            "flex items-center gap-gutter-sm rounded-default text-left font-label text-label-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
            collapsed ? "h-9 w-9 justify-center p-0" : "w-full justify-between px-gutter-sm py-2",
          )}
        >
          <span className="inline-flex items-center gap-gutter-sm min-w-0">
            <Icon icon={customThemeActive ? Palette : THEME_ICONS[theme]} size="md" />
            {!collapsed && <span className="truncate">Appearance</span>}
          </span>
          {!collapsed && (
            <Badge variant="status">{customThemeActive ? "Custom" : THEME_LABELS[theme]}</Badge>
          )}
        </Button>

        <Button
          size="unstyled"
          variant="utility"
          type="button"
          onClick={onOpenSettings}
          aria-label={hasUpdateAvailable ? "Settings — update available" : "Settings"}
          title={hasUpdateAvailable ? "Settings — update available" : undefined}
          aria-current={settingsOpen ? "page" : undefined}
          className={cn(
            "flex items-center gap-gutter-sm rounded-default text-left font-label text-label-lg transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
            collapsed ? "h-9 w-9 justify-center p-0" : "w-full justify-start px-gutter-sm py-2",
            settingsOpen
              ? "bg-primary text-on-primary"
              : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface",
          )}
        >
          <span className="relative inline-flex items-center justify-center shrink-0">
            <Icon icon={Settings} size="md" />
            {hasUpdateAvailable ? (
              <span
                aria-hidden="true"
                data-testid="settings-update-dot"
                className="pointer-events-none absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-primary ring-2 ring-surface-low"
              />
            ) : null}
          </span>
          {!collapsed && <span className="truncate">Settings</span>}
        </Button>
      </div>

      <MoveCollectionDialog
        movingCollection={movingCollection}
        collections={collections}
        collectionTree={collectionTree}
        moveDestination={moveDestination}
        moveDestinationGroupName={moveDestinationGroupName}
        moving={moving}
        moveError={moveError}
        onMoveDestinationChange={setMoveDestination}
        onCancel={closeMoveModal}
        onConfirm={() => void handleConfirmMove()}
      />

      <DeleteCollectionDialog
        deletingCollection={deletingCollection}
        collections={collections}
        deleting={deleting}
        onClose={() => setDeletingCollection(null)}
        onConfirm={() => void handleConfirmDelete()}
      />

      {iconPickerCollection ? (
        <CollectionIconPickerModal
          key={iconPickerCollection.id}
          collectionName={iconPickerCollection.name}
          icon={iconPickerCollection.icon}
          primaryColor={primaryColor}
          onApply={(icon) => onUpdateCollectionIcon(iconPickerCollection.id, icon)}
          onClose={() => setIconPickerCollectionId(null)}
        />
      ) : null}

      {formIconPickerTarget ? (
        <CollectionIconPickerModal
          key={formIconPickerTarget}
          collectionName={
            formIconPickerTarget === "create"
              ? collectionName.trim() || "New Collection"
              : (renamingCollection?.name ?? "Collection")
          }
          icon={formIconPickerTarget === "create" ? createIcon : renameIcon}
          primaryColor={primaryColor}
          onApply={(nextIcon) => {
            if (formIconPickerTarget === "create") {
              setCreateIcon(nextIcon);
            } else {
              setRenameIcon(nextIcon);
              setRenameIconTouched(true);
            }
          }}
          onClose={() => setFormIconPickerTarget(null)}
        />
      ) : null}
    </aside>
  );
}
