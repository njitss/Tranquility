// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type NarrationSettings,
  type ProviderDescriptor,
  type ReadAloudSleepTimerSnapshot,
  type ResolvedNarrationSettings,
  SPOKEN_PLACE_RESUME_CAPTION,
  SPOKEN_PLACE_UNRESOLVED_NOTICE,
  resolveEffectiveNarrationSettings,
} from "@tranquility/shared";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NarrationPopover,
  type NarrationPopoverProps,
  type NarrationReadinessState,
} from "../src/renderer/src/views/reading-room/NarrationPopover.js";

function makeProvider(
  id: string,
  name: string,
  modelId: string,
  modelName: string,
  voices: Array<{ id: string; name: string }>,
  expressiveness = true,
): ProviderDescriptor {
  const voiceDescriptors = voices.map((voice) => ({
    id: voice.id,
    name: voice.name,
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
        name: modelName,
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

const MOCK_PROVIDER = makeProvider(
  "mock-tts",
  "Mock TTS",
  "mock-tts-qwen-warm",
  "Mock Qwen TTS (Warm)",
  [
    { id: "alba-en", name: "Alba (English)" },
    { id: "stijn-nl", name: "Stijn (Dutch)" },
  ],
  true,
);
const KOKORO_PROVIDER = makeProvider(
  "kokoro-tts",
  "Kokoro-82M",
  "kokoro-model",
  "Kokoro-82M (BF16)",
  [
    { id: "af_heart", name: "Heart (US English)" },
    { id: "af_bella", name: "Bella (US English)" },
  ],
  false,
);
const APPLE_PROVIDER = makeProvider(
  "apple-tts",
  "Apple NaturalSpeech",
  "apple-system-voices",
  "Apple system voices",
  [{ id: "com.apple.voice.samantha", name: "Samantha" }],
  false,
);
const BASE_PROVIDERS = [MOCK_PROVIDER, KOKORO_PROVIDER, APPLE_PROVIDER];
const BASE_GLOBAL = {
  ...DEFAULT_APP_SETTINGS.tts,
  providerId: "mock-tts",
  modelId: "mock-tts-qwen-warm",
  voiceId: "alba-en",
};

function mergeNarrationOverrides(
  current: NarrationSettings | null,
  patch: {
    providerId?: string | null;
    modelId?: string | null;
    voiceId?: string | null;
    speed?: number | null;
    expressiveness?: number | null;
  },
): NarrationSettings | null {
  const next: NarrationSettings = {
    id: "book-1",
    bookId: "book-1",
    providerId: patch.providerId !== undefined ? patch.providerId : (current?.providerId ?? null),
    modelId: patch.modelId !== undefined ? patch.modelId : (current?.modelId ?? null),
    voiceId: patch.voiceId !== undefined ? patch.voiceId : (current?.voiceId ?? null),
    speed: patch.speed !== undefined ? patch.speed : (current?.speed ?? null),
    expressiveness:
      patch.expressiveness !== undefined ? patch.expressiveness : (current?.expressiveness ?? null),
  };
  if (
    next.providerId === null &&
    next.modelId === null &&
    next.voiceId === null &&
    next.speed === null &&
    next.expressiveness === null
  ) {
    return null;
  }
  return next;
}

interface HarnessProps {
  initialOverrides?: NarrationSettings | null;
  globalTts?: NarrationPopoverProps["globalTts"];
  providers?: readonly ProviderDescriptor[];
  customVoiceIds?: readonly string[];
  readiness?: NarrationReadinessState;
  hasSpokenPlace?: boolean;
  spokenPlaceNotice?: string | null;
  onUpdate?: (patch: Parameters<NarrationPopoverProps["onUpdateOverrides"]>[0]) => void;
  onReset?: () => void;
  onOpenReadAloudSettings?: () => void;
  precomputedEffective?: ResolvedNarrationSettings;
  initialSleepTimer?: ReadAloudSleepTimerSnapshot;
  onSelectSleepTimer?: NarrationPopoverProps["onSelectSleepTimer"];
}

function NarrationHarness({
  initialOverrides = null,
  globalTts = BASE_GLOBAL,
  providers = BASE_PROVIDERS,
  customVoiceIds = [],
  readiness = null,
  hasSpokenPlace = false,
  spokenPlaceNotice = null,
  onUpdate = vi.fn(),
  onReset = vi.fn(),
  onOpenReadAloudSettings = vi.fn(),
  precomputedEffective,
  initialSleepTimer = DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  onSelectSleepTimer = vi.fn(),
}: HarnessProps) {
  const [open, setOpen] = useState(false);
  const [overrides, setOverrides] = useState<NarrationSettings | null>(initialOverrides);
  const [sleepTimer, setSleepTimer] = useState<ReadAloudSleepTimerSnapshot>(initialSleepTimer);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const effective =
    precomputedEffective ??
    resolveEffectiveNarrationSettings({ override: overrides, global: globalTts, providers });

  const handleUpdate = (patch: Parameters<NarrationPopoverProps["onUpdateOverrides"]>[0]) => {
    onUpdate(patch);
    setOverrides((prev) => mergeNarrationOverrides(prev, patch));
  };
  const handleReset = () => {
    onReset();
    setOverrides(null);
  };
  const handleSelectSleepTimer: NonNullable<NarrationPopoverProps["onSelectSleepTimer"]> = (
    mode,
  ) => {
    onSelectSleepTimer?.(mode);
    setSleepTimer((prev) => ({
      ...prev,
      mode,
      remainingMs:
        mode === "15m"
          ? 15 * 60 * 1000
          : mode === "30m"
            ? 30 * 60 * 1000
            : mode === "45m"
              ? 45 * 60 * 1000
              : mode === "60m"
                ? 60 * 60 * 1000
                : mode === "end-of-chapter"
                  ? null
                  : prev.remainingMs,
      endOfChapter:
        mode === "end-of-chapter" ? { chapterKey: "ch-1", isFinalChapter: false } : null,
      lastChange: mode === "off" ? "cancelled" : "changed",
      available: true,
    }));
  };

  return (
    <div className="relative">
      <button
        ref={anchorRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        Narration settings
      </button>
      <NarrationPopover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        overrides={overrides}
        effective={effective}
        globalTts={globalTts}
        providers={providers}
        customVoiceIds={customVoiceIds}
        readiness={readiness}
        hasSpokenPlace={hasSpokenPlace}
        spokenPlaceNotice={spokenPlaceNotice}
        sleepTimer={sleepTimer}
        onSelectSleepTimer={handleSelectSleepTimer}
        onUpdateOverrides={handleUpdate}
        onResetOverrides={handleReset}
        onOpenReadAloudSettings={onOpenReadAloudSettings}
      />
    </div>
  );
}

function openDialog() {
  const trigger = screen.getByRole("button", { name: "Narration settings" });
  fireEvent.click(trigger);
  return {
    trigger,
    dialog: screen.getByRole("dialog", { name: "Narration" }),
  };
}

describe("NarrationPopover", () => {
  afterEach(() => {
    cleanup();
  });

  it("opens as a labelled glass dialog with focus inside, closes via Escape/outside/close, returns focus, and selection does not close", () => {
    render(<NarrationHarness />);
    const trigger = screen.getByRole("button", { name: "Narration settings" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Narration" });
    expect(dialog).toHaveClass("tq-glass");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const heading = within(dialog).getByRole("heading", { name: "Narration" });
    expect(dialog).toHaveAttribute("aria-labelledby", heading.id);
    expect(within(dialog).getByText("For this book")).toBeInTheDocument();
    const closeButton = within(dialog).getByRole("button", {
      name: "Close narration settings",
    });
    expect(closeButton).toHaveFocus();

    // Selecting a control does not close the popover.
    const engineSelect = within(dialog).getByLabelText("Speech Engine");
    fireEvent.change(engineSelect, { target: { value: "kokoro-tts::kokoro-model" } });
    expect(screen.getByRole("dialog", { name: "Narration" })).toBeInTheDocument();

    // Close button returns focus to trigger.
    fireEvent.click(within(dialog).getByRole("button", { name: "Close narration settings" }));
    expect(screen.queryByRole("dialog", { name: "Narration" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    // Escape closes and returns focus.
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Narration" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Narration" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    // Outside click closes and returns focus.
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Narration" })).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    fireEvent.click(document.body);
    expect(screen.queryByRole("dialog", { name: "Narration" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("supports inherit, override, field clear, engine-change voice compatibility, and Reset to global disabled state", () => {
    const onUpdate = vi.fn();
    const onReset = vi.fn();
    render(<NarrationHarness onUpdate={onUpdate} onReset={onReset} />);
    const { dialog } = openDialog();

    const resetButton = within(dialog).getByRole("button", { name: "Reset to global" });
    expect(resetButton).toBeDisabled();

    const engineSelect = within(dialog).getByLabelText("Speech Engine");
    expect(engineSelect).toHaveValue("inherit");
    expect(
      within(engineSelect).getByRole("option", { name: /^Inherit global/ }),
    ).toBeInTheDocument();
    expect(
      within(engineSelect).getByRole("option", { name: "Mock TTS (Qwen Warm)" }),
    ).toBeInTheDocument();
    expect(within(engineSelect).getByRole("option", { name: "Kokoro-82M" })).toBeInTheDocument();

    const voiceSelect = within(dialog).getByLabelText("Voice");
    expect(voiceSelect).toHaveValue("inherit");
    expect(within(voiceSelect).getByRole("option", { name: "Alba (English)" })).toBeInTheDocument();

    // Changing engine override updates voice to a compatible choice and keeps dialog open.
    fireEvent.change(engineSelect, { target: { value: "kokoro-tts::kokoro-model" } });
    expect(onUpdate).toHaveBeenCalledWith({
      providerId: "kokoro-tts",
      modelId: "kokoro-model",
      voiceId: "af_heart",
    });
    expect(screen.getByRole("dialog", { name: "Narration" })).toBeInTheDocument();
    expect(engineSelect).toHaveValue("kokoro-tts::kokoro-model");
    expect(voiceSelect).toHaveValue("af_heart");
    expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeEnabled();

    // Choosing a voice override persists only that field.
    fireEvent.change(voiceSelect, { target: { value: "af_bella" } });
    expect(onUpdate).toHaveBeenLastCalledWith({ voiceId: "af_bella" });

    // Inherit global voice clears only the voice field.
    fireEvent.change(voiceSelect, { target: { value: "inherit" } });
    expect(onUpdate).toHaveBeenLastCalledWith({ voiceId: null });
    expect(voiceSelect).toHaveValue("inherit");

    // Changing engine back to inherit clears the engine pair and inherits the compatible global voice.
    fireEvent.change(voiceSelect, { target: { value: "af_bella" } });
    fireEvent.change(engineSelect, { target: { value: "inherit" } });
    expect(onUpdate).toHaveBeenLastCalledWith({
      providerId: null,
      modelId: null,
      voiceId: null,
    });
    expect(engineSelect).toHaveValue("inherit");
    expect(voiceSelect).toHaveValue("inherit");

    // Reset clears all overrides and returns to disabled.
    fireEvent.change(voiceSelect, { target: { value: "stijn-nl" } });
    expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset to global" }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeDisabled();
    expect(engineSelect).toHaveValue("inherit");
    expect(voiceSelect).toHaveValue("inherit");
  });

  it("clears an incompatible stored voice to inherit instead of copying a compatible global voice on engine change", () => {
    const altProvider = makeProvider(
      "alt-tts",
      "Alt TTS",
      "alt-model",
      "Alt Model",
      [
        { id: "alba-en", name: "Alba (English)" },
        { id: "alt-other", name: "Alt Other" },
      ],
      true,
    );
    const onUpdate = vi.fn();
    render(
      <NarrationHarness
        providers={[MOCK_PROVIDER, altProvider]}
        onUpdate={onUpdate}
        initialOverrides={{
          id: "book-1",
          bookId: "book-1",
          providerId: "mock-tts",
          modelId: "mock-tts-qwen-warm",
          voiceId: "stijn-nl",
          speed: null,
          expressiveness: null,
        }}
      />,
    );
    const { dialog } = openDialog();
    fireEvent.change(within(dialog).getByLabelText("Speech Engine"), {
      target: { value: "alt-tts::alt-model" },
    });
    expect(onUpdate).toHaveBeenLastCalledWith({
      providerId: "alt-tts",
      modelId: "alt-model",
      voiceId: null,
    });
    expect(within(dialog).getByLabelText("Voice")).toHaveValue("inherit");
  });

  it("uses Settings-style full-width dropdown fields without clipping long inherited labels", () => {
    const customVoiceProvider = makeProvider(
      "qwen3-tts-base",
      "Qwen3-TTS Custom Voice",
      "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
      "Qwen3-TTS 1.7B Base (8-bit)",
      [{ id: "clara", name: "Clara" }],
      true,
    );
    render(
      <NarrationHarness
        providers={[customVoiceProvider]}
        globalTts={{
          ...BASE_GLOBAL,
          providerId: "qwen3-tts-base",
          modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
          voiceId: "clara",
        }}
      />,
    );
    const { dialog } = openDialog();
    expect(dialog).toHaveClass("w-(--tq-layout-popover-narration-width)");
    expect(dialog).not.toHaveClass("w-[360px]");
    const engineSelect = within(dialog).getByLabelText("Speech Engine");
    const voiceSelect = within(dialog).getByLabelText("Voice");
    const inheritedLabel = "Inherit global (Custom Voices (1.7B))";

    expect(within(engineSelect).getByRole("option", { name: inheritedLabel })).toHaveTextContent(
      inheritedLabel,
    );
    for (const select of [engineSelect, voiceSelect]) {
      expect(select).toHaveClass("w-full", "py-1.5");
      expect(select).not.toHaveClass("max-w-[180px]");
      expect(select.parentElement).toHaveClass("flex", "flex-col");
    }
    expect(engineSelect.className).toBe(voiceSelect.className);

    const providerGrid = engineSelect.closest('[data-testid="narration-provider-grid"]');
    expect(providerGrid).toHaveClass("grid", "grid-cols-1", "gap-2.5", "sm:grid-cols-2");
    expect(providerGrid).toContainElement(voiceSelect);
    expect(engineSelect.parentElement?.parentElement).toBe(providerGrid);
    expect(voiceSelect.parentElement?.parentElement).toBe(providerGrid);
    expect(dialog.querySelector(".tq-nested-card")).toBeNull();
  });

  it("lists Custom Voices when present and keeps unavailable stored engine/voice choices visible", () => {
    const providerWithCustom = makeProvider(
      "mock-tts",
      "Mock TTS",
      "mock-tts-qwen-warm",
      "Mock Qwen TTS (Warm)",
      [
        { id: "alba-en", name: "Alba (English)" },
        { id: "custom-voice-1", name: "Studio Archivist" },
      ],
      true,
    );
    const { unmount } = render(
      <NarrationHarness providers={[providerWithCustom]} customVoiceIds={["custom-voice-1"]} />,
    );
    let { dialog } = openDialog();
    const voiceSelect = within(dialog).getByLabelText("Voice");
    const customGroup = within(voiceSelect).getByRole("group", { name: "Custom Voices" });
    expect(
      within(customGroup).getByRole("option", { name: "Studio Archivist" }),
    ).toBeInTheDocument();
    unmount();

    render(
      <NarrationHarness
        initialOverrides={{
          id: "book-1",
          bookId: "book-1",
          providerId: "gone-engine",
          modelId: "gone-model",
          voiceId: "gone-voice",
          speed: null,
          expressiveness: null,
        }}
      />,
    );
    ({ dialog } = openDialog());
    const engineSelect = within(dialog).getByLabelText("Speech Engine");
    expect(engineSelect).toHaveValue("gone-engine::gone-model");
    expect(
      within(engineSelect).getByRole("option", { name: /gone-model \(unavailable\)/ }),
    ).toBeInTheDocument();
    const storedVoice = within(dialog).getByLabelText("Voice");
    expect(storedVoice).toHaveValue("gone-voice");
    expect(
      within(storedVoice).getByRole("option", { name: /gone-voice \(unavailable\)/ }),
    ).toBeInTheDocument();
  });

  it("omits providers without models from Narration engine options", () => {
    const noModelsProvider = makeProvider(
      "no-models-tts",
      "No Models TTS",
      "",
      "",
      [{ id: "unused-voice", name: "Unused Voice" }],
      true,
    );
    noModelsProvider.models = [];
    render(<NarrationHarness providers={[MOCK_PROVIDER, noModelsProvider]} />);
    const { dialog } = openDialog();
    const engineSelect = within(dialog).getByLabelText("Speech Engine");
    expect(
      within(engineSelect).queryByRole("option", { name: "No Models TTS" }),
    ).not.toBeInTheDocument();
    const values = Array.from(engineSelect.querySelectorAll("option")).map(
      (option) => (option as HTMLOptionElement).value,
    );
    expect(values).not.toContain("no-models-tts::");
    expect(values.every((value) => value === "inherit" || !value.endsWith("::"))).toBe(true);
  });

  it("hides unsupported expressiveness with a quiet relevance note only when global supports it or the book stores an override", () => {
    const { unmount } = render(
      <NarrationHarness
        initialOverrides={{
          id: "book-1",
          bookId: "book-1",
          providerId: "kokoro-tts",
          modelId: "kokoro-model",
          voiceId: "af_heart",
          speed: null,
          expressiveness: 0.5,
        }}
      />,
    );
    let { dialog } = openDialog();
    expect(within(dialog).queryByRole("slider", { name: "Narration expressiveness" })).toBeNull();
    expect(
      within(dialog).getByText("Expressiveness isn’t supported by this Speech Engine."),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/Style Instruction|Pitch|Volume|Sentence Pause/)).toBeNull();
    unmount();

    // Book stores expressiveness under an unsupported effective engine while global is also unsupported: note hidden.
    const kokoroGlobal = {
      ...BASE_GLOBAL,
      providerId: "kokoro-tts",
      modelId: "kokoro-model",
      voiceId: "af_heart",
    };
    const unsupportedGlobalRender = render(
      <NarrationHarness
        globalTts={kokoroGlobal}
        initialOverrides={{
          id: "book-1",
          bookId: "book-1",
          providerId: "kokoro-tts",
          modelId: "kokoro-model",
          voiceId: null,
          speed: null,
          expressiveness: null,
        }}
      />,
    );
    ({ dialog } = openDialog());
    expect(within(dialog).queryByRole("slider", { name: "Narration expressiveness" })).toBeNull();
    expect(
      within(dialog).queryByText("Expressiveness isn’t supported by this Speech Engine."),
    ).toBeNull();
    unsupportedGlobalRender.unmount();

    // Global engine lacks expressiveness but the book stores an override: note is relevant and reset works.
    render(
      <NarrationHarness
        globalTts={kokoroGlobal}
        initialOverrides={{
          id: "book-1",
          bookId: "book-1",
          providerId: null,
          modelId: null,
          voiceId: null,
          speed: null,
          expressiveness: 0.5,
        }}
      />,
    );
    ({ dialog } = openDialog());
    expect(within(dialog).queryByRole("slider", { name: "Narration expressiveness" })).toBeNull();
    expect(
      within(dialog).getByText("Expressiveness isn’t supported by this Speech Engine."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeEnabled();
  });

  it("updates capability-gated controls and voice options when switching engines while preserving unsupported stored overrides", () => {
    const onUpdate = vi.fn();
    render(<NarrationHarness onUpdate={onUpdate} />);
    const { dialog } = openDialog();
    const engineSelect = within(dialog).getByLabelText("Speech Engine");
    const voiceSelect = within(dialog).getByLabelText("Voice");

    fireEvent.change(within(dialog).getByRole("slider", { name: "Narration expressiveness" }), {
      target: { value: "80" },
    });
    expect(onUpdate).toHaveBeenLastCalledWith({ expressiveness: 0.8 });

    fireEvent.change(engineSelect, { target: { value: "kokoro-tts::kokoro-model" } });
    expect(within(dialog).queryByRole("slider", { name: "Narration expressiveness" })).toBeNull();
    expect(
      within(dialog).getByText("Expressiveness isn’t supported by this Speech Engine."),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("option", { name: "Alba (English)" })).toBeNull();
    expect(within(dialog).getByRole("option", { name: "Heart (US English)" })).toBeInTheDocument();
    expect(within(dialog).queryByText(/Style Instruction|Pitch|Volume|Sentence Pause/)).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeEnabled();

    fireEvent.change(engineSelect, { target: { value: "inherit" } });
    const restoredSlider = within(dialog).getByRole("slider", {
      name: "Narration expressiveness",
    });
    expect(restoredSlider).toHaveValue("80");
    expect(
      within(dialog).queryByText("Expressiveness isn’t supported by this Speech Engine."),
    ).toBeNull();
    expect(within(voiceSelect).getByRole("option", { name: "Alba (English)" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeEnabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset to global" }));
    expect(within(dialog).getByRole("slider", { name: "Narration expressiveness" })).toHaveValue(
      "35",
    );
    expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeDisabled();
  });

  it("never renders per-book attributes outside the Narration Settings contract when a model advertises them", () => {
    const expressiveProvider = makeProvider(
      "expressive-tts",
      "Expressive TTS",
      "expressive-model",
      "Expressive Model",
      [{ id: "voice-1", name: "Voice One" }],
      true,
    );
    expressiveProvider.capabilities.native_pitch = true;
    expressiveProvider.settings_schema.properties = {
      expressiveness: {
        type: "number",
        title: "Expressiveness",
        default: 0.35,
        minimum: 0,
        maximum: 1,
        step: 0.05,
      },
      instruct: { type: "string", title: "Style Instruction", default: "" },
      volume: { type: "number", title: "Volume", default: 1, minimum: 0, maximum: 1.5 },
    };
    render(
      <NarrationHarness
        providers={[expressiveProvider]}
        globalTts={{
          ...BASE_GLOBAL,
          providerId: "expressive-tts",
          modelId: "expressive-model",
          voiceId: "voice-1",
        }}
      />,
    );
    const { dialog } = openDialog();
    expect(
      within(dialog).getByRole("slider", { name: "Narration expressiveness" }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/Style Instruction|Pitch|Volume|Sentence Pause/)).toBeNull();
    expect(
      within(dialog).queryByRole("slider", { name: /Pitch|Volume|Sentence Pause/i }),
    ).toBeNull();
  });

  it("shows Expressiveness in the flat Settings-style slider grid with Use global/Using global semantics when supported", () => {
    const onUpdate = vi.fn();
    render(<NarrationHarness onUpdate={onUpdate} />);
    const { dialog } = openDialog();
    const slider = within(dialog).getByRole("slider", { name: "Narration expressiveness" });
    const control = slider.parentElement as HTMLElement;
    const tuneGrid = slider.closest('[data-testid="narration-tune-grid"]');
    expect(tuneGrid).toHaveClass("grid", "grid-cols-1", "gap-x-5", "gap-y-3", "sm:grid-cols-2");
    expect(tuneGrid).toContainElement(
      within(dialog).getByRole("slider", { name: "Book narration speed" }),
    );
    expect(control).toHaveClass("flex", "flex-col", "gap-gutter-sm");
    expect(dialog.querySelector(".tq-nested-card")).toBeNull();
    expect(slider).toHaveValue("35");
    expect(within(control).getByText("35%")).toBeInTheDocument();
    expect(within(control).getByText("Using global")).toBeInTheDocument();
    expect(within(control).queryByRole("button", { name: "Use global" })).toBeNull();

    fireEvent.change(slider, { target: { value: "80" } });
    expect(onUpdate).toHaveBeenCalledWith({ expressiveness: 0.8 });
    expect(within(control).getByText("80%")).toBeInTheDocument();
    const useGlobal = within(control).getByRole("button", { name: "Use global" });
    expect(within(control).queryByText("Using global")).toBeNull();

    fireEvent.click(useGlobal);
    expect(onUpdate).toHaveBeenLastCalledWith({ expressiveness: null });
    expect(within(control).getByText("Using global")).toBeInTheDocument();
    expect(within(control).getByRole("slider", { name: "Narration expressiveness" })).toHaveValue(
      "35",
    );
  });

  it("shows Speed in the flat Settings-style slider grid with explicit override and field-only reset", () => {
    const onUpdate = vi.fn();
    render(<NarrationHarness onUpdate={onUpdate} />);
    const { dialog } = openDialog();

    expect(within(dialog).getByText("Speed")).toBeInTheDocument();
    const slider = within(dialog).getByRole("slider", { name: "Book narration speed" });
    const control = slider.parentElement as HTMLElement;
    expect(control).toHaveClass("flex", "flex-col", "gap-gutter-sm");
    expect(slider.closest('[data-testid="narration-tune-grid"]')).toBeInTheDocument();
    expect(dialog.querySelector(".tq-nested-card")).toBeNull();
    expect(slider).toHaveAttribute("min", "0.25");
    expect(slider).toHaveAttribute("max", "4");
    expect(slider).toHaveAttribute("step", "0.05");
    expect(slider).toHaveValue("1");
    expect(within(control).getByText("1.0×", { selector: "span" })).toBeInTheDocument();
    expect(within(control).getByText("Using global")).toBeInTheDocument();
    expect(within(control).queryByRole("button", { name: "Use global" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /^\d+(?:\.\d+)?×$/ })).toBeNull();

    fireEvent.change(slider, { target: { value: "1.25" } });
    expect(onUpdate).toHaveBeenLastCalledWith({ speed: 1.25 });
    expect(slider).toHaveValue("1.25");
    expect(within(control).getByText("1.25×", { selector: "span" })).toBeInTheDocument();
    expect(within(control).getByRole("button", { name: "Use global" })).toBeInTheDocument();
    expect(within(control).queryByText("Using global")).toBeNull();

    fireEvent.change(slider, { target: { value: "1.75" } });
    expect(onUpdate).toHaveBeenLastCalledWith({ speed: 1.75 });
    expect(within(control).getByText("1.75×", { selector: "span" })).toBeInTheDocument();

    fireEvent.click(within(control).getByRole("button", { name: "Use global" }));
    expect(onUpdate).toHaveBeenLastCalledWith({ speed: null });
    expect(within(control).getByText("Using global")).toBeInTheDocument();
    expect(slider).toHaveValue("1");

    // Clearing speed leaves other per-book overrides intact.
    fireEvent.change(within(dialog).getByLabelText("Voice"), { target: { value: "stijn-nl" } });
    fireEvent.change(slider, { target: { value: "1.5" } });
    expect(onUpdate).toHaveBeenLastCalledWith({ speed: 1.5 });
    fireEvent.click(within(control).getByRole("button", { name: "Use global" }));
    expect(onUpdate).toHaveBeenLastCalledWith({ speed: null });
    expect(within(dialog).getByLabelText("Voice")).toHaveValue("stijn-nl");
    expect(within(dialog).getByRole("button", { name: "Reset to global" })).toBeEnabled();
  });

  it("shows inherited global speed and formatting before any book override exists", () => {
    render(<NarrationHarness globalTts={{ ...BASE_GLOBAL, speed: 1.25 }} />);
    const { dialog } = openDialog();
    const slider = within(dialog).getByRole("slider", { name: "Book narration speed" });
    const control = slider.parentElement as HTMLElement;
    expect(slider).toHaveValue("1.25");
    expect(within(control).getByText("1.25×", { selector: "span" })).toBeInTheDocument();
    expect(within(control).getByText("Using global")).toBeInTheDocument();
  });

  it("renders quiet inline fallback and readiness copy without modals or toasts", () => {
    const { unmount } = render(
      <NarrationHarness
        initialOverrides={{
          id: "book-1",
          bookId: "book-1",
          providerId: "missing",
          modelId: "missing",
          voiceId: "missing-voice",
          speed: null,
          expressiveness: null,
        }}
      />,
    );
    let { dialog } = openDialog();
    expect(
      within(dialog).getByText(
        "This book’s narration choice isn’t available on this Mac. Using Mock TTS (Qwen Warm) instead.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    unmount();

    const voiceFallback = render(
      <NarrationHarness
        initialOverrides={{
          id: "book-1",
          bookId: "book-1",
          providerId: null,
          modelId: null,
          voiceId: "missing-voice",
          speed: null,
          expressiveness: null,
        }}
      />,
    );
    ({ dialog } = openDialog());
    expect(
      within(dialog).getByText(
        "This book’s narration choice isn’t available on this Mac. Using Alba (English) instead.",
      ),
    ).toBeInTheDocument();
    voiceFallback.unmount();

    const cases: Array<[NarrationReadinessState, string]> = [
      ["downloading", "This book’s Speech Engine is downloading. Check Read-Aloud Settings."],
      ["load-failed", "This book’s Speech Engine couldn’t load. Check Read-Aloud Settings."],
      ["will-load-on-play", "This book’s Speech Engine will load when you press Play."],
    ];
    for (const [readiness, copy] of cases) {
      const rendered = render(<NarrationHarness readiness={readiness} />);
      ({ dialog } = openDialog());
      expect(within(dialog).getByText(copy)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      rendered.unmount();
    }
  });

  it("invokes Open Read-Aloud Settings footer utility without closing", () => {
    const onOpenReadAloudSettings = vi.fn();
    render(<NarrationHarness onOpenReadAloudSettings={onOpenReadAloudSettings} />);
    const { dialog } = openDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open Read-Aloud Settings" }));
    expect(onOpenReadAloudSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Narration" })).toBeInTheDocument();
  });

  it("always renders the flat Sleep timer section with all modes, disabled-when-unavailable, and selection wired", () => {
    const onSelectSleepTimer = vi.fn();
    render(
      <NarrationHarness
        initialSleepTimer={{
          ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
          mode: "off",
          available: false,
        }}
        onSelectSleepTimer={onSelectSleepTimer}
      />,
    );
    const { dialog } = openDialog();
    const section = within(dialog).getByTestId("narration-sleep-timer-section");
    expect(within(section).getByText("Sleep timer")).toBeInTheDocument();
    expect(section.querySelector(".tq-nested-card")).toBeNull();
    expect(within(section).queryByRole("timer")).not.toBeInTheDocument();
    for (const name of [
      "Off",
      "End of chapter",
      "15m — 15 minutes",
      "30m — 30 minutes",
      "45m — 45 minutes",
      "60m — 60 minutes",
    ]) {
      const button = within(section).getByRole("button", { name });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute("aria-pressed", name === "Off" ? "true" : "false");
    }
    fireEvent.click(within(section).getByRole("button", { name: "Off" }));
    expect(onSelectSleepTimer).not.toHaveBeenCalled();
  });

  it("renders active Sleep timer status readout and dispatches every mode selection through the callback", () => {
    const onSelectSleepTimer = vi.fn();
    const armed: ReadAloudSleepTimerSnapshot = {
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      mode: "15m",
      remainingMs: 14 * 60 * 1000 + 52 * 1000,
      ownerBookId: "book-1",
      ownerSessionId: "sess-1",
      playback: "speaking",
      available: true,
      lastChange: "armed",
    };
    const { unmount } = render(
      <NarrationHarness initialSleepTimer={armed} onSelectSleepTimer={onSelectSleepTimer} />,
    );
    let { dialog } = openDialog();
    let section = within(dialog).getByTestId("narration-sleep-timer-section");
    const timer = within(section).getByRole("timer");
    expect(timer).toHaveAttribute("aria-live", "off");
    expect(timer).toHaveTextContent("Stops in 14:52.");
    expect(within(section).getByRole("button", { name: "15m — 15 minutes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(within(section).getByRole("button", { name: "30m — 30 minutes" }));
    expect(onSelectSleepTimer).toHaveBeenCalledWith("30m");
    expect(within(section).getByRole("timer")).toHaveTextContent("Stops in 30:00.");
    expect(within(section).getByRole("button", { name: "30m — 30 minutes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(within(section).getByRole("button", { name: "End of chapter" }));
    expect(onSelectSleepTimer).toHaveBeenLastCalledWith("end-of-chapter");
    expect(within(section).getByRole("timer")).toHaveTextContent(
      "Stops at the end of this chapter.",
    );

    fireEvent.click(within(section).getByRole("button", { name: "Off" }));
    expect(onSelectSleepTimer).toHaveBeenLastCalledWith("off");
    expect(within(section).getByRole("button", { name: "Off" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    unmount();

    render(
      <NarrationHarness
        initialSleepTimer={{
          ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
          mode: "off",
          available: true,
        }}
      />,
    );
    ({ dialog } = openDialog());
    section = within(dialog).getByTestId("narration-sleep-timer-section");
    expect(within(section).getByText("Sleep timer")).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "End of chapter" })).toBeEnabled();
    expect(within(section).getByRole("button", { name: "15m — 15 minutes" })).toBeEnabled();
    expect(within(section).getByRole("button", { name: "Off" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(section).queryByRole("timer")).not.toBeInTheDocument();
  });

  it("shows the muted resume caption only when a spoken place exists and renders unresolved status inline", () => {
    const { unmount } = render(<NarrationHarness />);
    let { dialog } = openDialog();
    expect(within(dialog).queryByText(SPOKEN_PLACE_RESUME_CAPTION)).not.toBeInTheDocument();
    unmount();

    render(<NarrationHarness hasSpokenPlace={true} />);
    ({ dialog } = openDialog());
    expect(within(dialog).getByText(SPOKEN_PLACE_RESUME_CAPTION)).toBeInTheDocument();
    expect(within(dialog).queryByText(SPOKEN_PLACE_UNRESOLVED_NOTICE)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    cleanup();
    render(
      <NarrationHarness hasSpokenPlace={true} spokenPlaceNotice={SPOKEN_PLACE_UNRESOLVED_NOTICE} />,
    );
    ({ dialog } = openDialog());
    expect(within(dialog).getByText(SPOKEN_PLACE_UNRESOLVED_NOTICE)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/banner/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});
