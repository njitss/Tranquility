import {
  AlertCircle,
  Button,
  ChevronRight,
  Icon,
  Modal,
  Palette,
  PenLine,
  Text,
  Trash2,
  cn,
} from "@tranquility/design-system";
import {
  DEFAULT_HIGHLIGHT_COLOR,
  DEFAULT_HIGHLIGHT_PALETTE,
  type HighlightPaletteEntry,
  type LibraryRepository,
  MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES,
  evaluateHighlightPaletteContrast,
  normalizeHexColor,
  resolveLastHighlightColor,
} from "@tranquility/shared";
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";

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

export function getLowContrastWarningLines(color: string): string[] {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
    return [];
  }
  return evaluateHighlightPaletteContrast(color).failingSurfaces.map((surface) => {
    const ratio = surface.textPasses ? surface.tintContrastRatio : surface.textContrastRatio;
    return `Low contrast on ${surface.label} (${ratio.toFixed(1)}:1). Warnings don’t block changes.`;
  });
}

const iconButtonClass =
  "w-6 h-6 rounded inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary";

const deleteButtonClass =
  "w-6 h-6 rounded inline-flex items-center justify-center text-on-surface-variant hover:bg-error-container/40 hover:text-error transition-colors duration-state-change cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary";

const compactGhostButtonClass =
  "inline-flex items-center justify-center gap-1 rounded-full border-0 bg-transparent px-3 py-1.5 font-label text-label-md text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

const compactNameInputClass =
  "flex-1 min-w-[120px] rounded-default bg-surface-container-lowest border border-outline-variant/80 px-2.5 py-1 font-ui text-label-md text-on-surface placeholder:text-outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed";

const compactHexInputClass =
  "w-20 rounded-default bg-surface-container-lowest border border-outline-variant/80 px-2 py-1 font-mono text-mono-sm uppercase text-on-surface placeholder:text-outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:opacity-55 disabled:cursor-not-allowed";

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
          <button
            id={triggerId}
            type="button"
            aria-expanded={isExpanded}
            aria-controls={panelId}
            onClick={() => setExpanded((prev) => !prev)}
            className="self-start rounded px-1.5 py-1 -ml-1.5 flex items-center gap-1.5 text-left hover:bg-surface-container-low/70 transition-colors duration-state-change group min-w-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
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
          </button>
          <InfoTooltip label="About Highlight Colors">
            <span>Manage the highlight palette used across your Library and EPUB Reader.</span>
          </InfoTooltip>
        </div>
        <p className="m-0 font-ui text-[11px] text-on-surface-variant">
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
        <form
          onSubmit={(event) => void handleAdd(event)}
          aria-busy={adding || undefined}
          className="flex flex-wrap items-center gap-1.5"
        >
          <input
            ref={addNameRef}
            type="text"
            aria-label="Color name"
            placeholder="e.g., Study Blue"
            maxLength={40}
            aria-invalid={addNameInvalid || undefined}
            aria-describedby={addNameInvalid ? addNameErrorId : undefined}
            value={addName}
            onChange={(event) => {
              setAddName(event.target.value);
              if (addError) {
                setAddError(null);
              }
            }}
            disabled={addDisabled}
            className={compactNameInputClass}
          />
          <label
            className="relative w-6 h-6 rounded-full border border-outline-variant/80 shadow-sm cursor-pointer overflow-hidden shrink-0 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary"
            style={{ backgroundColor: normalizedAddHex ?? DEFAULT_ADD_COLOR }}
          >
            <input
              type="color"
              aria-label="Choose highlight color"
              value={normalizedAddHex ?? DEFAULT_ADD_COLOR.toLowerCase()}
              onChange={(event) => {
                setAddHexInput(event.target.value.toUpperCase());
                if (addError) {
                  setAddError(null);
                }
              }}
              disabled={addDisabled}
              className="opacity-0 absolute inset-0 w-full h-full cursor-pointer disabled:cursor-not-allowed"
            />
          </label>
          <input
            ref={addHexRef}
            type="text"
            aria-label="Hex color"
            placeholder="#RRGGBB"
            aria-invalid={addHexInvalid || undefined}
            aria-describedby={addHexInvalid ? addHexErrorId : undefined}
            value={addHexInput}
            onChange={(event) => {
              setAddHexInput(event.target.value);
              if (addError) {
                setAddError(null);
              }
            }}
            disabled={addDisabled}
            className={compactHexInputClass}
          />
          <Button
            id={addButtonId}
            type="submit"
            variant="primary"
            size="sm"
            disabled={addDisabled}
            className="shrink-0"
          >
            {adding ? "Adding…" : "Add color"}
          </Button>
          {addError ? (
            <p
              id={
                addError.field === "name"
                  ? addNameErrorId
                  : addError.field === "hex"
                    ? addHexErrorId
                    : undefined
              }
              role="alert"
              className="m-0 w-full font-ui text-label-md text-error"
            >
              {addError.message}
            </p>
          ) : null}
          {addWarningLines.length > 0 ? (
            <output
              aria-live="polite"
              aria-label={addWarningLines.join(" ")}
              data-testid="add-color-contrast-warnings"
              className="w-full flex flex-col gap-0.5 text-status-warn"
            >
              {addWarningLines.map((line) => (
                <span key={line} className="font-ui text-label-md">
                  {line}
                </span>
              ))}
            </output>
          ) : null}
        </form>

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
            {sortedEntries.map((entry) => {
              if (editingId === entry.id) {
                const editNameInvalid = editError?.field === "name";
                const editHexInvalid = editError?.field === "hex";
                const editNameErrorId = `${baseId}-edit-name-error-${entry.id}`;
                const editHexErrorId = `${baseId}-edit-hex-error-${entry.id}`;
                return (
                  <li
                    key={entry.id}
                    data-testid={`highlight-color-row-${entry.id}`}
                    className="px-2.5 py-1.5"
                  >
                    <form
                      data-testid={`highlight-color-edit-form-${entry.id}`}
                      aria-busy={editingSaving || undefined}
                      onSubmit={(event) => void handleEditSubmit(event, entry)}
                      className="w-full"
                    >
                      <fieldset
                        aria-label={`Edit ${entry.name}`}
                        className="border-0 p-0 m-0 min-w-0 flex flex-wrap items-center gap-1.5"
                      >
                        <input
                          ref={editNameRef}
                          type="text"
                          aria-label="Color name"
                          placeholder="e.g., Study Blue"
                          maxLength={40}
                          aria-invalid={editNameInvalid || undefined}
                          aria-describedby={editNameInvalid ? editNameErrorId : undefined}
                          value={editName}
                          onChange={(event) => {
                            setEditName(event.target.value);
                            if (editError) {
                              setEditError(null);
                            }
                          }}
                          disabled={editingSaving}
                          className={compactNameInputClass}
                        />
                        <label
                          className="relative w-6 h-6 rounded-full border border-outline-variant/80 shadow-sm cursor-pointer overflow-hidden shrink-0 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary"
                          style={{ backgroundColor: normalizedEditHex ?? entry.color }}
                        >
                          <input
                            type="color"
                            aria-label="Choose highlight color"
                            value={normalizedEditHex ?? entry.color.toLowerCase()}
                            onChange={(event) => {
                              setEditHexInput(event.target.value.toUpperCase());
                              if (editError) {
                                setEditError(null);
                              }
                            }}
                            disabled={editingSaving}
                            className="opacity-0 absolute inset-0 w-full h-full cursor-pointer disabled:cursor-not-allowed"
                          />
                        </label>
                        <input
                          ref={editHexRef}
                          type="text"
                          aria-label="Hex color"
                          placeholder="#RRGGBB"
                          aria-invalid={editHexInvalid || undefined}
                          aria-describedby={editHexInvalid ? editHexErrorId : undefined}
                          value={editHexInput}
                          onChange={(event) => {
                            setEditHexInput(event.target.value);
                            if (editError) {
                              setEditError(null);
                            }
                          }}
                          disabled={editingSaving}
                          className={compactHexInputClass}
                        />
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={cancelEditing}
                            disabled={editingSaving}
                            className={compactGhostButtonClass}
                          >
                            Cancel
                          </button>
                          <Button
                            type="submit"
                            variant="primary"
                            size="sm"
                            disabled={editingSaving}
                          >
                            {editingSaving ? "Saving…" : "Save"}
                          </Button>
                        </div>
                        {editError ? (
                          <p
                            id={
                              editError.field === "name"
                                ? editNameErrorId
                                : editError.field === "hex"
                                  ? editHexErrorId
                                  : undefined
                            }
                            role="alert"
                            className="m-0 w-full font-ui text-label-md text-error"
                          >
                            {editError.message}
                          </p>
                        ) : null}
                        {editWarningLines.length > 0 ? (
                          <output
                            aria-live="polite"
                            aria-label={editWarningLines.join(" ")}
                            data-testid={`edit-color-contrast-warnings-${entry.id}`}
                            className="w-full flex flex-col gap-0.5 text-status-warn"
                          >
                            {editWarningLines.map((line) => (
                              <span key={line} className="font-ui text-label-md">
                                {line}
                              </span>
                            ))}
                          </output>
                        ) : null}
                      </fieldset>
                    </form>
                  </li>
                );
              }

              const warnings = getLowContrastWarningLines(entry.color);
              const warningText = warnings.join(" ");
              return (
                <li
                  key={entry.id}
                  data-testid={`highlight-color-row-${entry.id}`}
                  className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0 border border-outline-variant/60"
                      style={{ backgroundColor: entry.color }}
                      aria-hidden="true"
                    />
                    <span className="font-label text-label-md font-medium text-on-surface truncate">
                      {entry.name}
                    </span>
                    <span className="font-mono text-mono-sm text-on-surface-variant">
                      {entry.color.toLowerCase()}
                    </span>
                    {warnings.length > 0 ? (
                      <output
                        aria-live="polite"
                        aria-label={warningText}
                        title={warningText}
                        data-testid={`highlight-color-warning-${entry.id}`}
                        className="inline-flex items-center text-status-warn cursor-help shrink-0"
                      >
                        <Icon icon={AlertCircle} size="xs" />
                        <span className="sr-only">{warningText}</span>
                      </output>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      ref={(node) => {
                        if (node) {
                          editButtonRefs.current.set(entry.id, node);
                        } else {
                          editButtonRefs.current.delete(entry.id);
                        }
                      }}
                      type="button"
                      title="Edit color"
                      aria-label={`Edit ${entry.name}`}
                      onClick={() => startEditing(entry)}
                      className={iconButtonClass}
                    >
                      <Icon icon={PenLine} size="xs" />
                    </button>
                    <button
                      ref={(node) => {
                        if (node) {
                          deleteButtonRefs.current.set(entry.id, node);
                        } else {
                          deleteButtonRefs.current.delete(entry.id);
                        }
                      }}
                      type="button"
                      title="Delete color"
                      aria-label={`Delete ${entry.name}`}
                      disabled={activeCount <= 1 || deletingRowId === entry.id}
                      onClick={() => void handleDeleteClick(entry)}
                      className={deleteButtonClass}
                    >
                      <Icon icon={Trash2} size="xs" />
                    </button>
                  </div>
                </li>
              );
            })}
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

      <Modal
        open={deletePrompt !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            closeDeletePrompt();
          }
        }}
        role="alertdialog"
        aria-labelledby={deleteTitleId}
        aria-describedby={deleteDescriptionId}
        aria-busy={deleteBusy || undefined}
        initialFocusRef={deleteCancelRef}
        closeOnEscape={!deleteBusy}
        closeOnBackdropClick={!deleteBusy}
        className="max-w-sm gap-gutter-sm"
      >
        {deletePrompt ? (
          <div className="flex flex-col gap-gutter-sm">
            <Text as="h2" id={deleteTitleId} variant="title-md">
              {`Delete “${deletePrompt.entry.name}”?`}
            </Text>
            <Text id={deleteDescriptionId} variant="ui-md" tone="muted">
              {deletePrompt.highlightCount === 1
                ? "1 Highlight uses this color across your Library. Choose a color to reassign it to before deleting it."
                : `${deletePrompt.highlightCount} Highlights use this color across your Library. Choose a color to reassign them to before deleting it.`}
            </Text>
            <fieldset
              role="radiogroup"
              aria-label="Reassign Highlights to"
              className="border-0 p-0 m-0 min-w-0 flex flex-col gap-1.5"
            >
              <legend className="font-label text-label-md text-on-surface-variant mb-1">
                Reassign Highlights to
              </legend>
              {remainingDeleteEntries.map((entry) => {
                const selected = reassignTargetId === entry.id;
                return (
                  <label
                    key={entry.id}
                    className={cn(
                      "px-2.5 py-1.5 rounded bg-surface-container-low border flex items-center gap-2 cursor-pointer",
                      selected ? "border-primary/60" : "border-outline-variant",
                      deleteBusy && "cursor-not-allowed opacity-70",
                    )}
                  >
                    <input
                      type="radio"
                      name={reassignGroupName}
                      value={entry.id}
                      checked={selected}
                      disabled={deleteBusy}
                      onChange={() => {
                        setReassignTargetId(entry.id);
                        if (deleteError) {
                          setDeleteError(null);
                        }
                      }}
                      className="accent-primary"
                    />
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0"
                      style={{ backgroundColor: entry.color }}
                      aria-hidden="true"
                    />
                    <span className="font-ui text-ui-md text-on-surface">{entry.name}</span>
                  </label>
                );
              })}
            </fieldset>
            {deleteError ? (
              <p role="alert" className="m-0 font-ui text-label-md text-error">
                {deleteError}
              </p>
            ) : null}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                ref={deleteCancelRef}
                type="button"
                disabled={deleteBusy}
                onClick={closeDeletePrompt}
                className="inline-flex items-center justify-center rounded-full border border-outline-variant bg-surface-container-high px-3 py-1.5 font-label text-label-md text-on-surface hover:bg-surface-container-highest disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                Cancel
              </button>
              <Button
                variant="danger"
                size="sm"
                disabled={deleteBusy}
                onClick={() => void handleConfirmDelete()}
              >
                {deleteBusy ? "Reassigning…" : "Reassign and Delete"}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
