import {
  AlertCircle,
  Button,
  Icon,
  Modal,
  Plus,
  SegmentedControl,
  Text,
  X,
  cn,
  resolveReaderTheme,
  tokens,
  useSystemPrefersDark,
} from "@tranquility/design-system";
import {
  type AppearanceSettings,
  type CustomReaderTheme,
  DEFAULT_APPEARANCE_SETTINGS,
  DEFAULT_READER_FORMATTING,
  DEFAULT_THEME_SLOT_ID,
  type HexColor,
  type ReaderFormatting,
  ReaderFormattingSchema,
  type ReaderThemeLibrary,
  type ReaderThemeRole,
  type ThemeBaseMode,
  type ThemeSelectionMode,
  contrastRatio,
  generateCustomThemeId,
  normalizeHexColor,
  resolveActiveCustomTheme,
} from "@tranquility/shared";
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { CreateThemeForm } from "./CreateThemeForm.js";
import { ThemeConfirmView } from "./ThemeConfirmView.js";
import { ThemeEditorFooter } from "./ThemeEditorFooter.js";
import { ThemeLibraryPicker } from "./ThemeLibraryPicker.js";
import { ThemeModalHeader } from "./ThemeModalHeader.js";
import { ThemeNameBaseEditor } from "./ThemeNameBaseEditor.js";
import { ThemeRoleColorList } from "./ThemeRoleColorList.js";
import { themeGhostButtonClass } from "./themeEditorClasses.js";

export const READER_THEME_NAME_ERRORS = {
  empty: "Enter a theme name.",
  tooLong: "Theme names can be up to 40 characters.",
  duplicate: "That name is already used by another Reader Theme.",
} as const;

export const READER_THEME_HEX_ERROR = "Enter a 6-digit hex color like #3A7D44.";
export const READER_THEME_SAVE_ERROR = "Couldn’t save this theme. Try again.";
export const READER_THEME_DELETE_ERROR = "Couldn’t delete this theme. Try again.";

const THEME_BASE_OPTIONS: ReadonlyArray<{ value: ThemeBaseMode; label: string }> = [
  { value: "standard", label: "Standard" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const READER_ROLE_ROWS: ReadonlyArray<{
  key: ReaderThemeRole;
  label: string;
  description: string;
}> = [
  {
    key: "pageBackground",
    label: "Page background",
    description: "Paper canvas behind EPUB chapters.",
  },
  {
    key: "pageText",
    label: "Page text",
    description: "Primary serif prose and chapter headings.",
  },
  {
    key: "mutedText",
    label: "Muted text",
    description: "Page numbers, running headers, and footnotes.",
  },
  {
    key: "selection",
    label: "Text selection",
    description: "Selected passage tint before creating a Highlight.",
  },
];

const CONTRAST_PAIRS: ReadonlyArray<{
  foreground: "pageText" | "mutedText" | "selection";
  background: "pageBackground";
  pair: string;
  threshold: number;
}> = [
  {
    foreground: "pageText",
    background: "pageBackground",
    pair: "Page text/Page background",
    threshold: 4.5,
  },
  {
    foreground: "mutedText",
    background: "pageBackground",
    pair: "Muted text/Page background",
    threshold: 4.5,
  },
  {
    foreground: "selection",
    background: "pageBackground",
    pair: "Text selection/Page background",
    threshold: 3,
  },
];

const PREVIEW_FONT_FAMILIES: Record<ReaderFormatting["fontFamily"], string> = {
  gelasio: tokens.fontFamily.serif,
  commissioner: tokens.fontFamily.sans,
  "open-dyslexic": tokens.fontFamily.dyslexic,
  "red-hat-mono": tokens.fontFamily.mono,
};

type HexDrafts = Record<ReaderThemeRole, string>;
type HexErrors = Partial<Record<ReaderThemeRole, string>>;
type ConfirmMode = "reset" | "delete" | null;
type FocusTarget = "createName" | "editName" | "newTheme";

function makeEmptyHexDrafts(): HexDrafts {
  return {
    pageBackground: "",
    pageText: "",
    mutedText: "",
    selection: "",
  };
}

function resolveColorsForTheme(theme: CustomReaderTheme) {
  const appearance: AppearanceSettings = {
    ...DEFAULT_APPEARANCE_SETTINGS,
    readerTheme: {
      activeCustomThemeId: theme.id,
      customThemes: [theme],
    },
  };
  return resolveReaderTheme({
    appearance,
    formatting: { surfaceTheme: "paper", matchSystemTheme: false },
    systemPrefersDark: false,
  }).colors;
}

function makeHexDrafts(theme: CustomReaderTheme): HexDrafts {
  const colors = resolveColorsForTheme(theme);
  return {
    pageBackground: colors.pageBackground.toUpperCase(),
    pageText: colors.pageText.toUpperCase(),
    mutedText: colors.mutedText.toUpperCase(),
    selection: colors.selection.toUpperCase(),
  };
}

function validateThemeName(
  rawName: string,
  themes: ReadonlyArray<CustomReaderTheme>,
  excludeId?: string,
): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return READER_THEME_NAME_ERRORS.empty;
  }
  if (Array.from(trimmed).length > 40) {
    return READER_THEME_NAME_ERRORS.tooLong;
  }
  const normalized = trimmed.toLowerCase();
  if (themes.some((theme) => theme.id !== excludeId && theme.name.toLowerCase() === normalized)) {
    return READER_THEME_NAME_ERRORS.duplicate;
  }
  return null;
}

function hasColorOverrides(theme: CustomReaderTheme): boolean {
  return READER_ROLE_ROWS.some((role) => theme.colors[role.key] !== undefined);
}

function resolvePreviewFormatting(formatting: ReaderFormatting | null | undefined) {
  const parsed = ReaderFormattingSchema.safeParse(formatting);
  return parsed.success ? parsed.data : DEFAULT_READER_FORMATTING;
}

export function readerFormattingPresetLabel(formatting: ReaderFormatting): string {
  if (formatting.matchSystemTheme) {
    return "Match macOS";
  }
  switch (formatting.surfaceTheme) {
    case "warm":
      return "Warm";
    case "obsidian":
      return "Obsidian";
    default:
      return "Paper";
  }
}

export interface ReaderThemeModalProps {
  open: boolean;
  startCreating?: boolean;
  library: ReaderThemeLibrary;
  readerFormatting?: ReaderFormatting;
  onClose: () => void;
  onSaveReaderTheme: (library: ReaderThemeLibrary) => Promise<void> | void;
  onDeleteReaderTheme: (
    library: ReaderThemeLibrary,
    fallbackToPaper: boolean,
  ) => Promise<void> | void;
}

export function ReaderThemeModal(props: ReaderThemeModalProps) {
  if (!props.open) {
    return null;
  }
  return <ReaderThemeModalContent {...props} />;
}

function ReaderThemeModalContent({
  library,
  readerFormatting,
  startCreating = false,
  onClose,
  onSaveReaderTheme,
  onDeleteReaderTheme,
}: ReaderThemeModalProps) {
  const titleId = useId();
  const confirmTitleId = useId();
  const confirmDescriptionId = useId();
  const nameErrorId = useId();
  const createErrorId = useId();
  const hexErrorPrefix = useId();

  const previewFormatting = resolvePreviewFormatting(readerFormatting);
  const previewFontFamily = previewFormatting.publisherFont
    ? tokens.fontFamily.serif
    : PREVIEW_FONT_FAMILIES[previewFormatting.fontFamily];
  const systemPrefersDark = useSystemPrefersDark();
  const initialThemes = library.customThemes;
  const selectionMode: ThemeSelectionMode = library.selectionMode ?? "single";
  const initialLightId = library.lightCustomThemeId ?? null;
  const initialDarkId = library.darkCustomThemeId ?? null;
  const initialActiveId = initialThemes.some((theme) => theme.id === library.activeCustomThemeId)
    ? library.activeCustomThemeId
    : null;
  const initialResolvedActive = resolveActiveCustomTheme(library, { systemPrefersDark });
  const initialSelectedId =
    (selectionMode === "pair" ? initialResolvedActive?.id : initialActiveId) ??
    initialResolvedActive?.id ??
    initialThemes[0]?.id ??
    null;
  const initialSelectedTheme =
    initialThemes.find((theme) => theme.id === initialSelectedId) ?? null;

  const [themes, setThemes] = useState<CustomReaderTheme[]>(initialThemes);
  const [activeId, setActiveId] = useState<string | null>(initialActiveId);
  const [lightId, setLightId] = useState<string | null>(initialLightId);
  const [darkId, setDarkId] = useState<string | null>(initialDarkId);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const [creating, setCreating] = useState(Boolean(startCreating));
  const [createName, setCreateName] = useState("");
  const [createBase, setCreateBase] = useState<ThemeBaseMode>("standard");
  const [createError, setCreateError] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const [nameDraft, setNameDraft] = useState(initialSelectedTheme?.name ?? "");
  const [nameError, setNameError] = useState<string | null>(null);
  const [hexDrafts, setHexDrafts] = useState<HexDrafts>(() =>
    initialSelectedTheme ? makeHexDrafts(initialSelectedTheme) : makeEmptyHexDrafts(),
  );
  const [hexErrors, setHexErrors] = useState<HexErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmMode, setConfirmMode] = useState<ConfirmMode>(null);
  const [deleting, setDeleting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusTarget | null>(null);

  const mountedRef = useRef(true);
  const saveSeqRef = useRef(0);
  const skipConfirmReturnRef = useRef(false);
  const previousConfirmRef = useRef<ConfirmMode>(null);
  const manuallySelectedRef = useRef(false);

  const createNameRef = useRef<HTMLInputElement | null>(null);
  const editNameRef = useRef<HTMLInputElement | null>(null);
  const newThemeButtonRef = useRef<HTMLButtonElement | null>(null);
  const resetButtonRef = useRef<HTMLButtonElement | null>(null);
  const deleteButtonRef = useRef<HTMLButtonElement | null>(null);
  const confirmCancelRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const selectedTheme = themes.find((theme) => theme.id === selectedId) ?? null;
  const resolvedColors = useMemo(
    () => (selectedTheme ? resolveColorsForTheme(selectedTheme) : null),
    [selectedTheme],
  );

  useEffect(() => {
    if (
      selectionMode !== "pair" ||
      manuallySelectedRef.current ||
      creating ||
      confirmMode !== null
    ) {
      return;
    }
    const active = resolveActiveCustomTheme(
      {
        activeCustomThemeId: null,
        customThemes: themes,
        selectionMode: "pair",
        lightCustomThemeId: lightId,
        darkCustomThemeId: darkId,
      },
      { systemPrefersDark },
    );
    if (!active || active.id === selectedId) {
      return;
    }
    setSelectedId(active.id);
    setNameDraft(active.name);
    setNameError(null);
    setHexDrafts(makeHexDrafts(active));
    setHexErrors({});
    setSaveError(null);
  }, [
    selectionMode,
    systemPrefersDark,
    lightId,
    darkId,
    themes,
    selectedId,
    creating,
    confirmMode,
  ]);
  const isThemeActive = (theme: CustomReaderTheme): boolean =>
    selectionMode === "pair" ? lightId === theme.id || darkId === theme.id : activeId === theme.id;
  const buildLibrary = (
    nextThemes: CustomReaderTheme[],
    nextActiveId: string | null = activeId,
    nextLightId: string | null = lightId,
    nextDarkId: string | null = darkId,
  ): ReaderThemeLibrary => {
    if (selectionMode === "pair") {
      return {
        ...library,
        selectionMode: "pair",
        activeCustomThemeId: null,
        lightCustomThemeId: nextLightId,
        darkCustomThemeId: nextDarkId,
        customThemes: nextThemes,
      };
    }
    const next: ReaderThemeLibrary = {
      ...library,
      activeCustomThemeId: nextActiveId,
      customThemes: nextThemes,
    };
    if (library.selectionMode !== undefined || "lightCustomThemeId" in library) {
      return {
        ...next,
        selectionMode: "single",
        lightCustomThemeId: null,
        darkCustomThemeId: null,
      };
    }
    return next;
  };

  const contrastWarnings = useMemo(() => {
    const warnings: Partial<Record<ReaderThemeRole, string[]>> = {};
    if (!resolvedColors) {
      return warnings;
    }
    for (const pair of CONTRAST_PAIRS) {
      const ratio = contrastRatio(resolvedColors[pair.foreground], resolvedColors[pair.background]);
      if (ratio < pair.threshold) {
        const message = `Low contrast: ${pair.pair} (${ratio.toFixed(1)}:1). Warnings don’t block changes.`;
        warnings[pair.foreground] = [...(warnings[pair.foreground] ?? []), message];
      }
    }
    return warnings;
  }, [resolvedColors]);

  useEffect(() => {
    const previous = previousConfirmRef.current;
    if (confirmMode) {
      confirmCancelRef.current?.focus();
    } else if (previous && !skipConfirmReturnRef.current) {
      const trigger = previous === "reset" ? resetButtonRef.current : deleteButtonRef.current;
      trigger?.focus();
    }
    skipConfirmReturnRef.current = false;
    previousConfirmRef.current = confirmMode;
  }, [confirmMode]);

  useEffect(() => {
    if (!focusRequest) {
      return;
    }
    if (focusRequest === "createName") {
      createNameRef.current?.focus();
    } else if (focusRequest === "editName") {
      editNameRef.current?.focus();
    } else {
      newThemeButtonRef.current?.focus();
    }
    setFocusRequest(null);
  }, [focusRequest]);

  const requestFocus = (target: FocusTarget) => {
    setFocusRequest(target);
  };

  const runSave = async (nextLibrary: ReaderThemeLibrary): Promise<boolean> => {
    const seq = ++saveSeqRef.current;
    if (mountedRef.current) {
      setSaveError(null);
    }
    try {
      await onSaveReaderTheme(nextLibrary);
      return true;
    } catch {
      if (mountedRef.current && seq === saveSeqRef.current) {
        setSaveError(READER_THEME_SAVE_ERROR);
      }
      return false;
    }
  };

  const openNewThemeForm = () => {
    manuallySelectedRef.current = true;
    setCreating(true);
    setCreateName("");
    setCreateBase("standard");
    setCreateError(null);
    requestFocus("createName");
  };

  const cancelNewThemeForm = () => {
    if (createBusy) {
      return;
    }
    setCreating(false);
    setCreateName("");
    setCreateBase("standard");
    setCreateError(null);
    requestFocus("newTheme");
  };

  const handleCreateTheme = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (createBusy) {
      return;
    }
    const validationError = validateThemeName(createName, themes);
    if (validationError) {
      setCreateError(validationError);
      createNameRef.current?.focus();
      return;
    }
    const trimmedName = createName.trim();
    const newTheme: CustomReaderTheme = {
      id: generateCustomThemeId("reader"),
      name: trimmedName,
      baseMode: createBase,
      colors: {},
    };
    const nextThemes = [...themes, newTheme];
    let nextActiveId = activeId;
    let nextLightId = lightId;
    let nextDarkId = darkId;
    if (selectionMode === "pair") {
      nextActiveId = null;
      if (createBase === "dark") {
        nextLightId =
          lightId ?? nextThemes.find((theme) => theme.baseMode !== "dark")?.id ?? newTheme.id;
        nextDarkId = newTheme.id;
      } else {
        nextLightId = newTheme.id;
        nextDarkId =
          darkId ?? nextThemes.find((theme) => theme.baseMode === "dark")?.id ?? newTheme.id;
      }
    } else {
      nextActiveId = newTheme.id;
    }
    setCreateError(null);
    setCreateBusy(true);
    const saved = await runSave(buildLibrary(nextThemes, nextActiveId, nextLightId, nextDarkId));
    if (!mountedRef.current) {
      return;
    }
    setCreateBusy(false);
    if (!saved) {
      return;
    }
    manuallySelectedRef.current = true;
    setThemes(nextThemes);
    setActiveId(nextActiveId);
    setLightId(nextLightId);
    setDarkId(nextDarkId);
    setSelectedId(newTheme.id);
    setNameDraft(trimmedName);
    setNameError(null);
    setHexDrafts(makeHexDrafts(newTheme));
    setHexErrors({});
    setCreating(false);
    setCreateName("");
    setCreateBase("standard");
    setCreateError(null);
    requestFocus("editName");
  };

  const handleSelectTheme = (theme: CustomReaderTheme) => {
    manuallySelectedRef.current = true;
    setSelectedId(theme.id);
    setNameDraft(theme.name);
    setNameError(null);
    setHexDrafts(makeHexDrafts(theme));
    setHexErrors({});
    setSaveError(null);
    if (selectionMode === "pair") {
      if (lightId === theme.id || darkId === theme.id) {
        return;
      }
      const nextLightId =
        theme.baseMode === "dark"
          ? (lightId ?? themes.find((item) => item.baseMode !== "dark")?.id ?? theme.id)
          : theme.id;
      const nextDarkId =
        theme.baseMode === "dark"
          ? theme.id
          : (darkId ?? themes.find((item) => item.baseMode === "dark")?.id ?? theme.id);
      setLightId(nextLightId);
      setDarkId(nextDarkId);
      setActiveId(null);
      void runSave(buildLibrary(themes, null, nextLightId, nextDarkId));
      return;
    }
    if (activeId !== theme.id) {
      setActiveId(theme.id);
      void runSave(buildLibrary(themes, theme.id));
    }
  };

  const submitRename = () => {
    if (!selectedTheme) {
      return;
    }
    manuallySelectedRef.current = true;
    const validationError = validateThemeName(nameDraft, themes, selectedTheme.id);
    if (validationError) {
      setNameError(validationError);
      return;
    }
    setNameError(null);
    const trimmedName = nameDraft.trim();
    setNameDraft(trimmedName);
    if (trimmedName === selectedTheme.name) {
      return;
    }
    const nextTheme: CustomReaderTheme = { ...selectedTheme, name: trimmedName };
    const nextThemes = themes.map((theme) => (theme.id === selectedTheme.id ? nextTheme : theme));
    setThemes(nextThemes);
    void runSave(buildLibrary(nextThemes));
  };

  const handleBaseChange = (baseMode: ThemeBaseMode) => {
    if (!selectedTheme) {
      return;
    }
    manuallySelectedRef.current = true;
    const nextTheme: CustomReaderTheme = { ...selectedTheme, baseMode };
    const nextThemes = themes.map((theme) => (theme.id === selectedTheme.id ? nextTheme : theme));
    setThemes(nextThemes);
    setHexDrafts(makeHexDrafts(nextTheme));
    setHexErrors({});
    void runSave(buildLibrary(nextThemes));
  };

  const handleRoleColorChange = (role: ReaderThemeRole, rawValue: string) => {
    if (!selectedTheme) {
      return;
    }
    manuallySelectedRef.current = true;
    setHexDrafts((prev) => ({ ...prev, [role]: rawValue }));
    const normalized = normalizeHexColor(rawValue);
    if (!normalized) {
      setHexErrors((prev) => ({ ...prev, [role]: READER_THEME_HEX_ERROR }));
      return;
    }
    setHexErrors((prev) => {
      if (!prev[role]) {
        return prev;
      }
      const next = { ...prev };
      delete next[role];
      return next;
    });
    const nextTheme: CustomReaderTheme = {
      ...selectedTheme,
      colors: { ...selectedTheme.colors, [role]: normalized as HexColor },
    };
    const nextThemes = themes.map((theme) => (theme.id === selectedTheme.id ? nextTheme : theme));
    setThemes(nextThemes);
    void runSave(buildLibrary(nextThemes));
  };

  const handlePickerColorChange = (role: ReaderThemeRole, value: string) => {
    handleRoleColorChange(role, value.toUpperCase());
  };

  const openResetConfirm = () => {
    if (!selectedTheme || !hasColorOverrides(selectedTheme)) {
      return;
    }
    manuallySelectedRef.current = true;
    setDeleteError(null);
    setSaveError(null);
    setConfirmMode("reset");
  };

  const handleConfirmReset = async () => {
    if (!selectedTheme || resetting) {
      return;
    }
    const nextTheme: CustomReaderTheme = { ...selectedTheme, colors: {} };
    const nextThemes = themes.map((theme) => (theme.id === selectedTheme.id ? nextTheme : theme));
    const seq = ++saveSeqRef.current;
    setResetting(true);
    setSaveError(null);
    try {
      await onSaveReaderTheme(buildLibrary(nextThemes));
      if (!mountedRef.current) {
        return;
      }
      setThemes(nextThemes);
      setHexDrafts(makeHexDrafts(nextTheme));
      setHexErrors({});
      setSaveError(null);
      skipConfirmReturnRef.current = true;
      setConfirmMode(null);
      requestFocus("editName");
    } catch {
      if (mountedRef.current && seq === saveSeqRef.current) {
        setSaveError(READER_THEME_SAVE_ERROR);
      }
    } finally {
      if (mountedRef.current) {
        setResetting(false);
      }
    }
  };

  const openDeleteConfirm = () => {
    if (!selectedTheme) {
      return;
    }
    manuallySelectedRef.current = true;
    setDeleteError(null);
    setSaveError(null);
    setConfirmMode("delete");
  };

  const handleConfirmDelete = async () => {
    if (!selectedTheme || deleting) {
      return;
    }
    const deletedId = selectedTheme.id;
    const deletedIndex = themes.findIndex((theme) => theme.id === deletedId);
    const deletedWasActive = isThemeActive(selectedTheme);
    const pairHasDefaultSlot =
      selectionMode === "pair" &&
      (lightId === DEFAULT_THEME_SLOT_ID || darkId === DEFAULT_THEME_SLOT_ID);
    const fallbackToPaper = deletedWasActive && themes.length === 1 && !pairHasDefaultSlot;
    const nextThemes = themes.filter((theme) => theme.id !== deletedId);
    let nextActiveId = activeId;
    let nextLightId =
      lightId === deletedId ? (pairHasDefaultSlot ? DEFAULT_THEME_SLOT_ID : null) : lightId;
    let nextDarkId =
      darkId === deletedId ? (pairHasDefaultSlot ? DEFAULT_THEME_SLOT_ID : null) : darkId;
    if (selectionMode === "pair") {
      if (deletedWasActive) {
        nextActiveId = null;
        if (pairHasDefaultSlot) {
          nextLightId = DEFAULT_THEME_SLOT_ID;
          nextDarkId = DEFAULT_THEME_SLOT_ID;
        } else {
          nextLightId = null;
          nextDarkId = null;
        }
      }
    } else if (deletedWasActive) {
      nextActiveId = null;
    }
    const nextSelectedIndex = Math.min(deletedIndex, nextThemes.length - 1);
    const nextSelectedTheme = nextSelectedIndex >= 0 ? nextThemes[nextSelectedIndex] : null;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDeleteReaderTheme(
        buildLibrary(nextThemes, nextActiveId, nextLightId, nextDarkId),
        fallbackToPaper,
      );
      if (!mountedRef.current) {
        return;
      }
      saveSeqRef.current += 1;
      setThemes(nextThemes);
      setActiveId(nextActiveId);
      setLightId(nextLightId);
      setDarkId(nextDarkId);
      setSelectedId(nextSelectedTheme?.id ?? null);
      setNameDraft(nextSelectedTheme?.name ?? "");
      setNameError(null);
      setHexErrors({});
      setHexDrafts(nextSelectedTheme ? makeHexDrafts(nextSelectedTheme) : makeEmptyHexDrafts());
      setSaveError(null);
      skipConfirmReturnRef.current = true;
      setConfirmMode(null);
      requestFocus(nextSelectedTheme ? "editName" : "newTheme");
    } catch {
      if (mountedRef.current) {
        setDeleteError(READER_THEME_DELETE_ERROR);
      }
    } finally {
      if (mountedRef.current) {
        setDeleting(false);
      }
    }
  };

  const confirmBusy = deleting || resetting;

  const cancelConfirm = () => {
    if (confirmBusy) {
      return;
    }
    skipConfirmReturnRef.current = false;
    setConfirmMode(null);
    setDeleteError(null);
    setSaveError(null);
  };

  const handleModalOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      return;
    }
    if (confirmMode) {
      if (confirmBusy) {
        return;
      }
      skipConfirmReturnRef.current = false;
      setConfirmMode(null);
      setDeleteError(null);
      setSaveError(null);
      return;
    }
    onClose();
  };

  const initialFocusRef = startCreating
    ? createNameRef
    : selectedTheme
      ? editNameRef
      : newThemeButtonRef;

  const modalClassName = confirmMode
    ? "max-w-sm gap-gutter-sm"
    : "max-w-lg rounded-card gap-gutter-sm";

  const deletePresetLabel =
    selectedTheme && isThemeActive(selectedTheme) && themes.length === 1
      ? "Paper"
      : readerFormattingPresetLabel(previewFormatting);
  const pairHasDefaultSlot =
    selectionMode === "pair" &&
    (lightId === DEFAULT_THEME_SLOT_ID || darkId === DEFAULT_THEME_SLOT_ID);
  const deleteConfirmDescription =
    selectedTheme === null
      ? ""
      : !isThemeActive(selectedTheme)
        ? `This removes “${selectedTheme.name}” from your saved Reader Themes. Your current Reader Theme stays the same.`
        : pairHasDefaultSlot
          ? `This removes “${selectedTheme.name}” from your saved Reader Themes and switches the Light & Dark pair to Default Light and Default Dark.`
          : `This removes “${selectedTheme.name}” from your saved Reader Themes and switches the Reading Room back to the ${deletePresetLabel} Reader Theme.`;
  const pairSlotLabel = (slot: "light" | "dark", id: string | null): string => {
    if (id === DEFAULT_THEME_SLOT_ID) {
      return slot === "light" ? "Default Light" : "Default Dark";
    }
    return themes.find((theme) => theme.id === id)?.name ?? "None";
  };
  const pairLightThemeName = pairSlotLabel("light", lightId);
  const pairDarkThemeName = pairSlotLabel("dark", darkId);

  return (
    <Modal
      open
      onOpenChange={handleModalOpenChange}
      role={confirmMode ? "alertdialog" : "dialog"}
      aria-labelledby={confirmMode ? confirmTitleId : titleId}
      aria-describedby={confirmMode ? confirmDescriptionId : undefined}
      aria-busy={confirmBusy || createBusy ? true : undefined}
      initialFocusRef={initialFocusRef}
      closeOnEscape={!confirmBusy}
      closeOnBackdropClick={!confirmBusy}
      className={modalClassName}
    >
      {confirmMode === "reset" && selectedTheme ? (
        <ThemeConfirmView
          variant="reset"
          themeName={selectedTheme.name}
          baseMode={selectedTheme.baseMode}
          description=""
          error={saveError}
          busy={resetting}
          confirmLabel="Reset"
          confirmTitleId={confirmTitleId}
          confirmDescriptionId={confirmDescriptionId}
          confirmCancelRef={confirmCancelRef}
          onCancel={cancelConfirm}
          onConfirm={() => void handleConfirmReset()}
        />
      ) : null}

      {confirmMode === "delete" && selectedTheme ? (
        <ThemeConfirmView
          variant="delete"
          themeName={selectedTheme.name}
          baseMode={selectedTheme.baseMode}
          description={deleteConfirmDescription}
          error={deleteError}
          busy={deleting}
          confirmLabel={deleting ? "Deleting…" : "Delete"}
          confirmTitleId={confirmTitleId}
          confirmDescriptionId={confirmDescriptionId}
          confirmCancelRef={confirmCancelRef}
          onCancel={cancelConfirm}
          onConfirm={() => void handleConfirmDelete()}
        />
      ) : null}

      {!confirmMode ? (
        <>
          <ThemeModalHeader
            titleId={titleId}
            title="E-Reader Themes"
            closeLabel="Close E-Reader Themes"
            onClose={onClose}
          />

          {selectionMode === "pair" ? (
            <p
              data-testid="reader-theme-pair-summary"
              className="m-0 font-ui text-label-md text-on-surface-variant"
            >
              {`Light: ${pairLightThemeName} · Dark: ${pairDarkThemeName}`}
            </p>
          ) : null}

          <ThemeLibraryPicker
            dataTestId="reader-theme-library"
            ariaLabel="Custom E-Reader Themes"
            emptyCopy="No custom Reader Themes yet."
            newThemeButtonTitle="Create new E-Reader Theme"
            themes={themes}
            isPressed={(theme) => isThemeActive(theme)}
            colorFor={(theme) => resolveColorsForTheme(theme).pageBackground}
            onSelect={handleSelectTheme}
            newThemeButtonRef={newThemeButtonRef}
            onNewTheme={openNewThemeForm}
          />

          {creating ? (
            <CreateThemeForm
              kindLabel="Reader"
              createName={createName}
              createBase={createBase}
              createError={createError}
              createErrorId={createErrorId}
              createBusy={createBusy}
              createNameRef={createNameRef}
              onNameChange={(value) => {
                setCreateName(value);
                if (createError) {
                  setCreateError(null);
                }
              }}
              onBaseChange={(value) => {
                setCreateBase(value);
                if (createError) {
                  setCreateError(null);
                }
              }}
              onCancel={cancelNewThemeForm}
              onSubmit={handleCreateTheme}
            />
          ) : null}

          {selectedTheme && resolvedColors ? (
            <>
              <div
                id="reader-theme-preview"
                data-testid="reader-theme-preview"
                aria-hidden="true"
                className="rounded-default border border-outline-variant/70 p-4 flex flex-col gap-1.5"
                style={{
                  backgroundColor: resolvedColors.pageBackground,
                  color: resolvedColors.pageText,
                  fontFamily: previewFontFamily,
                }}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h4
                    data-testid="reader-preview-heading"
                    className="m-0 text-[15px] font-semibold"
                    style={{ fontFamily: previewFontFamily }}
                  >
                    Chapter IV · Quiet Rooms
                  </h4>
                  <span
                    data-testid="reader-preview-page"
                    className="font-mono text-[11px] tabular-nums"
                    style={{ color: resolvedColors.mutedText }}
                  >
                    Page 142
                  </span>
                </div>
                <p
                  data-testid="reader-preview-paragraph"
                  className="m-0"
                  style={{
                    fontFamily: previewFontFamily,
                    fontSize: `${previewFormatting.fontSizePx}px`,
                    lineHeight: previewFormatting.lineHeight,
                    textAlign: previewFormatting.alignment,
                  }}
                >
                  Inhabited space transcends geometrical space.{" "}
                  <span
                    data-testid="reader-preview-selection"
                    className="px-1 rounded-sm"
                    style={{
                      backgroundColor: resolvedColors.selection,
                      color: resolvedColors.pageText,
                    }}
                  >
                    Silence is the true threshold of daydreaming
                  </span>{" "}
                  when light softens across the page.
                </p>
              </div>

              <div data-testid="reader-theme-editor" className="flex flex-col gap-3">
                <ThemeNameBaseEditor
                  editNameRef={editNameRef}
                  nameDraft={nameDraft}
                  nameError={nameError}
                  nameErrorId={nameErrorId}
                  baseMode={selectedTheme.baseMode}
                  onNameChange={(value) => {
                    manuallySelectedRef.current = true;
                    setNameDraft(value);
                    if (nameError) {
                      setNameError(null);
                    }
                  }}
                  onNameBlur={submitRename}
                  onNameEnter={submitRename}
                  onBaseChange={handleBaseChange}
                />
                <ThemeRoleColorList
                  prefix="reader"
                  rows={READER_ROLE_ROWS}
                  hexDrafts={hexDrafts}
                  hexErrors={hexErrors}
                  contrastWarnings={contrastWarnings}
                  resolvedColors={resolvedColors}
                  hexErrorPrefix={hexErrorPrefix}
                  onRoleColorChange={handleRoleColorChange}
                  onPickerColorChange={handlePickerColorChange}
                />
              </div>
            </>
          ) : null}

          {saveError ? (
            <p role="alert" className="m-0 font-ui text-label-md text-error">
              {saveError}
            </p>
          ) : null}

          <ThemeEditorFooter
            resetButtonRef={resetButtonRef}
            deleteButtonRef={deleteButtonRef}
            canReset={Boolean(selectedTheme && hasColorOverrides(selectedTheme))}
            canDelete={Boolean(selectedTheme)}
            onReset={openResetConfirm}
            onDelete={openDeleteConfirm}
            onDone={onClose}
          />
        </>
      ) : null}
    </Modal>
  );
}
