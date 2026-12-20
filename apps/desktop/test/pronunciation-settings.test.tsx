// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  type LibraryRpcRequest,
  type PronunciationEntry,
  type TranquilityBridge,
  pronunciationEntryId,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";

function createState(overrides: Partial<DesktopAppState> = {}): DesktopAppState {
  return {
    workerConnected: true,
    workerHealth: {
      status: "ok",
      version: "0.1.0",
      pid: 1,
      mock_mode: true,
      active_stt: {
        provider_id: "mock-stt",
        model_id: "mock-stt-base",
        state: "unloaded",
        error_message: null,
      },
      active_tts: {
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        state: "ready",
        error_message: null,
      },
      playback_state: "idle",
    },
    providers: { stt: [], tts: [] },
    overlay: {
      phase: "idle",
      subtitle: null,
      sessionId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    },
    permissions: {
      microphone: "granted",
      accessibility: "granted",
      inputMonitoring: "granted",
      postEvent: "granted",
    },
    readAloudShortcut: {
      active: "Option+Fn",
      optionFnAvailable: true,
      fallbackAvailable: true,
      optionFnReason: null,
    },
    ...overrides,
  };
}

function makeEntry(phrase: string, respelling: string): PronunciationEntry {
  return {
    id: pronunciationEntryId(null, phrase),
    bookId: null,
    phrase,
    respelling,
    createdAt: "2026-12-10T09:30:00.000Z",
    updatedAt: "2026-12-10T09:30:00.000Z",
  };
}

function createBridge(
  options: {
    initialEntries?: PronunciationEntry[];
    libraryCall?: (request: LibraryRpcRequest) => Promise<unknown>;
    speak?: TranquilityBridge["speak"];
    controlSpeech?: TranquilityBridge["controlSpeech"];
    stopReadAloud?: TranquilityBridge["stopReadAloud"];
  } = {},
) {
  let stateListener: ((next: DesktopAppState) => void) | null = null;
  let entries = structuredClone(options.initialEntries ?? []);
  const list = vi.fn(async () => structuredClone(entries));
  const create = vi.fn(
    async (request: Extract<LibraryRpcRequest, { method: "createPronunciationEntry" }>) => {
      const input = request.input;
      const entry = makeEntry(input.phrase, input.respelling);
      entries = [...entries.filter((item) => item.id !== entry.id), entry];
      return structuredClone(entry);
    },
  );
  const update = vi.fn(
    async (request: Extract<LibraryRpcRequest, { method: "updatePronunciationEntry" }>) => {
      const existing = entries.find((entry) => entry.id === request.entryId);
      if (!existing) {
        throw new Error("not found");
      }
      const next = makeEntry(
        request.patch.phrase ?? existing.phrase,
        request.patch.respelling ?? existing.respelling,
      );
      entries = entries.map((entry) => (entry.id === existing.id ? next : entry));
      return structuredClone(next);
    },
  );
  const remove = vi.fn(
    async (request: Extract<LibraryRpcRequest, { method: "deletePronunciationEntry" }>) => {
      entries = entries.filter((entry) => entry.id !== request.entryId);
    },
  );
  const defaultLibraryCall = vi.fn(async (request: LibraryRpcRequest) => {
    if (request.method === "listPronunciationEntries") {
      return list();
    }
    if (request.method === "createPronunciationEntry") {
      return create(request);
    }
    if (request.method === "updatePronunciationEntry") {
      return update(request);
    }
    if (request.method === "deletePronunciationEntry") {
      return remove(request);
    }
    throw new Error(`Unsupported request ${request.method}`);
  });
  const speak = vi.fn(
    options.speak ??
      (async () => ({ session_id: "sess-preview", sentence_count: 1, status: "started" as const })),
  );
  const controlSpeech = vi.fn(
    options.controlSpeech ??
      (async () => ({
        session_id: "sess-preview",
        status: "cancelled" as const,
        sentence_index: 0,
      })),
  );
  const stopReadAloud = vi.fn(options.stopReadAloud ?? (async () => undefined));
  const previewVoiceDesign = vi.fn();
  const bridge: TranquilityBridge = {
    getSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
    updateSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
    getState: vi.fn().mockResolvedValue(createState()),
    refreshWorker: vi.fn().mockResolvedValue(createState()),
    listProviders: vi.fn().mockResolvedValue({ stt: [], tts: [] }),
    loadModel: vi.fn().mockResolvedValue({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      state: "ready",
      error_message: null,
    }),
    unloadModel: vi.fn().mockResolvedValue({
      kind: "tts",
      provider_id: null,
      model_id: null,
      state: "unloaded",
      error_message: null,
    }),
    speak,
    controlSpeech,
    stopReadAloud: stopReadAloud as TranquilityBridge["stopReadAloud"],
    toggleOverlay: vi.fn().mockResolvedValue(true),
    onSettingsChanged: vi.fn().mockReturnValue(() => {}),
    onStateChanged: vi.fn().mockImplementation((listener: (state: DesktopAppState) => void) => {
      stateListener = listener;
      return () => {
        if (stateListener === listener) {
          stateListener = null;
        }
      };
    }),
    onNavigate: vi.fn().mockReturnValue(() => {}),
    libraryCall: options.libraryCall ?? (defaultLibraryCall as TranquilityBridge["libraryCall"]),
    previewVoiceDesign: previewVoiceDesign as TranquilityBridge["previewVoiceDesign"],
  };
  return {
    bridge,
    list,
    create,
    update,
    remove,
    speak,
    controlSpeech,
    stopReadAloud,
    previewVoiceDesign,
    emitState: (next: DesktopAppState) => {
      stateListener?.(next);
    },
  };
}

const customizedSettings: AppSettings = (() => {
  const settings = structuredClone(DEFAULT_APP_SETTINGS);
  settings.tts.providerId = "mock-tts";
  settings.tts.modelId = "mock-tts-qwen-warm";
  settings.tts.voiceId = "alba-en";
  settings.tts.speed = 1.25;
  settings.tts.pitch = 1.1;
  settings.tts.volume = 0.8;
  settings.tts.expressiveness = 0.6;
  settings.tts.sentencePauseMs = 300;
  return settings;
})();

describe("Settings Pronunciation Lexicon integration", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the nested collapsible card after Test Playback, loads entries through libraryCall, and keeps the whole card visible for search terms", async () => {
    const { bridge } = createBridge({
      initialEntries: [makeEntry("Siobhan", "Shiv-awn")],
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );

    const card = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());
    const playbackCard = screen.getByTestId("test-playback-card");
    expect(playbackCard.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(
      within(card).getByText("Applies to Read-Aloud synthesis only; EPUB text is unchanged."),
    ).toBeVisible();
    expect(
      within(card).getByText(
        "Respelling is sent as ordinary text; pronunciation varies by engine, voice, and language.",
      ),
    ).toBeVisible();
    expect(within(card).getByText("Shiv-awn")).toBeVisible();
    expect(
      within(card).getByRole("button", { name: "About pronunciation respellings" }),
    ).toBeVisible();
    expect(card).toHaveTextContent(/Global/);
    expect(within(card).queryByText(/Per-book|Book override/)).not.toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText("Search settings…");
    for (const term of [
      "Pronunciation Lexicon",
      "Pronunciation",
      "Lexicon",
      "Pronounce",
      "Respelling",
      "Phonetic",
      "Word or phrase",
      "Preview",
    ]) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("read-aloud-section")).toBeVisible();
      expect(screen.getByTestId("pronunciation-lexicon-card")).toBeVisible();
      expect(screen.getByRole("button", { name: /^Read-Aloud$/ })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.getByText("Siobhan")).toBeVisible();
      expect(screen.getByRole("button", { name: /Add entry/ })).toBeVisible();
    }

    fireEvent.change(searchInput, { target: { value: "Dock" } });
    expect(screen.queryByTestId("pronunciation-lexicon-card")).not.toBeInTheDocument();
  });

  it("manages global entries end-to-end through libraryCall create/update/delete and refreshes the list", async () => {
    const { bridge, create, update, remove, list } = createBridge();
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );

    const card = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() =>
      expect(
        within(card).getByText(
          "No global pronunciations yet. Add a word or phrase to change how Read-Aloud says it.",
        ),
      ).toBeVisible(),
    );
    const initialListCalls = list.mock.calls.length;

    fireEvent.click(within(card).getByRole("button", { name: /Add entry/ }));
    const form = within(card).getByRole("form", { name: "Add pronunciation entry" });
    fireEvent.change(within(form).getByLabelText("Word or phrase"), {
      target: { value: "Siobhan" },
    });
    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: "Shiv-awn" },
    });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "createPronunciationEntry",
        input: { phrase: "Siobhan", respelling: "Shiv-awn" },
      }),
    );
    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());
    expect(list.mock.calls.length).toBeGreaterThan(initialListCalls);

    fireEvent.click(within(card).getByRole("button", { name: "Edit “Siobhan”" }));
    const editForm = within(card).getByRole("form", { name: "Edit pronunciation entry" });
    fireEvent.change(within(editForm).getByLabelText("Phonetic respelling"), {
      target: { value: "Shiv-awn-n" },
    });
    await act(async () => {
      fireEvent.click(within(editForm).getByRole("button", { name: "Save" }));
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "updatePronunciationEntry",
        entryId: pronunciationEntryId(null, "Siobhan"),
        patch: { phrase: "Siobhan", respelling: "Shiv-awn-n" },
      }),
    );
    await waitFor(() => expect(within(card).getByText("Shiv-awn-n")).toBeVisible());

    fireEvent.click(within(card).getByRole("button", { name: "Delete “Siobhan”" }));
    const confirmation = within(card).getByRole("group", {
      name: "Confirm removal of “Siobhan”",
    });
    expect(confirmation).toHaveTextContent(
      "Remove “Siobhan” from the global Pronunciation Lexicon? Per-book overrides for this phrase will stay.",
    );
    await act(async () => {
      fireEvent.click(within(confirmation).getByRole("button", { name: "Remove" }));
    });
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "deletePronunciationEntry",
        entryId: pronunciationEntryId(null, "Siobhan"),
      }),
    );
    await waitFor(() =>
      expect(
        within(card).getByText(
          "No global pronunciations yet. Add a word or phrase to change how Read-Aloud says it.",
        ),
      ).toBeVisible(),
    );
  });

  it("shows load/save/delete errors with the exact copy and supports load Try again", async () => {
    let listAttempts = 0;
    const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
      if (request.method === "listPronunciationEntries") {
        listAttempts += 1;
        if (listAttempts === 1) {
          throw new Error("load failed");
        }
        return [];
      }
      if (request.method === "getReaderFormatting") {
        return null;
      }
      if (request.method === "updateReaderFormatting") {
        return null;
      }
      return undefined;
    });
    const { bridge } = createBridge({ libraryCall });
    const { unmount } = render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    const card = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() =>
      expect(within(card).getByRole("alert")).toHaveTextContent(
        "Couldn’t load the Pronunciation Lexicon. Try again.",
      ),
    );
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Try again" }));
    });
    await waitFor(() =>
      expect(
        within(card).getByText(
          "No global pronunciations yet. Add a word or phrase to change how Read-Aloud says it.",
        ),
      ).toBeVisible(),
    );
    unmount();

    const failingSaveCall = vi.fn(async (request: LibraryRpcRequest) => {
      if (request.method === "listPronunciationEntries") {
        return [];
      }
      if (request.method === "createPronunciationEntry") {
        throw new Error("save failed");
      }
      return undefined;
    });
    const saveBridge = createBridge({ libraryCall: failingSaveCall });
    render(
      <SettingsView
        bridge={saveBridge.bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    const saveCard = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() =>
      expect(within(saveCard).getByRole("button", { name: /Add entry/ })).toBeEnabled(),
    );
    fireEvent.click(within(saveCard).getByRole("button", { name: /Add entry/ }));
    const form = within(saveCard).getByRole("form");
    fireEvent.change(within(form).getByLabelText("Word or phrase"), {
      target: { value: "Siobhan" },
    });
    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: "Shiv-awn" },
    });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    });
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "Couldn’t save this entry. Try again.",
    );
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    });
    expect(within(saveCard).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(within(saveCard).getByRole("button", { name: /Add entry/ }));
    expect(within(saveCard).queryByRole("alert")).not.toBeInTheDocument();
    cleanup();

    const failingDeleteCall = vi.fn(async (request: LibraryRpcRequest) => {
      if (request.method === "listPronunciationEntries") {
        return [makeEntry("Siobhan", "Shiv-awn")];
      }
      if (request.method === "deletePronunciationEntry") {
        throw new Error("delete failed");
      }
      return undefined;
    });
    const deleteBridge = createBridge({ libraryCall: failingDeleteCall });
    render(
      <SettingsView
        bridge={deleteBridge.bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    const deleteCard = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() => expect(within(deleteCard).getByText("Siobhan")).toBeVisible());
    fireEvent.click(within(deleteCard).getByRole("button", { name: "Delete “Siobhan”" }));
    await act(async () => {
      fireEvent.click(within(deleteCard).getByRole("button", { name: "Remove" }));
    });
    expect(within(deleteCard).getByRole("alert")).toHaveTextContent(
      "Couldn’t remove this entry. Try again.",
    );
  });

  it("previews drafts and saved entries through the existing speak/stop path with current settings, mock tone note, inline errors, and never Voice Design preview", async () => {
    let rejectNextSpeak = false;
    const { bridge, speak, controlSpeech, stopReadAloud, previewVoiceDesign } = createBridge({
      initialEntries: [makeEntry("Siobhan", "Shiv-awn")],
      speak: vi.fn(async () => {
        if (rejectNextSpeak) {
          throw new Error("Read-Aloud Model is downloading. Wait for it to finish in Settings.");
        }
        return { session_id: "sess-preview", sentence_count: 1, status: "started" as const };
      }) as TranquilityBridge["speak"],
    });
    render(
      <SettingsView bridge={bridge} settings={customizedSettings} onUpdateSettings={vi.fn()} />,
    );
    const card = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());

    // Draft preview sends source phrase + temporary overlay with current effective settings.
    fireEvent.click(within(card).getByRole("button", { name: /Add entry/ }));
    const form = within(card).getByRole("form");
    fireEvent.change(within(form).getByLabelText("Word or phrase"), {
      target: { value: "Bachelard" },
    });
    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: "Bah-shuh-lar" },
    });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Preview" }));
    });
    expect(speak).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Bachelard",
        pronunciation_overlay: { phrase: "Bachelard", respelling: "Bah-shuh-lar" },
        voice_id: "alba-en",
        speed: 1.25,
        pitch: 1.1,
        volume: 0.8,
        sentence_pause_ms: 300,
        options: { expressiveness: 0.6 },
      }),
    );
    expect(previewVoiceDesign).not.toHaveBeenCalled();
    expect(within(card).getByTestId("mock-tts-note")).toHaveTextContent(
      "Mock TTS plays a tone instead of spoken pronunciation.",
    );
    expect(within(form).getByRole("button", { name: "Stop" })).toBeEnabled();
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    });
    expect(stopReadAloud).toHaveBeenCalledWith({ expectedSessionId: "sess-preview" });
    expect(controlSpeech).not.toHaveBeenCalled();
    expect(previewVoiceDesign).not.toHaveBeenCalled();
    expect(within(card).queryByRole("form")).not.toBeInTheDocument();

    // Saved row preview uses the same path without an overlay (main rewrites saved entries).
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Preview “Siobhan”" }));
    });
    expect(speak).toHaveBeenCalledWith(expect.objectContaining({ text: "Siobhan" }));
    expect(speak).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ pronunciation_overlay: expect.anything() }),
    );
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Stop “Siobhan”" }));
    });
    expect(stopReadAloud).toHaveBeenCalledTimes(2);
    expect(controlSpeech).not.toHaveBeenCalled();

    // Preview errors surface inline with role="alert" and never call Voice Design preview.
    rejectNextSpeak = true;
    fireEvent.click(within(card).getByRole("button", { name: /Add entry/ }));
    const errorForm = within(card).getByRole("form");
    fireEvent.change(within(errorForm).getByLabelText("Word or phrase"), {
      target: { value: "Oneiric" },
    });
    fireEvent.change(within(errorForm).getByLabelText("Phonetic respelling"), {
      target: { value: "oh-nye-rik" },
    });
    await act(async () => {
      fireEvent.click(within(errorForm).getByRole("button", { name: "Preview" }));
    });
    expect(within(errorForm).getByRole("alert")).toHaveTextContent(
      "Read-Aloud Model is downloading. Wait for it to finish in Settings.",
    );
    await act(async () => {
      fireEvent.click(within(errorForm).getByRole("button", { name: "Cancel" }));
    });
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: /Add entry/ }));
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
    expect(previewVoiceDesign).not.toHaveBeenCalled();
  });

  it("clears stale Preview Stop when another owner takes over and never stops the new session through legacy controlSpeech", async () => {
    const { bridge, stopReadAloud, controlSpeech, emitState } = createBridge({
      initialEntries: [makeEntry("Siobhan", "Shiv-awn")],
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    const card = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());

    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Preview “Siobhan”" }));
    });
    expect(within(card).getByRole("button", { name: "Stop “Siobhan”" })).toBeVisible();

    act(() => {
      emitState(
        createState({
          overlay: {
            phase: "speaking",
            subtitle: "Reading Room book text.",
            sessionId: "reading-room-session",
            ownerBookId: "book-1",
            sentenceIndex: 0,
            totalSentences: 3,
            activeWord: null,
            errorMessage: null,
          },
        }),
      );
    });

    expect(within(card).queryByRole("button", { name: "Stop “Siobhan”" })).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Preview “Siobhan”" })).toBeVisible();
    expect(stopReadAloud).not.toHaveBeenCalled();
    expect(controlSpeech).not.toHaveBeenCalled();

    // Starting a fresh preview after the takeover uses the unified owner-aware Stop again.
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Preview “Siobhan”" }));
    });
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Stop “Siobhan”" }));
    });
    expect(stopReadAloud).toHaveBeenCalledWith({ expectedSessionId: "sess-preview" });
    expect(controlSpeech).not.toHaveBeenCalled();
  });
});
