import {
  AlertCircle,
  ArrowRight,
  Badge,
  BookOpen,
  Button,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderOpen,
  Icon,
  Input,
  Library,
  Mic,
  Modal,
  Moon,
  MoreHorizontal,
  Palette,
  PenLine,
  Plus,
  Popover,
  Settings,
  Sun,
  Text,
  Trash2,
  X,
  cn,
} from "@tranquility/design-system";
import type { AppRoute, AppTheme, Book, Collection } from "@tranquility/shared";
import {
  type DragEvent,
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type CollectionTreeNode,
  MAX_COLLECTION_DEPTH,
  MAX_COLLECTION_INDENT_STEPS,
  buildCollectionTree,
  canCreateCollectionInside,
  canMoveCollectionToParent,
} from "../lib/collection-tree.js";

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
  customThemeActive?: boolean;
  collapsed: boolean;
  hasUpdateAvailable?: boolean;
  onToggleCollapsed: () => void;
  onSelectCollection: (collectionId: string | null) => void;
  onCreateCollection: (name: string, parentId?: string | null) => Promise<void> | void;
  onRenameCollection: (collectionId: string, name: string) => Promise<void> | void;
  onMoveCollection: (
    collectionId: string,
    parentId: string | null,
    options?: MoveCollectionOptions,
  ) => Promise<void> | void;
  onDeleteCollection: (collectionId: string) => Promise<void> | void;
  onOpenVoiceDesign?: () => void;
  onCycleTheme: () => void;
  onOpenSettings: () => void;
}

interface CollectionOptionsMenuProps {
  collection: Collection;
  canCreateInside: boolean;
  onRename: (collection: Collection) => void;
  onCreateInside: (collection: Collection) => void;
  onMove: (collection: Collection) => void;
  onDelete: (collection: Collection) => void;
  registerTrigger: (collectionId: string, node: HTMLButtonElement | null) => void;
}

function CollectionOptionsMenu({
  collection,
  canCreateInside,
  onRename,
  onCreateInside,
  onMove,
  onDelete,
  registerTrigger,
}: CollectionOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);

  return (
    <div className="relative shrink-0">
      <button
        ref={(node) => {
          anchorRef.current = node;
          registerTrigger(collection.id, node);
        }}
        type="button"
        aria-label={`Collection options ${collection.name}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "w-6 h-6 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-opacity duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
          open ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
        )}
      >
        <Icon icon={MoreHorizontal} size="md" />
      </button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        aria-label={`Collection options ${collection.name}`}
        className="absolute right-0 top-8 z-30 w-48 p-gutter-sm flex flex-col gap-gutter-xs"
      >
        <button
          type="button"
          aria-label={`Rename Collection ${collection.name}`}
          onClick={() => {
            setOpen(false);
            onRename(collection);
          }}
          className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={PenLine} size="xs" />
          <span>Rename Collection</span>
        </button>
        {canCreateInside ? (
          <button
            type="button"
            aria-label={`New Collection Inside ${collection.name}`}
            onClick={() => {
              setOpen(false);
              onCreateInside(collection);
            }}
            className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Icon icon={Plus} size="xs" />
            <span>New Collection Inside</span>
          </button>
        ) : null}
        <button
          type="button"
          aria-label={`Move Collection ${collection.name}`}
          onClick={() => {
            setOpen(false);
            anchorRef.current?.focus();
            onMove(collection);
          }}
          className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-on-surface hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={ArrowRight} size="xs" />
          <span>Move Collection…</span>
        </button>
        <button
          type="button"
          aria-label={`Delete Collection ${collection.name}`}
          onClick={() => {
            setOpen(false);
            anchorRef.current?.focus();
            onDelete(collection);
          }}
          className="w-full flex items-center gap-gutter-sm rounded-default px-gutter-sm py-1.5 text-left font-ui text-ui-md text-error hover:bg-surface-container cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={Trash2} size="xs" />
          <span>Delete Collection</span>
        </button>
      </Popover>
    </div>
  );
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
  customThemeActive = false,
  collapsed,
  hasUpdateAvailable = false,
  onToggleCollapsed,
  onSelectCollection,
  onCreateCollection,
  onRenameCollection,
  onMoveCollection,
  onDeleteCollection,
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
  const [renaming, setRenaming] = useState(false);
  const [deletingCollection, setDeletingCollection] = useState<Collection | null>(null);
  const [deleting, setDeleting] = useState(false);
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
  });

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
    setCollectionName("");
    setCreatingParentId(parentId);
    setCreatingCollection(true);
    if (parentId !== null) {
      expandCollection(parentId);
    }
  };

  const closeCreationForm = () => {
    setCollectionName("");
    setCreatingCollection(false);
    setCreatingParentId(null);
  };

  const openRenameForm = (collection: Collection) => {
    closeCreationForm();
    setRenameName(collection.name);
    setRenamingCollectionId(collection.id);
  };

  const closeRenameForm = () => {
    setRenamingCollectionId(null);
    setRenameName("");
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = collectionName.trim();
    if (!trimmed || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await onCreateCollection(trimmed, creatingParentId);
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
      await onRenameCollection(collectionId, trimmed);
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

  const cancelHoverExpand = () => {
    const pending = hoverExpandTimerRef.current;
    if (pending) {
      clearTimeout(pending.timeoutId);
      hoverExpandTimerRef.current = null;
    }
  };

  useEffect(
    () => () => {
      const pending = hoverExpandTimerRef.current;
      if (pending) {
        clearTimeout(pending.timeoutId);
      }
    },
    [],
  );

  const clearCollectionDrag = () => {
    cancelHoverExpand();
    setDraggingCollectionId(null);
    setDragTarget(null);
  };

  const moveCollectionFromDrag = async (collectionId: string, parentId: string | null) => {
    if (dragMoveInFlight) {
      return;
    }
    const sourceCollection = collections.find((collection) => collection.id === collectionId);
    if ((sourceCollection?.parentId ?? null) === parentId) {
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
    setDraggingCollectionId(collectionId);
    setDragTarget(null);
    const dataTransfer = event.dataTransfer;
    if (dataTransfer) {
      dataTransfer.effectAllowed = "move";
      dataTransfer.setData("text/plain", collectionId);
    }
  };

  const handleCollectionDragOver = (
    event: DragEvent<HTMLFieldSetElement>,
    collectionId: string,
    hasChildren: boolean,
    expanded: boolean,
  ) => {
    if (!draggingCollectionId || dragMoveInFlight) {
      return;
    }
    event.stopPropagation();
    const sourceCollection = collections.find(
      (collection) => collection.id === draggingCollectionId,
    );
    const allowed =
      sourceCollection !== undefined &&
      collectionId !== draggingCollectionId &&
      collectionId !== (sourceCollection.parentId ?? null) &&
      canMoveCollectionToParent(collections, draggingCollectionId, collectionId);
    if (!allowed) {
      cancelHoverExpand();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "none";
      }
      setDragTarget((prev) =>
        prev?.kind === "collection" && prev.collectionId === collectionId && !prev.valid
          ? prev
          : { kind: "collection", collectionId, valid: false },
      );
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    setDragTarget((prev) =>
      prev?.kind === "collection" && prev.collectionId === collectionId && prev.valid
        ? prev
        : { kind: "collection", collectionId, valid: true },
    );
    if (hasChildren && !expanded) {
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
    } else {
      cancelHoverExpand();
    }
  };

  const handleCollectionDragLeave = (
    event: DragEvent<HTMLFieldSetElement>,
    collectionId: string,
  ) => {
    if (!draggingCollectionId) {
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
    if (!draggingCollectionId || dragMoveInFlight) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    const sourceId = draggingCollectionId;
    const sourceCollection = collections.find((collection) => collection.id === sourceId);
    clearCollectionDrag();
    const allowed =
      sourceCollection !== undefined &&
      destinationId !== sourceId &&
      destinationId !== (sourceCollection.parentId ?? null) &&
      canMoveCollectionToParent(collections, sourceId, destinationId);
    if (!allowed) {
      return;
    }
    void moveCollectionFromDrag(sourceId, destinationId);
  };

  const handleCollectionDragEnd = (event: DragEvent<HTMLFieldSetElement>) => {
    event.stopPropagation();
    clearCollectionDrag();
  };

  const canDropDraggedCollectionOnTopLevel = () => {
    if (!draggingCollectionId) {
      return false;
    }
    const sourceCollection = collections.find(
      (collection) => collection.id === draggingCollectionId,
    );
    if (!sourceCollection) {
      return false;
    }
    return (
      (sourceCollection.parentId ?? null) !== null &&
      canMoveCollectionToParent(collections, sourceCollection.id, null)
    );
  };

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

  const renderDestinationNodes = (nodes: readonly CollectionTreeNode[], depth: number): ReactNode =>
    nodes.map((node) => {
      const { collection, children } = node;
      if (movingCollection && collection.id === movingCollection.id) {
        return null;
      }
      const selected = moveDestination === collection.id;
      const isCurrentParent = movingCollection?.parentId === collection.id;
      const destinationAllowed = movingCollection
        ? isCurrentParent ||
          canMoveCollectionToParent(collections, movingCollection.id, collection.id)
        : true;
      const destinationDisabled = moving || !destinationAllowed;
      return (
        <li key={collection.id} className="min-w-0">
          <label
            title={
              destinationAllowed
                ? undefined
                : `Collections can be nested up to ${MAX_COLLECTION_DEPTH} levels.`
            }
            className={cn(
              "w-full px-2.5 py-1.5 rounded-sm flex items-center justify-between gap-gutter-sm text-left transition-colors duration-state-change focus-within:outline-2 focus-within:outline-primary",
              selected ? "bg-primary/10 text-on-surface" : "text-on-surface-variant",
              destinationDisabled
                ? "opacity-60 cursor-not-allowed"
                : "hover:bg-surface-container cursor-pointer",
            )}
          >
            <input
              type="radio"
              name={moveDestinationGroupName}
              value={collection.id}
              checked={selected}
              onChange={() => {
                if (destinationAllowed) {
                  setMoveDestination(collection.id);
                }
              }}
              disabled={destinationDisabled}
              className="sr-only"
            />
            <span className="flex items-center gap-gutter-sm min-w-0">
              <Icon icon={Folder} size="sm" className={selected ? "text-primary" : undefined} />
              <span className="font-ui text-ui-md truncate">{collection.name}</span>
            </span>
            {selected ? <Icon icon={Check} size="xs" className="text-primary shrink-0" /> : null}
          </label>
          {children.length > 0 ? (
            <ul
              className={cn(
                "m-0 list-none flex flex-col gap-0.5",
                depth < MAX_COLLECTION_INDENT_STEPS ? "pl-gutter-md" : "pl-0",
              )}
            >
              {renderDestinationNodes(children, depth + 1)}
            </ul>
          ) : null}
        </li>
      );
    });

  const deletingChildCollections = deletingCollection
    ? collections.filter((collection) => collection.parentId === deletingCollection.id)
    : [];
  const deletingParentName = deletingCollection?.parentId
    ? collections.find((collection) => collection.id === deletingCollection.parentId)?.name
    : undefined;
  const deleteBody =
    deletingChildCollections.length > 0
      ? deletingParentName
        ? `This removes the Collection from your Library. Its child Collections move to “${deletingParentName}”. Books and Annotations stay in your Library.`
        : "This removes the Collection from your Library. Its child Collections move to the top level. Books and Annotations stay in your Library."
      : "This removes the Collection from your Library. Books and Annotations stay in your Library.";

  const renderCollectionNodes = (nodes: readonly CollectionTreeNode[], depth: number): ReactNode =>
    nodes.map((node) => {
      const { collection, children } = node;
      const isActive = activeRoute === "library" && activeCollectionId === collection.id;
      const isRenaming = renamingCollectionId === collection.id;
      const isCreatingInside = creatingCollection && creatingParentId === collection.id;
      const canCreateInside = depth < MAX_COLLECTION_DEPTH - 1;
      const hasChildren = children.length > 0;
      const expanded = !collapsedCollectionIds.has(collection.id);
      const isDragging = draggingCollectionId === collection.id;
      const dropState =
        draggingCollectionId !== null &&
        dragTarget?.kind === "collection" &&
        dragTarget.collectionId === collection.id
          ? dragTarget.valid
            ? "valid"
            : "invalid"
          : null;
      return (
        <li key={collection.id} className="min-w-0">
          <fieldset
            aria-label={`Collection ${collection.name}`}
            data-drop-target={dropState ?? undefined}
            draggable={!isRenaming && !movingCollection && !moving && !dragMoveInFlight}
            onDragStart={(event) => handleCollectionDragStart(event, collection.id)}
            onDragOver={(event) =>
              handleCollectionDragOver(event, collection.id, hasChildren, expanded)
            }
            onDragLeave={(event) => handleCollectionDragLeave(event, collection.id)}
            onDrop={(event) => handleCollectionDrop(event, collection.id)}
            onDragEnd={handleCollectionDragEnd}
            className="flex flex-col border-0 p-0 m-0 min-w-0"
          >
            {isRenaming ? (
              <form
                onSubmit={(event) => void handleRenameSubmit(event, collection.id)}
                className={cn(
                  "flex flex-col gap-gutter-xs px-gutter-xs py-0.5 rounded-sm",
                  dropState === "valid" && "ring-2 ring-primary/60 bg-primary/10",
                  dropState === "invalid" && "ring-2 ring-error/60 bg-error-container/40",
                )}
              >
                <Input
                  aria-label="Collection name"
                  placeholder="Collection name"
                  value={renameName}
                  onChange={(event) => setRenameName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      closeRenameForm();
                    }
                  }}
                  autoFocus
                  disabled={renaming}
                />
                <div className="flex items-center justify-end gap-gutter-xs">
                  <Button
                    type="button"
                    variant="tertiary"
                    size="sm"
                    onClick={closeRenameForm}
                    disabled={renaming}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={renaming || !renameName.trim()}
                  >
                    Save
                  </Button>
                </div>
              </form>
            ) : (
              <div
                className={cn(
                  "group flex items-center gap-0.5 rounded-sm",
                  isDragging && "opacity-50",
                  dropState === "valid" && "ring-2 ring-primary/60 bg-primary/10",
                  dropState === "invalid" && "ring-2 ring-error/60 bg-error-container/40",
                )}
              >
                {hasChildren ? (
                  <button
                    type="button"
                    aria-label={`${expanded ? "Collapse" : "Expand"} ${collection.name}`}
                    aria-expanded={expanded}
                    onClick={() => toggleCollectionExpanded(collection.id)}
                    className="w-5 h-6 rounded-sm inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <Icon icon={expanded ? ChevronDown : ChevronRight} size="xs" />
                  </button>
                ) : (
                  <span aria-hidden="true" className="w-5 h-6 shrink-0" />
                )}
                <button
                  type="button"
                  onClick={() => onSelectCollection(collection.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex-1 min-w-0 px-gutter-sm py-1.5 rounded-sm flex items-center gap-gutter-sm transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                    isActive
                      ? "bg-surface-container text-on-surface"
                      : "text-on-surface-variant hover:bg-surface-container/70 hover:text-on-surface",
                  )}
                >
                  <Icon
                    icon={FolderOpen}
                    size="sm"
                    className={isActive ? "text-primary" : undefined}
                  />
                  <span className="font-ui text-ui-md truncate">{collection.name}</span>
                </button>
                <CollectionOptionsMenu
                  collection={collection}
                  canCreateInside={canCreateInside}
                  onRename={openRenameForm}
                  onCreateInside={(target) => openCreationForm(target.id)}
                  onMove={openMoveModal}
                  onDelete={setDeletingCollection}
                  registerTrigger={registerCollectionTrigger}
                />
                {canCreateInside ? (
                  <button
                    type="button"
                    aria-label={`New Collection Inside ${collection.name}`}
                    title="New Collection Inside"
                    onClick={() => openCreationForm(collection.id)}
                    className="w-5 h-5 rounded-sm inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-primary shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <Icon icon={Plus} size="xs" />
                  </button>
                ) : null}
              </div>
            )}
          </fieldset>
          {hasChildren && expanded ? (
            <ul
              className={cn(
                "m-0 list-none flex flex-col gap-0.5",
                depth < MAX_COLLECTION_INDENT_STEPS ? "pl-gutter-md" : "pl-0",
              )}
            >
              {renderCollectionNodes(children, depth + 1)}
            </ul>
          ) : null}
          {isCreatingInside && canCreateInside ? (
            <form
              onSubmit={(event) => void handleSubmit(event)}
              className={cn(
                "flex items-center gap-gutter-xs pt-gutter-xs pb-gutter-xs",
                depth < MAX_COLLECTION_INDENT_STEPS ? "pl-gutter-md pr-gutter-xs" : "px-gutter-xs",
              )}
            >
              <input
                ref={creationInputRef}
                aria-label="Collection name"
                placeholder="New Collection Inside…"
                value={collectionName}
                onChange={(event) => setCollectionName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    closeCreationForm();
                  }
                }}
                disabled={submitting}
                className="min-w-0 flex-1 rounded-sm border border-outline-variant bg-surface-container-low px-2 py-0.5 font-ui text-ui-md text-on-surface placeholder:text-outline transition-colors duration-state-change ease-state-change focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed"
              />
              <button
                type="button"
                aria-label="Cancel"
                title="Cancel"
                onClick={closeCreationForm}
                disabled={submitting}
                className="w-6 h-6 rounded-sm inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
              >
                <Icon icon={X} size="xs" />
              </button>
              <button
                type="submit"
                aria-label="Create"
                title="Create"
                disabled={submitting || !collectionName.trim()}
                className="w-6 h-6 rounded-sm inline-flex items-center justify-center bg-primary text-on-primary shrink-0 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary"
              >
                <Icon icon={Check} size="xs" />
              </button>
            </form>
          ) : null}
        </li>
      );
    });

  const currentMoveParentId = movingCollection?.parentId ?? null;
  const canMoveToTopLevel =
    !movingCollection ||
    currentMoveParentId === null ||
    canMoveCollectionToParent(collections, movingCollection.id, null);
  const selectedMoveDestinationAllowed =
    !movingCollection ||
    moveDestination === currentMoveParentId ||
    canMoveCollectionToParent(collections, movingCollection.id, moveDestination);
  const topLevelMoveDisabled = moving || !canMoveToTopLevel;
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
        "relative z-20 h-full shrink-0 border-r border-outline-variant bg-surface-low flex flex-col justify-between overflow-hidden pt-10 transition-all duration-state-change ease-state-change",
        collapsed ? "w-16" : "w-64",
      )}
    >
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-10 [-webkit-app-region:drag]" />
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
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="w-7 h-7 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary [-webkit-app-region:no-drag]"
        >
          <Icon icon={collapsed ? ChevronRight : ChevronLeft} size="sm" />
        </button>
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
            <button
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
            </button>

            {libraryOpen ? (
              <div className="pl-gutter-md pt-gutter-xs pb-gutter-xs flex flex-col gap-gutter-xs">
                <button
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
                </button>

                <div className="pt-gutter-xs flex flex-col gap-0.5">
                  <div className="px-gutter-sm py-1 flex items-center justify-between gap-gutter-xs">
                    <span className="font-label text-label-sm uppercase text-on-surface-variant">
                      Collections
                    </span>
                    <button
                      type="button"
                      aria-label="New collection"
                      onClick={() => openCreationForm(null)}
                      className="w-6 h-6 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Icon icon={Plus} size="sm" />
                    </button>
                  </div>

                  {collections.length === 0 && !creatingCollection ? (
                    <div className="px-gutter-sm py-1.5 rounded-sm border border-dashed border-outline-variant flex items-center justify-between gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface-variant">
                        No collections yet
                      </span>
                      <button
                        type="button"
                        onClick={() => openCreationForm(null)}
                        className="font-label text-label-md text-primary hover:underline cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  ) : null}

                  {draggingCollectionId ? (
                    <fieldset
                      aria-label="Top level drop target"
                      data-drop-target={topLevelDropState ?? undefined}
                      onDragOver={handleTopLevelDragOver}
                      onDragLeave={handleTopLevelDragLeave}
                      onDrop={handleTopLevelDrop}
                      className={cn(
                        "m-0 min-w-0 px-gutter-sm py-1 rounded-sm border border-dashed flex items-center gap-gutter-sm font-label text-label-md transition-colors duration-state-change",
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

                  {collectionTree.length > 0 ? (
                    <ul
                      aria-label="Collections"
                      className="m-0 p-0 list-none flex flex-col gap-0.5"
                    >
                      {renderCollectionNodes(collectionTree, 0)}
                    </ul>
                  ) : null}

                  {creatingCollection && creatingParentId === null ? (
                    <form
                      onSubmit={(event) => void handleSubmit(event)}
                      className="flex flex-col gap-gutter-xs pt-gutter-xs px-gutter-xs"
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
                        <Button
                          variant="tertiary"
                          size="sm"
                          onClick={closeCreationForm}
                          disabled={submitting}
                        >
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
            ) : null}
            <button
              type="button"
              onClick={onOpenVoiceDesign}
              aria-current={activeRoute === "voice-design" ? "page" : undefined}
              className={cn(
                "w-full px-gutter-sm py-2 rounded-default flex items-center gap-gutter-sm font-label text-label-lg transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                activeRoute === "voice-design"
                  ? "bg-primary text-on-primary"
                  : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface",
              )}
            >
              <Icon icon={Mic} size="md" />
              <span className="truncate">Voice Design</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-gutter-xs">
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
        <button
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
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label={hasUpdateAvailable ? "Settings — update available" : "Settings"}
          title={hasUpdateAvailable ? "Settings — update available" : undefined}
          aria-current={settingsOpen ? "page" : undefined}
          className={cn(
            "flex items-center gap-gutter-sm rounded-default text-left font-label text-label-lg transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
            collapsed ? "h-9 w-9 justify-center p-0" : "w-full px-gutter-sm py-2",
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
        </button>
      </div>

      {movingCollection ? (
        <Modal
          open
          onOpenChange={(open) => {
            if (!open && !moving) {
              closeMoveModal();
            }
          }}
          aria-label={`Move Collection ${movingCollection.name}`}
          closeOnEscape={!moving}
          closeOnBackdropClick={!moving}
        >
          <div className="flex flex-col gap-gutter-xs">
            <Text as="h3" variant="title-md">
              Move Collection…
            </Text>
            <Text variant="ui-md" tone="muted">
              Choose a new parent for {movingCollection.name}.
            </Text>
          </div>
          <div
            role="radiogroup"
            aria-label="Destination collection"
            className="tq-nested-card p-2 bg-surface-container-lowest/80 dark:bg-surface-container-low/80 flex flex-col gap-0.5"
          >
            <label
              title={
                canMoveToTopLevel
                  ? undefined
                  : `Collections can be nested up to ${MAX_COLLECTION_DEPTH} levels.`
              }
              className={cn(
                "w-full px-2.5 py-1.5 rounded-sm flex items-center justify-between gap-gutter-sm text-left transition-colors duration-state-change focus-within:outline-2 focus-within:outline-primary",
                moveDestination === null
                  ? "bg-primary/10 text-on-surface"
                  : "text-on-surface-variant",
                topLevelMoveDisabled
                  ? "opacity-60 cursor-not-allowed"
                  : "hover:bg-surface-container cursor-pointer",
              )}
            >
              <input
                type="radio"
                name={moveDestinationGroupName}
                value=""
                checked={moveDestination === null}
                onChange={() => {
                  if (canMoveToTopLevel) {
                    setMoveDestination(null);
                  }
                }}
                disabled={topLevelMoveDisabled}
                className="sr-only"
              />
              <span className="flex items-center gap-gutter-sm min-w-0">
                <Icon
                  icon={Folder}
                  size="sm"
                  className={moveDestination === null ? "text-primary" : undefined}
                />
                <span className="font-ui text-ui-md truncate">Top level</span>
              </span>
              {moveDestination === null ? (
                <Icon icon={Check} size="xs" className="text-primary shrink-0" />
              ) : null}
            </label>
            <ul className="m-0 p-0 list-none flex flex-col gap-0.5">
              {renderDestinationNodes(collectionTree, 0)}
            </ul>
          </div>
          {moveError ? (
            <div
              role="alert"
              className="px-3 py-2 rounded-default bg-error-container/70 border border-error/30 flex items-center gap-2"
            >
              <Icon icon={AlertCircle} size="xs" className="text-error shrink-0" />
              <span className="font-ui text-[12px] text-on-error-container">
                Unable to move Collection.
              </span>
            </div>
          ) : null}
          <div className="flex items-center justify-end gap-gutter-sm">
            <Button variant="tertiary" onClick={closeMoveModal} disabled={moving}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={
                moving || moveDestination === currentMoveParentId || !selectedMoveDestinationAllowed
              }
              onClick={() => void handleConfirmMove()}
            >
              {moving ? "Moving…" : "Move"}
            </Button>
          </div>
        </Modal>
      ) : null}

      {deletingCollection ? (
        <Modal
          open
          onOpenChange={(open) => {
            if (!open && !deleting) {
              setDeletingCollection(null);
            }
          }}
          role="alertdialog"
          aria-label="Delete Collection"
          closeOnEscape={!deleting}
          closeOnBackdropClick={!deleting}
        >
          <div className="flex items-start gap-gutter-sm">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-full bg-error-container text-error flex items-center justify-center shrink-0"
            >
              <Icon icon={Trash2} size="sm" />
            </span>
            <div className="flex flex-col gap-gutter-xs">
              <Text as="h3" variant="title-md">
                Delete &ldquo;{deletingCollection.name}&rdquo;?
              </Text>
              <Text variant="ui-md" tone="muted">
                {deleteBody}
              </Text>
            </div>
          </div>
          <div className="flex items-center justify-end gap-gutter-sm">
            <Button
              variant="tertiary"
              disabled={deleting}
              onClick={() => setDeletingCollection(null)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              Delete
            </Button>
          </div>
        </Modal>
      ) : null}
    </aside>
  );
}
