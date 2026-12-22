// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { type AppSettings, DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider } from "../src/renderer/src/components/ThemeProvider.js";
import {
  BookCoverImage,
  type BookCoverImageProps,
  TINY_COVER_MAX_EDGE_PX,
} from "../src/renderer/src/views/library/BookCoverImage.js";
import { createCustomTheme } from "./helpers/appearance-settings-fixtures.js";
import {
  installSystemDarkPreference,
  restoreSystemDarkPreference,
} from "./helpers/match-media-fixtures.js";

const DARK_MODE_COVER_FILTER = "brightness(var(--tq-layout-image-dark-dim-brightness))";

function settingsWith(
  overrides: Partial<Pick<AppSettings["general"], "theme">> & {
    dimBookCoversInDarkMode?: boolean;
  },
): AppSettings {
  const settings = structuredClone(DEFAULT_APP_SETTINGS);
  if (overrides.theme) {
    settings.general.theme = overrides.theme;
  }
  if (overrides.dimBookCoversInDarkMode !== undefined) {
    settings.appearance.dimBookCoversInDarkMode = overrides.dimBookCoversInDarkMode;
  }
  return settings;
}

function renderCover(settings: AppSettings, props: Partial<BookCoverImageProps> = {}) {
  const result = render(
    <ThemeProvider settings={settings}>
      {() => (
        <BookCoverImage src="tranquility-blob://covers/test.png" alt="Book cover" {...props} />
      )}
    </ThemeProvider>,
  );
  return { ...result, image: screen.getByRole("img", { name: "Book cover" }) };
}

describe("BookCoverImage", () => {
  afterEach(() => {
    restoreSystemDarkPreference();
  });

  it("crops normal covers and only contains images whose short edge is below the tiny threshold", () => {
    render(<BookCoverImage src="tranquility-blob://covers/test.png" alt="Book cover" />);
    const image = screen.getByRole("img", { name: "Book cover" });

    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 300 });
    Object.defineProperty(image, "naturalHeight", { configurable: true, value: 450 });
    fireEvent.load(image);
    expect(image).toHaveClass("object-cover");

    Object.defineProperty(image, "naturalWidth", {
      configurable: true,
      value: TINY_COVER_MAX_EDGE_PX,
    });
    Object.defineProperty(image, "naturalHeight", { configurable: true, value: 200 });
    fireEvent.load(image);
    expect(image).toHaveClass("object-cover");

    Object.defineProperty(image, "naturalWidth", {
      configurable: true,
      value: TINY_COVER_MAX_EDGE_PX - 1,
    });
    Object.defineProperty(image, "naturalHeight", { configurable: true, value: 200 });
    fireEvent.load(image);
    expect(image).toHaveClass("object-contain");
    expect(image.style.filter).toBe("");
  });

  it("dims covers in Dark mode when enabled and leaves them unchanged when disabled or in Light mode", () => {
    const dark = renderCover(settingsWith({ theme: "dark", dimBookCoversInDarkMode: true }));
    expect(dark.image.style.filter).toBe(DARK_MODE_COVER_FILTER);
    dark.unmount();

    const darkDisabled = renderCover(
      settingsWith({ theme: "dark", dimBookCoversInDarkMode: false }),
    );
    expect(darkDisabled.image.style.filter).toBe("");
    darkDisabled.unmount();

    const light = renderCover(settingsWith({ theme: "light", dimBookCoversInDarkMode: true }));
    expect(light.image.style.filter).toBe("");
  });

  it("follows System mode's resolved scheme and custom Single Theme base modes", () => {
    installSystemDarkPreference(true);
    const systemDark = renderCover(
      settingsWith({ theme: "system", dimBookCoversInDarkMode: true }),
    );
    expect(systemDark.image.style.filter).toBe(DARK_MODE_COVER_FILTER);
    systemDark.unmount();

    installSystemDarkPreference(false);
    const systemLight = renderCover(
      settingsWith({ theme: "system", dimBookCoversInDarkMode: true }),
    );
    expect(systemLight.image.style.filter).toBe("");
    systemLight.unmount();

    const darkBaseSettings = settingsWith({
      theme: "light",
      dimBookCoversInDarkMode: true,
    });
    const darkBaseTheme = createCustomTheme("theme-dark", "Night", { baseMode: "dark" });
    darkBaseSettings.appearance.appTheme = {
      activeCustomThemeId: darkBaseTheme.id,
      customThemes: [darkBaseTheme],
    };
    const darkBase = renderCover(darkBaseSettings);
    expect(darkBase.image.style.filter).toBe(DARK_MODE_COVER_FILTER);
    darkBase.unmount();

    const lightBaseSettings = settingsWith({
      theme: "dark",
      dimBookCoversInDarkMode: true,
    });
    const lightBaseTheme = createCustomTheme("theme-light", "Day", { baseMode: "light" });
    lightBaseSettings.appearance.appTheme = {
      activeCustomThemeId: lightBaseTheme.id,
      customThemes: [lightBaseTheme],
    };
    const lightBase = renderCover(lightBaseSettings);
    expect(lightBase.image.style.filter).toBe("");
  });

  it("keeps tiny covers dimmed while preserving caller styles", () => {
    const { image } = renderCover(settingsWith({ theme: "dark", dimBookCoversInDarkMode: true }), {
      style: { opacity: 0.5 },
    });
    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 50 });
    Object.defineProperty(image, "naturalHeight", { configurable: true, value: 70 });
    fireEvent.load(image);

    expect(image.style.filter).toBe(DARK_MODE_COVER_FILTER);
    expect(image.style.opacity).toBe("0.5");
  });
});
