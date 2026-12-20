import {
  AlertCircle,
  AudioLines,
  Badge,
  Button,
  Card,
  ChevronRight,
  CircleCheck,
  CollapsibleSection,
  Download,
  Icon,
  Info,
  LoaderCircle,
  Mic,
  MicOff,
  ProgressBar,
  RefreshCw,
  SegmentedControl,
  Select,
  Sparkles,
  badgeVariants,
  cn,
} from "@tranquility/design-system";
import type {
  AppSettings,
  DictationMode,
  DictationStatus,
  DictationSupportedLanguage,
  PartialAppSettings,
} from "@tranquility/shared";
import { useId, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { shouldShowRow } from "./search.js";

export const DICTATION_ENGINE_DESCRIPTION =
  "Runs speech recognition locally on your Mac so dictation works offline and stays private.";
export const DICTATION_USAGE_HINT =
  "Dictation uses Apple’s on-device speech and pastes the transcript into the active app.";

export interface DictationSectionProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: AppSettings;
  dictation: DictationStatus;
  searchQuery?: string;
  sectionMatches?: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  onDownloadLanguage?: () => void;
  downloadProgress?: number | null;
  downloadError?: boolean;
}

function baseLanguageName(label: string): string {
  const searchable = label.trim();
  const index = searchable.indexOf(" (");
  return index === -1 ? searchable : searchable.slice(0, index);
}

function displayLanguageName(
  code: string,
  supported: readonly DictationSupportedLanguage[],
): string {
  const match = supported.find((language) => language.id === code);
  if (match) {
    return baseLanguageName(match.label);
  }
  try {
    const names = new Intl.DisplayNames(["en"], { type: "language" });
    const resolved = names.of(code);
    if (resolved && resolved !== code) {
      return resolved;
    }
  } catch {
    // Fall back to the locale code when Intl.DisplayNames is unavailable.
  }
  return code;
}

function languageOptionLabel(
  code: string,
  supported: readonly DictationSupportedLanguage[],
): string {
  const name = displayLanguageName(code, supported);
  return name === code ? code : `${name} (${code})`;
}

function requestedLanguageName(dictation: DictationStatus): string {
  const code =
    dictation.requestedLanguage === "auto"
      ? (dictation.resolvedLocale ?? dictation.requestedLanguage)
      : dictation.requestedLanguage;
  const match = dictation.supportedLanguages.find((language) => language.id === code);
  if (match) {
    return match.label;
  }
  if (code === "auto") {
    return "English (United States)";
  }
  return languageOptionLabel(code, dictation.supportedLanguages);
}

function onDeviceLanguageOptions(
  supported: readonly DictationSupportedLanguage[],
): DictationSupportedLanguage[] {
  const deduped = new Map<string, DictationSupportedLanguage>();
  for (const language of supported) {
    if (language.onDevice === true && !deduped.has(language.id)) {
      deduped.set(language.id, language);
    }
  }
  return [...deduped.values()].sort((a, b) => {
    const labelA = languageOptionLabel(a.id, supported);
    const labelB = languageOptionLabel(b.id, supported);
    return labelA.localeCompare(labelB);
  });
}

function statusBadge(dictation: DictationStatus) {
  if (dictation.state === "checking") {
    return (
      <output
        data-testid="dictation-status-badge"
        aria-live="polite"
        aria-busy="true"
        className={cn(
          badgeVariants({ variant: "status", tone: "neutral" }),
          "gap-1 px-2 py-0.5 font-mono text-[11px] font-normal",
        )}
      >
        <Icon icon={LoaderCircle} size="xs" className="animate-spin text-primary" />
        <span>Checking on-device Dictation…</span>
      </output>
    );
  }
  if (dictation.state === "ready" && dictation.engine === "mock") {
    return (
      <Badge
        data-testid="dictation-status-badge"
        variant="status"
        tone="neutral"
        className="gap-1 px-2 py-0.5 font-mono text-[11px] font-normal"
      >
        <Icon icon={Sparkles} size="xs" className="text-primary" />
        <span>Mock Dictation · Test mode</span>
      </Badge>
    );
  }
  if (dictation.state === "ready") {
    return (
      <Badge
        data-testid="dictation-status-badge"
        variant="status"
        tone="neutral"
        className="gap-1 px-2 py-0.5 font-mono text-[11px] font-normal"
      >
        <Icon icon={CircleCheck} size="xs" className="text-primary" />
        <span>ready</span>
      </Badge>
    );
  }
  return (
    <Badge
      data-testid="dictation-status-badge"
      variant="status"
      tone="neutral"
      className="gap-1 px-2 py-0.5 font-mono text-[11px] font-normal"
    >
      <Icon icon={MicOff} size="xs" className="text-on-surface-variant" />
      <span>unavailable</span>
    </Badge>
  );
}

function statusDetails(
  dictation: DictationStatus,
  options: {
    onDownloadLanguage?: () => void;
    downloadProgress?: number | null;
    downloadError?: boolean;
    canDownload: boolean;
    downloadInProgress: boolean;
  },
) {
  if (dictation.state === "checking") {
    return null;
  }
  if (dictation.state === "ready" && dictation.engine === "mock") {
    return (
      <p className="m-0 font-ui text-[11px] leading-snug text-on-surface-variant">
        Test builds use a deterministic mock transcript.
      </p>
    );
  }
  if (dictation.state === "ready") {
    return (
      <div
        data-testid="dictation-engine-status"
        className="flex flex-wrap items-center gap-1.5 font-ui text-[12px] leading-snug text-on-surface"
      >
        <Icon icon={CircleCheck} size="xs" className="text-primary" />
        <span>Apple Speech · On-device · Ready</span>
      </div>
    );
  }

  const reason = dictation.reason;
  if (reason === "assets-downloading" && options.downloadInProgress) {
    const languageName = requestedLanguageName(dictation);
    const progress = options.downloadProgress;
    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-ui text-[11px] leading-snug text-on-surface-variant">
            Downloading on-device speech for {languageName}…
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled
            aria-busy="true"
            className="gap-1 px-2.5 py-1"
          >
            <Icon icon={LoaderCircle} size="xs" className="animate-spin" />
            <span>Downloading…</span>
          </Button>
        </div>
        <ProgressBar
          value={progress ?? 0}
          indeterminate={progress === null || progress === undefined}
          aria-label={`Downloading on-device speech for ${languageName}`}
          className="w-full"
        />
      </div>
    );
  }
  if (reason === "assets-missing" && options.canDownload) {
    if (options.downloadError) {
      return (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 font-ui text-[11px] leading-snug text-status-err"
        >
          <span className="inline-flex items-start gap-1.5">
            <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0" />
            <span>Couldn’t download on-device speech. Try again.</span>
          </span>
          <Button
            variant="utility"
            size="sm"
            disabled={!options.onDownloadLanguage}
            onClick={options.onDownloadLanguage}
            className="gap-1 px-2 py-1 text-status-err hover:text-status-err"
          >
            <Icon icon={RefreshCw} size="xs" />
            <span>Retry</span>
          </Button>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 font-ui text-[11px] leading-snug text-on-surface-variant">
        <span className="inline-flex items-start gap-1.5">
          <Icon icon={Info} size="xs" className="mt-0.5 shrink-0" />
          <span>On-device speech for {requestedLanguageName(dictation)} isn’t installed yet.</span>
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={!options.onDownloadLanguage}
          onClick={options.onDownloadLanguage}
          className="gap-1 px-2.5 py-1"
        >
          <Icon icon={Download} size="xs" />
          <span>Download Language</span>
        </Button>
      </div>
    );
  }
  if (reason === "helper-unavailable" || reason === "helper-crashed") {
    return (
      <div className="flex items-start gap-1.5 font-ui text-[11px] leading-snug text-status-err">
        <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0" />
        <span>On-device Dictation is unavailable. Restart Tranquility to try again.</span>
      </div>
    );
  }
  const copy =
    reason === "locale-unsupported" ||
    reason === "assets-missing" ||
    reason === "assets-downloading"
      ? "On-device Dictation isn’t available for this language on this Mac."
      : reason === "not-darwin"
        ? "On-device Dictation isn’t available on this Mac."
        : "On-device Dictation isn’t available on this version of macOS.";
  return (
    <div className="flex items-start gap-1.5 font-ui text-[11px] leading-snug text-on-surface-variant">
      <Icon icon={Info} size="xs" className="mt-0.5 shrink-0" />
      <span>{copy}</span>
    </div>
  );
}

function shortcutWarning(dictation: DictationStatus): { copy: string; error: boolean } | null {
  if (dictation.state === "checking" || dictation.shortcut.status !== "unavailable") {
    return null;
  }
  if (dictation.shortcut.unavailableReason === "input-monitoring") {
    return {
      copy: "Hold mode needs Input Monitoring. Grant Input Monitoring or switch to Toggle.",
      error: false,
    };
  }
  if (
    dictation.shortcut.unavailableReason === "conflict" ||
    dictation.shortcut.unavailableReason === "invalid-accelerator"
  ) {
    return { copy: "Alt+Space is unavailable.", error: false };
  }
  return { copy: "On-device Dictation shortcut is unavailable.", error: true };
}

/**
 * Compact Stitch-style Dictation (STT) section with engine status, language, shortcut, and download state.
 */
export function DictationSection({
  open,
  onOpenChange,
  settings,
  dictation,
  searchQuery = "",
  sectionMatches = false,
  onUpdateSettings,
  onDownloadLanguage,
  downloadProgress,
  downloadError,
}: DictationSectionProps) {
  const [engineExpanded, setEngineExpanded] = useState(false);
  const enginePanelId = useId();
  const isSearching = searchQuery.trim().length > 0;
  const showStatus = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Apple Speech",
    "On-device",
    "Unavailable",
    "Ready",
    "Checking on-device Dictation…",
    "Mock Dictation",
    "Test mode",
    "Test builds use a deterministic mock transcript.",
    "Download Language",
    "Downloading on-device speech",
    "On-device Dictation",
    "Restart Tranquility",
    "Couldn’t download on-device speech. Try again.",
  );
  const showLanguage = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Language",
    "Auto-detect (System)",
    "Uses your Mac’s language by default.",
    "Resolves to",
  );
  const showShortcut = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Shortcut",
    "Hold",
    "Toggle",
    "Alt+Space",
    "⌥ Space",
    "Dictation trigger mode",
    "Hold Alt+Space to dictate.",
    "Press Alt+Space to start and stop dictating.",
    "Hold mode needs Input Monitoring. Grant Input Monitoring or switch to Toggle.",
    "Alt+Space is unavailable.",
    "On-device Dictation shortcut is unavailable.",
  );
  const showEngineSubsection =
    showLanguage ||
    showShortcut ||
    shouldShowRow(
      searchQuery,
      sectionMatches,
      "On-Device Speech Engine",
      "Configure the local speech recognition language and dictation shortcut.",
    );
  const engineBodyOpen = engineExpanded || (isSearching && (showLanguage || showShortcut));
  const languageOptions = onDeviceLanguageOptions(dictation.supportedLanguages);
  const requestedLanguage = settings.stt.language;
  const hasSelectedLanguageOption =
    requestedLanguage === "auto" ||
    languageOptions.some((language) => language.id === requestedLanguage);
  const resolvedHelper =
    requestedLanguage !== "auto"
      ? null
      : dictation.resolvedLocale
        ? `Resolves to ${languageOptionLabel(dictation.resolvedLocale, dictation.supportedLanguages)} from macOS.`
        : "Uses your Mac’s language by default.";
  const warning = shortcutWarning(dictation);
  const downloadLanguageMatches = dictation.requestedLanguage === settings.stt.language;
  const modernSpeechPath =
    dictation.engine === "apple-speech" && dictation.api === "speech-analyzer";
  const downloadInProgress =
    dictation.state === "unavailable" &&
    dictation.reason === "assets-downloading" &&
    modernSpeechPath &&
    downloadLanguageMatches;
  const downloadAvailable =
    dictation.state === "unavailable" &&
    dictation.reason === "assets-missing" &&
    modernSpeechPath &&
    downloadLanguageMatches;

  const title = (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
      <span className="truncate">Dictation (STT)</span>
      {statusBadge(dictation)}
    </span>
  );

  return (
    <Card variant="shell" data-testid="dictation-section">
      <CollapsibleSection title={title} icon={Mic} open={open} onOpenChange={onOpenChange}>
        <div className="flex flex-col gap-2.5 pt-gutter-xs">
          <div className="flex flex-col gap-2 px-2 py-1.5">
            {showStatus
              ? statusDetails(dictation, {
                  onDownloadLanguage,
                  downloadProgress,
                  downloadError,
                  canDownload: downloadAvailable,
                  downloadInProgress,
                })
              : null}

            {showEngineSubsection ? (
              <div data-testid="dictation-engine-subsection" className="flex flex-col gap-2">
                <div className="flex flex-col gap-0.5">
                  <div className="inline-flex min-w-0 items-center gap-0.5 self-start">
                    <button
                      type="button"
                      aria-expanded={engineBodyOpen}
                      aria-controls={enginePanelId}
                      onClick={() => setEngineExpanded((expanded) => !expanded)}
                      className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-default px-1.5 py-1 -ml-1.5 text-left transition-colors duration-state-change hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      <Icon icon={AudioLines} size="xs" className="text-on-surface-variant" />
                      <h3 className="m-0 truncate font-label text-[12px] font-semibold leading-tight text-on-surface">
                        On-Device Speech Engine
                      </h3>
                      <Icon
                        icon={ChevronRight}
                        size="xs"
                        className={cn(
                          "text-on-surface-variant transition-transform duration-state-change",
                          engineBodyOpen && "rotate-90",
                        )}
                      />
                    </button>
                    <InfoTooltip label="About On-Device Speech Engine">
                      <span>
                        {DICTATION_ENGINE_DESCRIPTION} {DICTATION_USAGE_HINT}
                      </span>
                    </InfoTooltip>
                  </div>
                  <p className="m-0 font-ui text-[11px] text-on-surface-variant">
                    Configure the local speech recognition language and dictation shortcut.
                  </p>
                </div>

                {showShortcut && warning ? (
                  <div
                    role="alert"
                    className={cn(
                      "flex items-start gap-1.5 font-ui text-[11px] leading-snug",
                      warning.error ? "text-status-err" : "text-status-warn",
                    )}
                  >
                    <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0" />
                    <span>{warning.copy}</span>
                  </div>
                ) : null}

                {engineBodyOpen ? (
                  <div
                    id={enginePanelId}
                    className="flex flex-col gap-2.5 pt-1"
                    data-testid="dictation-engine-panel"
                  >
                    {showLanguage ? (
                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor="dictation-language"
                          className="font-label text-[12px] font-medium text-on-surface-variant"
                        >
                          Language
                        </label>
                        <Select
                          id="dictation-language"
                          data-testid="dictation-language"
                          value={requestedLanguage}
                          disabled={downloadInProgress}
                          onChange={(event) => {
                            void onUpdateSettings({
                              stt: { language: event.target.value },
                            });
                          }}
                          className="py-1.5"
                        >
                          <option value="auto">Auto-detect (System)</option>
                          {!hasSelectedLanguageOption && requestedLanguage !== "auto" ? (
                            <option value={requestedLanguage}>
                              {languageOptionLabel(requestedLanguage, dictation.supportedLanguages)}
                            </option>
                          ) : null}
                          {languageOptions.map((language) => (
                            <option key={language.id} value={language.id}>
                              {languageOptionLabel(language.id, dictation.supportedLanguages)}
                            </option>
                          ))}
                        </Select>
                        {resolvedHelper ? (
                          <p
                            data-testid="dictation-resolved-locale"
                            className="m-0 font-ui text-[11px] leading-snug text-on-surface-variant"
                          >
                            {resolvedHelper}
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    {showShortcut ? (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <span className="inline-flex items-center gap-1.5 font-label text-[12px] font-medium text-on-surface-variant">
                            <span>Shortcut</span>
                            <kbd
                              title="Alt+Space"
                              className="inline-flex items-center justify-center rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 font-mono text-[10px] text-on-surface-variant"
                            >
                              ⌥ Space
                            </kbd>
                          </span>
                          <SegmentedControl
                            options={[
                              { value: "hold", label: "Hold" },
                              { value: "toggle", label: "Toggle" },
                            ]}
                            value={settings.stt.activationMode}
                            onChange={(value) => {
                              void onUpdateSettings({
                                stt: { activationMode: value as DictationMode },
                              });
                            }}
                            aria-label="Dictation trigger mode"
                            size="sm"
                            disabled={downloadInProgress}
                          />
                        </div>
                        <p className="m-0 font-ui text-[11px] leading-snug text-on-surface-variant">
                          {settings.stt.activationMode === "hold"
                            ? "Hold Alt+Space to dictate."
                            : "Press Alt+Space to start and stop dictating."}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </CollapsibleSection>
    </Card>
  );
}
