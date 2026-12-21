import { describe, expect, it } from "vitest";
import {
  LibraryRpcRequestSchema,
  NarrationSettingsSchema,
  SyncNarrationSettingsRecordSchema,
  UpdateNarrationSettingsInputSchema,
  listNarrationEngineOptions,
  resolveEffectiveNarrationSettings,
} from "../src/index.js";
import type { ProviderDescriptor } from "../src/index.js";

function makeProvider(overrides: Partial<ProviderDescriptor> = {}): ProviderDescriptor {
  return {
    id: "provider-a",
    name: "Provider A",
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
      expressiveness: true,
    },
    supported_languages: ["en"],
    voices: [
      { id: "voice-a", name: "Voice A", language: "en", gender: "female" },
      { id: "voice-b", name: "Voice B", language: "en", gender: "male" },
    ],
    settings_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    models: [
      {
        id: "model-a",
        name: "Model A",
        provider_id: "provider-a",
        kind: "tts",
        installed: true,
        size_bytes: null,
        state: "unloaded",
        supported_languages: ["en"],
        voices: [
          { id: "voice-a", name: "Voice A", language: "en", gender: "female" },
          { id: "voice-b", name: "Voice B", language: "en", gender: "male" },
        ],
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
    ...overrides,
  };
}

const baseNarration = {
  id: "book-1",
  bookId: "book-1",
  providerId: null,
  modelId: null,
  voiceId: null,
  speed: null,
  expressiveness: null,
};

const baseSyncNarration = {
  ...baseNarration,
  createdAt: "2026-12-10T10:00:00.000Z",
  updatedAt: "2026-12-10T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

describe("Narration Settings contracts", () => {
  it("validates clean renderer-facing records with deterministic id = bookId and nullable overrides", () => {
    expect(NarrationSettingsSchema.parse(baseNarration)).toEqual(baseNarration);
    expect(() => NarrationSettingsSchema.parse({ ...baseNarration, id: "other" })).toThrow(
      /bookId/,
    );
    expect(() =>
      NarrationSettingsSchema.parse({ ...baseNarration, providerId: "provider-a", modelId: null }),
    ).toThrow(/providerId|modelId/);
    expect(() =>
      NarrationSettingsSchema.parse({ ...baseNarration, modelId: "model-a", providerId: null }),
    ).toThrow(/providerId|modelId/);
    expect(() => NarrationSettingsSchema.parse({ ...baseNarration, speed: 0.24 })).toThrow();
    expect(() => NarrationSettingsSchema.parse({ ...baseNarration, speed: 4.01 })).toThrow();
    expect(() =>
      NarrationSettingsSchema.parse({ ...baseNarration, expressiveness: -0.01 }),
    ).toThrow();
    expect(() =>
      NarrationSettingsSchema.parse({ ...baseNarration, expressiveness: 1.01 }),
    ).toThrow();
    expect(() =>
      NarrationSettingsSchema.parse({
        ...baseNarration,
        pitch: 1.1,
        volume: 1,
        sentencePauseMs: 200,
      }),
    ).toThrow();
    expect(() => NarrationSettingsSchema.parse({ ...baseNarration, updatedAt: "x" })).toThrow();
  });

  it("validates sync-ready projections with required metadata and tombstones", () => {
    expect(SyncNarrationSettingsRecordSchema.parse(baseSyncNarration)).toEqual(baseSyncNarration);
    expect(
      SyncNarrationSettingsRecordSchema.parse({
        ...baseSyncNarration,
        providerId: "provider-a",
        modelId: "model-a",
        voiceId: "voice-a",
        speed: 1.5,
        expressiveness: 0.4,
        deletedAt: "2026-12-11T10:00:00.000Z",
      }),
    ).toMatchObject({
      providerId: "provider-a",
      modelId: "model-a",
      voiceId: "voice-a",
      speed: 1.5,
      expressiveness: 0.4,
      deviceId: "device-local",
    });
    expect(() =>
      SyncNarrationSettingsRecordSchema.parse({ ...baseSyncNarration, id: "book-2" }),
    ).toThrow();
    expect(() =>
      SyncNarrationSettingsRecordSchema.parse({ ...baseSyncNarration, deviceId: "" }),
    ).toThrow();
    expect(() =>
      SyncNarrationSettingsRecordSchema.parse({ ...baseSyncNarration, createdAt: undefined }),
    ).toThrow();
    expect(() =>
      SyncNarrationSettingsRecordSchema.parse({ ...baseSyncNarration, providerId: "provider-a" }),
    ).toThrow();
  });

  it("validates partial updates, preserves explicit null clearing, and validates RPC payloads", () => {
    expect(
      UpdateNarrationSettingsInputSchema.parse({
        providerId: "provider-a",
        modelId: "model-a",
        voiceId: null,
      }),
    ).toEqual({ providerId: "provider-a", modelId: "model-a", voiceId: null });
    expect(() => UpdateNarrationSettingsInputSchema.parse({ providerId: "provider-a" })).toThrow();
    expect(() =>
      UpdateNarrationSettingsInputSchema.parse({ providerId: "provider-a", modelId: null }),
    ).toThrow();
    expect(() => UpdateNarrationSettingsInputSchema.parse({ speed: 5 })).toThrow();
    expect(() => UpdateNarrationSettingsInputSchema.parse({ pitch: 1 })).toThrow();
    expect(() =>
      UpdateNarrationSettingsInputSchema.parse({ providerId: "provider-a", modelId: "" }),
    ).toThrow();

    expect(
      LibraryRpcRequestSchema.parse({
        method: "getNarrationSettings",
        bookId: "book-1",
      }),
    ).toEqual({ method: "getNarrationSettings", bookId: "book-1" });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "updateNarrationSettings",
        bookId: "book-1",
        patch: { voiceId: "voice-a" },
      }),
    ).toMatchObject({ method: "updateNarrationSettings", bookId: "book-1" });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "clearNarrationSetting",
        bookId: "book-1",
        field: "engine",
      }),
    ).toMatchObject({ method: "clearNarrationSetting", field: "engine" });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "resetNarrationSettings",
        bookId: "book-1",
      }),
    ).toEqual({ method: "resetNarrationSettings", bookId: "book-1" });
    expect(() =>
      LibraryRpcRequestSchema.parse({
        method: "clearNarrationSetting",
        bookId: "book-1",
        field: "pitch",
      }),
    ).toThrow();
  });
});

describe("Narration Settings resolution", () => {
  const providerA = makeProvider();
  const baseModel = providerA.models[0];
  if (!baseModel) {
    throw new Error("Expected test model");
  }
  const providerB = makeProvider({
    id: "provider-b",
    name: "Provider B",
    capabilities: {
      streaming_input: false,
      streaming_output: true,
      native_speed: false,
      voice_cloning: false,
      offline: true,
      native_pitch: false,
      expressiveness: false,
    },
    models: [
      {
        ...baseModel,
        id: "model-b",
        name: "Model B",
        provider_id: "provider-b",
        voices: [{ id: "voice-b1", name: "Voice B1", language: "en", gender: "female" }],
      },
    ],
    voices: [{ id: "voice-b1", name: "Voice B1", language: "en", gender: "female" }],
  });

  const global = {
    providerId: "provider-a",
    modelId: "model-a",
    voiceId: "voice-a",
    speed: 1.0,
    expressiveness: 0.35,
  };

  it("lists engine options with labels and voices for the effective engine", () => {
    const noModelsProvider = makeProvider({
      id: "provider-empty",
      name: "Provider Empty",
      models: [],
    });
    const options = listNarrationEngineOptions([providerA, noModelsProvider, providerB]);
    expect(options.map((option) => [option.providerId, option.modelId, option.label])).toEqual([
      ["provider-a", "model-a", "Provider A"],
      ["provider-b", "model-b", "Provider B"],
    ]);
    expect(options[0]?.voices.map((voice) => voice.id)).toEqual(["voice-a", "voice-b"]);
    expect(options.some((option) => option.modelId === "")).toBe(false);
  });

  it("inherits global values when there is no override", () => {
    const resolved = resolveEffectiveNarrationSettings({
      override: null,
      global,
      providers: [providerA, providerB],
    });
    expect(resolved).toMatchObject({
      providerId: "provider-a",
      modelId: "model-a",
      voiceId: "voice-a",
      speed: 1.0,
      expressiveness: 0.35,
      supportsExpressiveness: true,
      engineSource: "global",
      voiceSource: "global",
      fallback: null,
    });
  });

  it("uses valid per-book overrides without copying global values into the stored record", () => {
    const record = NarrationSettingsSchema.parse({
      ...baseNarration,
      providerId: "provider-a",
      modelId: "model-a",
      voiceId: "voice-b",
      speed: 1.75,
      expressiveness: 0.8,
    });
    const resolved = resolveEffectiveNarrationSettings({
      override: record,
      global,
      providers: [providerA, providerB],
    });
    expect(resolved).toMatchObject({
      providerId: "provider-a",
      modelId: "model-a",
      voiceId: "voice-b",
      speed: 1.75,
      expressiveness: 0.8,
      supportsExpressiveness: true,
      engineSource: "override",
      voiceSource: "override",
      fallback: null,
    });
    expect(record).toEqual({
      ...baseNarration,
      providerId: "provider-a",
      modelId: "model-a",
      voiceId: "voice-b",
      speed: 1.75,
      expressiveness: 0.8,
    });
  });

  it("falls back through compatible global and first available engine/voice without mutating overrides, and gates expressiveness by capability", () => {
    const invalidEngineOverride = NarrationSettingsSchema.parse({
      ...baseNarration,
      providerId: "missing",
      modelId: "gone",
      voiceId: "voice-a",
      speed: 2.0,
      expressiveness: 0.7,
    });
    const resolvedEngine = resolveEffectiveNarrationSettings({
      override: invalidEngineOverride,
      global,
      providers: [providerB, providerA],
    });
    expect(resolvedEngine).toMatchObject({
      providerId: "provider-a",
      modelId: "model-a",
      voiceId: "voice-a",
      speed: 2.0,
      expressiveness: 0.7,
      supportsExpressiveness: true,
      engineSource: "global",
      fallback: { kind: "engine", resolvedLabel: "Provider A" },
    });
    expect(invalidEngineOverride.providerId).toBe("missing");

    const invalidVoiceOverride = NarrationSettingsSchema.parse({
      ...baseNarration,
      voiceId: "voice-missing",
      expressiveness: 0.8,
    });
    const resolvedVoice = resolveEffectiveNarrationSettings({
      override: invalidVoiceOverride,
      global: { ...global, modelId: "model-b", voiceId: "voice-b1", providerId: "provider-b" },
      providers: [providerA, providerB],
    });
    expect(resolvedVoice).toMatchObject({
      providerId: "provider-b",
      modelId: "model-b",
      voiceId: "voice-b1",
      supportsExpressiveness: false,
      expressiveness: null,
      fallback: { kind: "voice", resolvedLabel: "Voice B1" },
    });

    const globalUnavailable = resolveEffectiveNarrationSettings({
      override: null,
      global: { ...global, providerId: "missing", modelId: "gone", voiceId: "missing-voice" },
      providers: [providerB, providerA],
    });
    expect(globalUnavailable).toMatchObject({
      providerId: "provider-b",
      modelId: "model-b",
      voiceId: "voice-b1",
      supportsExpressiveness: false,
      expressiveness: null,
      engineSource: "fallback",
      fallback: { kind: "engine", resolvedLabel: "Provider B" },
    });

    const unsafeExpressiveness = resolveEffectiveNarrationSettings({
      override: NarrationSettingsSchema.parse({ ...baseNarration, expressiveness: 0.9 }),
      global: { ...global, providerId: "provider-b", modelId: "model-b", voiceId: "voice-b1" },
      providers: [providerA, providerB],
    });
    expect(unsafeExpressiveness).toMatchObject({
      providerId: "provider-b",
      modelId: "model-b",
      expressiveness: null,
      supportsExpressiveness: false,
      voiceSource: "global",
    });
  });

  it("supports expressiveness when the effective provider or model settings_schema defines it", () => {
    const expressivenessProperty = {
      type: "number" as const,
      title: "Expressiveness",
      default: 0.35,
      minimum: 0,
      maximum: 1,
      step: 0.05,
    };
    const modelSchemaProvider = makeProvider({
      capabilities: { ...providerA.capabilities, expressiveness: false },
      models: [
        {
          ...baseModel,
          settings_schema: {
            type: "object",
            properties: { expressiveness: expressivenessProperty },
            required: [],
            additionalProperties: false,
          },
        },
      ],
    });
    const providerSchema = makeProvider({
      capabilities: { ...providerA.capabilities, expressiveness: false },
      settings_schema: {
        type: "object",
        properties: { expressiveness: expressivenessProperty },
        required: [],
        additionalProperties: false,
      },
    });

    for (const provider of [modelSchemaProvider, providerSchema]) {
      expect(
        resolveEffectiveNarrationSettings({
          override: null,
          global: {
            providerId: "provider-a",
            modelId: "model-a",
            voiceId: "voice-a",
            speed: 1,
            expressiveness: 0.4,
          },
          providers: [provider],
        }),
      ).toMatchObject({
        supportsExpressiveness: true,
        expressiveness: 0.4,
      });
    }
  });
});
