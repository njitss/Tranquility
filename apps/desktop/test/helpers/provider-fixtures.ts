import { type ProvidersResponse, ProvidersResponseSchema } from "@tranquility/shared";
import providersFixture from "../../../../packages/shared/fixtures/providers.json" with {
  type: "json",
};

/**
 * Returns a fresh, schema-validated copy of the shared provider catalogue.
 * Overrides replace top-level provider lists without casts or partial fixtures.
 */
export function createTestProviders(overrides: Partial<ProvidersResponse> = {}): ProvidersResponse {
  const base = ProvidersResponseSchema.parse(structuredClone(providersFixture));
  return {
    stt: overrides.stt ?? base.stt,
    tts: overrides.tts ?? base.tts,
  };
}
