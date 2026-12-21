// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type DictationStatus,
  type DictationSupportedLanguage,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DICTATION_COMING_SOON_COPY,
  DictationSection,
} from "../src/renderer/src/views/settings/DictationSection.js";

const SUPPORTED_LANGUAGES: DictationSupportedLanguage[] = [
  { id: "en-US", label: "English (United States)", onDevice: true, assetStatus: "installed" },
  { id: "de-DE", label: "German (Germany)", onDevice: true, assetStatus: "installed" },
];

function createStatus(overrides: Partial<DictationStatus> = {}): DictationStatus {
  return {
    engine: "apple-speech",
    api: "speech-analyzer",
    state: "ready",
    reason: null,
    requestedLanguage: "auto",
    resolvedLocale: "en-US",
    supportedLanguages: SUPPORTED_LANGUAGES,
    shortcut: {
      status: "registered",
      accelerator: "Alt+Space",
      unavailableReason: null,
    },
    downloadProgress: null,
    downloadError: false,
    ...overrides,
  };
}

function createSettings(): AppSettings {
  return structuredClone(DEFAULT_APP_SETTINGS);
}

function renderSection(
  options: {
    dictation?: DictationStatus;
    searchQuery?: string;
    sectionMatches?: boolean;
    onDownloadLanguage?: () => void;
    downloadProgress?: number | null;
    downloadError?: boolean;
  } = {},
) {
  const onUpdateSettings = vi.fn();
  const onDownloadLanguage = options.onDownloadLanguage ?? vi.fn();
  const view = render(
    <DictationSection
      settings={createSettings()}
      dictation={options.dictation ?? createStatus()}
      searchQuery={options.searchQuery ?? ""}
      sectionMatches={options.sectionMatches ?? false}
      onUpdateSettings={onUpdateSettings}
      onDownloadLanguage={onDownloadLanguage}
      downloadProgress={options.downloadProgress}
      downloadError={options.downloadError}
    />,
  );
  return { ...view, onUpdateSettings, onDownloadLanguage };
}

function expectNonActionableComingSoonSection(section: HTMLElement) {
  expect(within(section).getByRole("heading", { name: "Dictation (STT)" })).toBeVisible();
  expect(within(section).getByTestId("dictation-status-badge")).toHaveTextContent("Coming soon");
  expect(within(section).getByTestId("dictation-coming-soon-copy")).toHaveTextContent(
    DICTATION_COMING_SOON_COPY,
  );
  expect(within(section).queryAllByRole("button")).toEqual([]);
  expect(within(section).queryByRole("combobox")).not.toBeInTheDocument();
  expect(within(section).queryByRole("radio")).not.toBeInTheDocument();
  expect(within(section).queryByRole("link")).not.toBeInTheDocument();
  expect(within(section).queryByRole("progressbar")).not.toBeInTheDocument();
  expect(section).not.toHaveTextContent(
    /Download Language|Downloading|Retry|On-Device Speech Engine|Apple Speech|unavailable|Ready|Mock Dictation|Shortcut|Language/,
  );
}

describe("DictationSection coming soon card", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the Dictation (STT) Coming soon card with explanatory copy and no actionable controls", () => {
    renderSection();
    const section = screen.getByTestId("dictation-section");

    expectNonActionableComingSoonSection(section);
    expect(section).not.toHaveClass("tq-nested-card");
  });

  it("stays non-actionable for missing assets, downloading, checking, mock, and unavailable engine states", () => {
    const onDownloadLanguage = vi.fn();
    const cases: Array<Partial<DictationStatus>> = [
      { state: "checking", resolvedLocale: null, reason: null },
      { engine: "mock", api: "mock", state: "ready", reason: null },
      { state: "unavailable", reason: "assets-missing" },
      { state: "unavailable", reason: "assets-downloading" },
      { state: "unavailable", reason: "helper-unavailable", resolvedLocale: null },
      { state: "unavailable", reason: "locale-unsupported", resolvedLocale: null },
    ];

    for (const overrides of cases) {
      const view = renderSection({
        dictation: createStatus(overrides),
        onDownloadLanguage,
        downloadProgress: 48,
        downloadError: true,
      });
      expectNonActionableComingSoonSection(screen.getByTestId("dictation-section"));
      expect(onDownloadLanguage).not.toHaveBeenCalled();
      expect(view.onUpdateSettings).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("shows the Coming soon copy for Coming soon search terms and when the section title matches", () => {
    const searchMatch = renderSection({ searchQuery: "Coming soon" });
    expect(screen.getByTestId("dictation-coming-soon-copy")).toBeVisible();
    searchMatch.unmount();

    renderSection({ searchQuery: "Dictation", sectionMatches: true });
    expect(screen.getByTestId("dictation-coming-soon-copy")).toBeVisible();
  });
});
