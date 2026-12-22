// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { type AppSettings, DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../src/renderer/src/components/ThemeProvider.js";
import {
  BookCoverImage,
  type BookCoverImageProps,
  TINY_COVER_MAX_EDGE_PX,
} from "../src/renderer/src/views/library/BookCoverImage.js";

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

function stubSystemDark(prefersDark: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: prefersDark && query === "(prefers-color-scheme: dark)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  });
}

describe("BookCoverImage", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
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
    stubSystemDark(true);
    const systemDark = renderCover(
      settingsWith({ theme: "system", dimBookCoversInDarkMode: true }),
    );
    expect(systemDark.image.style.filter).toBe(DARK_MODE_COVER_FILTER);
    systemDark.unmount();

    stubSystemDark(false);
    const systemLight = renderCover(
      settingsWith({ theme: "system", dimBookCoversInDarkMode: true }),
    );
    expect(systemLight.image.style.filter).toBe("");
    systemLight.unmount();

    const darkBaseSettings = settingsWith({
      theme: "light",
      dimBookCoversInDarkMode: true,
    });
    darkBaseSettings.appearance.appTheme = {
      activeCustomThemeId: "theme-dark",
      customThemes: [{ id: "theme-dark", name: "Night", baseMode: "dark", colors: {} }],
    };
    const darkBase = renderCover(darkBaseSettings);
    expect(darkBase.image.style.filter).toBe(DARK_MODE_COVER_FILTER);
    darkBase.unmount();

    const lightBaseSettings = settingsWith({
      theme: "dark",
      dimBookCoversInDarkMode: true,
    });
    lightBaseSettings.appearance.appTheme = {
      activeCustomThemeId: "theme-light",
      customThemes: [{ id: "theme-light", name: "Day", baseMode: "light", colors: {} }],
    };
    const lightBase = renderCover(lightBaseSettings);
    expect(lightBase.image.style.filter).toBe("");
  });

  it("keeps tiny covers dimmed and contained while preserving caller styles", () => {
    const { image } = renderCover(settingsWith({ theme: "dark", dimBookCoversInDarkMode: true }), {
      style: { opacity: 0.5 },
    });
    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 50 });
    Object.defineProperty(image, "naturalHeight", { configurable: true, value: 70 });
    fireEvent.load(image);

    expect(image).toHaveClass("object-contain");
    expect(image.style.filter).toBe(DARK_MODE_COVER_FILTER);
    expect(image.style.opacity).toBe("0.5");
  });

  it("does not dim non-cover images in Dark mode", () => {
    render(
      <ThemeProvider settings={settingsWith({ theme: "dark", dimBookCoversInDarkMode: true })}>
        {() => <img src="tranquility-blob://art/hero.png" alt="Hero artwork" />}
      </ThemeProvider>,
    );
    expect(screen.getByRole("img", { name: "Hero artwork" }).style.filter).toBe("");
  });
});
