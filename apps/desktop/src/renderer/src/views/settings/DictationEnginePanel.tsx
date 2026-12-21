import {
  AlertCircle,
  AudioLines,
  Icon,
  SegmentedControl,
  Select,
  cn,
} from "@tranquility/design-system";
import type {
  AppSettings,
  DictationMode,
  DictationStatus,
  DictationSupportedLanguage,
  PartialAppSettings,
} from "@tranquility/shared";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { SettingsSubsectionHeader } from "./SettingsSubsectionHeader.js";
import { languageOptionLabel } from "./dictationHelpers.js";

export interface DictationEnginePanelProps {
  expanded: boolean;
  panelId: string;
  onToggle: () => void;
  showLanguage: boolean;
  showShortcut: boolean;
  warning: { copy: string; error: boolean } | null;
  dictation: DictationStatus;
  settings: AppSettings;
  languageOptions: readonly DictationSupportedLanguage[];
  requestedLanguage: string;
  hasSelectedLanguageOption: boolean;
  resolvedHelper: string | null;
  downloadInProgress: boolean;
  engineDescription: string;
  usageHint: string;
  onUpdateSettings: (patch: PartialAppSettings) => void;
}

export function DictationEnginePanel({
  expanded,
  panelId,
  onToggle,
  showLanguage,
  showShortcut,
  warning,
  dictation,
  settings,
  languageOptions,
  requestedLanguage,
  hasSelectedLanguageOption,
  resolvedHelper,
  downloadInProgress,
  engineDescription,
  usageHint,
  onUpdateSettings,
}: DictationEnginePanelProps) {
  return (
    <div data-testid="dictation-engine-subsection" className="flex flex-col gap-2">
      <SettingsSubsectionHeader
        title="On-Device Speech Engine"
        icon={AudioLines}
        expanded={expanded}
        panelId={panelId}
        onToggle={onToggle}
        description="Configure the local speech recognition language and dictation shortcut."
        focusVisibleClassName="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        info={
          <InfoTooltip label="About On-Device Speech Engine">
            <span>
              {engineDescription} {usageHint}
            </span>
          </InfoTooltip>
        }
      />

      {showShortcut && warning ? (
        <div
          role="alert"
          className={cn(
            "flex items-start gap-1.5 font-ui text-ui-sm leading-snug",
            warning.error ? "text-status-err" : "text-status-warn",
          )}
        >
          <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0" />
          <span>{warning.copy}</span>
        </div>
      ) : null}

      {expanded ? (
        <div
          id={panelId}
          className="flex flex-col gap-2.5 pt-1"
          data-testid="dictation-engine-panel"
        >
          {showLanguage ? (
            <div className="flex flex-col gap-1">
              <label
                htmlFor="dictation-language"
                className="font-label text-label-md font-medium text-on-surface-variant"
              >
                Language
              </label>
              <Select
                id="dictation-language"
                data-testid="dictation-language"
                value={requestedLanguage}
                disabled={downloadInProgress}
                onChange={(event) => {
                  onUpdateSettings({ stt: { language: event.target.value } });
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
                  className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant"
                >
                  {resolvedHelper}
                </p>
              ) : null}
            </div>
          ) : null}

          {showShortcut ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <span className="inline-flex items-center gap-1.5 font-label text-label-md font-medium text-on-surface-variant">
                  <span>Shortcut</span>
                  <kbd
                    title="Alt+Space"
                    className="inline-flex items-center justify-center rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 font-mono text-mono-sm text-on-surface-variant"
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
                    onUpdateSettings({ stt: { activationMode: value as DictationMode } });
                  }}
                  aria-label="Dictation trigger mode"
                  size="sm"
                  disabled={downloadInProgress}
                />
              </div>
              <p className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant">
                {settings.stt.activationMode === "hold"
                  ? "Hold Alt+Space to dictate."
                  : "Press Alt+Space to start and stop dictating."}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
