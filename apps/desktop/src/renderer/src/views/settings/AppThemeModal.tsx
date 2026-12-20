import {
  AlertCircle,
  Button,
  Icon,
  Modal,
  Palette,
  Plus,
  SegmentedControl,
  Text,
  X,
  cn,
  resolveAppTheme,
  useSystemPrefersDark,
} from "@tranquility/design-system";
import {
  type AppTheme,
  type AppThemeLibrary,
  type AppThemeRole,
  type AppearanceSettings,
  type CustomAppTheme,
  DEFAULT_APPEARANCE_SETTINGS,
  DEFAULT_THEME_SLOT_ID,
  type HexColor,
  type ThemeBaseMode,
  type ThemeSelectionMode,
  contrastRatio,
  generateCustomThemeId,
  normalizeHexColor,
  resolveActiveCustomTheme,
} from "@tranquility/shared";
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";

export const APP_THEME_NAME_ERRORS = {
  empty: "Enter a theme name.",
  tooLong: "Theme names can be up to 40 characters.",
  duplicate: "That name is already used by another App Theme.",
} as const;

export const APP_THEME_HEX_ERROR = "Enter a 6-digit hex color like #3A7D44.";
export const APP_THEME_SAVE_ERROR = "Couldn’t save this theme. Try again.";
export const APP_THEME_DELETE_ERROR = "Couldn’t delete this theme. Try again.";

const THEME_PRESET_LABELS: Record<AppTheme, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

const THEME_BASE_OPTIONS: ReadonlyArray<{ value: ThemeBaseMode; label: string }> = [
  { value: "standard", label: "Standard" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const APP_ROLE_ROWS: ReadonlyArray<{
  key: AppThemeRole;
  label: string;
  description: string;
}> = [
  {
    key: "accent",
    label: "Accent",
    description: "Primary buttons, active sidebar pill, and focus rings.",
  },
  {
    key: "background",
    label: "Background",
    description: "Main window canvas and sidebar backdrop.",
  },
  {
    key: "cardSurface",
    label: "Card surface",
    description: "Elevated Settings sections and panels.",
  },
  {
    key: "primaryText",
    label: "Primary text",
    description: "Headings, body labels, and control titles.",
  },
  {
    key: "mutedText",
    label: "Muted text",
    description: "Helper captions, metadata, and secondary labels.",
  },
  {
    key: "selection",
    label: "Text selection",
    description: "Highlight backdrop when selecting text in UI fields.",
  },
];

const CONTRAST_PAIRS: ReadonlyArray<{
  foreground: "primaryText" | "mutedText" | "selection";
  background: "background" | "cardSurface";
  pair: string;
  threshold: number;
}> = [
  {
    foreground: "primaryText",
    background: "background",
    pair: "Primary text/Background",
    threshold: 4.5,
  },
  {
    foreground: "mutedText",
    background: "background",
    pair: "Muted text/Background",
    threshold: 4.5,
  },
  {
    foreground: "primaryText",
    background: "cardSurface",
    pair: "Primary text/Card surface",
    threshold: 4.5,
  },
  {
    foreground: "mutedText",
    background: "cardSurface",
    pair: "Muted text/Card surface",
    threshold: 4.5,
  },
  {
    foreground: "selection",
    background: "background",
    pair: "Text selection/Background",
    threshold: 3,
  },
];

type HexDrafts = Record<AppThemeRole, string>;
type HexErrors = Partial<Record<AppThemeRole, string>>;
type ConfirmMode = "reset" | "delete" | null;
type FocusTarget = "createName" | "editName" | "newTheme";

function makeEmptyHexDrafts(): HexDrafts {
  return {
    accent: "",
    background: "",
    cardSurface: "",
    primaryText: "",
    mutedText: "",
    selection: "",
  };
}

function resolveColorsForTheme(theme: CustomAppTheme) {
  const appearance: AppearanceSettings = {
    ...DEFAULT_APPEARANCE_SETTINGS,
    appTheme: {
      activeCustomThemeId: theme.id,
      customThemes: [theme],
    },
  };
  return resolveAppTheme({ preset: "system", appearance }).colors;
}

function makeHexDrafts(theme: CustomAppTheme): HexDrafts {
  const colors = resolveColorsForTheme(theme);
  return {
    accent: colors.accent.toUpperCase(),
    background: colors.background.toUpperCase(),
    cardSurface: colors.cardSurface.toUpperCase(),
    primaryText: colors.primaryText.toUpperCase(),
    mutedText: colors.mutedText.toUpperCase(),
    selection: colors.selection.toUpperCase(),
  };
}

function validateThemeName(
  rawName: string,
  themes: ReadonlyArray<CustomAppTheme>,
  excludeId?: string,
): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return APP_THEME_NAME_ERRORS.empty;
  }
  if (Array.from(trimmed).length > 40) {
    return APP_THEME_NAME_ERRORS.tooLong;
  }
  const normalized = trimmed.toLowerCase();
  if (themes.some((theme) => theme.id !== excludeId && theme.name.toLowerCase() === normalized)) {
    return APP_THEME_NAME_ERRORS.duplicate;
  }
  return null;
}

function hasColorOverrides(theme: CustomAppTheme): boolean {
  return APP_ROLE_ROWS.some((role) => theme.colors[role.key] !== undefined);
}

const compactGhostButtonClass =
  "inline-flex items-center justify-center gap-1 rounded-full border-0 bg-transparent px-3 py-1.5 font-label text-label-md text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

const compactNameInputClass =
  "flex-1 min-w-[160px] rounded-default border border-outline-variant bg-surface-container-low px-3 py-1.5 font-ui text-ui-md text-on-surface placeholder:text-outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary";

const compactHexInputClass =
  "w-16 bg-transparent border-0 p-0 text-right font-mono text-mono-sm uppercase text-on-surface-variant focus:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

export interface AppThemeModalProps {
  open: boolean;
  startCreating?: boolean;
  library: AppThemeLibrary;
  presetTheme: AppTheme;
  onClose: () => void;
  onSaveAppTheme: (library: AppThemeLibrary) => Promise<void> | void;
  onDeleteAppTheme: (library: AppThemeLibrary, fallbackToSystem: boolean) => Promise<void> | void;
}

export function AppThemeModal(props: AppThemeModalProps) {
  if (!props.open) {
    return null;
  }
  return <AppThemeModalContent {...props} />;
}

function AppThemeModalContent({
  library,
  presetTheme,
  startCreating = false,
  onClose,
  onSaveAppTheme,
  onDeleteAppTheme,
}: AppThemeModalProps) {
  const titleId = useId();
  const confirmTitleId = useId();
  const confirmDescriptionId = useId();
  const nameErrorId = useId();
  const createErrorId = useId();
  const hexErrorPrefix = useId();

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

  const [themes, setThemes] = useState<CustomAppTheme[]>(initialThemes);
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
  const isThemeActive = (theme: CustomAppTheme): boolean =>
    selectionMode === "pair" ? lightId === theme.id || darkId === theme.id : activeId === theme.id;
  const buildLibrary = (
    nextThemes: CustomAppTheme[],
    nextActiveId: string | null = activeId,
    nextLightId: string | null = lightId,
    nextDarkId: string | null = darkId,
  ): AppThemeLibrary => {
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
    const next: AppThemeLibrary = {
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
    const warnings: Partial<Record<AppThemeRole, string[]>> = {};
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

  const runSave = async (nextLibrary: AppThemeLibrary): Promise<boolean> => {
    const seq = ++saveSeqRef.current;
    if (mountedRef.current) {
      setSaveError(null);
    }
    try {
      await onSaveAppTheme(nextLibrary);
      return true;
    } catch {
      if (mountedRef.current && seq === saveSeqRef.current) {
        setSaveError(APP_THEME_SAVE_ERROR);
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
    const newTheme: CustomAppTheme = {
      id: generateCustomThemeId("app"),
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

  const handleSelectTheme = (theme: CustomAppTheme) => {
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
    const nextTheme: CustomAppTheme = { ...selectedTheme, name: trimmedName };
    const nextThemes = themes.map((theme) => (theme.id === selectedTheme.id ? nextTheme : theme));
    setThemes(nextThemes);
    void runSave(buildLibrary(nextThemes));
  };

  const handleBaseChange = (baseMode: ThemeBaseMode) => {
    if (!selectedTheme) {
      return;
    }
    manuallySelectedRef.current = true;
    const nextTheme: CustomAppTheme = { ...selectedTheme, baseMode };
    const nextThemes = themes.map((theme) => (theme.id === selectedTheme.id ? nextTheme : theme));
    setThemes(nextThemes);
    setHexDrafts(makeHexDrafts(nextTheme));
    setHexErrors({});
    void runSave(buildLibrary(nextThemes));
  };

  const handleRoleColorChange = (role: AppThemeRole, rawValue: string) => {
    if (!selectedTheme) {
      return;
    }
    manuallySelectedRef.current = true;
    setHexDrafts((prev) => ({ ...prev, [role]: rawValue }));
    const normalized = normalizeHexColor(rawValue);
    if (!normalized) {
      setHexErrors((prev) => ({ ...prev, [role]: APP_THEME_HEX_ERROR }));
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
    const nextTheme: CustomAppTheme = {
      ...selectedTheme,
      colors: { ...selectedTheme.colors, [role]: normalized as HexColor },
    };
    const nextThemes = themes.map((theme) => (theme.id === selectedTheme.id ? nextTheme : theme));
    setThemes(nextThemes);
    void runSave(buildLibrary(nextThemes));
  };

  const handlePickerColorChange = (role: AppThemeRole, value: string) => {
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
    const nextTheme: CustomAppTheme = { ...selectedTheme, colors: {} };
    const nextThemes = themes.map((theme) => (theme.id === selectedTheme.id ? nextTheme : theme));
    const seq = ++saveSeqRef.current;
    setResetting(true);
    setSaveError(null);
    try {
      await onSaveAppTheme(buildLibrary(nextThemes));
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
        setSaveError(APP_THEME_SAVE_ERROR);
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
    const fallbackToSystem = deletedWasActive && themes.length === 1 && !pairHasDefaultSlot;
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
      await onDeleteAppTheme(
        buildLibrary(nextThemes, nextActiveId, nextLightId, nextDarkId),
        fallbackToSystem,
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
        setDeleteError(APP_THEME_DELETE_ERROR);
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
      ? "System"
      : THEME_PRESET_LABELS[presetTheme];
  const pairHasDefaultSlot =
    selectionMode === "pair" &&
    (lightId === DEFAULT_THEME_SLOT_ID || darkId === DEFAULT_THEME_SLOT_ID);
  const deleteConfirmDescription =
    selectedTheme === null
      ? ""
      : !isThemeActive(selectedTheme)
        ? `This removes “${selectedTheme.name}” from your saved App Themes. Your current app theme stays the same.`
        : pairHasDefaultSlot
          ? `This removes “${selectedTheme.name}” from your saved App Themes and switches the Light & Dark pair to Default Light and Default Dark.`
          : `This removes “${selectedTheme.name}” from your saved App Themes and switches the app back to the ${deletePresetLabel} app theme.`;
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
        <div className="flex flex-col gap-gutter-sm">
          <Text as="h2" id={confirmTitleId} variant="title-md">
            {`Reset “${selectedTheme.name}” to base colors?`}
          </Text>
          <Text id={confirmDescriptionId} variant="ui-md" tone="muted">
            {`This restores the default ${selectedTheme.baseMode} palette for this theme.`}
          </Text>
          {saveError ? (
            <p role="alert" className="m-0 font-ui text-label-md text-error">
              {saveError}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              ref={confirmCancelRef}
              type="button"
              disabled={resetting}
              className="inline-flex items-center justify-center rounded-full border border-outline-variant bg-surface-container-high px-3 py-1.5 font-label text-label-md text-on-surface hover:bg-surface-container-highest disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              onClick={cancelConfirm}
            >
              Cancel
            </button>
            <Button
              variant="primary"
              size="sm"
              disabled={resetting}
              onClick={() => void handleConfirmReset()}
            >
              Reset
            </Button>
          </div>
        </div>
      ) : null}

      {confirmMode === "delete" && selectedTheme ? (
        <div className="flex flex-col gap-gutter-sm">
          <Text as="h2" id={confirmTitleId} variant="title-md">
            {`Delete “${selectedTheme.name}”?`}
          </Text>
          <Text id={confirmDescriptionId} variant="ui-md" tone="muted">
            {deleteConfirmDescription}
          </Text>
          {deleteError ? (
            <p role="alert" className="m-0 font-ui text-label-md text-error">
              {deleteError}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              ref={confirmCancelRef}
              type="button"
              disabled={deleting}
              className="inline-flex items-center justify-center rounded-full border border-outline-variant bg-surface-container-high px-3 py-1.5 font-label text-label-md text-on-surface hover:bg-surface-container-highest disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              onClick={cancelConfirm}
            >
              Cancel
            </button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </div>
        </div>
      ) : null}

      {!confirmMode ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <h2
              id={titleId}
              className="m-0 font-label text-[15px] leading-snug font-semibold text-on-surface truncate"
            >
              Edit Theme
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Edit Theme"
              title="Close Edit Theme"
              className="w-7 h-7 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={X} size="sm" />
            </button>
          </div>

          {selectionMode === "pair" ? (
            <p
              data-testid="app-theme-pair-summary"
              className="m-0 font-ui text-label-md text-on-surface-variant"
            >
              {`Light: ${pairLightThemeName} · Dark: ${pairDarkThemeName}`}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <fieldset
              data-testid="app-theme-library"
              aria-label="Custom App Themes"
              className="border-0 p-0 m-0 min-w-0 flex flex-wrap items-center gap-1.5"
            >
              {themes.length === 0 ? (
                <span className="font-ui text-label-md text-on-surface-variant">
                  No custom App Themes yet.
                </span>
              ) : (
                themes.map((theme) => {
                  const isPressed =
                    selectionMode === "pair" ? isThemeActive(theme) : theme.id === selectedId;
                  const accent = resolveColorsForTheme(theme).accent;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      aria-pressed={isPressed}
                      onClick={() => handleSelectTheme(theme)}
                      className={cn(
                        "px-2.5 py-1 rounded-full border font-label text-label-md font-medium flex items-center gap-1.5 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                        isPressed
                          ? "border-primary bg-primary/10 text-on-surface"
                          : "border-outline-variant/70 bg-surface-container-low text-on-surface-variant hover:text-on-surface",
                      )}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-outline-variant/80 shrink-0"
                        style={{ backgroundColor: accent }}
                        aria-hidden="true"
                      />
                      <span>{theme.name}</span>
                    </button>
                  );
                })
              )}
            </fieldset>
            <button
              ref={newThemeButtonRef}
              type="button"
              onClick={openNewThemeForm}
              title="Create new App Theme"
              className="inline-flex items-center gap-1 rounded-full border-0 bg-transparent px-2.5 py-1 font-label text-label-md font-medium text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 cursor-pointer transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <Icon icon={Plus} size="xs" />
              <span>New Theme</span>
            </button>
          </div>

          {creating ? (
            <form
              onSubmit={(event) => void handleCreateTheme(event)}
              className="rounded-default bg-surface-container-low border border-outline-variant p-2.5 flex flex-col gap-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={createNameRef}
                  type="text"
                  placeholder="Theme name"
                  aria-label="New App Theme name"
                  aria-invalid={createError ? true : undefined}
                  aria-describedby={createError ? createErrorId : undefined}
                  value={createName}
                  onChange={(event) => {
                    setCreateName(event.target.value);
                    if (createError) {
                      setCreateError(null);
                    }
                  }}
                  className="flex-1 min-w-[140px] rounded-default border border-outline-variant bg-surface-container-low px-2.5 py-1 font-ui text-label-md text-on-surface placeholder:text-outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                />
                <SegmentedControl
                  aria-label="New App Theme base"
                  size="sm"
                  options={THEME_BASE_OPTIONS}
                  value={createBase}
                  onChange={(value) => {
                    setCreateBase(value);
                    if (createError) {
                      setCreateError(null);
                    }
                  }}
                  className="rounded-default"
                />
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={cancelNewThemeForm}
                    disabled={createBusy}
                    className={compactGhostButtonClass}
                  >
                    Cancel
                  </button>
                  <Button type="submit" variant="primary" size="sm" disabled={createBusy}>
                    Create
                  </Button>
                </div>
              </div>
              {createError ? (
                <p id={createErrorId} role="alert" className="m-0 font-ui text-label-md text-error">
                  {createError}
                </p>
              ) : null}
            </form>
          ) : null}

          {selectedTheme && resolvedColors ? (
            <>
              <div
                id="app-theme-preview"
                data-testid="app-theme-preview"
                aria-hidden="true"
                className="rounded-default border border-outline-variant/70 overflow-hidden grid grid-cols-[112px_1fr]"
                style={{
                  backgroundColor: resolvedColors.background,
                  color: resolvedColors.primaryText,
                }}
              >
                <div
                  data-testid="app-preview-sidebar"
                  className="p-2.5 border-r border-outline-variant/50 flex flex-col gap-1.5"
                  style={{ backgroundColor: resolvedColors.background }}
                >
                  <span className="font-label text-[10px] font-semibold uppercase tracking-wider opacity-60 px-1.5">
                    Library
                  </span>
                  <div
                    data-testid="app-preview-pill"
                    className="px-2 py-1 rounded-default text-[11px] font-medium flex items-center gap-1.5"
                    style={{
                      backgroundColor: resolvedColors.accent,
                      color: resolvedColors.onAccent,
                    }}
                  >
                    <Icon icon={Palette} size={13} />
                    <span>Appearance</span>
                  </div>
                </div>
                <div className="p-3">
                  <div
                    data-testid="app-preview-card"
                    className="rounded-default p-2.5 border border-outline-variant/60 flex flex-col gap-1"
                    style={{ backgroundColor: resolvedColors.cardSurface }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-headline text-[13px] font-semibold">Reading Room</span>
                      <span
                        data-testid="app-preview-button"
                        className="px-2 py-0.5 rounded-default text-[11px] font-medium"
                        style={{
                          backgroundColor: resolvedColors.accent,
                          color: resolvedColors.onAccent,
                        }}
                      >
                        Save
                      </span>
                    </div>
                    <p
                      data-testid="app-preview-muted"
                      className="m-0 font-ui text-[11px]"
                      style={{ color: resolvedColors.mutedText }}
                    >
                      Warm chrome with{" "}
                      <span
                        data-testid="app-preview-selection"
                        className="px-1 rounded-sm"
                        style={{
                          backgroundColor: resolvedColors.selection,
                          color: resolvedColors.primaryText,
                        }}
                      >
                        selected text
                      </span>{" "}
                      preview.
                    </p>
                  </div>
                </div>
              </div>

              <div data-testid="app-theme-editor" className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <input
                    ref={editNameRef}
                    type="text"
                    value={nameDraft}
                    aria-label="Theme name"
                    placeholder="Theme name"
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={nameError ? nameErrorId : undefined}
                    onChange={(event) => {
                      manuallySelectedRef.current = true;
                      setNameDraft(event.target.value);
                      if (nameError) {
                        setNameError(null);
                      }
                    }}
                    onBlur={submitRename}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        submitRename();
                      }
                    }}
                    className={compactNameInputClass}
                  />
                  <SegmentedControl
                    aria-label="Base"
                    size="sm"
                    options={THEME_BASE_OPTIONS}
                    value={selectedTheme.baseMode}
                    onChange={handleBaseChange}
                  />
                </div>
                {nameError ? (
                  <p id={nameErrorId} role="alert" className="m-0 font-ui text-label-md text-error">
                    {nameError}
                  </p>
                ) : null}

                <div className="rounded-default bg-surface-container-low/70 border border-outline-variant/60 divide-y divide-outline-variant/50 px-3">
                  {APP_ROLE_ROWS.map((role) => {
                    const roleWarnings = contrastWarnings[role.key] ?? [];
                    const descriptionId = `${hexErrorPrefix}-desc-${role.key}`;
                    const errorId = `${hexErrorPrefix}-error-${role.key}`;
                    const hexError = hexErrors[role.key];
                    return (
                      <div
                        key={role.key}
                        data-testid={`app-role-${role.key}`}
                        className="py-2 flex flex-col gap-1"
                        title={role.description}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-label text-label-md font-medium text-on-surface">
                              {role.label}
                            </span>
                            <span id={descriptionId} className="sr-only">
                              {role.description}
                            </span>
                            {roleWarnings.length > 0 ? (
                              <output
                                aria-live="polite"
                                title={roleWarnings.join(" ")}
                                data-testid={`app-theme-warning-${role.key}`}
                                className="inline-flex items-center text-status-warn cursor-help"
                              >
                                <Icon icon={AlertCircle} size="xs" />
                                <span className="sr-only">{roleWarnings.join(" ")}</span>
                              </output>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <input
                              type="text"
                              value={hexDrafts[role.key]}
                              aria-label={`${role.label} hex color`}
                              aria-invalid={hexError ? true : undefined}
                              aria-describedby={
                                hexError ? `${descriptionId} ${errorId}` : descriptionId
                              }
                              onChange={(event) =>
                                handleRoleColorChange(role.key, event.target.value)
                              }
                              className={compactHexInputClass}
                            />
                            <label
                              className="relative w-5 h-5 rounded-full border border-outline-variant/80 shadow-sm cursor-pointer overflow-hidden shrink-0 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary"
                              style={{ backgroundColor: resolvedColors[role.key] }}
                            >
                              <input
                                type="color"
                                value={resolvedColors[role.key].toLowerCase()}
                                aria-label={`${role.label} color picker`}
                                onChange={(event) =>
                                  handlePickerColorChange(role.key, event.target.value)
                                }
                                className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                              />
                            </label>
                          </div>
                        </div>
                        {hexError ? (
                          <p
                            id={errorId}
                            role="alert"
                            className="m-0 font-ui text-label-md text-error"
                          >
                            {hexError}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>

              {saveError ? (
                <p role="alert" className="m-0 font-ui text-label-md text-error">
                  {saveError}
                </p>
              ) : null}
            </>
          ) : null}

          {!selectedTheme && saveError ? (
            <p role="alert" className="m-0 font-ui text-label-md text-error">
              {saveError}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1">
              <button
                ref={resetButtonRef}
                type="button"
                disabled={!selectedTheme || !hasColorOverrides(selectedTheme)}
                onClick={openResetConfirm}
                className={compactGhostButtonClass}
              >
                Reset
              </button>
              <button
                ref={deleteButtonRef}
                type="button"
                disabled={!selectedTheme}
                onClick={openDeleteConfirm}
                className={cn(compactGhostButtonClass, "text-error hover:text-error")}
              >
                Delete
              </button>
            </div>
            <Button variant="primary" size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      ) : null}
    </Modal>
  );
}
