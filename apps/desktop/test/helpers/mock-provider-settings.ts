import { type AppSettings, DEFAULT_APP_SETTINGS } from "@tranquility/shared";

/**
 * Seeds the default test settings with the deterministic mock providers used by unit fixtures.
 */
export function createMockProviderSettings(): AppSettings {
  const settings = structuredClone(DEFAULT_APP_SETTINGS);
  settings.stt.providerId = "mock-stt";
  settings.stt.modelId = "mock-stt-base";
  settings.tts.providerId = "mock-tts";
  settings.tts.modelId = "mock-tts-qwen-warm";
  settings.tts.voiceId = "alba-en";
  return settings;
}
