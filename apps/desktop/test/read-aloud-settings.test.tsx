// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  type ActiveSlotStatus,
  type ModelDownloadProgressEvent,
  type ProvidersResponse,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import providersFixture from "../../../packages/shared/fixtures/providers.json" with {
  type: "json",
};
import { ReadAloudSection } from "../src/renderer/src/views/settings/ReadAloudSection.js";
import { createMockProviderSettings } from "./helpers/mock-provider-settings.js";

function createProviders(): ProvidersResponse {
  return structuredClone(providersFixture) as ProvidersResponse;
}

function createSlot(overrides: Partial<ActiveSlotStatus> = {}): ActiveSlotStatus {
  return {
    provider_id: "mock-tts",
    model_id: "mock-tts-qwen-warm",
    state: "unloaded",
    error_message: null,
    ...overrides,
  };
}

function renderSection(
  options: {
    activeSlot?: ActiveSlotStatus | null;
    downloadProgress?: ModelDownloadProgressEvent | null;
    modelBusy?: boolean;
  } = {},
) {
  const onLoadModel = vi.fn();
  const onUnloadModel = vi.fn();
  const onCancelDownload = vi.fn();

  render(
    <ReadAloudSection
      settings={createMockProviderSettings()}
      providers={createProviders().tts}
      activeSlot={"activeSlot" in options ? (options.activeSlot ?? null) : createSlot()}
      downloadProgress={options.downloadProgress ?? null}
      playbackPhase="idle"
      hasBridge
      searchQuery=""
      sectionMatches={false}
      modelBusy={options.modelBusy ?? false}
      cacheBusy={false}
      playbackBusy={false}
      onUpdateSettings={vi.fn()}
      onLoadModel={onLoadModel}
      onUnloadModel={onUnloadModel}
      onCancelDownload={onCancelDownload}
      onDeleteCache={vi.fn()}
      onSpeak={vi.fn()}
      onStop={vi.fn()}
      pronunciationLexicon={{
        entries: [],
        loading: false,
        loadError: false,
        saving: false,
        saveError: null,
        deleteError: null,
        previewBusy: false,
        previewError: null,
        previewingDraft: false,
        previewingEntryId: null,
        isMockTts: true,
        onRetryLoad: vi.fn(),
        onSaveEntry: vi.fn(),
        onDeleteEntry: vi.fn(),
        onPreviewDraft: vi.fn(),
        onPreviewEntry: vi.fn(),
        onStopPreview: vi.fn(),
      }}
    />,
  );

  return {
    section: screen.getByTestId("read-aloud-section"),
    onLoadModel,
    onUnloadModel,
    onCancelDownload,
  };
}

describe("ReadAloudSection model lifecycle action", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows only an enabled Load button when the selected Model is unloaded", () => {
    const { section, onLoadModel, onUnloadModel } = renderSection();
    const loadButton = within(section).getByRole("button", { name: "Load" });
    expect(loadButton).toBeEnabled();
    expect(loadButton).not.toHaveAttribute("aria-busy", "true");
    expect(within(section).queryByRole("button", { name: "Unload" })).not.toBeInTheDocument();

    fireEvent.click(loadButton);
    expect(onLoadModel).toHaveBeenCalledTimes(1);
    expect(onUnloadModel).not.toHaveBeenCalled();
  });

  it("shows only an enabled Load button when the selected Model is in error", () => {
    const { section, onLoadModel } = renderSection({
      activeSlot: createSlot({ state: "error", error_message: "Model failed to load" }),
    });
    expect(within(section).getByText("Model failed to load")).toBeVisible();
    const loadButton = within(section).getByRole("button", { name: "Load" });
    expect(loadButton).toBeEnabled();
    expect(within(section).queryByRole("button", { name: "Unload" })).not.toBeInTheDocument();

    fireEvent.click(loadButton);
    expect(onLoadModel).toHaveBeenCalledTimes(1);
  });

  it("shows only an enabled Unload button when the selected Model is ready", () => {
    const { section, onLoadModel, onUnloadModel } = renderSection({
      activeSlot: createSlot({ state: "ready" }),
    });
    const unloadButton = within(section).getByRole("button", { name: "Unload" });
    expect(unloadButton).toBeEnabled();
    expect(unloadButton).not.toHaveAttribute("aria-busy", "true");
    expect(within(section).queryByRole("button", { name: "Load" })).not.toBeInTheDocument();

    fireEvent.click(unloadButton);
    expect(onUnloadModel).toHaveBeenCalledTimes(1);
    expect(onLoadModel).not.toHaveBeenCalled();
  });

  it("shows only a busy disabled Load state while loading", () => {
    const { section } = renderSection({
      activeSlot: createSlot({ state: "loading" }),
    });
    const loadButton = within(section).getByRole("button", { name: "Load" });
    expect(loadButton).toBeDisabled();
    expect(loadButton).toHaveAttribute("aria-busy", "true");
    expect(within(section).queryByRole("button", { name: "Unload" })).not.toBeInTheDocument();
  });

  it("shows only a busy disabled Load state while downloading and preserves progress/cancel", () => {
    const { section, onCancelDownload } = renderSection({
      activeSlot: createSlot({ state: "downloading" }),
      downloadProgress: {
        type: "model_download_progress",
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        downloaded_bytes: 52_428_800,
        total_bytes: 104_857_600,
        percent: 50,
        state: "downloading",
      },
    });
    const loadButton = within(section).getByRole("button", { name: "Load" });
    expect(loadButton).toBeDisabled();
    expect(loadButton).toHaveAttribute("aria-busy", "true");
    expect(within(section).queryByRole("button", { name: "Unload" })).not.toBeInTheDocument();

    fireEvent.click(within(section).getByRole("button", { name: "Provider & Voice" }));
    expect(within(section).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    const cancelButton = within(section).getByRole("button", { name: "Cancel" });
    expect(cancelButton).toBeEnabled();
    fireEvent.click(cancelButton);
    expect(onCancelDownload).toHaveBeenCalledTimes(1);
  });

  it("keeps the ready Unload action disabled and busy while an unload is in flight", () => {
    const { section } = renderSection({
      activeSlot: createSlot({ state: "ready" }),
      modelBusy: true,
    });
    const unloadButton = within(section).getByRole("button", { name: "Unload" });
    expect(unloadButton).toBeDisabled();
    expect(unloadButton).toHaveAttribute("aria-busy", "true");
    expect(within(section).queryByRole("button", { name: "Load" })).not.toBeInTheDocument();
  });

  it("keeps the unloaded Load action disabled and busy while a load is in flight", () => {
    const { section } = renderSection({ modelBusy: true });
    const loadButton = within(section).getByRole("button", { name: "Load" });
    expect(loadButton).toBeDisabled();
    expect(loadButton).toHaveAttribute("aria-busy", "true");
    expect(within(section).queryByRole("button", { name: "Unload" })).not.toBeInTheDocument();
  });
});
