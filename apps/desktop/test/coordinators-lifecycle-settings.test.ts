import type { ModelStateResponse, ProvidersResponse } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanupControllerHarnessDirs,
  createControllerHarness,
} from "./helpers/coordinators-fixtures.js";

afterEach(cleanupControllerHarnessDirs);

describe("AppController lifecycle and Settings synchronization", () => {
  it("cancels active Read-Aloud, disposes adapters, unloads STT/TTS models, and closes the worker on dispose", async () => {
    const { controller, workerClient, adapters } = await createControllerHarness();
    const hotkeyDispose = vi.spyOn(adapters.hotkeys, "dispose");
    const selectionDispose = vi.fn(async () => {});
    const injectorDispose = vi.fn(async () => {});
    const audioDispose = vi.fn(async () => {});
    (adapters.selectionCapture as { dispose?: () => Promise<void> }).dispose = selectionDispose;
    (adapters.textInjector as { dispose?: () => Promise<void> }).dispose = injectorDispose;
    (adapters.audioCapture as { dispose?: () => Promise<void> }).dispose = audioDispose;
    const closeSpy = vi.spyOn(workerClient, "close");

    await controller.speak({ text: "Active playback before quit." });
    await controller.dispose();

    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(hotkeyDispose).toHaveBeenCalledTimes(1);
    expect(selectionDispose).toHaveBeenCalledTimes(1);
    expect(injectorDispose).toHaveBeenCalledTimes(1);
    expect(audioDispose).toHaveBeenCalledTimes(1);
    expect(workerClient.unloadCalls.map((request) => request.kind).sort()).toEqual(["stt", "tts"]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("bounds hung model unload requests and still closes the worker during dispose", async () => {
    vi.useFakeTimers();
    try {
      const { controller, workerClient } = await createControllerHarness();
      const closeSpy = vi.spyOn(workerClient, "close");
      workerClient.unloadModel = vi.fn(() => new Promise<ModelStateResponse>(() => {}));
      controller.tts.dispose = vi.fn(async () => {}) as typeof controller.tts.dispose;
      const disposePromise = controller.dispose();
      await vi.advanceTimersByTimeAsync(1499);
      expect(closeSpy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(disposePromise).resolves.toBeUndefined();
      expect(closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("syncs autostart, overlay visibility, and theme when general settings change", async () => {
    const { controller, adapters, overlayVisibilitySpy, themeChangeSpy } =
      await createControllerHarness();
    await controller.updateSettings({
      general: { launchAtLogin: true, showOverlay: false, theme: "dark" },
    });
    expect(await adapters.autostart.isEnabled()).toBe(true);
    expect(overlayVisibilitySpy).toHaveBeenCalledWith(false);
    expect(themeChangeSpy).toHaveBeenCalledWith("dark");
    await controller.dispose();
  });

  it("derives native theme changes from resolved custom App Theme bases, never raw custom modes", async () => {
    const { controller, themeChangeSpy } = await createControllerHarness();
    const standardTheme = {
      id: "theme-standard",
      name: "Standard",
      baseMode: "standard" as const,
      colors: { accent: "#123456" },
    };
    await controller.updateSettings({
      appearance: {
        appTheme: { activeCustomThemeId: standardTheme.id, customThemes: [standardTheme] },
      },
    });
    expect(themeChangeSpy).toHaveBeenLastCalledWith("light");

    const darkTheme = {
      id: "theme-dark",
      name: "Night",
      baseMode: "dark" as const,
      colors: {},
    };
    await controller.updateSettings({
      appearance: {
        appTheme: { activeCustomThemeId: darkTheme.id, customThemes: [darkTheme] },
      },
    });
    expect(themeChangeSpy).toHaveBeenLastCalledWith("dark");

    await controller.updateSettings({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: standardTheme.id,
          darkCustomThemeId: darkTheme.id,
          customThemes: [standardTheme, darkTheme],
        },
      },
    });
    expect(themeChangeSpy).toHaveBeenLastCalledWith("system");

    await controller.updateSettings({
      appearance: { appTheme: { activeCustomThemeId: null, customThemes: [darkTheme] } },
      general: { theme: "system" },
    });
    expect(themeChangeSpy).toHaveBeenLastCalledWith("system");
    await controller.dispose();
  });

  it("notifies the MCP server lifecycle callback when general.mcpServerEnabled changes", async () => {
    const mcpEnabledChanges = vi.fn(async (_enabled: boolean) => {});
    const { controller } = await createControllerHarness({
      onMcpServerEnabledChange: mcpEnabledChanges,
    });

    await controller.updateSettings({ general: { mcpServerEnabled: true } });
    expect(mcpEnabledChanges).toHaveBeenLastCalledWith(true);
    expect(controller.getSettings().general.mcpServerEnabled).toBe(true);

    await controller.updateSettings({ general: { mcpServerEnabled: true } });
    expect(mcpEnabledChanges).toHaveBeenCalledTimes(1);

    await controller.updateSettings({ general: { mcpServerEnabled: false } });
    expect(mcpEnabledChanges).toHaveBeenLastCalledWith(false);
    expect(mcpEnabledChanges).toHaveBeenCalledTimes(2);

    await controller.dispose();
  });

  it("migrates legacy mock TTS settings to the first available real provider when the worker exposes no mock provider", async () => {
    const kokoroProvider = {
      id: "kokoro-tts",
      name: "Kokoro-82M",
      kind: "tts",
      version: "1.0.0",
      description: "Local Kokoro speech",
      capabilities: {
        streaming_input: false,
        streaming_output: true,
        native_speed: true,
        voice_cloning: false,
        offline: true,
        native_pitch: false,
        expressiveness: false,
      },
      supported_languages: ["en"],
      voices: [{ id: "af_heart", name: "Heart", language: "en", gender: "female" }],
      settings_schema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      models: [
        {
          id: "mlx-community/Kokoro-82M-bf16",
          name: "Kokoro-82M (BF16)",
          provider_id: "kokoro-tts",
          kind: "tts",
          installed: true,
          size_bytes: null,
          state: "unloaded",
          supported_languages: ["en"],
          voices: [{ id: "af_heart", name: "Heart", language: "en", gender: "female" }],
          hardware: {
            cpu: true,
            cuda: false,
            mps: true,
            estimated_ram_mb: 100,
            compatible: true,
            reason: null,
          },
          settings_schema: {
            type: "object",
            properties: {},
            required: [],
            additionalProperties: false,
          },
        },
      ],
      active_model_id: null,
      state: "unloaded",
      error_message: null,
    } satisfies ProvidersResponse["tts"][number];

    const { controller } = await createControllerHarness({
      configureWorker: (worker) => {
        worker.listProviders = async () => ({ stt: [], tts: [kokoroProvider] });
      },
    });

    expect(controller.getSettings().tts).toMatchObject({
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
    });
    await controller.dispose();
  });
});
