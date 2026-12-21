import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  type AppSettings,
  AppSettingsSchema,
  type PartialAppSettings,
  type TranquilityBridge,
} from "@tranquility/shared";
import { useState } from "react";
import { vi } from "vitest";
import { SettingsView } from "../../src/renderer/src/views/SettingsView.js";

export function applySettingsPatch(current: AppSettings, patch: PartialAppSettings): AppSettings {
  return AppSettingsSchema.parse({
    general: { ...current.general, ...(patch.general ?? {}) },
    stt: { ...current.stt, ...(patch.stt ?? {}) },
    tts: { ...current.tts, ...(patch.tts ?? {}) },
    appearance: { ...current.appearance, ...(patch.appearance ?? {}) },
  });
}

export function selectAppearance() {
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
      name: "Appearance",
    }),
  );
}

export function expandAppAppearance() {
  const disclosure = screen.getByRole("button", { name: "App Appearance" });
  if (disclosure.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(disclosure);
  }
}

export function renderSettings(
  initial: AppSettings,
  options?: { rejectUpdates?: boolean; bridge?: TranquilityBridge },
) {
  const onUpdateSettings = vi.fn();
  function Harness() {
    const [settings, setSettings] = useState(() => structuredClone(initial));
    return (
      <SettingsView
        bridge={options?.bridge}
        settings={settings}
        onUpdateSettings={async (patch) => {
          onUpdateSettings(patch);
          if (options?.rejectUpdates) {
            throw new Error("Settings update failed");
          }
          setSettings((prev) => applySettingsPatch(prev, patch));
        }}
      />
    );
  }
  render(<Harness />);
  selectAppearance();
  expandAppAppearance();
  return { onUpdateSettings };
}

export function createTheme(
  id: string,
  name: string,
  overrides?: Partial<{
    baseMode: "standard" | "light" | "dark";
    colors: Record<string, string>;
  }>,
) {
  return {
    id,
    name,
    baseMode: overrides?.baseMode ?? ("standard" as const),
    colors: overrides?.colors ?? {},
  };
}
