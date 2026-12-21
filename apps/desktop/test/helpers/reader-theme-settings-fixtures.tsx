// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import {
  DEFAULT_READER_FORMATTING,
  type LibraryRpcRequest,
  type PartialReaderFormatting,
  type ReaderFormatting,
  ReaderFormattingSchema,
} from "@tranquility/shared";
import { vi } from "vitest";
import { createTestBridge } from "./bridge-factory.js";
import { renderSettings as renderSettingsView } from "./settings-appearance-fixtures.js";

export {
  applySettingsPatch,
  createTheme as createReaderTheme,
  renderSettings,
} from "./settings-appearance-fixtures.js";

export function createReaderFormattingBridge(initialFormatting?: Partial<ReaderFormatting>) {
  let formatting: ReaderFormatting = ReaderFormattingSchema.parse({
    ...DEFAULT_READER_FORMATTING,
    ...(initialFormatting ?? {}),
  });
  const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
    if (request.method === "getReaderFormatting") {
      return structuredClone(formatting);
    }
    if (request.method === "updateReaderFormatting") {
      formatting = ReaderFormattingSchema.parse({ ...formatting, ...request.patch });
      return structuredClone(formatting);
    }
    return null;
  });
  const bridge = createTestBridge({
    libraryCall,
    onLibraryChanged: vi.fn(() => () => {}),
  });
  return { bridge, libraryCall };
}

export function renderSettingsWithFormatting(
  initial: Parameters<typeof renderSettingsView>[0],
  formattingOptions?: {
    initialFormatting?: Partial<ReaderFormatting>;
    rejectGetFormatting?: boolean;
    rejectUpdates?: boolean;
  },
) {
  const formattingBridge = createReaderFormattingBridge(formattingOptions?.initialFormatting);
  if (formattingOptions?.rejectGetFormatting) {
    formattingBridge.libraryCall.mockImplementation(async (request: LibraryRpcRequest) => {
      if (request.method === "getReaderFormatting") {
        throw new Error("Formatting unavailable");
      }
      if (request.method === "updateReaderFormatting") {
        return structuredClone(DEFAULT_READER_FORMATTING);
      }
      return null;
    });
  }
  const rendered = renderSettingsView(initial, {
    bridge: formattingBridge.bridge,
    rejectUpdates: formattingOptions?.rejectUpdates,
  });
  return { ...rendered, ...formattingBridge };
}

export function expandReaderAppearance() {
  const disclosure = screen.getByRole("button", { name: "E-Reader Appearance" });
  if (disclosure.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(disclosure);
  }
}

export function openReaderThemeModal() {
  expandReaderAppearance();
  const brush = screen.getByRole("button", { name: "Manage E-Reader Themes" });
  fireEvent.click(brush);
  return screen.getByRole("dialog", { name: "E-Reader Themes" });
}
