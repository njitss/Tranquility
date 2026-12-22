// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { CUSTOM_VOICE_EXPORT_FAILED_MESSAGE, DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { VoiceDesignView } from "../src/renderer/src/views/VoiceDesignView.js";
import {
  createTestCustomVoice,
  createTestVoiceDesignBridge,
} from "./helpers/voice-design-fixtures.js";

async function openVoiceDialog(voiceName: string) {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${voiceName}\\b`, "i") }));
  return screen.findByRole("dialog");
}

describe("VoiceDesignView Custom Voice export", () => {
  it("shows Export inside the voice detail dialog and reports export success calmly", async () => {
    const first = createTestCustomVoice({ id: "voice-1", name: "Calm Clara" });
    const second = createTestCustomVoice({ id: "voice-2", name: "Warm Arthur" });
    const exportCustomVoice = vi.fn(async () => ({ status: "exported" as const }));
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([first, second]),
        exportCustomVoice,
      },
    });

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );

    expect(await screen.findByRole("button", { name: /^Calm Clara\b/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Warm Arthur\b/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Export / })).toBeNull();

    const claraDialog = await openVoiceDialog("Calm Clara");
    const claraExport = within(claraDialog).getByRole("button", {
      name: "Export “Calm Clara”",
    });
    expect(claraExport.querySelector("svg.lucide-download")).not.toBeNull();

    await act(async () => {
      fireEvent.click(claraExport);
    });
    expect(exportCustomVoice).toHaveBeenCalledWith("voice-1");
    expect(await within(claraDialog).findByRole("status")).toHaveTextContent(
      "“Calm Clara” was exported.",
    );
    fireEvent.click(within(claraDialog).getByRole("button", { name: "Close voice details" }));

    const arthurDialog = await openVoiceDialog("Warm Arthur");
    await act(async () => {
      fireEvent.click(within(arthurDialog).getByRole("button", { name: "Export “Warm Arthur”" }));
    });
    expect(exportCustomVoice).toHaveBeenLastCalledWith("voice-2");
    expect(await within(arthurDialog).findByRole("status")).toHaveTextContent(
      "“Warm Arthur” was exported.",
    );
  });

  it("reports export cancellation calmly and replaces prior feedback", async () => {
    const voice = createTestCustomVoice({ id: "voice-cancel", name: "Cancel Voice" });
    const exportCustomVoice = vi
      .fn()
      .mockResolvedValueOnce({
        status: "error",
        message: "Couldn't export this Custom Voice. Try again.",
      })
      .mockResolvedValueOnce({ status: "cancelled" as const });
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([voice]),
        exportCustomVoice,
      },
    });

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );

    const dialog = await openVoiceDialog("Cancel Voice");
    const exportButton = within(dialog).getByRole("button", {
      name: "Export “Cancel Voice”",
    });
    await act(async () => {
      fireEvent.click(exportButton);
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Couldn't export this Custom Voice. Try again.",
    );

    await act(async () => {
      fireEvent.click(exportButton);
    });
    expect(await within(dialog).findByRole("status")).toHaveTextContent("Export cancelled.");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("reports calm errors for failed exports, thrown bridge errors, and a missing export bridge", async () => {
    const voice = createTestCustomVoice({ id: "voice-error", name: "Error Voice" });
    const exportCustomVoice = vi
      .fn()
      .mockResolvedValueOnce({
        status: "error",
        message: "Couldn't export this Custom Voice. Try again.",
      })
      .mockRejectedValueOnce(new Error("ipc exploded"));
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([voice]),
        exportCustomVoice,
      },
    });

    const { unmount } = render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );

    const dialog = await openVoiceDialog("Error Voice");
    const exportButton = within(dialog).getByRole("button", {
      name: "Export “Error Voice”",
    });
    await act(async () => {
      fireEvent.click(exportButton);
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Couldn't export this Custom Voice. Try again.",
    );

    await act(async () => {
      fireEvent.click(exportButton);
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
    );
    expect(screen.queryByText("ipc exploded")).toBeNull();
    unmount();

    const { bridge: missingBridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([voice]),
      },
    });
    render(
      <VoiceDesignView
        bridge={missingBridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );
    const missingDialog = await openVoiceDialog("Error Voice");
    await act(async () => {
      fireEvent.click(within(missingDialog).getByRole("button", { name: "Export “Error Voice”" }));
    });
    expect(await within(missingDialog).findByRole("alert")).toHaveTextContent(
      "Export is unavailable.",
    );
  });

  it("ignores pending export results after the workspace unmounts", async () => {
    const voice = createTestCustomVoice({ id: "voice-pending", name: "Pending Voice" });
    let resolveExport: ((result: { status: "exported" }) => void) | null = null;
    let rejectExport: ((error: unknown) => void) | null = null;
    const exportCustomVoice = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<{ status: "exported" }>((resolve) => {
            resolveExport = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<{ status: "exported" }>((_resolve, reject) => {
            rejectExport = reject;
          }),
      );
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([voice]),
        exportCustomVoice,
      },
    });

    const firstRender = render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );
    const firstDialog = await openVoiceDialog("Pending Voice");
    fireEvent.click(within(firstDialog).getByRole("button", { name: "Export “Pending Voice”" }));
    expect(resolveExport).not.toBeNull();
    firstRender.unmount();
    await act(async () => {
      resolveExport?.({ status: "exported" });
      await Promise.resolve();
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    const secondRender = render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );
    const secondDialog = await openVoiceDialog("Pending Voice");
    fireEvent.click(within(secondDialog).getByRole("button", { name: "Export “Pending Voice”" }));
    expect(rejectExport).not.toBeNull();
    secondRender.unmount();
    await act(async () => {
      rejectExport?.(new Error("late failure"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
