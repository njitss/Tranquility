import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (typeof window !== "undefined") {
    Reflect.deleteProperty(window, "tranquility");
  }
  if (typeof document !== "undefined") {
    delete document.documentElement.dataset.theme;
    document.documentElement.removeAttribute("style");
  }
});
