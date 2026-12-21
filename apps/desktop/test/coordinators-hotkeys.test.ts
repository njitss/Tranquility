import { afterEach, describe, expect, it, vi } from "vitest";
import { MockPermissionAdapter } from "../src/main/adapters/mocks.js";
import {
  cleanupControllerHarnessDirs,
  createControllerHarness,
} from "./helpers/coordinators-fixtures.js";

import { MockDictationEngine } from "../src/main/core/dictation-engine.js";

afterEach(cleanupControllerHarnessDirs);

describe("Dictation and Read-Aloud hotkeys", () => {
  it("registers Option+Fn for speak-selection with Option+S fallback and clears bindings on dispose", async () => {
    const { controller, adapters } = await createControllerHarness();
    expect(adapters.hotkeys.registeredBindings).toEqual([
      { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
      { id: "speak-selection", accelerator: "Option+Fn", action: "speak_selection" },
      { id: "speak-selection-fallback", accelerator: "Alt+S", action: "speak_selection" },
    ]);
    await controller.dispose();
    expect(adapters.hotkeys.registeredBindings).toEqual([]);
  });

  it("uses the Option+S fallback without Input Monitoring while selection capture still follows Accessibility", async () => {
    const { controller, adapters, workerClient } = await createControllerHarness((mockAdapters) => {
      mockAdapters.hotkeys.unavailableReasons["speak-selection"] = "input-monitoring";
      mockAdapters.permissions.inputMonitoring = "prompt";
      mockAdapters.permissions.accessibility = "granted";
    });
    workerClient.ttsState = "ready";

    expect(adapters.hotkeys.registeredBindings).toContainEqual({
      id: "speak-selection-fallback",
      accelerator: "Alt+S",
      action: "speak_selection",
    });
    expect(controller.getState().readAloudShortcut).toEqual({
      active: "Option+S",
      optionFnAvailable: false,
      fallbackAvailable: true,
      optionFnReason: "input-monitoring",
    });
    expect(controller.getState().permissions).toMatchObject({
      accessibility: "granted",
      inputMonitoring: "prompt",
    });

    adapters.selectionCapture.nextSelection = "Fallback selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(workerClient.speakCalls[0]?.text).toBe("Fallback selection.");
    await controller.dispose();
  });

  it("performs silent permission checks on initialize and focus refresh without calling request actions", async () => {
    const requestMic = vi.spyOn(MockPermissionAdapter.prototype, "requestMicrophonePermission");
    const requestAccessibility = vi.spyOn(
      MockPermissionAdapter.prototype,
      "requestAccessibilityPermission",
    );
    const requestInput = vi.spyOn(
      MockPermissionAdapter.prototype,
      "requestInputMonitoringPermission",
    );
    try {
      const { controller, adapters } = await createControllerHarness((mockAdapters) => {
        mockAdapters.permissions.inputMonitoring = "prompt";
        mockAdapters.permissions.postEvent = "prompt";
      });

      expect(requestMic).not.toHaveBeenCalled();
      expect(requestAccessibility).not.toHaveBeenCalled();
      expect(requestInput).not.toHaveBeenCalled();
      expect(controller.getState().permissions).toEqual({
        microphone: "granted",
        accessibility: "granted",
        speechRecognition: "granted",
        inputMonitoring: "prompt",
        postEvent: "prompt",
      });

      adapters.permissions.inputMonitoring = "granted";
      adapters.hotkeys.setRegistrationResults([
        { id: "dictate", accelerator: "Alt+Space", action: "dictate", status: "registered" },
        {
          id: "speak-selection",
          accelerator: "Option+Fn",
          action: "speak_selection",
          status: "unavailable",
          reason: "input-monitoring",
        },
        {
          id: "speak-selection-fallback",
          accelerator: "Alt+S",
          action: "speak_selection",
          status: "registered",
        },
      ]);

      const refreshed = await controller.refreshPermissions();
      expect(refreshed.permissions.inputMonitoring).toBe("granted");
      expect(refreshed.readAloudShortcut).toEqual({
        active: "Option+S",
        optionFnAvailable: false,
        fallbackAvailable: true,
        optionFnReason: "input-monitoring",
      });
      expect(requestMic).not.toHaveBeenCalled();
      expect(requestAccessibility).not.toHaveBeenCalled();
      expect(requestInput).not.toHaveBeenCalled();
      await controller.dispose();
    } finally {
      requestMic.mockRestore();
      requestAccessibility.mockRestore();
      requestInput.mockRestore();
    }
  });

  it("updates permission state through explicit Accessibility and Input Monitoring requests", async () => {
    const { controller } = await createControllerHarness((mockAdapters) => {
      mockAdapters.permissions.accessibility = "prompt";
      mockAdapters.permissions.inputMonitoring = "prompt";
      mockAdapters.permissions.nextRequestedAccessibility = "granted";
      mockAdapters.permissions.nextRequestedInputMonitoring = "denied";
    });

    await expect(controller.requestAccessibilityPermission()).resolves.toBe("granted");
    expect(controller.getState().permissions.accessibility).toBe("granted");
    await expect(controller.requestInputMonitoringPermission()).resolves.toBe("denied");
    expect(controller.getState().permissions.inputMonitoring).toBe("denied");
    await controller.dispose();
  });

  it("catches hotkey errors in Dictation and TTS without unhandled rejections", async () => {
    const { controller, adapters, workerClient } = await createControllerHarness({
      dictationEngine: new MockDictationEngine({ stopError: "recognition-failed" }),
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      adapters.hotkeys.triggerDown("dictate");
      await vi.waitFor(() => {
        expect(controller.getState().overlay.phase).toBe("recording");
      });
      adapters.hotkeys.triggerUp("dictate");
      await vi.waitFor(() => {
        expect(controller.getState().overlay.phase).toBe("error");
      });
      expect(controller.getState().overlay.errorMessage).toBe(
        "Couldn’t transcribe that dictation. Try again.",
      );

      const capture = vi.spyOn(adapters.selectionCapture, "captureSelectedText");
      capture.mockRejectedValueOnce(new Error("Selection capture denied"));
      adapters.hotkeys.triggerDown("speak_selection");
      await vi.waitFor(() => {
        expect(controller.getState().overlay).toMatchObject({
          phase: "error",
          errorMessage: "Couldn't read the selected text.",
          sessionId: null,
        });
      });

      capture.mockRejectedValueOnce(
        Object.assign(new Error("Selection capture permission denied"), {
          code: "permission-denied",
        }),
      );
      adapters.hotkeys.triggerDown("speak_selection");
      await vi.waitFor(() => {
        expect(controller.getState().overlay).toMatchObject({
          phase: "error",
          errorMessage:
            "Couldn't read the selected text. Check Accessibility permissions in Settings.",
          sessionId: null,
        });
      });
      expect(workerClient.speakCalls).toHaveLength(0);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await controller.dispose();
    }
  });

  it("does not leak unhandled rejections from hotkey loading and downloading failure paths", async () => {
    const { controller, adapters, workerClient } = await createControllerHarness();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      workerClient.ttsState = "loading";
      adapters.selectionCapture.nextSelection = "Loading selection.";
      adapters.hotkeys.triggerDown("speak_selection");
      await vi.waitFor(() => {
        expect(controller.getState().overlay).toMatchObject({
          phase: "speaking",
          subtitle: "Preparing speech…",
          sessionId: null,
        });
      });
      workerClient.emitModelEvent({
        type: "model_state",
        kind: "tts",
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        state: "error",
        error_message: "TTS failed to load.",
      });
      await vi.waitFor(() => {
        expect(controller.getState().overlay).toMatchObject({
          phase: "error",
          errorMessage: "TTS failed to load.",
          sessionId: null,
        });
      });

      workerClient.ttsState = "unloaded";
      workerClient.loadModel = async (request) => {
        workerClient.loadCalls.push(request);
        if (request.kind === "tts") {
          workerClient.ttsState = "downloading";
          return {
            kind: "tts",
            provider_id: request.provider_id,
            model_id: request.model_id,
            state: "downloading",
            error_message: null,
          };
        }
        workerClient.sttState = "ready";
        return {
          kind: "stt",
          provider_id: request.provider_id,
          model_id: request.model_id,
          state: "ready",
          error_message: null,
        };
      };
      adapters.selectionCapture.nextSelection = "Downloading selection.";
      adapters.hotkeys.triggerDown("speak_selection");
      await vi.waitFor(() => {
        expect(controller.getState().overlay).toMatchObject({
          phase: "error",
          errorMessage: "Read-Aloud Model is downloading. Wait for it to finish in Settings.",
          sessionId: null,
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(workerClient.speakCalls).toHaveLength(0);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await controller.dispose();
    }
  });

  it("keeps Option+Fn Input Monitoring/helper unavailability as a Settings warning while Option+S fallback still speaks", async () => {
    for (const reason of ["input-monitoring", "helper-unavailable"] as const) {
      const { controller, adapters, workerClient } = await createControllerHarness(
        (mockAdapters) => {
          mockAdapters.hotkeys.unavailableReasons["speak-selection"] = reason;
        },
      );

      expect(controller.getState().overlay).toMatchObject({
        phase: "idle",
        errorMessage: null,
      });
      expect(adapters.hotkeys.getRegistrationResults()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "speak-selection", status: "unavailable", reason }),
          expect.objectContaining({ id: "speak-selection-fallback", status: "registered" }),
        ]),
      );

      adapters.selectionCapture.nextSelection = "Fallback selection.";
      adapters.hotkeys.triggerDown("speak_selection");
      await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
      expect(workerClient.speakCalls[0]?.text).toBe("Fallback selection.");
      expect(controller.getState().overlay.errorMessage).toBeNull();

      await controller.dispose();
    }
  });
});
