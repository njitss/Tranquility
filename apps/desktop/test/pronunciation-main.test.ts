import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  HealthResponse,
  LoadModelRequest,
  ModelEvent,
  ModelStateResponse,
  NarrationSettings,
  PronunciationEntry,
  ProviderDescriptor,
  ProvidersResponse,
  STTTranscribeRequest,
  STTTranscribeResponse,
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
  TTSStreamEvent,
} from "@tranquility/shared";
import { pronunciationEntryId } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockAdapters } from "../src/main/adapters/mocks.js";
import { AppController } from "../src/main/core/app-controller.js";
import { AppControllerSpeechAdapter } from "../src/main/core/mcp-speech-adapter.js";
import { SettingsStore } from "../src/main/core/settings-store.js";
import type {
  NarrationSettingsReader,
  PreviewBookReader,
} from "../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";
import { createMockProviderSettings } from "./helpers/mock-provider-settings.js";

class FakeWorkerClient implements InferenceWorkerClientPort {
  public ready = true;
  public providers: ProviderDescriptor[] = [];
  public activeTtsProviderId: string | null = null;
  public activeTtsModelId: string | null = null;
  public speakCalls: TTSSpeakRequest[] = [];
  public loadCalls: LoadModelRequest[] = [];
  public controlCalls: TTSControlRequest[] = [];
  private sessionCounter = 0;
  private readonly streamListeners = new Set<(event: TTSStreamEvent) => void>();

  async health(): Promise<HealthResponse> {
    return {
      status: "ok",
      version: "0.1.0",
      pid: 1,
      mock_mode: true,
      active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
      active_tts: {
        provider_id: this.ready ? (this.activeTtsProviderId ?? "mock-tts") : null,
        model_id: this.ready ? (this.activeTtsModelId ?? "mock-tts-qwen-warm") : null,
        state: this.ready ? "ready" : "unloaded",
        error_message: null,
      },
      playback_state: "idle",
    };
  }

  async listProviders(): Promise<ProvidersResponse> {
    return { stt: [], tts: this.providers };
  }

  async loadModel(request: LoadModelRequest): Promise<ModelStateResponse> {
    this.loadCalls.push(request);
    this.ready = true;
    this.activeTtsProviderId = request.provider_id;
    this.activeTtsModelId = request.model_id;
    return {
      kind: request.kind,
      provider_id: request.provider_id,
      model_id: request.model_id,
      state: "ready",
      error_message: null,
    };
  }

  async unloadModel(): Promise<ModelStateResponse> {
    this.ready = false;
    this.activeTtsProviderId = null;
    this.activeTtsModelId = null;
    return {
      kind: "tts",
      provider_id: null,
      model_id: null,
      state: "unloaded",
      error_message: null,
    };
  }

  async transcribe(_request: STTTranscribeRequest): Promise<STTTranscribeResponse> {
    throw new Error("not implemented");
  }

  async speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
    this.speakCalls.push(request);
    if (request.policy === "append" && request.session_id) {
      return { session_id: request.session_id, sentence_count: 2, status: "started" };
    }
    this.sessionCounter += 1;
    return { session_id: `sess-${this.sessionCounter}`, sentence_count: 2, status: "started" };
  }

  async controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse> {
    this.controlCalls.push(request);
    const statusMap = {
      pause: "paused",
      resume: "speaking",
      cancel: "cancelled",
      skip_next: "speaking",
      seek_sentence: "speaking",
    } as const;
    return {
      session_id: request.session_id ?? "sess-active",
      status: statusMap[request.action],
      sentence_index: request.sentence_index ?? 0,
    };
  }

  subscribeToModelEvents(_listener: (event: ModelEvent) => void): () => void {
    return () => {};
  }

  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void {
    this.streamListeners.add(listener);
    return () => {
      this.streamListeners.delete(listener);
    };
  }

  emitStreamEvent(event: TTSStreamEvent): void {
    for (const listener of this.streamListeners) {
      listener(event);
    }
  }

  close(): void {
    this.streamListeners.clear();
  }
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

function makeEntry(
  phrase: string,
  respelling: string,
  overrides: Partial<PronunciationEntry> = {},
): PronunciationEntry {
  return {
    id: pronunciationEntryId(overrides.bookId ?? null, phrase),
    bookId: null,
    phrase,
    respelling,
    createdAt: "2026-12-10T09:30:00.000Z",
    updatedAt: "2026-12-10T09:30:00.000Z",
    ...overrides,
  };
}

describe("Main speech seam pronunciation rewrite", () => {
  const dirs: string[] = [];

  const createHarness = async (
    initialEntries: readonly PronunciationEntry[],
    options: {
      ready?: boolean;
      providers?: ProviderDescriptor[];
      narrationSettingsReader?: NarrationSettingsReader;
      previewBookReader?: PreviewBookReader;
    } = {},
  ) => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-pronunciation-main-"));
    dirs.push(dir);
    const settingsStore = new SettingsStore({ storageDir: dir });
    settingsStore.update(createMockProviderSettings());
    const workerClient = new FakeWorkerClient();
    workerClient.ready = options.ready ?? true;
    workerClient.providers = options.providers ?? [];
    const adapters = createMockAdapters();
    const entries = [...initialEntries];
    const getPronunciationEntries = vi.fn(() => entries);
    const controller = new AppController({
      settingsStore,
      workerClient,
      adapters,
      getPronunciationEntries,
      narrationSettingsReader: options.narrationSettingsReader,
      previewBookReader: options.previewBookReader,
    });
    await controller.initialize();
    return {
      controller,
      workerClient,
      adapters,
      entries,
      getPronunciationEntries,
      setEntries: (next: readonly PronunciationEntry[]) => {
        entries.splice(0, entries.length, ...next);
        controller.invalidatePronunciationLexiconCache();
      },
    };
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rewrites once at the main seam for Reading Room, selection, Test Playback, and built-in MCP while keeping display text raw", async () => {
    const { controller, workerClient, adapters } = await createHarness([
      makeEntry("Siobhan", "Shiv-awn"),
      makeEntry("Oneiric", "oh-nye-rik"),
      makeEntry("Private", "Pry-vate", { bookId: "book-1" }),
    ]);

    const first = await controller.speak({ text: "Siobhan reads. Private note." }, "book-1");
    expect(first.session_id).toBe("sess-1");
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Shiv-awn reads. Pry-vate note.",
      display_text: "Siobhan reads. Private note.",
    });
    expect(workerClient.speakCalls.at(-1)?.pronunciation_overlay).toBeUndefined();
    expect(controller.getActivePlayback()).toEqual({
      sessionId: "sess-1",
      ownerBookId: "book-1",
    });
    expect(controller.getState().overlay.subtitle).toBe("Siobhan reads. Private note.");

    // Append requests resolve the lexicon per request and preserve session/owner binding.
    await controller.speak(
      {
        text: "Oneiric continues.",
        policy: "append",
        session_id: first.session_id,
      },
      "ignored-owner-for-append",
    );
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "oh-nye-rik continues.",
      display_text: "Oneiric continues.",
      policy: "append",
      session_id: "sess-1",
    });
    expect(controller.getActivePlayback().ownerBookId).toBe("book-1");

    // Selection speech uses the global lexicon and has no book owner.
    adapters.selectionCapture.nextSelection = "Siobhan selected passage.";
    await controller.tts.speakSelection();
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Shiv-awn selected passage.",
      display_text: "Siobhan selected passage.",
    });
    expect(controller.getActivePlayback().ownerBookId).toBeNull();

    // Settings Test Playback path (controller.speak without owner) also rewrites.
    await controller.speak({ text: "Siobhan test playback." });
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Shiv-awn test playback.",
      display_text: "Siobhan test playback.",
    });

    // Built-in desktop MCP adapter speaks through the same AppController seam.
    const mcpAdapter = new AppControllerSpeechAdapter(controller, { waitTimeoutMs: 50 });
    await mcpAdapter.speak({ text: "Siobhan from MCP.", policy: "interrupt" }, { wait: false });
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Shiv-awn from MCP.",
      display_text: "Siobhan from MCP.",
    });

    await controller.dispose();
  });

  it("uses display_text for the initial Overlay Pill subtitle when spoken text is already rewritten", async () => {
    const { controller, workerClient } = await createHarness([makeEntry("Siobhan", "Shiv-awn")]);
    await controller.speak({
      text: "Shiv-awn reads.",
      display_text: "Siobhan reads.",
    });
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Shiv-awn reads.",
      display_text: "Siobhan reads.",
    });
    expect(controller.getState().overlay.phase).toBe("speaking");
    expect(controller.getState().overlay.subtitle).toBe("Siobhan reads.");
    await controller.dispose();
  });

  it("caches the compiled global lexicon across speak/append requests and invalidates on lexicon and settings changes", async () => {
    const { controller, workerClient, entries, getPronunciationEntries, setEntries } =
      await createHarness([makeEntry("Siobhan", "Shiv-awn")]);
    const started = await controller.speak({ text: "Siobhan opens." });
    await controller.speak({
      text: "Siobhan continues.",
      policy: "append",
      session_id: started.session_id,
    });
    expect(getPronunciationEntries).toHaveBeenCalledTimes(1);
    expect(workerClient.speakCalls.map((call) => call.text)).toEqual([
      "Shiv-awn opens.",
      "Shiv-awn continues.",
    ]);

    setEntries([makeEntry("Siobhan", "Shy-vawn")]);
    await controller.speak({ text: "Siobhan edited." });
    expect(getPronunciationEntries).toHaveBeenCalledTimes(2);
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Shy-vawn edited.");

    entries.splice(0, entries.length, makeEntry("Siobhan", "Shiv-ahn"));
    await controller.updateSettings({ tts: { speed: 1.25 } });
    await controller.speak({ text: "Siobhan tuned." });
    expect(getPronunciationEntries).toHaveBeenCalledTimes(3);
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Shiv-ahn tuned.");

    await controller.dispose();
  });

  it("applies mid-playback lexicon edits only to subsequent unsent sentences without restarting", async () => {
    const { controller, workerClient, setEntries } = await createHarness([
      makeEntry("Oneiric", "oh-nye-rik"),
    ]);
    const started = await controller.speak({ text: "Oneiric opens." }, "book-1");
    expect(workerClient.speakCalls.at(-1)?.text).toBe("oh-nye-rik opens.");
    const controlsAfterStart = workerClient.controlCalls.length;

    setEntries([makeEntry("Oneiric", "OH-nye-rik")]);
    await controller.speak({
      text: "Oneiric later.",
      policy: "append",
      session_id: started.session_id,
    });
    expect(workerClient.speakCalls.at(-1)?.text).toBe("OH-nye-rik later.");
    expect(workerClient.speakCalls.at(-1)?.display_text).toBe("Oneiric later.");
    expect(workerClient.controlCalls.length).toBe(controlsAfterStart);
    expect(workerClient.speakCalls.map((call) => call.text)).toEqual([
      "oh-nye-rik opens.",
      "OH-nye-rik later.",
    ]);

    // Earlier emitted/prefetched audio keeps prior display text while overlay subtitles stay original.
    workerClient.emitStreamEvent({
      type: "sentence",
      session_id: started.session_id,
      sentence_index: 0,
      total_sentences: 2,
      text: "Oneiric opens.",
      spoken_text: "oh-nye-rik opens.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 4,
      timestamp_ms: 1,
    });
    expect(controller.getState().overlay.subtitle).toBe("Oneiric opens.");

    await controller.dispose();
  });

  it("previews unsaved drafts through the temporary in-memory overlay while keeping saved entries unchanged", async () => {
    const { controller, workerClient, entries, setEntries } = await createHarness(
      [makeEntry("Siobhan", "Shiv-awn")],
      { ready: false },
    );
    const savedSnapshot = structuredClone(entries);

    const preview = await controller.speak({
      text: "Siobhan previews.",
      pronunciation_overlay: { phrase: "Siobhan", respelling: "Shy-vawn" },
    });
    expect(workerClient.loadCalls).toHaveLength(1);
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Shy-vawn previews.",
      display_text: "Siobhan previews.",
    });
    expect(workerClient.speakCalls.at(-1)?.pronunciation_overlay).toBeUndefined();
    expect(entries).toEqual(savedSnapshot);

    // A draft phrase with no saved entry also previews through the same rewrite path.
    await controller.speak({
      text: "Bachelard drafts.",
      pronunciation_overlay: { phrase: "Bachelard", respelling: "Bah-shuh-lar" },
    });
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Bah-shuh-lar drafts.",
      display_text: "Bachelard drafts.",
    });
    expect(entries).toEqual(savedSnapshot);

    // Saved entries still apply on normal speech after previewing a draft.
    await controller.speak({ text: "Siobhan saved." });
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Shiv-awn saved.");

    // Stop reuses the coordinator cancel path.
    await controller.controlSpeech({ action: "cancel", session_id: preview.session_id });
    expect(workerClient.controlCalls.at(-1)).toMatchObject({ action: "cancel" });
    setEntries(savedSnapshot);
    await controller.dispose();
  });

  it("overlays per-book entries on global entries by normalized key for owner speech and appends while selection, Test Playback, and MCP stay global-only", async () => {
    const { controller, workerClient, adapters, setEntries } = await createHarness([
      makeEntry("Siobhan", "Shiv-awn"),
      makeEntry("Oneiric", "oh-nye-rik"),
      makeEntry("SIOBHAN", "Sho-vawn", { bookId: "book-1" }),
      makeEntry("Private", "Pry-vate", { bookId: "book-1" }),
      makeEntry("Siobhan", "Shiv-ohn", { bookId: "book-2" }),
    ]);

    const started = await controller.speak(
      { text: "Siobhan reads Oneiric. Private note." },
      "book-1",
    );
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Sho-vawn reads oh-nye-rik. Pry-vate note.",
      display_text: "Siobhan reads Oneiric. Private note.",
    });
    expect(controller.getActivePlayback().ownerBookId).toBe("book-1");

    // Append requests resolve the owner book from the active session, never an unrelated argument.
    await controller.speak(
      {
        text: "Siobhan continues.",
        policy: "append",
        session_id: started.session_id,
      },
      "book-2",
    );
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Sho-vawn continues.",
      display_text: "Siobhan continues.",
      policy: "append",
      session_id: "sess-1",
    });
    expect(controller.getActivePlayback().ownerBookId).toBe("book-1");

    // Another owner book gets its own override scope.
    await controller.speak({ text: "Siobhan elsewhere." }, "book-2");
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Shiv-ohn elsewhere.");

    // Selection speech uses global entries only.
    adapters.selectionCapture.nextSelection = "Siobhan Private selected.";
    await controller.tts.speakSelection();
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Shiv-awn Private selected.",
      display_text: "Siobhan Private selected.",
    });

    // Settings Test Playback (no book owner) and built-in MCP use global entries only.
    await controller.speak({ text: "Siobhan test playback." });
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Shiv-awn test playback.");
    const mcpAdapter = new AppControllerSpeechAdapter(controller, { waitTimeoutMs: 50 });
    await mcpAdapter.speak({ text: "Siobhan from MCP.", policy: "interrupt" }, { wait: false });
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Shiv-awn from MCP.");

    // Deleting a per-book entry falls back to the global respelling.
    setEntries([
      makeEntry("Siobhan", "Shiv-awn"),
      makeEntry("Oneiric", "oh-nye-rik"),
      makeEntry("Private", "Pry-vate", { bookId: "book-1" }),
    ]);
    await controller.speak({ text: "Siobhan falls back." }, "book-1");
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Shiv-awn falls back.");

    // Deleting global leaves per-book overrides live while global speech stops applying it.
    setEntries([makeEntry("Private", "Pry-vate", { bookId: "book-1" })]);
    await controller.speak({ text: "Siobhan Private." }, "book-1");
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Siobhan Pry-vate.");
    await controller.speak({ text: "Siobhan global." });
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Siobhan global.");

    await controller.dispose();
  });

  it("applies mid-playback per-book edits only to subsequent appends without restarting and previews drafts on the book overlay", async () => {
    const { controller, workerClient, setEntries } = await createHarness([
      makeEntry("Siobhan", "Shiv-awn"),
      makeEntry("Siobhan", "Sho-vawn", { bookId: "book-1" }),
    ]);
    const started = await controller.speak({ text: "Siobhan opens." }, "book-1");
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Sho-vawn opens.");
    const controlsAfterStart = workerClient.controlCalls.length;

    setEntries([
      makeEntry("Siobhan", "Shiv-awn"),
      makeEntry("Siobhan", "Sho-VAWN", { bookId: "book-1" }),
    ]);
    await controller.speak({
      text: "Siobhan later.",
      policy: "append",
      session_id: started.session_id,
    });
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Sho-VAWN later.",
      display_text: "Siobhan later.",
    });
    expect(workerClient.controlCalls.length).toBe(controlsAfterStart);

    // Draft preview overlays the effective book scope without mutating saved entries.
    await controller.speak(
      {
        text: "Siobhan preview",
        pronunciation_overlay: { phrase: "Siobhan", respelling: "Shiv-ahn" },
      },
      "book-1",
    );
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Shiv-ahn preview",
      display_text: "Siobhan preview",
    });
    await controller.speak({ text: "Siobhan saved." }, "book-1");
    expect(workerClient.speakCalls.at(-1)?.text).toBe("Sho-VAWN saved.");

    await controller.dispose();
  });

  it("resolves the selected book's effective Narration Settings and model loading for preview_book_id requests", async () => {
    const narrationSettingsReader: NarrationSettingsReader = {
      getNarrationSettings: vi.fn(async (bookId: string) => {
        if (bookId !== "book-1") {
          return null;
        }
        return {
          id: "book-1",
          bookId: "book-1",
          providerId: "kokoro-tts",
          modelId: "mlx-community/Kokoro-82M-bf16",
          voiceId: "af_bella",
          speed: 1.5,
          expressiveness: 0.8,
        } satisfies NarrationSettings;
      }),
    };
    const { controller, workerClient } = await createHarness(
      [makeEntry("Siobhan", "Shiv-awn"), makeEntry("Siobhan", "Sho-vawn", { bookId: "book-1" })],
      {
        providers: TEST_PROVIDERS,
        narrationSettingsReader,
        previewBookReader: {
          getBook: vi.fn(async (bookId: string) => (bookId === "book-1" ? { id: bookId } : null)),
        },
      },
    );

    await controller.speak({
      text: "Siobhan preview",
      pronunciation_overlay: { phrase: "Siobhan", respelling: "Shiv-ahn" },
      preview_book_id: "book-1",
    });
    expect(narrationSettingsReader.getNarrationSettings).toHaveBeenCalledWith("book-1");
    expect(workerClient.loadCalls).toEqual([
      {
        kind: "tts",
        provider_id: "kokoro-tts",
        model_id: "mlx-community/Kokoro-82M-bf16",
        config: {},
      },
    ]);
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Shiv-ahn preview",
      display_text: "Siobhan preview",
      voice_id: "af_bella",
      speed: 1.5,
    });
    expect(workerClient.speakCalls.at(-1)?.options).not.toHaveProperty("expressiveness");
    expect(workerClient.speakCalls.at(-1)?.pronunciation_overlay).toBeUndefined();
    expect("preview_book_id" in (workerClient.speakCalls.at(-1) ?? {})).toBe(false);
    expect(controller.getActivePlayback().ownerBookId).toBeNull();

    // Saved per-book row preview and effective book lexicon use the same book scope without an overlay.
    await controller.speak({ text: "Siobhan saved", preview_book_id: "book-1" });
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Sho-vawn saved",
      display_text: "Siobhan saved",
      voice_id: "af_bella",
      speed: 1.5,
    });
    expect(workerClient.loadCalls).toHaveLength(1);

    // Global Test Playback still uses global settings and lexicon only.
    await controller.speak({ text: "Siobhan global" });
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Shiv-awn global",
      voice_id: "alba-en",
      speed: 1,
    });
    expect(workerClient.speakCalls.at(-1)?.options).toMatchObject({ expressiveness: 0.35 });
    expect(workerClient.loadCalls.at(-1)).toEqual({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      config: { expressiveness: 0.35 },
    });

    // preview_book_id is rejected on owned requests, append requests, and unknown books.
    await expect(
      controller.speak({ text: "Siobhan", preview_book_id: "book-1" }, "book-1"),
    ).rejects.toThrow(/owned Reading Room request/i);
    const globalSession = await controller.speak({ text: "Global session." });
    await expect(
      controller.speak({
        text: "Siobhan",
        policy: "append",
        session_id: globalSession.session_id,
        preview_book_id: "book-1",
      }),
    ).rejects.toThrow(/append speech/i);
    await expect(
      controller.speak({ text: "Siobhan", preview_book_id: "missing-book" }),
    ).rejects.toThrow(/Preview book not found/i);

    await controller.dispose();
  });

  it("bounds per-book pronunciation lexicon cache entries", async () => {
    const { controller, getPronunciationEntries } = await createHarness(
      [makeEntry("Siobhan", "Shiv-awn")],
      {
        previewBookReader: {
          getBook: vi.fn(async (bookId: string) => ({ id: bookId })),
        },
      },
    );
    const lookupsFor = (bookId: string): number =>
      getPronunciationEntries.mock.calls.filter((call) => call[0] === bookId).length;

    await controller.speak({ text: "Siobhan", preview_book_id: "book-cache-0" });
    await controller.speak({ text: "Siobhan", preview_book_id: "book-cache-0" });
    expect(lookupsFor("book-cache-0")).toBe(1);
    for (let index = 1; index <= 16; index += 1) {
      await controller.speak({
        text: "Siobhan",
        preview_book_id: `book-cache-${index}`,
      });
    }
    await controller.speak({ text: "Siobhan", preview_book_id: "book-cache-0" });
    expect(lookupsFor("book-cache-0")).toBe(2);

    await controller.dispose();
  });
});
