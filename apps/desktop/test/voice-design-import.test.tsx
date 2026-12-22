// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  CUSTOM_VOICE_IMPORT_FAILED_MESSAGE,
  type CustomVoiceImportResult,
  DEFAULT_APP_SETTINGS,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { VoiceDesignView } from "../src/renderer/src/views/VoiceDesignView.js";
import { createTestDesktopState } from "./helpers/bridge-factory.js";
import {
  createTestCustomVoice,
  createTestQwen3BaseProvider,
  createTestVoiceDesignBridge,
  createTestWorkerHealth,
} from "./helpers/voice-design-fixtures.js";

function renderVoiceDesign(
  bridge: Parameters<typeof VoiceDesignView>[0]["bridge"],
  onUpdateSettings = vi.fn().mockResolvedValue(undefined),
) {
  return render(
    <VoiceDesignView
      bridge={bridge}
      settings={DEFAULT_APP_SETTINGS}
      onUpdateSettings={onUpdateSettings}
    />,
  );
}

describe("VoiceDesignView Custom Voice import", () => {
  it("imports multiple archives from Saved Voices, reports independent per-file outcomes, refreshes voices, and shows passive missing-Model status", async () => {
    const importedVoice = createTestCustomVoice({
      id: "imported-voice",
      name: "Imported Voice",
      language: "de",
      source: "cloned",
      createdWith: {
        providerId: CUSTOM_VOICE_BASE_PROVIDER_ID,
        modelId: CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
      },
    });
    const listCustomVoices = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([importedVoice]);
    const importCustomVoices = vi.fn(
      async (): Promise<CustomVoiceImportResult> => ({
        status: "completed",
        outcomes: [
          {
            status: "imported",
            fileName: "Imported.zip",
            voiceId: "imported-voice",
            voiceName: "Imported Voice",
          },
          {
            status: "imported-copy",
            fileName: "Copy.zip",
            voiceId: "copy-voice",
            voiceName: "Imported Copy",
          },
          {
            status: "skipped-identical",
            fileName: "Same.zip",
            voiceName: "Imported Voice",
          },
          {
            status: "rejected",
            fileName: "Broken.zip",
            message: "This file isn't a valid Custom Voice archive.",
          },
        ],
      }),
    );
    const loadModel = vi.fn();
    const deleteModelCache = vi.fn();
    const state = createTestDesktopState({
      workerHealth: createTestWorkerHealth({ voice_design_model_installed: false }),
      providers: {
        stt: [],
        tts: [createTestQwen3BaseProvider({ installed0_6B: false })],
      },
    });
    const { bridge } = createTestVoiceDesignBridge({
      state,
      overrides: {
        listCustomVoices,
        importCustomVoices,
        loadModel,
        deleteModelCache,
      },
    });

    renderVoiceDesign(bridge);

    const importButton = await screen.findByRole("button", { name: "Import Voice" });
    await act(async () => {
      fireEvent.click(importButton);
    });

    expect(importCustomVoices).toHaveBeenCalledTimes(1);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("“Imported Voice” was imported from “Imported.zip”.");
    expect(alert).toHaveTextContent("“Imported Copy” was imported as a new copy from “Copy.zip”.");
    expect(alert).toHaveTextContent("“Imported Voice” is already saved; “Same.zip” was skipped.");
    expect(alert).toHaveTextContent(
      "“Broken.zip” couldn't be imported: This file isn't a valid Custom Voice archive.",
    );

    const importedCard = await screen.findByRole("button", { name: /^Imported Voice\b/i });
    expect(within(importedCard).queryByText(/Created/i)).toBeNull();
    expect(within(importedCard).getByText("Model not installed")).toBeInTheDocument();
    expect(listCustomVoices).toHaveBeenCalledTimes(2);
    expect(loadModel).not.toHaveBeenCalled();
    expect(deleteModelCache).not.toHaveBeenCalled();
  });

  it("reports cancellation, all-success, empty, error, thrown, and unavailable import outcomes calmly", async () => {
    const importCustomVoices = vi
      .fn<() => Promise<CustomVoiceImportResult>>()
      .mockResolvedValueOnce({ status: "cancelled" })
      .mockResolvedValueOnce({
        status: "completed",
        outcomes: [
          {
            status: "imported",
            fileName: "Calm.zip",
            voiceId: "calm-voice",
            voiceName: "Calm Voice",
          },
        ],
      })
      .mockResolvedValueOnce({ status: "completed", outcomes: [] })
      .mockResolvedValueOnce({
        status: "error",
        message: CUSTOM_VOICE_IMPORT_FAILED_MESSAGE,
      })
      .mockRejectedValueOnce(new Error("ipc exploded"));
    const listCustomVoices = vi.fn().mockResolvedValue([]);
    const { bridge } = createTestVoiceDesignBridge({
      overrides: { listCustomVoices, importCustomVoices },
    });

    const { unmount } = renderVoiceDesign(bridge);
    const importButton = await screen.findByRole("button", { name: "Import Voice" });

    await act(async () => {
      fireEvent.click(importButton);
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Import cancelled.");

    await act(async () => {
      fireEvent.click(importButton);
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "“Calm Voice” was imported from “Calm.zip”.",
    );
    expect(listCustomVoices).toHaveBeenCalledTimes(2);

    await act(async () => {
      fireEvent.click(importButton);
    });
    expect(await screen.findByRole("status")).toHaveTextContent("No Custom Voices were imported.");

    await act(async () => {
      fireEvent.click(importButton);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(CUSTOM_VOICE_IMPORT_FAILED_MESSAGE);

    await act(async () => {
      fireEvent.click(importButton);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(CUSTOM_VOICE_IMPORT_FAILED_MESSAGE);
    expect(screen.queryByText("ipc exploded")).toBeNull();
    unmount();

    const { bridge: missingBridge } = createTestVoiceDesignBridge({
      overrides: { listCustomVoices },
    });
    renderVoiceDesign(missingBridge);
    await screen.findByText(/No saved Custom Voices yet/i);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Import Voice" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Import is unavailable.");
  });

  it("disables Import Voice while an import is pending and ignores settled results after unmount", async () => {
    const voice = createTestCustomVoice({ id: "pending-voice", name: "Pending Voice" });
    let resolveImport: ((result: CustomVoiceImportResult) => void) | null = null;
    let rejectImport: ((error: unknown) => void) | null = null;
    const importCustomVoices = vi
      .fn<() => Promise<CustomVoiceImportResult>>()
      .mockImplementationOnce(
        () =>
          new Promise<CustomVoiceImportResult>((resolve) => {
            resolveImport = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<CustomVoiceImportResult>((_resolve, reject) => {
            rejectImport = reject;
          }),
      );
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([voice]),
        importCustomVoices,
      },
    });

    const firstRender = renderVoiceDesign(bridge);
    await screen.findByRole("button", { name: /^Pending Voice\b/i });
    const importButton = screen.getByRole("button", { name: "Import Voice" });
    fireEvent.click(importButton);
    expect(importButton).toBeDisabled();
    expect(resolveImport).not.toBeNull();
    firstRender.unmount();
    await act(async () => {
      resolveImport?.({
        status: "completed",
        outcomes: [
          {
            status: "imported",
            fileName: "late.zip",
            voiceId: "pending-voice",
            voiceName: "Pending Voice",
          },
        ],
      });
      await Promise.resolve();
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    const secondRender = renderVoiceDesign(bridge);
    await screen.findByRole("button", { name: /^Pending Voice\b/i });
    fireEvent.click(screen.getByRole("button", { name: "Import Voice" }));
    expect(rejectImport).not.toBeNull();
    secondRender.unmount();
    await act(async () => {
      rejectImport?.(new Error("late failure"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("toggles Import Voice with Saved Voices and keeps import feedback visible when collapsed", async () => {
    const importCustomVoices = vi.fn(
      async (): Promise<CustomVoiceImportResult> => ({
        status: "completed",
        outcomes: [
          {
            status: "imported",
            fileName: "Collapsed.zip",
            voiceId: "collapsed-voice",
            voiceName: "Collapsed Voice",
          },
        ],
      }),
    );
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([]),
        importCustomVoices,
      },
    });

    renderVoiceDesign(bridge);
    const importButton = await screen.findByRole("button", { name: "Import Voice" });
    await act(async () => {
      fireEvent.click(importButton);
    });

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("“Collapsed Voice” was imported from “Collapsed.zip”.");

    const toggle = screen.getByRole("button", { name: "Saved Voices" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Import Voice" })).toBeNull();
    expect(screen.getByRole("status")).not.toHaveAttribute("hidden");
  });

  it("refreshes Saved Voices when the Library changes in another window", async () => {
    const initial = createTestCustomVoice({ id: "voice-1", name: "First Voice" });
    const synced = createTestCustomVoice({ id: "voice-2", name: "Synced Voice" });
    const listCustomVoices = vi.fn().mockResolvedValueOnce([initial]).mockResolvedValue([synced]);
    const { bridge, emitLibraryChanged } = createTestVoiceDesignBridge({
      overrides: { listCustomVoices },
    });

    renderVoiceDesign(bridge);
    await screen.findByRole("button", { name: /^First Voice\b/i });

    await act(async () => {
      emitLibraryChanged({ kind: "library" });
      await Promise.resolve();
    });
    expect(await screen.findByRole("button", { name: /^Synced Voice\b/i })).toBeInTheDocument();
    expect(listCustomVoices).toHaveBeenCalledTimes(2);

    await act(async () => {
      emitLibraryChanged({ kind: "formatting" });
      await Promise.resolve();
    });
    expect(listCustomVoices).toHaveBeenCalledTimes(2);
  });
});
