// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { NarrationSettings } from "@tranquility/shared";
import { forwardRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { installTestBridge } from "./helpers/bridge-factory.js";
import { TEST_BOOKS, createTestLibraryRepository } from "./helpers/library-fixtures.js";

import { createTestDesktopState } from "./helpers/bridge-factory.js";
import { createMockProviderSettings } from "./helpers/mock-provider-settings.js";
import { createTestProviders } from "./helpers/provider-fixtures.js";
import { controllerMocks } from "./helpers/read-aloud-controller-mock.js";
import { createBridgeMock, makeEpubRepository } from "./helpers/reading-room-narration-fixtures.js";
import { createTestCustomVoice } from "./helpers/voice-design-fixtures.js";

vi.mock("../src/renderer/src/views/reading-room/read-aloud-controller.js", async () => {
  const { MockReadingRoomReadAloudController } = await import(
    "./helpers/read-aloud-controller-mock.js"
  );
  return {
    ReadingRoomReadAloudController: MockReadingRoomReadAloudController,
    UNSUPPORTED_LANGUAGE_MESSAGE: "unsupported",
  };
});

vi.mock("../src/renderer/src/views/reading-room/FoliateReaderCanvas.js", () => ({
  FoliateReaderCanvas: forwardRef(function MockFoliateReaderCanvas() {
    return <div data-testid="mock-foliate-reader">Stable reading column</div>;
  }),
}));

describe("Reading Room Narration popover and overrides", () => {
  afterEach(() => {
    controllerMocks.instances.length = 0;
  });

  it("opens the 3-dot popover over the FAB without reflowing the reading column, persists overrides/reset, and opens Settings", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const updateSpy = vi.spyOn(repository, "updateNarrationSettings");
    const resetSpy = vi.spyOn(repository, "resetNarrationSettings");
    const { bridge, openSettings } = createBridgeMock();
    installTestBridge(bridge);

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const fab = await screen.findByTestId("read-aloud-fab");
    const trigger = within(fab).getByRole("button", { name: "Narration settings" });
    expect(trigger).toHaveAttribute("title", "Narration settings");
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    const speedButton = within(fab).getByRole("button", {
      name: "Read-Aloud playback speed",
    });
    expect(
      speedButton.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const canvas = screen.getByTestId("reader-canvas");
    const canvasHtmlBefore = canvas.innerHTML;

    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Narration" });
    expect(canvas.contains(dialog)).toBe(false);
    expect(canvas.innerHTML).toBe(canvasHtmlBefore);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(within(dialog).getByText("For this book")).toBeInTheDocument();
    const providerGrid = within(dialog).getByTestId("narration-provider-grid");
    expect(providerGrid).toContainElement(within(dialog).getByLabelText("Speech Engine"));
    expect(providerGrid).toContainElement(within(dialog).getByLabelText("Voice"));
    expect(
      within(dialog).getByRole("slider", { name: "Book narration speed" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByTestId("narration-sleep-timer-section")).toBeVisible();

    const voiceSelect = within(dialog).getByLabelText("Voice");
    fireEvent.change(voiceSelect, { target: { value: "alba-en" } });
    expect(updateSpy).toHaveBeenCalledWith(epubBook.id, { voiceId: "alba-en" });
    await waitFor(() => expect(voiceSelect).toHaveValue("alba-en"));
    expect(screen.getByRole("dialog", { name: "Narration" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeEnabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Open Read-Aloud Settings" }));
    expect(openSettings).toHaveBeenCalledWith({ section: "read-aloud" });
    expect(screen.getByRole("dialog", { name: "Narration" })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset to global" }));
    expect(resetSpy).toHaveBeenCalledWith(epubBook.id);
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeDisabled(),
    );
    expect(voiceSelect).toHaveValue("inherit");
    expect(canvas.innerHTML).toBe(canvasHtmlBefore);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Narration" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("cycles the FAB speed into a per-book override without mutating global Settings and restores inherited speed", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const globalSettings = createMockProviderSettings();
    globalSettings.tts.speed = 1.5;
    const updateSettings = vi.fn(async () => globalSettings);
    const updateSpy = vi.spyOn(repository, "updateNarrationSettings");
    const { bridge } = createBridgeMock({
      getSettings: vi.fn(async () => structuredClone(globalSettings)),
      updateSettings,
    });
    installTestBridge(bridge);

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const fab = await screen.findByTestId("read-aloud-fab");
    const speedButton = within(fab).getByRole("button", {
      name: "Read-Aloud playback speed",
    });
    await waitFor(() => expect(speedButton).toHaveTextContent("1.5×"));

    fireEvent.click(speedButton);
    await waitFor(() => expect(updateSpy).toHaveBeenCalledWith(epubBook.id, { speed: 2.0 }));
    await waitFor(() => expect(speedButton).toHaveTextContent("2.0×"));
    expect(updateSettings).not.toHaveBeenCalled();
    expect(updateSettings).not.toHaveBeenCalledWith({ tts: { speed: expect.anything() } });

    fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Narration" });
    const slider = within(dialog).getByRole("slider", { name: "Book narration speed" });
    await waitFor(() => expect(slider).toHaveValue("2"));
    expect(within(dialog).getByRole("button", { name: "Use global" })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Use global" }));
    await waitFor(() => expect(slider).toHaveValue("1.5"));
    expect(
      within(slider.parentElement as HTMLElement).getByText("Using global"),
    ).toBeInTheDocument();
    await waitFor(() => expect(speedButton).toHaveTextContent("1.5×"));
    expect(await repository.getNarrationSettings(epubBook.id)).toBeNull();
    expect(updateSettings).not.toHaveBeenCalled();
    expect(globalSettings.tts.speed).toBe(1.5);
  });

  it("keeps global Settings speed as the default for books without an override", async () => {
    const seedBook = TEST_BOOKS[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const bookA = {
      ...seedBook,
      id: "book-speed-a",
      title: "Speed Book A",
      epubSha256: "a".repeat(64),
    };
    const bookB = {
      ...seedBook,
      id: "book-speed-b",
      title: "Speed Book B",
      epubSha256: "b".repeat(64),
    };
    const repository = createTestLibraryRepository({ books: [bookA, bookB] });
    const globalSettings = createMockProviderSettings();
    globalSettings.tts.speed = 1.25;
    const updateSettings = vi.fn(async () => globalSettings);
    const { bridge } = createBridgeMock({
      getSettings: vi.fn(async () => structuredClone(globalSettings)),
      updateSettings,
    });
    installTestBridge(bridge);

    const first = render(<ReadingRoomView repository={repository} bookId={bookA.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const fabA = await screen.findByTestId("read-aloud-fab");
    const speedA = within(fabA).getByRole("button", { name: "Read-Aloud playback speed" });
    await waitFor(() => expect(speedA).toHaveTextContent("1.25×"));
    fireEvent.click(speedA);
    await waitFor(() => expect(speedA).toHaveTextContent("1.5×"));
    await waitFor(async () =>
      expect(await repository.getNarrationSettings(bookA.id)).toMatchObject({ speed: 1.5 }),
    );
    first.unmount();

    render(<ReadingRoomView repository={repository} bookId={bookB.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const fabB = await screen.findByTestId("read-aloud-fab");
    const speedB = within(fabB).getByRole("button", { name: "Read-Aloud playback speed" });
    await waitFor(() => expect(speedB).toHaveTextContent("1.25×"));
    expect(await repository.getNarrationSettings(bookB.id)).toBeNull();
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("creates an explicit speed override from the Settings-style slider and clears only speed", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const globalSettings = createMockProviderSettings();
    globalSettings.tts.speed = 1.25;
    const { bridge } = createBridgeMock({
      getSettings: vi.fn(async () => structuredClone(globalSettings)),
    });
    installTestBridge(bridge);

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const fab = await screen.findByTestId("read-aloud-fab");
    await waitFor(() =>
      expect(
        within(fab).getByRole("button", { name: "Read-Aloud playback speed" }),
      ).toHaveTextContent("1.25×"),
    );
    fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Narration" });
    const slider = within(dialog).getByRole("slider", { name: "Book narration speed" });
    await waitFor(() => expect(slider).toHaveValue("1.25"));
    expect(within(dialog).queryByRole("button", { name: "1.25×" })).not.toBeInTheDocument();

    fireEvent.change(slider, { target: { value: "1.5" } });
    await waitFor(async () =>
      expect(await repository.getNarrationSettings(epubBook.id)).toMatchObject({ speed: 1.5 }),
    );
    expect(within(dialog).getByRole("button", { name: "Use global" })).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("Voice"), {
      target: { value: "alba-en" },
    });
    await waitFor(() => expect(within(dialog).getByLabelText("Voice")).toHaveValue("alba-en"));

    fireEvent.click(within(dialog).getByRole("button", { name: "Use global" }));
    await waitFor(async () =>
      expect(await repository.getNarrationSettings(epubBook.id)).toMatchObject({
        speed: null,
        voiceId: "alba-en",
      }),
    );
    expect(
      within(slider.parentElement as HTMLElement).getByText("Using global"),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Voice")).toHaveValue("alba-en");
    expect(slider).toHaveValue("1.25");

    fireEvent.change(slider, { target: { value: "1.75" } });
    await waitFor(async () =>
      expect(await repository.getNarrationSettings(epubBook.id)).toMatchObject({
        speed: 1.75,
        voiceId: "alba-en",
      }),
    );
    await waitFor(() =>
      expect(
        within(fab).getByRole("button", { name: "Read-Aloud playback speed" }),
      ).toHaveTextContent("1.75×"),
    );
  });

  it("hides unsupported attributes for the effective persisted engine and restores stored overrides on engine switch", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    await repository.updateNarrationSettings(epubBook.id, {
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
      expressiveness: 0.8,
    });
    const { bridge, desktopState } = createBridgeMock();
    const mockProvider = desktopState.providers.tts[0];
    const mockModel = mockProvider?.models[0];
    if (!mockProvider || !mockModel) {
      throw new Error("Expected Mock TTS provider");
    }
    const kokoroVoices = [
      { id: "af_heart", name: "Heart (US English)", language: "en", gender: "female" as const },
    ];
    const kokoroProvider = {
      ...structuredClone(mockProvider),
      id: "kokoro-tts",
      name: "Kokoro-82M",
      voices: kokoroVoices,
      capabilities: {
        ...mockProvider.capabilities,
        native_pitch: false,
        expressiveness: false,
      },
      settings_schema: {
        type: "object" as const,
        properties: {},
        required: [],
        additionalProperties: false,
      },
      models: [
        {
          ...structuredClone(mockModel),
          id: "mlx-community/Kokoro-82M-bf16",
          name: "Kokoro-82M (BF16)",
          provider_id: "kokoro-tts",
          voices: kokoroVoices,
          settings_schema: {
            type: "object" as const,
            properties: {},
            required: [],
            additionalProperties: false,
          },
        },
      ],
    };
    desktopState.providers.tts = [...desktopState.providers.tts, kokoroProvider];
    installTestBridge(bridge);

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const fab = await screen.findByTestId("read-aloud-fab");
    fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Narration" });
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Speech Engine")).toHaveValue(
        "kokoro-tts::mlx-community/Kokoro-82M-bf16",
      ),
    );
    expect(within(dialog).queryByRole("slider", { name: "Narration expressiveness" })).toBeNull();
    expect(
      within(dialog).getByText("Expressiveness isn’t supported by this Speech Engine."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeEnabled();

    fireEvent.change(within(dialog).getByLabelText("Speech Engine"), {
      target: { value: "inherit" },
    });
    const restored = await within(dialog).findByRole("slider", {
      name: "Narration expressiveness",
    });
    await waitFor(() => expect(restored).toHaveValue("80"));
    expect(
      within(dialog).queryByText("Expressiveness isn’t supported by this Speech Engine."),
    ).toBeNull();
    expect(await repository.getNarrationSettings(epubBook.id)).toMatchObject({
      providerId: null,
      modelId: null,
      voiceId: null,
      expressiveness: 0.8,
    });
  });

  it("hydrates persisted overrides and refreshes on narration library change broadcasts", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    await repository.updateNarrationSettings(epubBook.id, {
      voiceId: "stijn-nl",
      expressiveness: 0.65,
    });
    let libraryListener: ((event: { kind: string; bookId?: string }) => void) | null = null;
    const { bridge } = createBridgeMock({
      onLibraryChanged: vi.fn((listener) => {
        libraryListener = listener;
        return () => {};
      }),
    });
    installTestBridge(bridge);

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const fab = await screen.findByTestId("read-aloud-fab");
    fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Narration" });
    await waitFor(() => expect(within(dialog).getByLabelText("Voice")).toHaveValue("stijn-nl"));
    expect(within(dialog).getByRole("slider", { name: "Narration expressiveness" })).toHaveValue(
      "65",
    );

    const nextOverride: NarrationSettings = {
      id: epubBook.id,
      bookId: epubBook.id,
      providerId: null,
      modelId: null,
      voiceId: "alba-en",
      speed: null,
      expressiveness: null,
    };
    const originalGet = repository.getNarrationSettings.bind(repository);
    repository.getNarrationSettings = async (bookId: string) =>
      bookId === epubBook.id ? nextOverride : originalGet(bookId);
    await act(async () => {
      libraryListener?.({ kind: "narration", bookId: epubBook.id });
      await Promise.resolve();
    });
    await waitFor(() => expect(within(dialog).getByLabelText("Voice")).toHaveValue("alba-en"));
  });

  it("refreshes Custom Voice availability on library change broadcasts", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const providers = createTestProviders();
    const mockProvider = providers.tts.find((provider) => provider.id === "mock-tts");
    if (!mockProvider) {
      throw new Error("Expected mock TTS provider fixture");
    }
    const syncedVoiceDescriptor = {
      id: "voice-synced",
      name: "Synced Voice",
      language: "en",
      gender: "neutral" as const,
    };
    mockProvider.voices.push(syncedVoiceDescriptor);
    for (const model of mockProvider.models) {
      if (model.voices.length > 0) {
        model.voices.push(syncedVoiceDescriptor);
      }
    }
    const desktopState = createTestDesktopState({ providers });
    let libraryListener: ((event: { kind: string; bookId?: string }) => void) | null = null;
    const listCustomVoices = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([createTestCustomVoice({ id: "voice-synced", name: "Synced Voice" })])
      .mockResolvedValueOnce([]);
    const { bridge } = createBridgeMock({
      getState: vi.fn(async () => structuredClone(desktopState)),
      listCustomVoices,
      onLibraryChanged: vi.fn((listener) => {
        libraryListener = listener;
        return () => {};
      }),
    });
    installTestBridge(bridge);

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    await waitFor(() => expect(listCustomVoices).toHaveBeenCalledTimes(1));
    const fab = await screen.findByTestId("read-aloud-fab");
    fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Narration" });
    let voiceSelect = within(dialog).getByLabelText("Voice");
    expect(within(voiceSelect).queryByRole("group", { name: "Custom Voices" })).toBeNull();

    await act(async () => {
      libraryListener?.({ kind: "library" });
    });
    await waitFor(() => {
      voiceSelect = within(dialog).getByLabelText("Voice");
      const customGroup = within(voiceSelect).getByRole("group", { name: "Custom Voices" });
      expect(within(customGroup).getByRole("option", { name: "Synced Voice" })).toBeInTheDocument();
    });

    await act(async () => {
      libraryListener?.({ kind: "library" });
    });
    await waitFor(() => {
      voiceSelect = within(dialog).getByLabelText("Voice");
      expect(within(voiceSelect).queryByRole("group", { name: "Custom Voices" })).toBeNull();
      expect(within(voiceSelect).getByRole("option", { name: "Synced Voice" })).toBeInTheDocument();
    });
    expect(listCustomVoices).toHaveBeenCalledTimes(3);
  });
});
