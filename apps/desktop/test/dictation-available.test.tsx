// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type DictationStatus,
  type DictationSupportedLanguage,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tranquility/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tranquility/shared")>();
  return { ...actual, DICTATION_AVAILABLE: true };
});

import { DictationSection } from "../src/renderer/src/views/settings/DictationSection.js";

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

function createSettings(overrides?: (settings: AppSettings) => void): AppSettings {
  const settings = structuredClone(DEFAULT_APP_SETTINGS);
  overrides?.(settings);
  return settings;
}

function renderSection(
  options: {
    settings?: AppSettings;
    dictation?: DictationStatus;
    onDownloadLanguage?: () => void;
    downloadProgress?: number | null;
    downloadError?: boolean;
  } = {},
) {
  const onUpdateSettings = vi.fn();
  const view = render(
    <DictationSection
      settings={options.settings ?? createSettings()}
      dictation={options.dictation ?? createStatus()}
      onUpdateSettings={onUpdateSettings}
      onDownloadLanguage={options.onDownloadLanguage}
      downloadProgress={options.downloadProgress}
      downloadError={options.downloadError}
    />,
  );
  return { ...view, onUpdateSettings };
}

describe("DictationSection available controls", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders ready status and updates language and shortcut controls", () => {
    const { onUpdateSettings } = renderSection();

    const section = screen.getByTestId("dictation-section");
    expect(within(section).getByRole("heading", { name: "Dictation (STT)" })).toBeVisible();
    expect(within(section).getByTestId("dictation-status-badge")).toHaveTextContent("ready");
    expect(
      within(section).getByText("Apple Speech · On-device · Ready", { exact: true }),
    ).toBeInTheDocument();

    const subsectionTrigger = within(section).getByRole("button", {
      name: "On-Device Speech Engine",
    });
    expect(subsectionTrigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(within(section).getByRole("button", { name: "About On-Device Speech Engine" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Runs speech recognition locally on your Mac",
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.click(subsectionTrigger);
    expect(subsectionTrigger).toHaveAttribute("aria-expanded", "true");
    const languageSelect = within(section).getByLabelText("Language");
    expect(languageSelect).toHaveValue("auto");
    expect(within(section).getByText("Resolves to English (en-US) from macOS.")).toBeVisible();
    fireEvent.change(languageSelect, { target: { value: "de-DE" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ stt: { language: "de-DE" } });

    const modeGroup = within(section).getByRole("radiogroup", {
      name: "Dictation trigger mode",
    });
    expect(within(modeGroup).getByRole("radio", { name: "Hold" })).toBeChecked();
    fireEvent.click(within(modeGroup).getByRole("radio", { name: "Toggle" }));
    expect(onUpdateSettings).toHaveBeenCalledWith({ stt: { activationMode: "toggle" } });
  });

  it("shows actionable missing-asset, downloading, and retry states", () => {
    const onDownloadLanguage = vi.fn();
    const missing = renderSection({
      dictation: createStatus({
        state: "unavailable",
        reason: "assets-missing",
        supportedLanguages: [
          {
            id: "en-US",
            label: "English (United States)",
            onDevice: true,
            assetStatus: "downloadable",
          },
        ],
      }),
      onDownloadLanguage,
    });
    expect(
      screen.getByText("On-device speech for English (United States) isn’t installed yet."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Download Language" }));
    expect(onDownloadLanguage).toHaveBeenCalledTimes(1);
    missing.unmount();

    const downloading = renderSection({
      dictation: createStatus({
        state: "unavailable",
        reason: "assets-downloading",
      }),
      downloadProgress: 48,
    });
    expect(screen.getByRole("progressbar")).toBeVisible();
    expect(screen.getByRole("button", { name: /Downloading/ })).toBeDisabled();
    downloading.unmount();

    const failed = renderSection({
      dictation: createStatus({
        state: "unavailable",
        reason: "assets-missing",
      }),
      onDownloadLanguage,
      downloadError: true,
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn’t download on-device speech. Try again.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onDownloadLanguage).toHaveBeenCalledTimes(2);
    failed.unmount();
  });

  it("shows warnings and unavailable explanations for shortcut and locale states", () => {
    const warning = renderSection({
      dictation: createStatus({
        state: "unavailable",
        reason: "locale-unsupported",
        shortcut: {
          status: "unavailable",
          accelerator: "Alt+Space",
          unavailableReason: "conflict",
        },
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "On-Device Speech Engine" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Alt+Space is unavailable.");
    expect(screen.getByText("⌥ Space")).toHaveAttribute("title", "Alt+Space");
    expect(
      screen.getByText("On-device Dictation isn’t available for this language on this Mac."),
    ).toBeVisible();
    warning.unmount();

    const toggle = renderSection({
      settings: createSettings((settings) => {
        settings.stt.activationMode = "toggle";
        settings.stt.language = "xx-XX";
      }),
      dictation: createStatus({
        state: "unavailable",
        reason: "helper-unavailable",
        requestedLanguage: "xx-XX",
        resolvedLocale: null,
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "On-Device Speech Engine" }));
    expect(screen.getByText("Press Alt+Space to start and stop dictating.")).toBeVisible();
    expect(screen.getByLabelText("Language")).toHaveValue("xx-XX");
    expect(
      screen.getByText("On-device Dictation is unavailable. Restart Tranquility to try again."),
    ).toBeVisible();
    toggle.unmount();

    const mock = renderSection({
      dictation: createStatus({ engine: "mock", api: "mock" }),
      settings: createSettings((settings) => {
        settings.stt.language = "de-DE";
      }),
    });
    expect(screen.getByTestId("dictation-status-badge")).toHaveTextContent(
      "Mock Dictation · Test mode",
    );
    expect(screen.getByText("Test builds use a deterministic mock transcript.")).toBeVisible();
    mock.unmount();
  });
});
