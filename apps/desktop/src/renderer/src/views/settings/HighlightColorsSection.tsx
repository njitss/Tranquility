import { Button, ChevronRight, Icon, Palette, cn } from "@tranquility/design-system";
import {
  DEFAULT_HIGHLIGHT_COLOR,
  DEFAULT_HIGHLIGHT_PALETTE,
  type HighlightPaletteEntry,
  type LibraryRepository,
  MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES,
  normalizeHexColor,
  resolveLastHighlightColor,
} from "@tranquility/shared";
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { DeleteHighlightColorDialog } from "./DeleteHighlightColorDialog.js";
import { HighlightColorAddForm } from "./HighlightColorForm.js";
import { HighlightColorRow } from "./HighlightColorRow.js";
import { getLowContrastWarningLines } from "./highlightColorContrast.js";

export { getLowContrastWarningLines } from "./highlightColorContrast.js";

export type HighlightColorsRepository = Pick<
  LibraryRepository,
  | "listHighlightPalette"
  | "createHighlightPaletteEntry"
  | "updateHighlightPaletteEntry"
  | "deleteHighlightPaletteEntry"
>;

export interface HighlightColorsSectionProps {
  repository: HighlightColorsRepository;
  lastHighlightColor?: string;
  onUpdateLastHighlightColor?: (colorId: string) => Promise<void> | void;
  searchActive?: boolean;
}

interface DeletePrompt {
  entry: HighlightPaletteEntry;
  highlightCount: number;
}

type LoadState = "loading" | "ready" | "error";
type TextErrorField = "name" | "hex";
type FormError = { field: TextErrorField | "operation"; message: string };
type FocusRequest =
  | { kind: "addName" }
  | { kind: "addHex" }
  | { kind: "addButton" }
  | { kind: "editName" }
  | { kind: "editHex" }
  | { kind: "editButton"; id: string }
  | { kind: "deleteButton"; id: string }
  | null;

export const HIGHLIGHT_COLOR_NAME_ERRORS = {
  empty: "Enter a color name.",
  tooLong: "Color names can be up to 40 characters.",
  duplicate: "A highlight color with this name already exists.",
} as const;
export const HIGHLIGHT_COLOR_HEX_ERROR = "Enter a 6-digit hex color like #3A7D44.";
export const HIGHLIGHT_COLOR_ADD_ERROR = "Couldn’t add this color. Try again.";
export const HIGHLIGHT_COLOR_SAVE_ERROR = "Couldn’t save this color. Try again.";
export const HIGHLIGHT_COLOR_DELETE_ERROR = "Couldn’t delete this color. Try again.";

const DEFAULT_ADD_COLOR: string =
  DEFAULT_HIGHLIGHT_PALETTE.find((entry) => entry.id === DEFAULT_HIGHLIGHT_COLOR)?.color ??
  DEFAULT_HIGHLIGHT_PALETTE[0].color;

function sortPaletteEntries(entries: readonly HighlightPaletteEntry[]): HighlightPaletteEntry[] {
  return entries
    .filter((entry) => (entry as { deletedAt?: string | null }).deletedAt == null)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function defaultPickColor(
  entries: readonly HighlightPaletteEntry[],
  lastHighlightColor: string | undefined,
): string {
  const resolved = resolveLastHighlightColor(
    lastHighlightColor ?? DEFAULT_HIGHLIGHT_COLOR,
    entries,
  );
  return resolved.entry?.color ?? DEFAULT_ADD_COLOR;
}

function validateColorName(
  rawName: string,
  entries: readonly HighlightPaletteEntry[],
  excludeId?: string,
): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return HIGHLIGHT_COLOR_NAME_ERRORS.empty;
  }
  if (Array.from(trimmed).length > 40) {
    return HIGHLIGHT_COLOR_NAME_ERRORS.tooLong;
  }
  const normalized = trimmed.toLowerCase();
  if (
    entries.some(
      (entry) => entry.id !== excludeId && entry.name.trim().toLowerCase() === normalized,
    )
  ) {
    return HIGHLIGHT_COLOR_NAME_ERRORS.duplicate;
  }
  return null;
}

function computeNextDestinationId(
  sourceId: string,
  orderedEntries: readonly HighlightPaletteEntry[],
): string | null {
  const sourceIndex = orderedEntries.findIndex((entry) => entry.id === sourceId);
  if (sourceIndex === -1 || orderedEntries.length <= 1) {
    return null;
  }
  for (let offset = 1; offset < orderedEntries.length; offset += 1) {
    const candidate = orderedEntries[(sourceIndex + offset) % orderedEntries.length];
    if (candidate && candidate.id !== sourceId) {
      return candidate.id;
    }
  }
  return null;
}

export function HighlightColorsSection({
  repository,
  lastHighlightColor,
  onUpdateLastHighlightColor,
  searchActive = false,
}: HighlightColorsSectionProps) {
  const baseId = useId();
  const triggerId = `${baseId}-trigger`;
  const panelId = `${baseId}-panel`;
  const addNameErrorId = `${baseId}-add-name-error`;
  const addHexErrorId = `${baseId}-add-hex-error`;
  const addButtonId = `${baseId}-add-color-button`;
  const deleteTitleId = `${baseId}-delete-title`;
  const deleteDescriptionId = `${baseId}-delete-description`;
  const reassignGroupName = `${baseId}-reassign-target`;
  const [expanded, setExpanded] = useState(false);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [entries, setEntries] = useState<HighlightPaletteEntry[]>([]);
  const [addHexInput, setAddHexInput] = useState<string>(DEFAULT_ADD_COLOR);
  const [addName, setAddName] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<FormError | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editHexInput, setEditHexInput] = useState("");
  const [editingSaving, setEditingSaving] = useState(false);
  const [editError, setEditError] = useState<FormError | null>(null);
  const [deletingRowId, setDeletingRowId] = useState<string | null>(null);
  const [listActionError, setListActionError] = useState<string | null>(null);
  const [deletePrompt, setDeletePrompt] = useState<DeletePrompt | null>(null);
  const [reassignTargetId, setReassignTargetId] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest>(null);
  const mountedRef = useRef(true);
  const loadRequestSeqRef = useRef(0);
  const lastHighlightColorRef = useRef(lastHighlightColor);
  lastHighlightColorRef.current = lastHighlightColor;
  const addNameRef = useRef<HTMLInputElement | null>(null);
  const addHexRef = useRef<HTMLInputElement | null>(null);
  const editNameRef = useRef<HTMLInputElement | null>(null);
  const editHexRef = useRef<HTMLInputElement | null>(null);
  const deleteCancelRef = useRef<HTMLButtonElement | null>(null);
  const editButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const deleteButtonRefs = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!focusRequest) {
      return;
    }
    const focusAddColorControl = () => {
      const button = document.getElementById(addButtonId);
      if (button instanceof HTMLButtonElement && !button.disabled) {
        button.focus();
      } else if (addNameRef.current && !addNameRef.current.disabled) {
        addNameRef.current.focus();
      }
    };
    if (focusRequest.kind === "addName") {
      addNameRef.current?.focus();
    } else if (focusRequest.kind === "addHex") {
      addHexRef.current?.focus();
    } else if (focusRequest.kind === "addButton") {
      focusAddColorControl();
    } else if (focusRequest.kind === "editName") {
      editNameRef.current?.focus();
    } else if (focusRequest.kind === "editHex") {
      editHexRef.current?.focus();
    } else if (focusRequest.kind === "editButton") {
      editButtonRefs.current.get(focusRequest.id)?.focus();
    } else if (focusRequest.kind === "deleteButton") {
      const target = deleteButtonRefs.current.get(focusRequest.id);
      if (target && !target.disabled) {
        target.focus();
      } else {
        focusAddColorControl();
      }
    }
    setFocusRequest(null);
  }, [focusRequest, addButtonId]);

  const sortedEntries = useMemo(() => sortPaletteEntries(entries), [entries]);
  const activeCount = sortedEntries.length;
  const capReached = activeCount >= MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES;
  const addDisabled = loadState !== "ready" || capReached || adding;
  const normalizedAddHex = normalizeHexColor(addHexInput);
  const addWarningLines = useMemo(
    () => (normalizedAddHex ? getLowContrastWarningLines(normalizedAddHex) : []),
    [normalizedAddHex],
  );
  const normalizedEditHex = normalizeHexColor(editHexInput);
  const editWarningLines = useMemo(
    () => (normalizedEditHex ? getLowContrastWarningLines(normalizedEditHex) : []),
    [normalizedEditHex],
  );

  const isExpanded = expanded || searchActive;

  const loadPalette = () => {
    const seq = ++loadRequestSeqRef.current;
    setLoadState("loading");
    void repository
      .listHighlightPalette()
      .then((nextEntries) => {
        if (!mountedRef.current || loadRequestSeqRef.current !== seq) {
          return;
        }
        const sorted = sortPaletteEntries(nextEntries);
        setEntries(sorted);
        setAddHexInput(defaultPickColor(sorted, lastHighlightColorRef.current).toUpperCase());
        setLoadState("ready");
      })
      .catch(() => {
        if (mountedRef.current && loadRequestSeqRef.current === seq) {
          setLoadState("error");
        }
      });
  };

  useEffect(() => {
    let active = true;
    const seq = ++loadRequestSeqRef.current;
    setEntries([]);
    setLoadState("loading");
    // Defer the fetch a microtask so sibling Settings sections can issue their initial
    // Library requests first without changing observable UI behavior.
    queueMicrotask(() => {
      if (!active || !mountedRef.current || loadRequestSeqRef.current !== seq) {
        return;
      }
      void repository
        .listHighlightPalette()
        .then((nextEntries) => {
          if (!active || !mountedRef.current || loadRequestSeqRef.current !== seq) {
            return;
          }
          const sorted = sortPaletteEntries(nextEntries);
          setEntries(sorted);
          setAddHexInput(defaultPickColor(sorted, lastHighlightColorRef.current).toUpperCase());
          setLoadState("ready");
        })
        .catch(() => {
          if (active && mountedRef.current && loadRequestSeqRef.current === seq) {
            setLoadState("error");
          }
        });
    });
    return () => {
      active = false;
    };
  }, [repository]);

  const handleAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (addDisabled) {
      return;
    }
    const nameError = validateColorName(addName, sortedEntries);
    if (nameError) {
      setAddError({ field: "name", message: nameError });
      setFocusRequest({ kind: "addName" });
      return;
    }
    const normalizedHex = normalizeHexColor(addHexInput);
    if (!normalizedHex) {
      setAddError({ field: "hex", message: HIGHLIGHT_COLOR_HEX_ERROR });
      setFocusRequest({ kind: "addHex" });
      return;
    }
    setAddError(null);
    setStatusMessage(null);
    setAdding(true);
    try {
      const created = await repository.createHighlightPaletteEntry({
        name: addName.trim(),
        color: normalizedHex,
      });
      if (!mountedRef.current) {
        return;
      }
      const nextEntries = sortPaletteEntries([...sortedEntries, created]);
      setEntries(nextEntries);
      setAddName("");
      setAddHexInput(defaultPickColor(nextEntries, lastHighlightColor).toUpperCase());
      setStatusMessage("Highlight color added.");
      setFocusRequest({ kind: "addName" });
    } catch {
      if (mountedRef.current) {
        setAddError({ field: "operation", message: HIGHLIGHT_COLOR_ADD_ERROR });
      }
    } finally {
      if (mountedRef.current) {
        setAdding(false);
      }
    }
  };

  const startEditing = (entry: HighlightPaletteEntry) => {
    if (editingSaving) {
      return;
    }
    setEditingId(entry.id);
    setEditName(entry.name);
    setEditHexInput(entry.color.toUpperCase());
    setEditError(null);
    setStatusMessage(null);
    setFocusRequest({ kind: "editName" });
  };

  const cancelEditing = () => {
    if (editingSaving || !editingId) {
      return;
    }
    const id = editingId;
    setEditingId(null);
    setEditError(null);
    setFocusRequest({ kind: "editButton", id });
  };

  const handleEditSubmit = async (
    event: FormEvent<HTMLFormElement>,
    entry: HighlightPaletteEntry,
  ) => {
    event.preventDefault();
    if (editingSaving) {
      return;
    }
    const nameError = validateColorName(editName, sortedEntries, entry.id);
    if (nameError) {
      setEditError({ field: "name", message: nameError });
      setFocusRequest({ kind: "editName" });
      return;
    }
    const normalizedHex = normalizeHexColor(editHexInput);
    if (!normalizedHex) {
      setEditError({ field: "hex", message: HIGHLIGHT_COLOR_HEX_ERROR });
      setFocusRequest({ kind: "editHex" });
      return;
    }
    setEditError(null);
    setStatusMessage(null);
    setEditingSaving(true);
    try {
      const updated = await repository.updateHighlightPaletteEntry(entry.id, {
        name: editName.trim(),
        color: normalizedHex,
      });
      if (!mountedRef.current) {
        return;
      }
      const nextEntries = sortPaletteEntries(
        sortedEntries.map((item) => (item.id === entry.id ? updated : item)),
      );
      setEntries(nextEntries);
      setEditingId(null);
      setEditError(null);
      setStatusMessage("Highlight color saved.");
      setFocusRequest({ kind: "editButton", id: entry.id });
    } catch {
      if (mountedRef.current) {
        setEditError({ field: "operation", message: HIGHLIGHT_COLOR_SAVE_ERROR });
      }
    } finally {
      if (mountedRef.current) {
        setEditingSaving(false);
      }
    }
  };

  const updateLastHighlightColorBestEffort = (targetId: string) => {
    if (!onUpdateLastHighlightColor) {
      return;
    }
    try {
      const result = onUpdateLastHighlightColor(targetId);
      if (result && typeof (result as { then?: unknown }).then === "function") {
        void Promise.resolve(result).catch(() => {});
      }
    } catch {
      // Best-effort follow-up only; palette mutations already succeeded.
    }
  };

  const applyDeletion = (
    entry: HighlightPaletteEntry,
    destinationId: string | undefined,
    message: string,
  ) => {
    const remaining = sortPaletteEntries(sortedEntries.filter((item) => item.id !== entry.id));
    const deletedIndex = sortedEntries.findIndex((item) => item.id === entry.id);
    const nextEntry = deletedIndex >= 0 ? sortedEntries[deletedIndex + 1] : undefined;
    setEntries(remaining);
    if (editingId === entry.id) {
      setEditingId(null);
      setEditError(null);
    }
    setListActionError(null);
    setStatusMessage(message);
    const currentLast = lastHighlightColor ?? DEFAULT_HIGHLIGHT_COLOR;
    if (currentLast === entry.id) {
      const targetId = destinationId ?? remaining[0]?.id;
      if (targetId) {
        updateLastHighlightColorBestEffort(targetId);
      }
    }
    if (nextEntry) {
      setFocusRequest({ kind: "deleteButton", id: nextEntry.id });
    } else {
      setFocusRequest({ kind: "addButton" });
    }
  };

  const closeDeletePrompt = () => {
    if (deleteBusy) {
      return;
    }
    const sourceId = deletePrompt?.entry.id;
    setDeletePrompt(null);
    setDeleteError(null);
    if (sourceId) {
      setFocusRequest({ kind: "deleteButton", id: sourceId });
    }
  };

  const handleDeleteClick = async (entry: HighlightPaletteEntry) => {
    if (activeCount <= 1 || deletingRowId || deleteBusy) {
      return;
    }
    setDeletingRowId(entry.id);
    setListActionError(null);
    setStatusMessage(null);
    try {
      const result = await repository.deleteHighlightPaletteEntry(entry.id);
      if (!mountedRef.current) {
        return;
      }
      if (result.status === "in-use") {
        const destinationId = computeNextDestinationId(entry.id, sortedEntries);
        if (!destinationId) {
          setListActionError(HIGHLIGHT_COLOR_DELETE_ERROR);
          return;
        }
        setReassignTargetId(destinationId);
        setDeleteError(null);
        setDeletePrompt({ entry, highlightCount: result.highlightCount });
        return;
      }
      if (result.status === "deleted" || result.status === "reassigned") {
        applyDeletion(entry, undefined, "Highlight color deleted.");
        return;
      }
      setListActionError(HIGHLIGHT_COLOR_DELETE_ERROR);
    } catch {
      if (mountedRef.current) {
        setListActionError(HIGHLIGHT_COLOR_DELETE_ERROR);
      }
    } finally {
      if (mountedRef.current) {
        setDeletingRowId(null);
      }
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletePrompt || deleteBusy) {
      return;
    }
    const { entry } = deletePrompt;
    const destinationId = reassignTargetId;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const result = await repository.deleteHighlightPaletteEntry(entry.id, {
        reassignTo: destinationId,
      });
      if (!mountedRef.current) {
        return;
      }
      if (result.status === "reassigned") {
        const destinationName =
          sortedEntries.find((item) => item.id === destinationId)?.name ?? destinationId;
        setDeletePrompt(null);
        applyDeletion(
          entry,
          destinationId,
          `Highlight color deleted and its Highlights moved to “${destinationName}”.`,
        );
      } else if (result.status === "deleted") {
        setDeletePrompt(null);
        applyDeletion(entry, undefined, "Highlight color deleted.");
      } else {
        setDeleteError(HIGHLIGHT_COLOR_DELETE_ERROR);
      }
    } catch {
      if (mountedRef.current) {
        setDeleteError(HIGHLIGHT_COLOR_DELETE_ERROR);
      }
    } finally {
      if (mountedRef.current) {
        setDeleteBusy(false);
      }
    }
  };

  const addNameInvalid = addError?.field === "name";
  const addHexInvalid = addError?.field === "hex";
  const remainingDeleteEntries = deletePrompt
    ? sortedEntries.filter((entry) => entry.id !== deletePrompt.entry.id)
    : [];

  return (
    <div
      data-testid="highlight-colors-subsection"
      className="flex flex-col gap-2 border-t border-outline-variant/60 px-2 py-1.5"
    >
      <div className="flex flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <Button
            size="unstyled"
            variant="utility"
            id={triggerId}
            type="button"
            aria-expanded={isExpanded}
            aria-controls={panelId}
            onClick={() => setExpanded((prev) => !prev)}
            className="self-start rounded-default px-1.5 py-1 -ml-1.5 flex items-center gap-1.5 text-left hover:bg-surface-container-low/70 transition-colors duration-state-change group min-w-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Icon
              icon={Palette}
              size="xs"
              className="text-on-surface-variant group-hover:text-primary shrink-0"
            />
            <span className="font-label text-label-md leading-tight font-semibold text-on-surface truncate">
              Highlight Colors
            </span>
            <span
              data-testid="highlight-colors-count"
              className="font-mono text-mono-sm tabular-nums text-on-surface-variant"
            >
              {`${activeCount} / ${MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES}`}
            </span>
            <Icon
              icon={ChevronRight}
              size="sm"
              className={cn(
                "text-on-surface-variant shrink-0 transition-transform duration-state-change",
                isExpanded && "rotate-90",
              )}
            />
          </Button>
          <InfoTooltip label="About Highlight Colors">
            <span>Manage the highlight palette used across your Library and EPUB Reader.</span>
          </InfoTooltip>
        </div>
        <p className="m-0 font-ui text-ui-sm text-on-surface-variant">
          Manage the highlight palette used across your Library and EPUB Reader.
        </p>
      </div>

      <section
        id={panelId}
        aria-labelledby={triggerId}
        hidden={!isExpanded}
        data-testid="highlight-colors-panel"
        className="flex flex-col gap-2 pt-1"
      >
        <HighlightColorAddForm
          addName={addName}
          addHexInput={addHexInput}
          normalizedAddHex={normalizedAddHex}
          defaultAddColor={DEFAULT_ADD_COLOR}
          adding={adding}
          addDisabled={addDisabled}
          addError={addError}
          addWarningLines={addWarningLines}
          addNameErrorId={addNameErrorId}
          addHexErrorId={addHexErrorId}
          addButtonId={addButtonId}
          addNameRef={addNameRef}
          addHexRef={addHexRef}
          onAddNameChange={setAddName}
          onAddHexChange={setAddHexInput}
          onClearError={() => {
            if (addError) {
              setAddError(null);
            }
          }}
          onSubmit={handleAdd}
        />

        {loadState === "loading" ? (
          <output aria-busy="true" className="font-ui text-label-md text-on-surface-variant">
            Loading highlight colors…
          </output>
        ) : null}

        {loadState === "error" ? (
          <div className="flex items-center gap-2">
            <p role="alert" className="m-0 font-ui text-label-md text-error">
              Couldn’t load highlight colors.
            </p>
            <Button variant="utility" size="sm" onClick={loadPalette}>
              Try Again
            </Button>
          </div>
        ) : null}

        {loadState === "ready" && activeCount === 0 ? (
          <p className="m-0 font-ui text-label-md text-on-surface-variant">
            No highlight colors available.
          </p>
        ) : null}

        {loadState === "ready" && activeCount > 0 ? (
          <ul
            aria-label="Highlight colors"
            className="m-0 p-0 list-none rounded-default bg-surface-container-low/70 border border-outline-variant/60 divide-y divide-outline-variant/50"
          >
            {sortedEntries.map((entry) => (
              <HighlightColorRow
                key={entry.id}
                entry={entry}
                baseId={baseId}
                activeCount={activeCount}
                editing={editingId === entry.id}
                deletingRowId={deletingRowId}
                editName={editName}
                editHexInput={editHexInput}
                normalizedEditHex={normalizedEditHex}
                editingSaving={editingSaving}
                editError={editError}
                editWarningLines={editWarningLines}
                editNameRef={editNameRef}
                editHexRef={editHexRef}
                onEditNameChange={setEditName}
                onEditHexChange={setEditHexInput}
                onClearEditError={() => {
                  if (editError) {
                    setEditError(null);
                  }
                }}
                onCancelEditing={cancelEditing}
                onEditSubmit={(event, target) => void handleEditSubmit(event, target)}
                onStartEditing={startEditing}
                onDeleteClick={(target) => void handleDeleteClick(target)}
                registerEditButton={(id, node) => {
                  if (node) {
                    editButtonRefs.current.set(id, node);
                  } else {
                    editButtonRefs.current.delete(id);
                  }
                }}
                registerDeleteButton={(id, node) => {
                  if (node) {
                    deleteButtonRefs.current.set(id, node);
                  } else {
                    deleteButtonRefs.current.delete(id);
                  }
                }}
              />
            ))}
          </ul>
        ) : null}

        {statusMessage ? (
          <output aria-live="polite" className="font-ui text-label-md text-on-surface-variant">
            {statusMessage}
          </output>
        ) : null}

        {listActionError ? (
          <p role="alert" className="m-0 font-ui text-label-md text-error">
            {listActionError}
          </p>
        ) : null}

        {loadState === "ready" && activeCount === 1 ? (
          <p className="m-0 font-ui text-label-md text-on-surface-variant">
            You need at least one highlight color.
          </p>
        ) : null}

        {loadState === "ready" && capReached ? (
          <p className="m-0 font-ui text-label-md text-on-surface-variant">
            Maximum of {MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES} highlight colors reached.
          </p>
        ) : null}
      </section>

      <DeleteHighlightColorDialog
        deletePrompt={deletePrompt}
        remainingDeleteEntries={remainingDeleteEntries}
        reassignTargetId={reassignTargetId}
        reassignGroupName={reassignGroupName}
        deleteTitleId={deleteTitleId}
        deleteDescriptionId={deleteDescriptionId}
        deleteBusy={deleteBusy}
        deleteError={deleteError}
        deleteCancelRef={deleteCancelRef}
        onReassignTargetChange={(entryId) => {
          setReassignTargetId(entryId);
          if (deleteError) {
            setDeleteError(null);
          }
        }}
        onClearDeleteError={() => setDeleteError(null)}
        onClose={closeDeletePrompt}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
