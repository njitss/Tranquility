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
import { DictationSection } from "../src/renderer/src/views/settings/DictationSection.js";

const SUPPORTED_LANGUAGES: DictationSupportedLanguage[] = [
  { id: "en-US", label: "English (United States)", onDevice: true, assetStatus: "installed" },
  { id: "de-DE", label: "German (Germany)", onDevice: true, assetStatus: "installed" },
  { id: "ja-JP", label: "Japanese (Japan)", onDevice: true, assetStatus: "installed" },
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
    searchQuery?: string;
    sectionMatches?: boolean;
    onDownloadLanguage?: () => void;
    downloadProgress?: number | null;
    downloadError?: boolean;
  } = {},
) {
  const onUpdateSettings = vi.fn();
  const onOpenChange = vi.fn();
  const view = render(
    <DictationSection
      open
      onOpenChange={onOpenChange}
      settings={options.settings ?? createSettings()}
      dictation={options.dictation ?? createStatus()}
      searchQuery={options.searchQuery ?? ""}
      sectionMatches={options.sectionMatches ?? false}
      onUpdateSettings={onUpdateSettings}
      onDownloadLanguage={options.onDownloadLanguage}
      downloadProgress={options.downloadProgress}
      downloadError={options.downloadError}
    />,
  );
  return { ...view, onUpdateSettings, onOpenChange };
}

describe("DictationSection", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the compact Stitch Dictation (STT) section header with Mic icon, status badge, and ready status without legacy placeholder controls", () => {
    const { onOpenChange } = renderSection();

    const section = screen.getByTestId("dictation-section");
    const trigger = within(section).getByRole("button", { name: /Dictation \(STT\)/i });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(within(trigger).getByTestId("dictation-status-badge")).toHaveTextContent("ready");
    expect(
      within(section).getByText("Apple Speech · On-device · Ready", { exact: true }),
    ).toBeInTheDocument();

    expect(within(section).queryByText("Coming soon")).not.toBeInTheDocument();
    expect(
      within(section).queryByText("On-device Dictation in development."),
    ).not.toBeInTheDocument();
    expect(within(section).queryByLabelText("Provider")).not.toBeInTheDocument();
    expect(within(section).queryByLabelText("Model")).not.toBeInTheDocument();
    expect(
      within(section).queryByRole("button", { name: /Load STT Model/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows checking, mock, and unavailable engine status variants with exact Stitch copy", () => {
    const { unmount } = renderSection({
      dictation: createStatus({ state: "checking", resolvedLocale: null, reason: null }),
    });
    const checkingBadge = screen.getByTestId("dictation-status-badge");
    expect(checkingBadge).toHaveTextContent("Checking on-device Dictation…");
    expect(checkingBadge).toHaveAttribute("aria-busy", "true");
    unmount();

    const mock = renderSection({
      dictation: createStatus({ engine: "mock", api: "mock", supportedLanguages: [] }),
    });
    expect(screen.getByTestId("dictation-status-badge")).toHaveTextContent(
      "Mock Dictation · Test mode",
    );
    expect(
      screen.getByText("Test builds use a deterministic mock transcript."),
    ).toBeInTheDocument();
    mock.unmount();

    renderSection({
      dictation: createStatus({
        state: "unavailable",
        reason: "unsupported-os",
        resolvedLocale: null,
      }),
    });
    expect(screen.getByTestId("dictation-status-badge")).toHaveTextContent("unavailable");
    expect(
      screen.getByText("On-device Dictation isn’t available on this version of macOS."),
    ).toBeInTheDocument();
  });

  it("maps unavailable locale, missing-assets, and helper reasons to concise status copy", () => {
    const locale = renderSection({
      dictation: createStatus({
        state: "unavailable",
        reason: "locale-unsupported",
        requestedLanguage: "xx-XX",
      }),
    });
    expect(
      screen.getByText("On-device Dictation isn’t available for this language on this Mac."),
    ).toBeInTheDocument();
    locale.unmount();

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
    });
    expect(
      screen.getByText("On-device speech for English (United States) isn’t installed yet."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download Language" })).toBeInTheDocument();
    missing.unmount();

    for (const reason of ["helper-unavailable", "helper-crashed"] as const) {
      const helper = renderSection({
        dictation: createStatus({ state: "unavailable", reason, resolvedLocale: null }),
      });
      expect(
        screen.getByText("On-device Dictation is unavailable. Restart Tranquility to try again."),
      ).toBeInTheDocument();
      helper.unmount();
    }
  });
});

describe("DictationSection engine controls", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the On-Device Speech Engine compact collapsible header with tooltip, Language select options, resolved-locale helper, and settings callbacks", () => {
    const duplicateLanguages: DictationSupportedLanguage[] = [
      { id: "ja-JP", label: "Japanese (Japan)", onDevice: true, assetStatus: "installed" },
      { id: "de-DE", label: "German (Germany)", onDevice: true, assetStatus: "installed" },
      { id: "en-US", label: "English (United States)", onDevice: true, assetStatus: "installed" },
      { id: "en-US", label: "English (United States)", onDevice: true, assetStatus: "installed" },
      { id: "fr-FR", label: "French (France)", onDevice: false, assetStatus: "unsupported" },
    ];
    const { onUpdateSettings } = renderSection({
      dictation: createStatus({ supportedLanguages: duplicateLanguages }),
    });

    const subsectionTrigger = screen.getByRole("button", { name: "On-Device Speech Engine" });
    expect(subsectionTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Language")).not.toBeInTheDocument();
    expect(
      screen.getByText("Configure the local speech recognition language and dictation shortcut."),
    ).toBeInTheDocument();

    fireEvent.click(
      within(screen.getByTestId("dictation-section")).getByRole("button", {
        name: "About On-Device Speech Engine",
      }),
    );
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent(
      "Runs speech recognition locally on your Mac so dictation works offline and stays private.",
    );
    expect(tooltip).toHaveTextContent(
      "Dictation uses Apple’s on-device speech and pastes the transcript into the active app.",
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.click(subsectionTrigger);
    expect(subsectionTrigger).toHaveAttribute("aria-expanded", "true");

    const languageSelect = screen.getByLabelText("Language");
    expect(languageSelect).toHaveValue("auto");
    const options = within(languageSelect)
      .getAllByRole("option")
      .map((option) => ({ value: option.getAttribute("value"), label: option.textContent }));
    expect(options).toEqual([
      { value: "auto", label: "Auto-detect (System)" },
      { value: "en-US", label: "English (en-US)" },
      { value: "de-DE", label: "German (de-DE)" },
      { value: "ja-JP", label: "Japanese (ja-JP)" },
    ]);
    expect(screen.getByText("Resolves to English (en-US) from macOS.")).toBeInTheDocument();

    fireEvent.change(languageSelect, { target: { value: "de-DE" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ stt: { language: "de-DE" } });
  });

  it("shows the system default locale helper before the locale resolves and for explicit selections", () => {
    const checking = renderSection({
      dictation: createStatus({ state: "checking", resolvedLocale: null }),
    });
    fireEvent.click(screen.getByRole("button", { name: "On-Device Speech Engine" }));
    expect(screen.getByText("Uses your Mac’s language by default.")).toBeInTheDocument();
    checking.unmount();

    renderSection({
      settings: createSettings((settings) => {
        settings.stt.language = "de-DE";
      }),
      dictation: createStatus({ requestedLanguage: "de-DE", resolvedLocale: "de-DE" }),
    });
    fireEvent.click(screen.getByRole("button", { name: "On-Device Speech Engine" }));
    expect(screen.getByLabelText("Language")).toHaveValue("de-DE");
    expect(screen.queryByText(/Resolves to|language by default/)).not.toBeInTheDocument();
  });

  it("renders the Stitch Shortcut row with Hold/Toggle segmented control, Alt+Space helper, and quiet reason-specific shortcut warnings only when unavailable", () => {
    const { onUpdateSettings, unmount } = renderSection();
    const section = screen.getByTestId("dictation-section");
    fireEvent.click(within(section).getByRole("button", { name: "On-Device Speech Engine" }));

    expect(within(section).getByText("Shortcut")).toBeInTheDocument();
    expect(within(section).getByText("⌥ Space")).toHaveAttribute("title", "Alt+Space");
    const modeGroup = within(section).getByRole("radiogroup", {
      name: "Dictation trigger mode",
    });
    expect(within(modeGroup).getByRole("radio", { name: "Hold" })).toBeChecked();
    expect(within(modeGroup).getByRole("radio", { name: "Toggle" })).not.toBeChecked();
    expect(within(section).getByText("Hold Alt+Space to dictate.")).toBeInTheDocument();
    expect(within(section).queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.click(within(modeGroup).getByRole("radio", { name: "Toggle" }));
    expect(onUpdateSettings).toHaveBeenCalledWith({ stt: { activationMode: "toggle" } });
    unmount();

    const toggle = renderSection({
      settings: createSettings((settings) => {
        settings.stt.activationMode = "toggle";
      }),
    });
    fireEvent.click(
      within(toggle.container).getByRole("button", { name: "On-Device Speech Engine" }),
    );
    expect(
      within(toggle.container).getByText("Press Alt+Space to start and stop dictating."),
    ).toBeInTheDocument();
    toggle.unmount();

    for (const [reason, copy] of [
      [
        "input-monitoring",
        "Hold mode needs Input Monitoring. Grant Input Monitoring or switch to Toggle.",
      ],
      ["conflict", "Alt+Space is unavailable."],
      ["helper-unavailable", "On-device Dictation shortcut is unavailable."],
    ] as const) {
      const warning = renderSection({
        dictation: createStatus({
          shortcut: { status: "unavailable", accelerator: "Alt+Space", unavailableReason: reason },
        }),
      });
      fireEvent.click(
        within(warning.container).getByRole("button", { name: "On-Device Speech Engine" }),
      );
      expect(within(warning.container).getByRole("alert")).toHaveTextContent(copy);
      warning.unmount();
    }
  });
});

it("keeps an unavailable stored language visible in the select while reflecting the engine unavailable status", () => {
  renderSection({
    settings: createSettings((settings) => {
      settings.stt.language = "xx-XX";
    }),
    dictation: createStatus({
      state: "unavailable",
      reason: "locale-unsupported",
      requestedLanguage: "xx-XX",
      resolvedLocale: null,
    }),
  });
  fireEvent.click(screen.getByRole("button", { name: "On-Device Speech Engine" }));
  expect(screen.getByLabelText("Language")).toHaveValue("xx-XX");
  expect(
    screen.getByText("On-device Dictation isn’t available for this language on this Mac."),
  ).toBeInTheDocument();
});

describe("DictationSection language download hooks", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows the compact Download Language action only for missing assets and invokes the hook", () => {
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
    const downloadButton = screen.getByRole("button", { name: "Download Language" });
    expect(downloadButton).toBeEnabled();
    fireEvent.click(downloadButton);
    expect(onDownloadLanguage).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    missing.unmount();

    const ready = renderSection({ onDownloadLanguage });
    expect(screen.queryByRole("button", { name: "Download Language" })).not.toBeInTheDocument();
    expect(ready.container).not.toHaveTextContent(/Downloading on-device speech/);
  });

  it("renders downloading copy, accessible progress, disabled Downloading… action, and disables language and activation controls", () => {
    renderSection({
      dictation: createStatus({
        state: "unavailable",
        reason: "assets-downloading",
        supportedLanguages: [
          {
            id: "en-US",
            label: "English (United States)",
            onDevice: true,
            assetStatus: "downloading",
          },
        ],
      }),
      downloadProgress: 48,
      onDownloadLanguage: vi.fn(),
    });

    expect(
      screen.getByText("Downloading on-device speech for English (United States)…"),
    ).toBeInTheDocument();
    const busyButton = screen.getByRole("button", { name: /Downloading…/ });
    expect(busyButton).toBeDisabled();
    expect(busyButton).toHaveAttribute("aria-busy", "true");
    const progress = screen.getByRole("progressbar", {
      name: "Downloading on-device speech for English (United States)",
    });
    expect(progress).toHaveAttribute("aria-valuenow", "48");
    expect(progress).toHaveAttribute("aria-valuemin", "0");
    expect(progress).toHaveAttribute("aria-valuemax", "100");
    expect(screen.queryByRole("button", { name: "Download Language" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "On-Device Speech Engine" }));
    expect(screen.getByLabelText("Language")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Hold" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Toggle" })).toBeDisabled();
  });

  it("never shows download or retry actions for fallback, unsupported, mock, or stale mismatched language states", () => {
    const onDownloadLanguage = vi.fn();
    const fallback = renderSection({
      dictation: createStatus({
        api: "sf-speech",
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
      downloadError: true,
      onDownloadLanguage,
    });
    expect(screen.queryByRole("button", { name: "Download Language" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fallback.unmount();

    const unsupported = renderSection({
      dictation: createStatus({
        state: "unavailable",
        reason: "locale-unsupported",
        requestedLanguage: "xx-XX",
        resolvedLocale: null,
      }),
      downloadError: true,
      onDownloadLanguage,
    });
    expect(screen.queryByRole("button", { name: "Download Language" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    unsupported.unmount();

    const mock = renderSection({
      dictation: createStatus({
        engine: "mock",
        api: "mock",
        state: "unavailable",
        reason: "assets-missing",
      }),
      onDownloadLanguage,
    });
    expect(screen.queryByRole("button", { name: "Download Language" })).not.toBeInTheDocument();
    mock.unmount();

    const staleLanguage = renderSection({
      settings: createSettings((settings) => {
        settings.stt.language = "de-DE";
      }),
      dictation: createStatus({
        state: "unavailable",
        reason: "assets-downloading",
        requestedLanguage: "auto",
        resolvedLocale: "en-US",
      }),
      downloadProgress: 48,
      onDownloadLanguage,
    });
    expect(staleLanguage.container).not.toHaveTextContent(/Downloading on-device speech/);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download Language" })).not.toBeInTheDocument();
  });

  it("shows the inline download failure alert and retry callback without large progress cards", () => {
    const onDownloadLanguage = vi.fn();
    renderSection({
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
      downloadError: true,
      onDownloadLanguage,
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t download on-device speech. Try again.");
    expect(screen.queryByRole("button", { name: "Download Language" })).not.toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "Retry" });
    expect(retry).toBeEnabled();
    fireEvent.click(retry);
    expect(onDownloadLanguage).toHaveBeenCalledTimes(1);
  });
});

describe("DictationSection search row filtering", () => {
  afterEach(() => {
    cleanup();
  });

  it("auto-expands and filters rows for row matches while showing all rows on a title match", () => {
    const language = renderSection({ searchQuery: "Language" });
    expect(screen.getByRole("button", { name: "On-Device Speech Engine" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByLabelText("Language")).toBeVisible();
    expect(screen.queryByText("Shortcut")).not.toBeInTheDocument();
    language.unmount();

    const hold = renderSection({ searchQuery: "Hold" });
    expect(hold.container).toHaveTextContent("Hold Alt+Space to dictate.");
    expect(hold.container).not.toHaveTextContent("Language");
    hold.unmount();

    const ready = renderSection({ searchQuery: "Ready" });
    expect(screen.getByText("Apple Speech · On-device · Ready")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "On-Device Speech Engine" }),
    ).not.toBeInTheDocument();
    ready.unmount();

    renderSection({ searchQuery: "Dictation", sectionMatches: true });
    expect(screen.getByRole("button", { name: "On-Device Speech Engine" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByLabelText("Language")).toBeVisible();
    expect(screen.getByText("Shortcut")).toBeVisible();
  });
});
