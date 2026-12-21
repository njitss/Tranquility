// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { CUSTOM_VOICE_EXPORT_FAILED_MESSAGE, DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { VoiceDesignView } from "../src/renderer/src/views/VoiceDesignView.js";
import {
  createTestCustomVoice,
  createTestVoiceDesignBridge,
} from "./helpers/voice-design-fixtures.js";

describe("VoiceDesignView Custom Voice export", () => {
  it("shows an Export action for each Custom Voice and reports export success calmly", async () => {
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

    expect(await screen.findByRole("button", { name: /Calm Clara/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Warm Arthur/i })).toBeInTheDocument();
    const claraGroup = screen.getByRole("group", { name: "Calm Clara Custom Voice" });
    const arthurGroup = screen.getByRole("group", { name: "Warm Arthur Custom Voice" });
    expect(screen.getAllByRole("button", { name: "Export" })).toHaveLength(2);

    await act(async () => {
      fireEvent.click(within(claraGroup).getByRole("button", { name: "Export" }));
    });
    expect(exportCustomVoice).toHaveBeenCalledWith("voice-1");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await screen.findByRole("status")).toHaveTextContent("“Calm Clara” was exported.");

    await act(async () => {
      fireEvent.click(within(arthurGroup).getByRole("button", { name: "Export" }));
    });
    expect(exportCustomVoice).toHaveBeenLastCalledWith("voice-2");
    expect(await screen.findByRole("status")).toHaveTextContent("“Warm Arthur” was exported.");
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

    await screen.findByRole("button", { name: /Cancel Voice/i });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't export this Custom Voice. Try again.",
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Export cancelled.");
    expect(screen.queryByRole("alert")).toBeNull();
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

    await screen.findByRole("button", { name: /Error Voice/i });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't export this Custom Voice. Try again.",
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(CUSTOM_VOICE_EXPORT_FAILED_MESSAGE);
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
    await screen.findByRole("button", { name: /Error Voice/i });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Export is unavailable.");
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
    await screen.findByRole("button", { name: /Pending Voice/i });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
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
    await screen.findByRole("button", { name: /Pending Voice/i });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(rejectExport).not.toBeNull();
    secondRender.unmount();
    await act(async () => {
      rejectExport?.(new Error("late failure"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
