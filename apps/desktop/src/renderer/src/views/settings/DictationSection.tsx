import { Badge, Card, Icon, Mic, SectionHeader, Sparkles } from "@tranquility/design-system";
import {
  type AppSettings,
  DICTATION_AVAILABLE,
  type DictationStatus,
  type PartialAppSettings,
} from "@tranquility/shared";
import { useId, useState } from "react";
import { DictationEnginePanel } from "./DictationEnginePanel.js";
import { DictationStatusBadge } from "./DictationStatusBadge.js";
import { DictationStatusDetails } from "./DictationStatusDetails.js";
import {
  languageOptionLabel,
  onDeviceLanguageOptions,
  shortcutWarning,
} from "./dictationHelpers.js";
import { shouldShowRow } from "./search.js";

export const DICTATION_ENGINE_DESCRIPTION =
  "Runs speech recognition locally on your Mac so dictation works offline and stays private.";
export const DICTATION_USAGE_HINT =
  "Dictation uses Apple’s on-device speech and pastes the transcript into the active app.";

export interface DictationSectionProps {
  settings: AppSettings;
  dictation: DictationStatus;
  searchQuery?: string;
  sectionMatches?: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  onDownloadLanguage?: () => void;
  downloadProgress?: number | null;
  downloadError?: boolean;
}

export const DICTATION_COMING_SOON_COPY =
  "Dictation is coming soon. On-device speech recognition isn’t available yet.";

function DictationComingSoonSection({
  searchQuery = "",
  sectionMatches = false,
}: Pick<DictationSectionProps, "searchQuery" | "sectionMatches">) {
  const showCopy = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Coming soon",
    DICTATION_COMING_SOON_COPY,
  );
  return (
    <Card variant="shell" data-testid="dictation-section">
      <div className="flex flex-col gap-gutter-sm">
        <SectionHeader
          title="Dictation (STT)"
          icon={Mic}
          className="px-1.5 py-1"
          trailing={
            <Badge
              data-testid="dictation-status-badge"
              variant="status"
              tone="neutral"
              className="gap-1 px-2 py-0.5 font-mono text-mono-sm font-normal"
            >
              <Icon icon={Sparkles} size="xs" className="text-primary" />
              <span>Coming soon</span>
            </Badge>
          }
        />
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-2 px-2 py-1.5">
            {showCopy ? (
              <p
                data-testid="dictation-coming-soon-copy"
                className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant"
              >
                {DICTATION_COMING_SOON_COPY}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </Card>
  );
}

/**
 * Compact Stitch-style Dictation (STT) section. While gated off it shows a non-actionable Coming soon card.
 */
export function DictationSection(props: DictationSectionProps) {
  if (!DICTATION_AVAILABLE) {
    return (
      <DictationComingSoonSection
        searchQuery={props.searchQuery}
        sectionMatches={props.sectionMatches}
      />
    );
  }
  return <AvailableDictationSection {...props} />;
}

function AvailableDictationSection({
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

  return (
    <Card variant="shell" data-testid="dictation-section">
      <div className="flex flex-col gap-gutter-sm">
        <SectionHeader
          title="Dictation (STT)"
          icon={Mic}
          className="px-1.5 py-1"
          trailing={<DictationStatusBadge dictation={dictation} />}
        />
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-2 px-2 py-1.5">
            {showStatus ? (
              <DictationStatusDetails
                dictation={dictation}
                onDownloadLanguage={onDownloadLanguage}
                downloadProgress={downloadProgress}
                downloadError={downloadError}
                canDownload={downloadAvailable}
                downloadInProgress={downloadInProgress}
              />
            ) : null}

            {showEngineSubsection ? (
              <DictationEnginePanel
                expanded={engineBodyOpen}
                panelId={enginePanelId}
                onToggle={() => setEngineExpanded((expanded) => !expanded)}
                showLanguage={showLanguage}
                showShortcut={showShortcut}
                warning={warning}
                dictation={dictation}
                settings={settings}
                languageOptions={languageOptions}
                requestedLanguage={requestedLanguage}
                hasSelectedLanguageOption={hasSelectedLanguageOption}
                resolvedHelper={resolvedHelper}
                downloadInProgress={downloadInProgress}
                engineDescription={DICTATION_ENGINE_DESCRIPTION}
                usageHint={DICTATION_USAGE_HINT}
                onUpdateSettings={onUpdateSettings}
              />
            ) : null}
          </div>
        </div>
      </div>
    </Card>
  );
}
