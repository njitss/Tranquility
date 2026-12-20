// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  type LibraryRpcRequest,
  type NarrationSettings,
  type PronunciationEntry,
  type ProviderDescriptor,
  type TranquilityBridge,
  pronunciationEntryId,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";

function renderReadAloudSettings(ui: Parameters<typeof render>[0]) {
  const result = render(ui);
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
      name: "Read-Aloud (TTS)",
    }),
  );
  const section = screen.getByTestId("read-aloud-section");
  const disclosure = within(section).getByRole("button", { name: /Pronunciation Lexicon/ });
  if (disclosure.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(disclosure);
  }
  return result;
}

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

function makeEntry(
  phrase: string,
  respelling: string,
  bookId: string | null = null,
): PronunciationEntry {
  return {
    id: pronunciationEntryId(bookId, phrase),
    bookId,
    phrase,
    respelling,
    createdAt: "2026-12-10T09:30:00.000Z",
    updatedAt: "2026-12-10T09:30:00.000Z",
  };
}

function makeProvider(
  id: string,
  name: string,
  modelId: string,
  voices: string[],
  expressiveness: boolean,
): ProviderDescriptor {
  const voiceDescriptors = voices.map((voiceId) => ({
    id: voiceId,
    name: `${voiceId} display`,
    language: "en",
    gender: "female" as const,
  }));
  return {
    id,
    name,
    kind: "tts",
    version: "1.0.0",
    description: "Test provider",
    capabilities: {
      streaming_input: false,
      streaming_output: true,
      native_speed: true,
      voice_cloning: false,
      offline: true,
      native_pitch: false,
      expressiveness,
    },
    supported_languages: ["en"],
    voices: voiceDescriptors,
    settings_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    models: [
      {
        id: modelId,
        name,
        provider_id: id,
        kind: "tts",
        installed: true,
        size_bytes: null,
        state: "unloaded",
        supported_languages: ["en"],
        voices: voiceDescriptors,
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
  };
}

const TEST_PROVIDERS: ProviderDescriptor[] = [
  makeProvider("mock-tts", "Mock TTS", "mock-tts-qwen-warm", ["alba-en", "stijn-nl"], true),
  makeProvider(
    "kokoro-tts",
    "Kokoro-82M",
    "mlx-community/Kokoro-82M-bf16",
    ["af_heart", "af_bella"],
    false,
  ),
];

function createBridge(
  options: {
    initialEntries?: PronunciationEntry[];
    initialBookEntries?: Record<string, PronunciationEntry[]>;
    books?: Array<{ id: string; title: string; author?: string }>;
    narrationOverrides?: Record<string, NarrationSettings | null>;
    providersTts?: ProviderDescriptor[];
    libraryCall?: (request: LibraryRpcRequest) => Promise<unknown>;
    speak?: TranquilityBridge["speak"];
    controlSpeech?: TranquilityBridge["controlSpeech"];
    stopReadAloud?: TranquilityBridge["stopReadAloud"];
  } = {},
) {
  let stateListener: ((next: DesktopAppState) => void) | null = null;
  let entries = structuredClone(options.initialEntries ?? []);
  let bookEntries = structuredClone(options.initialBookEntries ?? {});
  const providersTts = options.providersTts ?? [];
  const makeState = () => createState({ providers: { stt: [], tts: providersTts } });
  const findEntry = (entryId: string): PronunciationEntry | undefined =>
    entries.find((entry) => entry.id === entryId) ??
    Object.values(bookEntries)
      .flat()
      .find((entry) => entry.id === entryId);
  const list = vi.fn(
    async (request?: Extract<LibraryRpcRequest, { method: "listPronunciationEntries" }>) => {
      const bookId = request?.bookId ?? null;
      return structuredClone(bookId ? (bookEntries[bookId] ?? []) : entries);
    },
  );
  const create = vi.fn(
    async (request: Extract<LibraryRpcRequest, { method: "createPronunciationEntry" }>) => {
      const input = request.input;
      const bookId = input.bookId ?? null;
      const entry = makeEntry(input.phrase, input.respelling, bookId);
      if (bookId) {
        bookEntries = {
          ...bookEntries,
          [bookId]: [...(bookEntries[bookId] ?? []).filter((item) => item.id !== entry.id), entry],
        };
      } else {
        entries = [...entries.filter((item) => item.id !== entry.id), entry];
      }
      return structuredClone(entry);
    },
  );
  const update = vi.fn(
    async (request: Extract<LibraryRpcRequest, { method: "updatePronunciationEntry" }>) => {
      const existing = findEntry(request.entryId);
      if (!existing) {
        throw new Error("not found");
      }
      const next = makeEntry(
        request.patch.phrase ?? existing.phrase,
        request.patch.respelling ?? existing.respelling,
        existing.bookId,
      );
      if (existing.bookId) {
        const scoped = bookEntries[existing.bookId] ?? [];
        bookEntries = {
          ...bookEntries,
          [existing.bookId]: scoped.map((entry) => (entry.id === existing.id ? next : entry)),
        };
      } else {
        entries = entries.map((entry) => (entry.id === existing.id ? next : entry));
      }
      return structuredClone(next);
    },
  );
  const remove = vi.fn(
    async (request: Extract<LibraryRpcRequest, { method: "deletePronunciationEntry" }>) => {
      entries = entries.filter((entry) => entry.id !== request.entryId);
      bookEntries = Object.fromEntries(
        Object.entries(bookEntries).map(([bookId, scoped]) => [
          bookId,
          scoped.filter((entry) => entry.id !== request.entryId),
        ]),
      );
    },
  );
  const listBooks = vi.fn(async () => structuredClone(options.books ?? []));
  const getNarrationSettings = vi.fn(async (bookId: string) => {
    return structuredClone(options.narrationOverrides?.[bookId] ?? null);
  });
  const defaultLibraryCall = vi.fn(async (request: LibraryRpcRequest) => {
    if (request.method === "listPronunciationEntries") {
      return list(request);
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
    if (request.method === "listBooks") {
      return listBooks();
    }
    if (request.method === "getNarrationSettings") {
      return getNarrationSettings(request.bookId);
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
    getState: vi.fn().mockResolvedValue(makeState()),
    refreshWorker: vi.fn().mockResolvedValue(makeState()),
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

  it("renders the flat collapsible Pronunciation Lexicon card after Tune your model, loads entries through libraryCall, and keeps it visible for search terms", async () => {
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
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
        name: "Read-Aloud (TTS)",
      }),
    );

    const card = await screen.findByTestId("pronunciation-lexicon-card");
    expect(card).not.toHaveClass("tq-nested-card");
    expect(
      within(card).getByText("Applies to Read-Aloud synthesis only; EPUB text is unchanged."),
    ).toBeVisible();
    const disclosure = within(card).getByRole("button", { name: /Pronunciation Lexicon/ });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(within(card).queryByText("Siobhan")).not.toBeVisible();
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");

    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());
    const playbackCard = screen.getByTestId("test-playback-card");
    expect(playbackCard.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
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
    expect(within(card).getByRole("tab", { name: "Per-book" })).toBeVisible();

    const searchInput = screen.getByLabelText("Search settings");
    for (const term of [
      "Pronunciation Lexicon",
      "Pronunciation",
      "Lexicon",
      "Pronounce",
      "Respelling",
      "Phonetic",
      "Word or phrase",
      "Per-book",
      "Book override",
      "Preview",
    ]) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("read-aloud-section")).toBeVisible();
      expect(screen.getByTestId("pronunciation-lexicon-card")).toBeVisible();
      expect(
        within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
          name: "Read-Aloud (TTS)",
        }),
      ).toHaveAttribute("aria-current", "page");
      expect(disclosure).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByText("Siobhan")).toBeVisible();
      expect(screen.getByRole("button", { name: /Add entry/ })).toBeVisible();
    }

    fireEvent.change(searchInput, { target: { value: "Dock" } });
    expect(screen.queryByTestId("pronunciation-lexicon-card")).not.toBeInTheDocument();
    expect(screen.getByTestId("general-section")).toBeVisible();
  });

  it("cancels the inline Pronunciation Lexicon delete confirmation on Escape without closing Settings", async () => {
    const { bridge, remove } = createBridge({
      initialEntries: [makeEntry("Siobhan", "Shiv-awn")],
    });
    renderReadAloudSettings(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );

    const card = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());
    fireEvent.click(within(card).getByRole("button", { name: "Delete “Siobhan”" }));
    const confirmation = within(card).getByRole("group", {
      name: "Confirm removal of “Siobhan”",
    });
    expect(confirmation).toBeVisible();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(
      within(card).queryByRole("group", { name: "Confirm removal of “Siobhan”" }),
    ).not.toBeInTheDocument();
    expect(within(card).getByText("Siobhan")).toBeVisible();
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeVisible();
    expect(within(card).getByRole("button", { name: "Delete “Siobhan”" })).toHaveFocus();
  });

  it("manages global entries end-to-end through libraryCall create/update/delete and refreshes the list", async () => {
    const { bridge, create, update, remove, list } = createBridge();
    renderReadAloudSettings(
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
    const { unmount } = renderReadAloudSettings(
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
    renderReadAloudSettings(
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
    renderReadAloudSettings(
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
    renderReadAloudSettings(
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
    renderReadAloudSettings(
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

  it("manages per-book entries with Book selection, replace hints, override markers, exact confirmations, and effective Narration Settings Preview", async () => {
    const historyProviderOverride: NarrationSettings = {
      id: "book-1",
      bookId: "book-1",
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_bella",
      speed: 1.5,
      expressiveness: 0.8,
    };
    const { bridge, create, update, remove, speak, list, stopReadAloud, previewVoiceDesign } =
      createBridge({
        initialEntries: [makeEntry("Siobhan", "Shiv-awn")],
        initialBookEntries: {
          "book-1": [makeEntry("Oneiric", "oh-nye-rik", "book-1")],
          "book-2": [],
        },
        books: [
          { id: "book-1", title: "Lanterns at Dusk", author: "Clara Vance" },
          { id: "book-2", title: "Ways of Seeing", author: "John Berger" },
        ],
        narrationOverrides: { "book-1": historyProviderOverride },
        providersTts: TEST_PROVIDERS,
      });
    renderReadAloudSettings(
      <SettingsView bridge={bridge} settings={customizedSettings} onUpdateSettings={vi.fn()} />,
    );
    const card = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());

    fireEvent.click(within(card).getByRole("tab", { name: "Per-book" }));
    const bookSelect = await within(card).findByRole("combobox", { name: "Book" });
    await waitFor(() =>
      expect(
        within(bookSelect).getByRole("option", { name: "Lanterns at Dusk — Clara Vance" }),
      ).toBeVisible(),
    );
    expect(within(card).getByText("Choose a book to manage its overrides.")).toBeVisible();

    fireEvent.change(bookSelect, { target: { value: "book-2" } });
    await waitFor(() =>
      expect(
        within(card).getByText(
          "No overrides for Ways of Seeing. Global pronunciations still apply.",
        ),
      ).toBeVisible(),
    );
    expect(
      list.mock.calls.some(
        (call) =>
          (call[0] as { method?: string; bookId?: string } | undefined)?.method ===
            "listPronunciationEntries" && (call[0] as { bookId?: string }).bookId === "book-2",
      ),
    ).toBe(true);

    fireEvent.change(bookSelect, { target: { value: "book-1" } });
    await waitFor(() => expect(within(card).getByText("Oneiric")).toBeVisible());

    // Inline add per-book with global replacement hint and bookId payload.
    fireEvent.click(within(card).getByRole("button", { name: /Add entry/ }));
    let form = within(card).getByRole("form", { name: "Add pronunciation entry" });
    fireEvent.change(within(form).getByLabelText("Word or phrase"), {
      target: { value: "Siobhan" },
    });
    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: "Sho-vawn" },
    });
    expect(
      within(form).getByText("This will replace the global respelling for this book."),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "createPronunciationEntry",
        input: { phrase: "Siobhan", respelling: "Sho-vawn", bookId: "book-1" },
      }),
    );
    await waitFor(() => expect(within(card).getByText("Sho-vawn")).toBeVisible());
    expect(
      within(card).getByTestId(`pronunciation-row-${pronunciationEntryId("book-1", "Siobhan")}`),
    ).toHaveTextContent("Overrides global");

    // Edit per-book entry keeps its scope-qualified entryId.
    fireEvent.click(within(card).getByRole("button", { name: "Edit “Oneiric”" }));
    form = within(card).getByRole("form", { name: "Edit pronunciation entry" });
    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: "oh-nye-rick" },
    });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "updatePronunciationEntry",
        entryId: pronunciationEntryId("book-1", "Oneiric"),
        patch: { phrase: "Oneiric", respelling: "oh-nye-rick" },
      }),
    );
    await waitFor(() => expect(within(card).getByText("oh-nye-rick")).toBeVisible());

    // Delete confirmation uses the selected book title and global fallback copy.
    fireEvent.click(within(card).getByRole("button", { name: "Delete “Siobhan”" }));
    const confirmation = within(card).getByRole("group", {
      name: "Confirm removal of “Siobhan”",
    });
    expect(confirmation).toHaveTextContent(
      "Remove “Siobhan” from Lanterns at Dusk? The global respelling will apply again.",
    );
    await act(async () => {
      fireEvent.click(within(confirmation).getByRole("button", { name: "Remove" }));
    });
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "deletePronunciationEntry",
        entryId: pronunciationEntryId("book-1", "Siobhan"),
      }),
    );
    await waitFor(() => expect(within(card).queryByText("Sho-vawn")).not.toBeInTheDocument());

    // Draft Preview uses the selected book's effective Narration Settings and temporary overlay.
    fireEvent.click(within(card).getByRole("button", { name: /Add entry/ }));
    form = within(card).getByRole("form", { name: "Add pronunciation entry" });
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
        preview_book_id: "book-1",
        pronunciation_overlay: { phrase: "Bachelard", respelling: "Bah-shuh-lar" },
        voice_id: "af_bella",
        speed: 1.5,
        pitch: 1.1,
        volume: 0.8,
        sentence_pause_ms: 300,
      }),
    );
    expect(speak.mock.calls.at(-1)?.[0].options).not.toHaveProperty("expressiveness");
    expect(within(form).queryByTestId("mock-tts-note")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    });
    expect(stopReadAloud).toHaveBeenCalled();
    expect(previewVoiceDesign).not.toHaveBeenCalled();

    // Saved per-book row Preview also uses effective settings plus the temporary overlay.
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Preview “Oneiric”" }));
    });
    expect(speak).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: "Oneiric",
        preview_book_id: "book-1",
        pronunciation_overlay: { phrase: "Oneiric", respelling: "oh-nye-rick" },
        voice_id: "af_bella",
        speed: 1.5,
      }),
    );
    expect(previewVoiceDesign).not.toHaveBeenCalled();
  });

  it("shows per-book loading, load-error retry, and no-books states through libraryCall", async () => {
    let failNextBookList = true;
    const baseBridge = createBridge({
      books: [{ id: "book-1", title: "Lanterns at Dusk", author: "Clara Vance" }],
    });
    const defaultCall = baseBridge.bridge.libraryCall as (
      request: LibraryRpcRequest,
    ) => Promise<unknown>;
    const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
      if (
        request.method === "listPronunciationEntries" &&
        request.bookId === "book-1" &&
        failNextBookList
      ) {
        failNextBookList = false;
        throw new Error("load failed");
      }
      return defaultCall(request);
    });
    baseBridge.bridge.libraryCall = libraryCall as TranquilityBridge["libraryCall"];
    renderReadAloudSettings(
      <SettingsView
        bridge={baseBridge.bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    const card = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() =>
      expect(within(card).getByRole("button", { name: /Add entry/ })).toBeEnabled(),
    );
    fireEvent.click(within(card).getByRole("tab", { name: "Per-book" }));
    const bookSelect = await within(card).findByRole("combobox", { name: "Book" });
    await waitFor(() =>
      expect(
        within(bookSelect).getByRole("option", { name: "Lanterns at Dusk — Clara Vance" }),
      ).toBeVisible(),
    );
    fireEvent.change(bookSelect, { target: { value: "book-1" } });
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
          "No overrides for Lanterns at Dusk. Global pronunciations still apply.",
        ),
      ).toBeVisible(),
    );
    cleanup();

    const { bridge } = createBridge({ books: [] });
    renderReadAloudSettings(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    const noBooksCard = await screen.findByTestId("pronunciation-lexicon-card");
    fireEvent.click(within(noBooksCard).getByRole("tab", { name: "Per-book" }));
    await waitFor(() =>
      expect(within(noBooksCard).getByText("No books in your Library yet.")).toBeVisible(),
    );
  });

  it("shows the Mock TTS note for per-book Preview when the selected book resolves to Mock TTS even if global does not", async () => {
    const globalKokoro = structuredClone(customizedSettings);
    globalKokoro.tts.providerId = "kokoro-tts";
    globalKokoro.tts.modelId = "mlx-community/Kokoro-82M-bf16";
    globalKokoro.tts.voiceId = "af_heart";
    const { bridge, speak } = createBridge({
      initialEntries: [],
      initialBookEntries: {
        "book-1": [makeEntry("Siobhan", "Sho-vawn", "book-1")],
      },
      books: [{ id: "book-1", title: "Lanterns at Dusk", author: "Clara Vance" }],
      narrationOverrides: {
        "book-1": {
          id: "book-1",
          bookId: "book-1",
          providerId: "mock-tts",
          modelId: "mock-tts-qwen-warm",
          voiceId: "alba-en",
          speed: 1.0,
          expressiveness: 0.4,
        },
      },
      providersTts: TEST_PROVIDERS,
    });
    renderReadAloudSettings(
      <SettingsView bridge={bridge} settings={globalKokoro} onUpdateSettings={vi.fn()} />,
    );
    const card = await screen.findByTestId("pronunciation-lexicon-card");
    fireEvent.click(within(card).getByRole("tab", { name: "Per-book" }));
    const bookSelect = await within(card).findByRole("combobox", { name: "Book" });
    await waitFor(() =>
      expect(
        within(bookSelect).getByRole("option", { name: "Lanterns at Dusk — Clara Vance" }),
      ).toBeVisible(),
    );
    fireEvent.change(bookSelect, { target: { value: "book-1" } });
    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Preview “Siobhan”" }));
    });
    expect(speak).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: "Siobhan",
        preview_book_id: "book-1",
        pronunciation_overlay: { phrase: "Siobhan", respelling: "Sho-vawn" },
        voice_id: "alba-en",
        speed: 1.0,
      }),
    );
    expect(speak.mock.calls.at(-1)?.[0].options).toMatchObject({
      expressiveness: 0.4,
    });
    expect(await within(card).findByTestId("mock-tts-note")).toHaveTextContent(
      "Mock TTS plays a tone instead of spoken pronunciation.",
    );
  });

  it("skips stale per-book save refreshes after switching Book and clears current loading normally", async () => {
    const base = createBridge({
      initialEntries: [],
      initialBookEntries: {
        "book-1": [makeEntry("Oneiric", "oh-nye-rik", "book-1")],
        "book-2": [makeEntry("Bachelard", "Bah-shuh-lar", "book-2")],
      },
      books: [
        { id: "book-1", title: "Lanterns at Dusk", author: "Clara Vance" },
        { id: "book-2", title: "Ways of Seeing", author: "John Berger" },
      ],
    });
    const defaultCall = base.bridge.libraryCall as (request: LibraryRpcRequest) => Promise<unknown>;
    let releaseCreate: (() => void) | null = null;
    let releaseBook2List: (() => void) | null = null;
    let book2ListRequested = false;
    const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
      if (request.method === "createPronunciationEntry") {
        await new Promise<void>((resolve) => {
          releaseCreate = resolve;
        });
        return defaultCall(request);
      }
      if (request.method === "listPronunciationEntries" && request.bookId === "book-2") {
        book2ListRequested = true;
        await new Promise<void>((resolve) => {
          releaseBook2List = resolve;
        });
        return defaultCall(request);
      }
      return defaultCall(request);
    });
    base.bridge.libraryCall = libraryCall as TranquilityBridge["libraryCall"];
    renderReadAloudSettings(
      <SettingsView
        bridge={base.bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    const card = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() =>
      expect(within(card).getByRole("button", { name: /Add entry/ })).toBeEnabled(),
    );
    fireEvent.click(within(card).getByRole("tab", { name: "Per-book" }));
    const bookSelect = await within(card).findByRole("combobox", { name: "Book" });
    await waitFor(() =>
      expect(
        within(bookSelect).getByRole("option", { name: "Lanterns at Dusk — Clara Vance" }),
      ).toBeVisible(),
    );
    fireEvent.change(bookSelect, { target: { value: "book-1" } });
    await waitFor(() => expect(within(card).getByText("Oneiric")).toBeVisible());

    fireEvent.click(within(card).getByRole("button", { name: /Add entry/ }));
    const form = within(card).getByRole("form", { name: "Add pronunciation entry" });
    fireEvent.change(within(form).getByLabelText("Word or phrase"), {
      target: { value: "Siobhan" },
    });
    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: "Sho-vawn" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(releaseCreate).not.toBeNull());

    fireEvent.change(bookSelect, { target: { value: "book-2" } });
    await waitFor(() => expect(book2ListRequested).toBe(true));
    expect(within(card).getByRole("status")).toHaveTextContent("Loading Pronunciation Lexicon…");

    await act(async () => {
      releaseCreate?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      libraryCall.mock.calls.filter(
        ([request]) =>
          (request as { method?: string }).method === "listPronunciationEntries" &&
          (request as { bookId?: string }).bookId === "book-1",
      ),
    ).toHaveLength(1);

    await act(async () => {
      releaseBook2List?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(within(card).getByText("Bachelard")).toBeVisible());
    expect(within(card).queryByText("Oneiric")).not.toBeInTheDocument();
    expect(within(card).queryByRole("status")).not.toBeInTheDocument();
  });

  it("skips stale per-book delete refreshes after switching Book and keeps current rows intact", async () => {
    const base = createBridge({
      initialEntries: [],
      initialBookEntries: {
        "book-1": [makeEntry("Oneiric", "oh-nye-rik", "book-1")],
        "book-2": [makeEntry("Bachelard", "Bah-shuh-lar", "book-2")],
      },
      books: [
        { id: "book-1", title: "Lanterns at Dusk", author: "Clara Vance" },
        { id: "book-2", title: "Ways of Seeing", author: "John Berger" },
      ],
    });
    const defaultCall = base.bridge.libraryCall as (request: LibraryRpcRequest) => Promise<unknown>;
    let releaseDelete: (() => void) | null = null;
    const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
      if (request.method === "deletePronunciationEntry") {
        await new Promise<void>((resolve) => {
          releaseDelete = resolve;
        });
        return defaultCall(request);
      }
      return defaultCall(request);
    });
    base.bridge.libraryCall = libraryCall as TranquilityBridge["libraryCall"];
    renderReadAloudSettings(
      <SettingsView
        bridge={base.bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    const card = await screen.findByTestId("pronunciation-lexicon-card");
    await waitFor(() =>
      expect(within(card).getByRole("button", { name: /Add entry/ })).toBeEnabled(),
    );
    fireEvent.click(within(card).getByRole("tab", { name: "Per-book" }));
    const bookSelect = await within(card).findByRole("combobox", { name: "Book" });
    await waitFor(() =>
      expect(
        within(bookSelect).getByRole("option", { name: "Lanterns at Dusk — Clara Vance" }),
      ).toBeVisible(),
    );
    fireEvent.change(bookSelect, { target: { value: "book-1" } });
    await waitFor(() => expect(within(card).getByText("Oneiric")).toBeVisible());
    fireEvent.click(within(card).getByRole("button", { name: "Delete “Oneiric”" }));
    fireEvent.click(
      within(within(card).getByRole("group", { name: "Confirm removal of “Oneiric”" })).getByRole(
        "button",
        { name: "Remove" },
      ),
    );
    await waitFor(() => expect(releaseDelete).not.toBeNull());

    fireEvent.change(bookSelect, { target: { value: "book-2" } });
    await waitFor(() => expect(within(card).getByText("Bachelard")).toBeVisible());
    await act(async () => {
      releaseDelete?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(within(card).getByText("Bachelard")).toBeVisible();
    expect(within(card).queryByText("Oneiric")).not.toBeInTheDocument();
    expect(
      libraryCall.mock.calls.filter(
        ([request]) =>
          (request as { method?: string }).method === "listPronunciationEntries" &&
          (request as { bookId?: string }).bookId === "book-1",
      ),
    ).toHaveLength(1);
  });

  it("does not let a stale per-book preview narration lookup overwrite the newly selected book's Mock note state", async () => {
    const globalKokoro = structuredClone(customizedSettings);
    globalKokoro.tts.providerId = "kokoro-tts";
    globalKokoro.tts.modelId = "mlx-community/Kokoro-82M-bf16";
    globalKokoro.tts.voiceId = "af_heart";
    const mockOverride: NarrationSettings = {
      id: "book-1",
      bookId: "book-1",
      providerId: "mock-tts",
      modelId: "mock-tts-qwen-warm",
      voiceId: "alba-en",
      speed: 1.0,
      expressiveness: 0.4,
    };
    const base = createBridge({
      initialEntries: [],
      initialBookEntries: {
        "book-1": [makeEntry("Siobhan", "Sho-vawn", "book-1")],
        "book-2": [makeEntry("Oneiric", "oh-nye-rik", "book-2")],
      },
      books: [
        { id: "book-1", title: "Lanterns at Dusk", author: "Clara Vance" },
        { id: "book-2", title: "Ways of Seeing", author: "John Berger" },
      ],
      narrationOverrides: { "book-1": mockOverride },
      providersTts: TEST_PROVIDERS,
    });
    const defaultCall = base.bridge.libraryCall as (request: LibraryRpcRequest) => Promise<unknown>;
    let book1NarrationLookups = 0;
    let releaseStaleLookup: (() => void) | null = null;
    let staleLookupRequested = false;
    const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
      if (request.method === "getNarrationSettings" && request.bookId === "book-1") {
        book1NarrationLookups += 1;
        if (book1NarrationLookups >= 2) {
          staleLookupRequested = true;
          await new Promise<void>((resolve) => {
            releaseStaleLookup = resolve;
          });
        }
      }
      return defaultCall(request);
    });
    base.bridge.libraryCall = libraryCall as TranquilityBridge["libraryCall"];
    renderReadAloudSettings(
      <SettingsView bridge={base.bridge} settings={globalKokoro} onUpdateSettings={vi.fn()} />,
    );
    const card = await screen.findByTestId("pronunciation-lexicon-card");
    fireEvent.click(within(card).getByRole("tab", { name: "Per-book" }));
    const bookSelect = await within(card).findByRole("combobox", { name: "Book" });
    await waitFor(() =>
      expect(
        within(bookSelect).getByRole("option", { name: "Lanterns at Dusk — Clara Vance" }),
      ).toBeVisible(),
    );
    fireEvent.change(bookSelect, { target: { value: "book-1" } });
    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());
    fireEvent.click(within(card).getByRole("button", { name: "Preview “Siobhan”" }));
    await waitFor(() => expect(staleLookupRequested).toBe(true));

    fireEvent.change(bookSelect, { target: { value: "book-2" } });
    await waitFor(() => expect(within(card).getByText("Oneiric")).toBeVisible());
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Preview “Oneiric”" }));
    });
    expect(base.speak).toHaveBeenCalledTimes(1);
    expect(within(card).queryByTestId("mock-tts-note")).not.toBeInTheDocument();

    await act(async () => {
      releaseStaleLookup?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(base.speak).toHaveBeenCalledTimes(1);
    expect(within(card).queryByTestId("mock-tts-note")).not.toBeInTheDocument();
  });

  it("ignores delayed A->B->A preview narration lookups so stale drafts neither speak nor overwrite Mock note state", async () => {
    const globalKokoro = structuredClone(customizedSettings);
    globalKokoro.tts.providerId = "kokoro-tts";
    globalKokoro.tts.modelId = "mlx-community/Kokoro-82M-bf16";
    globalKokoro.tts.voiceId = "af_heart";
    const mockOverride: NarrationSettings = {
      id: "book-1",
      bookId: "book-1",
      providerId: "mock-tts",
      modelId: "mock-tts-qwen-warm",
      voiceId: "alba-en",
      speed: 1.0,
      expressiveness: 0.4,
    };
    const staleKokoroOverride: NarrationSettings = {
      id: "book-1",
      bookId: "book-1",
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
      speed: 1.0,
      expressiveness: null,
    };
    const base = createBridge({
      initialEntries: [],
      initialBookEntries: {
        "book-1": [makeEntry("Siobhan", "Sho-vawn", "book-1")],
        "book-2": [makeEntry("Oneiric", "oh-nye-rik", "book-2")],
      },
      books: [
        { id: "book-1", title: "Lanterns at Dusk", author: "Clara Vance" },
        { id: "book-2", title: "Ways of Seeing", author: "John Berger" },
      ],
      providersTts: TEST_PROVIDERS,
    });
    const defaultCall = base.bridge.libraryCall as (request: LibraryRpcRequest) => Promise<unknown>;
    let book1NarrationLookups = 0;
    let releaseStaleLookup: (() => void) | null = null;
    let staleLookupRequested = false;
    const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
      if (request.method === "getNarrationSettings" && request.bookId === "book-1") {
        book1NarrationLookups += 1;
        if (book1NarrationLookups === 1) {
          return structuredClone(mockOverride);
        }
        if (book1NarrationLookups === 2) {
          staleLookupRequested = true;
          await new Promise<void>((resolve) => {
            releaseStaleLookup = resolve;
          });
          return structuredClone(staleKokoroOverride);
        }
        return structuredClone(mockOverride);
      }
      return defaultCall(request);
    });
    base.bridge.libraryCall = libraryCall as TranquilityBridge["libraryCall"];
    renderReadAloudSettings(
      <SettingsView bridge={base.bridge} settings={globalKokoro} onUpdateSettings={vi.fn()} />,
    );
    const card = await screen.findByTestId("pronunciation-lexicon-card");
    fireEvent.click(within(card).getByRole("tab", { name: "Per-book" }));
    const bookSelect = await within(card).findByRole("combobox", { name: "Book" });
    await waitFor(() =>
      expect(
        within(bookSelect).getByRole("option", { name: "Lanterns at Dusk — Clara Vance" }),
      ).toBeVisible(),
    );
    fireEvent.change(bookSelect, { target: { value: "book-1" } });
    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());
    await waitFor(() => expect(book1NarrationLookups).toBe(1));

    fireEvent.click(within(card).getByRole("button", { name: /Add entry/ }));
    const form = within(card).getByRole("form", { name: "Add pronunciation entry" });
    fireEvent.change(within(form).getByLabelText("Word or phrase"), {
      target: { value: "Bachelard" },
    });
    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: "Bah-shuh-lar" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Preview" }));
    await waitFor(() => expect(staleLookupRequested).toBe(true));
    expect(base.speak).not.toHaveBeenCalled();

    fireEvent.change(bookSelect, { target: { value: "book-2" } });
    await waitFor(() => expect(within(card).getByText("Oneiric")).toBeVisible());
    fireEvent.change(bookSelect, { target: { value: "book-1" } });
    await waitFor(() => expect(within(card).getByText("Siobhan")).toBeVisible());
    await waitFor(() => expect(book1NarrationLookups).toBe(3));

    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Preview “Siobhan”" }));
    });
    expect(base.speak).toHaveBeenCalledTimes(1);
    expect(base.speak).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: "Siobhan",
        preview_book_id: "book-1",
        pronunciation_overlay: { phrase: "Siobhan", respelling: "Sho-vawn" },
      }),
    );
    expect(await within(card).findByTestId("mock-tts-note")).toBeVisible();

    await act(async () => {
      releaseStaleLookup?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(base.speak).toHaveBeenCalledTimes(1);
    expect(base.speak.mock.calls.at(-1)?.[0].text).toBe("Siobhan");
    expect(within(card).getByTestId("mock-tts-note")).toBeVisible();
  });
});
