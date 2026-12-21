// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  createTestBridge,
  createTestDesktopState,
  installTestBridge,
} from "./helpers/bridge-factory.js";
import { createTestLibrarySeed } from "./helpers/library-fixtures.js";
import { createTestProviders } from "./helpers/provider-fixtures.js";

describe("shared test factories and setup", () => {
  it("creates schema-valid providers, repository seed, desktop state, and bridge defaults", () => {
    const providers = createTestProviders();
    expect(providers.tts.length).toBeGreaterThan(0);
    expect(providers.stt.length).toBeGreaterThan(0);
    expect(createTestLibrarySeed().books?.length).toBeGreaterThan(0);
    expect(createTestDesktopState().workerConnected).toBe(true);
    expect(createTestBridge().getSettings).toBeTypeOf("function");
  });

  it("restores a previously installed window bridge descriptor", () => {
    const previousBridge = createTestBridge();
    Object.defineProperty(window, "tranquility", {
      configurable: true,
      writable: true,
      value: previousBridge,
    });
    const nextBridge = createTestBridge();
    const restore = installTestBridge(nextBridge);
    expect(window.tranquility).toBe(nextBridge);
    restore();
    expect(window.tranquility).toBe(previousBridge);
  });

  it("leaves an installed bridge for the shared setup to clear after this test", () => {
    installTestBridge(createTestBridge());
    expect(window.tranquility).toBeDefined();
  });

  it("observes no leaked window bridge from the previous test", () => {
    expect(window.tranquility).toBeUndefined();
  });
});
