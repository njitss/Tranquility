// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  DEFAULT_APP_SETTINGS,
  type DictationStatus,
  type DictationSupportedLanguage,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DictationEnginePanel } from "../src/renderer/src/views/settings/DictationEnginePanel.js";
import { DictationStatusBadge } from "../src/renderer/src/views/settings/DictationStatusBadge.js";
import { DictationStatusDetails } from "../src/renderer/src/views/settings/DictationStatusDetails.js";
import {
  languageOptionLabel,
  onDeviceLanguageOptions,
  requestedLanguageName,
  shortcutWarning,
} from "../src/renderer/src/views/settings/dictationHelpers.js";

const SUPPORTED_LANGUAGES: DictationSupportedLanguage[] = [
  { id: "en-US", label: "English (United States)", onDevice: true, assetStatus: "installed" },
  { id: "de-DE", label: "German (Germany)", onDevice: true, assetStatus: "installed" },
  { id: "fr-FR", label: "French (France)", onDevice: false, assetStatus: "unsupported" },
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

function renderPanel(overrides: Partial<Parameters<typeof DictationEnginePanel>[0]> = {}) {
  const onToggle = vi.fn();
  const onUpdateSettings = vi.fn();
  const props: Parameters<typeof DictationEnginePanel>[0] = {
    expanded: true,
    panelId: "dictation-engine-panel",
    onToggle,
    showLanguage: true,
    showShortcut: true,
    warning: null,
    dictation: createStatus(),
    settings: structuredClone(DEFAULT_APP_SETTINGS),
    languageOptions: onDeviceLanguageOptions(SUPPORTED_LANGUAGES),
    requestedLanguage: "auto",
    hasSelectedLanguageOption: true,
    resolvedHelper: "Resolved locale: English (United States)",
    downloadInProgress: false,
    engineDescription: "Local engine description.",
    usageHint: "Local usage hint.",
    onUpdateSettings,
    ...overrides,
  };
  const view = render(<DictationEnginePanel {...props} />);
  return { ...view, props, onToggle, onUpdateSettings };
}

describe("DictationStatusBadge", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows checking, mock, ready, and unavailable badges at the status seam", () => {
    const checking = render(
      <DictationStatusBadge
        dictation={createStatus({ state: "checking", resolvedLocale: null, reason: null })}
      />,
    );
    expect(screen.getByTestId("dictation-status-badge")).toHaveTextContent(
      "Checking on-device Dictation…",
    );
    expect(screen.getByTestId("dictation-status-badge")).toHaveAttribute("aria-busy", "true");
    checking.unmount();

    const mock = render(
      <DictationStatusBadge
        dictation={createStatus({ engine: "mock", api: "mock", supportedLanguages: [] })}
      />,
    );
    expect(screen.getByTestId("dictation-status-badge")).toHaveTextContent(
      "Mock Dictation · Test mode",
    );
    mock.unmount();

    const ready = render(<DictationStatusBadge dictation={createStatus()} />);
    expect(screen.getByTestId("dictation-status-badge")).toHaveTextContent("ready");
    ready.unmount();

    render(
      <DictationStatusBadge
        dictation={createStatus({ state: "unavailable", reason: "unsupported-os" })}
      />,
    );
    expect(screen.getByTestId("dictation-status-badge")).toHaveTextContent("unavailable");
  });
});

describe("DictationStatusDetails", () => {
  afterEach(() => {
    cleanup();
  });

  const baseProps = {
    canDownload: true,
    downloadInProgress: false,
  };

  it("renders nothing while checking and explains mock and ready states", () => {
    const checking = render(
      <DictationStatusDetails
        {...baseProps}
        dictation={createStatus({ state: "checking", resolvedLocale: null, reason: null })}
      />,
    );
    expect(checking.container).toBeEmptyDOMElement();
    checking.unmount();

    const mock = render(
      <DictationStatusDetails
        {...baseProps}
        dictation={createStatus({ engine: "mock", api: "mock", supportedLanguages: [] })}
      />,
    );
    expect(
      screen.getByText("Test builds use a deterministic mock transcript."),
    ).toBeInTheDocument();
    mock.unmount();

    render(<DictationStatusDetails {...baseProps} dictation={createStatus()} />);
    expect(screen.getByTestId("dictation-engine-status")).toHaveTextContent(
      "Apple Speech · On-device · Ready",
    );
  });

  it("shows downloading progress and disables the download action", () => {
    const view = render(
      <DictationStatusDetails
        {...baseProps}
        dictation={createStatus({
          state: "unavailable",
          reason: "assets-downloading",
          resolvedLocale: "en-US",
        })}
        downloadProgress={48}
        downloadInProgress
      />,
    );
    expect(
      screen.getByText("Downloading on-device speech for English (United States)…"),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Downloading…" })).toBeDisabled();
    expect(
      screen.getByRole("progressbar", {
        name: "Downloading on-device speech for English (United States)",
      }),
    ).toBeInTheDocument();
    view.unmount();

    render(
      <DictationStatusDetails
        {...baseProps}
        dictation={createStatus({
          state: "unavailable",
          reason: "assets-downloading",
          resolvedLocale: "en-US",
        })}
        downloadProgress={null}
        downloadInProgress
      />,
    );
    expect(
      screen.getByRole("progressbar", {
        name: "Downloading on-device speech for English (United States)",
      }),
    ).toBeInTheDocument();
  });

  it("offers a download action or retry alert for missing assets", () => {
    const onDownloadLanguage = vi.fn();
    const downloadable = render(
      <DictationStatusDetails
        {...baseProps}
        dictation={createStatus({ state: "unavailable", reason: "assets-missing" })}
        onDownloadLanguage={onDownloadLanguage}
      />,
    );
    expect(
      screen.getByText("On-device speech for English (United States) isn’t installed yet."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Download Language" }));
    expect(onDownloadLanguage).toHaveBeenCalledTimes(1);
    downloadable.unmount();

    const unavailableDownload = render(
      <DictationStatusDetails
        {...baseProps}
        canDownload={false}
        dictation={createStatus({ state: "unavailable", reason: "assets-missing" })}
      />,
    );
    expect(
      screen.getByText("On-device Dictation isn’t available for this language on this Mac."),
    ).toBeVisible();
    unavailableDownload.unmount();

    render(
      <DictationStatusDetails
        {...baseProps}
        dictation={createStatus({ state: "unavailable", reason: "assets-missing" })}
        downloadError
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn’t download on-device speech. Try again.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
  });

  it("maps helper, locale, platform, and fallback unavailability copy", () => {
    for (const reason of ["helper-unavailable", "helper-crashed"] as const) {
      const view = render(
        <DictationStatusDetails
          {...baseProps}
          dictation={createStatus({ state: "unavailable", reason, resolvedLocale: null })}
        />,
      );
      expect(
        screen.getByText("On-device Dictation is unavailable. Restart Tranquility to try again."),
      ).toBeVisible();
      view.unmount();
    }

    const locale = render(
      <DictationStatusDetails
        {...baseProps}
        dictation={createStatus({
          state: "unavailable",
          reason: "locale-unsupported",
          requestedLanguage: "xx-XX",
        })}
      />,
    );
    expect(
      screen.getByText("On-device Dictation isn’t available for this language on this Mac."),
    ).toBeVisible();
    locale.unmount();

    const notDarwin = render(
      <DictationStatusDetails
        {...baseProps}
        dictation={createStatus({
          state: "unavailable",
          reason: "not-darwin",
          resolvedLocale: null,
        })}
      />,
    );
    expect(screen.getByText("On-device Dictation isn’t available on this Mac.")).toBeVisible();
    notDarwin.unmount();

    render(
      <DictationStatusDetails
        {...baseProps}
        dictation={createStatus({
          state: "unavailable",
          reason: "unsupported-os",
          resolvedLocale: null,
        })}
      />,
    );
    expect(
      screen.getByText("On-device Dictation isn’t available on this version of macOS."),
    ).toBeVisible();
  });
});

describe("DictationEnginePanel", () => {
  afterEach(() => {
    cleanup();
  });

  it("toggles the collapsed subsection and hides its controls until expanded", () => {
    const { onToggle } = renderPanel({ expanded: false });
    const trigger = screen.getByRole("button", { name: "On-Device Speech Engine" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("dictation-engine-panel")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("renders language and shortcut controls, updates settings, and shows warnings", () => {
    const { onUpdateSettings, rerender, props } = renderPanel({
      warning: {
        copy: "Hold mode needs Input Monitoring. Grant Input Monitoring or switch to Toggle.",
        error: false,
      },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Hold mode needs Input Monitoring. Grant Input Monitoring or switch to Toggle.",
    );
    expect(screen.getByTestId("dictation-resolved-locale")).toHaveTextContent(
      "Resolved locale: English (United States)",
    );
    const language = screen.getByRole("combobox", { name: "Language" });
    expect(language).toHaveValue("auto");
    fireEvent.change(language, { target: { value: "de-DE" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ stt: { language: "de-DE" } });

    fireEvent.click(screen.getByRole("radio", { name: "Toggle" }));
    expect(onUpdateSettings).toHaveBeenCalledWith({ stt: { activationMode: "toggle" } });

    rerender(
      <DictationEnginePanel
        {...props}
        settings={{ ...props.settings, stt: { ...props.settings.stt, activationMode: "toggle" } }}
      />,
    );
    expect(screen.getByText("Press Alt+Space to start and stop dictating.")).toBeVisible();

    rerender(
      <DictationEnginePanel
        {...props}
        showShortcut={false}
        showLanguage
        requestedLanguage="ja-JP"
        hasSelectedLanguageOption={false}
        languageOptions={[]}
        resolvedHelper={null}
      />,
    );
    expect(
      screen.queryByRole("radiogroup", { name: "Dictation trigger mode" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Language" })).toHaveValue("ja-JP");
    expect(screen.getByRole("option", { name: /Japanese.*ja-JP/ })).toBeInTheDocument();
  });

  it("disables language and shortcut controls while a language download is in progress", () => {
    renderPanel({ downloadInProgress: true });
    expect(screen.getByRole("combobox", { name: "Language" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Hold" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Toggle" })).toBeDisabled();
  });
});

describe("dictationHelpers", () => {
  it("formats supported and system language names and deduplicates on-device options", () => {
    expect(languageOptionLabel("en-US", SUPPORTED_LANGUAGES)).toBe("English (en-US)");
    expect(languageOptionLabel("ja-JP", [])).toMatch(/^Japanese.*\(ja-JP\)$/);
    expect(requestedLanguageName(createStatus())).toBe("English (United States)");
    expect(
      requestedLanguageName(createStatus({ requestedLanguage: "auto", resolvedLocale: null })),
    ).toBe("English (United States)");
    expect(requestedLanguageName(createStatus({ requestedLanguage: "de-DE" }))).toBe(
      "German (Germany)",
    );
    expect(requestedLanguageName(createStatus({ requestedLanguage: "ja-JP" }))).toMatch(
      /^Japanese.*\(ja-JP\)$/,
    );

    const options = onDeviceLanguageOptions([
      SUPPORTED_LANGUAGES[1],
      SUPPORTED_LANGUAGES[0],
      SUPPORTED_LANGUAGES[0],
      SUPPORTED_LANGUAGES[2],
    ]);
    expect(options.map((language) => language.id)).toEqual(["en-US", "de-DE"]);
  });

  it("returns shortcut warnings only for unavailable shortcuts outside checking", () => {
    expect(shortcutWarning(createStatus())).toBeNull();
    expect(
      shortcutWarning(createStatus({ state: "checking", resolvedLocale: null, reason: null })),
    ).toBeNull();
    expect(
      shortcutWarning(
        createStatus({
          state: "unavailable",
          shortcut: {
            status: "unavailable",
            accelerator: "Alt+Space",
            unavailableReason: "input-monitoring",
          },
        }),
      ),
    ).toEqual({
      copy: "Hold mode needs Input Monitoring. Grant Input Monitoring or switch to Toggle.",
      error: false,
    });
    for (const unavailableReason of ["conflict", "invalid-accelerator"] as const) {
      expect(
        shortcutWarning(
          createStatus({
            state: "unavailable",
            shortcut: { status: "unavailable", accelerator: "Alt+Space", unavailableReason },
          }),
        ),
      ).toEqual({ copy: "Alt+Space is unavailable.", error: false });
    }
    expect(
      shortcutWarning(
        createStatus({
          state: "unavailable",
          shortcut: {
            status: "unavailable",
            accelerator: "Alt+Space",
            unavailableReason: "helper-unavailable",
          },
        }),
      ),
    ).toEqual({ copy: "On-device Dictation shortcut is unavailable.", error: true });
  });
});
