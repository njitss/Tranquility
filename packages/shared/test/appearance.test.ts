import { describe, expect, it } from "vitest";
import {
  APP_THEME_ROLE_KEYS,
  AppSettingsSchema,
  AppThemeLibrarySchema,
  AppearanceSettingsSchema,
  CustomAppThemeSchema,
  CustomReaderThemeSchema,
  DEFAULT_APPEARANCE_SETTINGS,
  DEFAULT_APP_SETTINGS,
  DEFAULT_THEME_SLOT_ID,
  HexColorSchema,
  PartialAppearanceSettingsSchema,
  READER_THEME_ROLE_KEYS,
  ReaderThemeLibrarySchema,
  compositeHexColor,
  contrastRatio,
  generateCustomThemeId,
  normalizeHexColor,
  parseHexColor,
  pickContrastingTextColor,
  relativeLuminance,
  repairAppearanceSettings,
  resolveActiveCustomTheme,
  resolveActiveThemeSelection,
  resolveNativeThemeSource,
  withAlpha,
} from "../src/index.js";

describe("shared color helpers", () => {
  it("validates and normalizes strict hex colors", () => {
    expect(HexColorSchema.parse("#59aBcD".toLowerCase())).toBe("#59abcd");
    expect(HexColorSchema.safeParse("#59aBcD").success).toBe(false);
    expect(HexColorSchema.safeParse("#abc").success).toBe(false);
    expect(HexColorSchema.safeParse("#59abcd80").success).toBe(false);
    expect(HexColorSchema.safeParse("rgb(1, 2, 3)").success).toBe(false);
    expect(HexColorSchema.safeParse("url(#x)").success).toBe(false);

    expect(normalizeHexColor("  #59ABCD ")).toBe("#59abcd");
    expect(normalizeHexColor("#59abcd")).toBe("#59abcd");
    expect(normalizeHexColor("#abd")).toBeNull();
    expect(normalizeHexColor("red")).toBeNull();
    expect(normalizeHexColor("#59abcd;")).toBeNull();

    expect(parseHexColor("#59abcd")).toEqual({ r: 89, g: 171, b: 205 });
    expect(parseHexColor("#59ABCD")).toEqual({ r: 89, g: 171, b: 205 });
    expect(parseHexColor("not-hex")).toBeNull();
  });

  it("computes compositing, relative luminance, WCAG contrast ratios, and contrasting text", () => {
    expect(compositeHexColor("#ffffff", "#000000", 0.25)).toBe("#404040");
    expect(compositeHexColor("#000000", "#ffffff", 0)).toBe("#ffffff");
    expect(compositeHexColor("#000000", "#ffffff", 1)).toBe("#000000");
    expect(withAlpha("#597d58", 0.86)).toBe("rgba(89, 125, 88, 0.86)");

    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 5);
    expect(relativeLuminance("#808080")).toBeGreaterThan(0.2);
    expect(relativeLuminance("#808080")).toBeLessThan(0.25);

    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 5);
    expect(contrastRatio("#59abcd", "#ffffff")).toBeGreaterThan(1);

    expect(pickContrastingTextColor("#000000")).toBe("#ffffff");
    expect(pickContrastingTextColor("#ffffff")).toBe("#000000");
    expect(pickContrastingTextColor("#f5f5f5")).toBe("#000000");
  });
});

describe("shared appearance schemas", () => {
  it("defaults appearance, both theme libraries, and custom theme fields", () => {
    expect(DEFAULT_APP_SETTINGS.appearance).toEqual(DEFAULT_APPEARANCE_SETTINGS);
    expect(DEFAULT_APPEARANCE_SETTINGS).toEqual({
      appTheme: { activeCustomThemeId: null, customThemes: [] },
      readerTheme: { activeCustomThemeId: null, customThemes: [] },
      dimBookCoversInDarkMode: 30,
    });

    const legacy = AppSettingsSchema.parse({ general: { theme: "dark" } });
    expect(legacy.general.theme).toBe("dark");
    expect(legacy.appearance).toEqual(DEFAULT_APPEARANCE_SETTINGS);
    expect(
      AppearanceSettingsSchema.parse({ dimBookCoversInDarkMode: 55 }).dimBookCoversInDarkMode,
    ).toBe(55);
    expect(
      AppearanceSettingsSchema.parse({ dimBookCoversInDarkMode: true }).dimBookCoversInDarkMode,
    ).toBe(30);
    expect(
      AppearanceSettingsSchema.parse({ dimBookCoversInDarkMode: false }).dimBookCoversInDarkMode,
    ).toBe(0);
    expect(AppearanceSettingsSchema.safeParse({ dimBookCoversInDarkMode: 101 }).success).toBe(
      false,
    );

    const parsed = AppearanceSettingsSchema.parse({
      appTheme: {
        activeCustomThemeId: "theme-1",
        customThemes: [
          {
            id: "theme-1",
            name: "  Cozy Evening  ",
            colors: { accent: "#59ab58" },
          },
        ],
      },
    });
    expect(parsed.appTheme.activeCustomThemeId).toBe("theme-1");
    expect(parsed.appTheme.customThemes[0]).toEqual({
      id: "theme-1",
      name: "Cozy Evening",
      baseMode: "standard",
      colors: { accent: "#59ab58" },
    });
    expect(parsed.readerTheme).toEqual({ activeCustomThemeId: null, customThemes: [] });
  });

  it("defines separate app and reader role maps and rejects unknown roles or unsafe values", () => {
    expect(APP_THEME_ROLE_KEYS).toEqual([
      "accent",
      "background",
      "cardSurface",
      "primaryText",
      "mutedText",
      "selection",
    ]);
    expect(READER_THEME_ROLE_KEYS).toEqual([
      "pageBackground",
      "pageText",
      "mutedText",
      "selection",
    ]);

    expect(
      CustomAppThemeSchema.parse({
        id: "app-1",
        name: "Calm",
        baseMode: "dark",
        colors: {
          accent: "#123abc",
          background: "#111111",
          cardSurface: "#222222",
          primaryText: "#eeeeee",
          mutedText: "#aaaaaa",
          selection: "#334455",
        },
      }).colors,
    ).toMatchObject({ accent: "#123abc", cardSurface: "#222222" });

    expect(
      CustomReaderThemeSchema.parse({
        id: "reader-1",
        name: "Paper",
        colors: { pageBackground: "#fefefc", pageText: "#1d1d1f" },
      }),
    ).toMatchObject({ baseMode: "standard", colors: { pageBackground: "#fefefc" } });

    for (const bad of [
      { id: "x", name: "Bad", colors: { accent: "#ABCDEF" } },
      { id: "x", name: "Bad", colors: { accent: "#abc" } },
      { id: "x", name: "Bad", colors: { accent: "rgb(0,0,0)" } },
      { id: "x", name: "Bad", colors: { accent: "url(https://example.com/a.png)" } },
      { id: "x", name: "Bad", colors: { rawCss: "#000000" } },
      { id: "x", name: "Bad", baseMode: "system" },
    ]) {
      expect(CustomAppThemeSchema.safeParse(bad).success).toBe(false);
    }
    expect(
      CustomReaderThemeSchema.safeParse({ id: "x", name: "Bad", colors: { accent: "#000000" } })
        .success,
    ).toBe(false);
  });

  it("enforces trimmed 1-40 code point theme names and case-insensitive uniqueness per kind", () => {
    const createTheme = (name: string, id = `id-${name}`) => ({ id, name, colors: {} });
    expect(
      AppThemeLibrarySchema.parse({
        customThemes: [createTheme("  Cozy  "), createTheme("Other", "other")],
      }).customThemes.map((theme) => theme.name),
    ).toEqual(["Cozy", "Other"]);

    expect(AppThemeLibrarySchema.safeParse({ customThemes: [createTheme("   ")] }).success).toBe(
      false,
    );
    expect(
      AppThemeLibrarySchema.safeParse({
        customThemes: [createTheme("😀".repeat(40))],
      }).success,
    ).toBe(true);
    expect(
      AppThemeLibrarySchema.safeParse({
        customThemes: [createTheme("😀".repeat(41))],
      }).success,
    ).toBe(false);
    expect(
      AppThemeLibrarySchema.safeParse({
        customThemes: [createTheme("Line\nBreak")],
      }).success,
    ).toBe(false);
    expect(
      AppThemeLibrarySchema.safeParse({
        customThemes: [createTheme("Cozy"), createTheme(" cozy ", "id-2")],
      }).success,
    ).toBe(false);
    expect(
      ReaderThemeLibrarySchema.safeParse({
        customThemes: [createTheme("Cozy"), createTheme(" cozy ", "id-2")],
      }).success,
    ).toBe(false);
    expect(
      AppearanceSettingsSchema.safeParse({
        appTheme: { customThemes: [createTheme("Shared Name", "app-id")] },
        readerTheme: { customThemes: [createTheme("shared name", "reader-id")] },
      }).success,
    ).toBe(true);
  });

  it("resolves active single themes, ignores dangling IDs, and derives native theme source from mode or single override", () => {
    const theme = {
      id: "theme-1",
      name: "Calm",
      baseMode: "standard" as const,
      colors: {},
    };
    const readerTheme = {
      id: "reader-1",
      name: "Fog",
      baseMode: "dark" as const,
      colors: {},
    };
    const appearance = AppearanceSettingsSchema.parse({
      appTheme: { activeCustomThemeId: "theme-1", customThemes: [theme] },
      readerTheme: { activeCustomThemeId: "reader-1", customThemes: [readerTheme] },
    });
    expect(resolveActiveCustomTheme(appearance.appTheme, { mode: "dark" })).toEqual(theme);
    expect(resolveActiveCustomTheme(appearance.readerTheme, { mode: "light" })).toEqual(
      readerTheme,
    );
    expect(
      resolveActiveCustomTheme({
        activeCustomThemeId: "missing",
        customThemes: [theme],
      }),
    ).toBeNull();

    expect(
      resolveNativeThemeSource({
        general: { theme: "system" },
        appearance,
      }),
    ).toBe("light");
    expect(
      resolveNativeThemeSource({
        general: { theme: "light" },
        appearance: {
          appTheme: {
            activeCustomThemeId: "dark-custom",
            customThemes: [{ id: "dark-custom", name: "Night", baseMode: "dark", colors: {} }],
          },
          readerTheme: { activeCustomThemeId: null, customThemes: [] },
        },
      }),
    ).toBe("dark");
    expect(
      resolveNativeThemeSource({
        general: { theme: "dark" },
        appearance: DEFAULT_APPEARANCE_SETTINGS,
      }),
    ).toBe("dark");
    expect(
      resolveNativeThemeSource({
        general: { theme: "system" },
        appearance: {
          appTheme: { activeCustomThemeId: "missing", customThemes: [] },
          readerTheme: { activeCustomThemeId: null, customThemes: [] },
        },
      }),
    ).toBe("system");
  });

  it("resolves Light/Dark/System modes through their theme slots and treats missing or dangling slots as defaults", () => {
    const light = {
      id: "theme-light",
      name: "Day",
      baseMode: "light" as const,
      colors: {},
    };
    const dark = {
      id: "theme-dark",
      name: "Night",
      baseMode: "dark" as const,
      colors: {},
    };
    const pairLibrary = AppThemeLibrarySchema.parse({
      selectionMode: "pair",
      lightCustomThemeId: "theme-light",
      darkCustomThemeId: "theme-dark",
      customThemes: [light, dark],
    });
    expect(resolveActiveThemeSelection(pairLibrary, { mode: "light" })).toEqual({
      kind: "custom",
      theme: light,
      slot: "light",
    });
    expect(resolveActiveThemeSelection(pairLibrary, { mode: "dark" })).toEqual({
      kind: "custom",
      theme: dark,
      slot: "dark",
    });
    expect(
      resolveActiveThemeSelection(pairLibrary, { mode: "system", systemPrefersDark: false }),
    ).toEqual({ kind: "custom", theme: light, slot: "light" });
    expect(
      resolveActiveThemeSelection(pairLibrary, { mode: "system", systemPrefersDark: true }),
    ).toEqual({ kind: "custom", theme: dark, slot: "dark" });

    const danglingLight = {
      selectionMode: "pair" as const,
      lightCustomThemeId: "missing",
      darkCustomThemeId: "theme-dark",
      customThemes: [light, dark],
    };
    expect(resolveActiveThemeSelection(danglingLight, { mode: "light" })).toEqual({
      kind: "default",
      theme: null,
      slot: "light",
    });
    expect(resolveActiveCustomTheme(danglingLight, { mode: "light" })).toBeNull();
    expect(resolveActiveThemeSelection(danglingLight, { mode: "dark" })).toEqual({
      kind: "custom",
      theme: dark,
      slot: "dark",
    });

    const nullSlots = {
      selectionMode: "pair" as const,
      lightCustomThemeId: null,
      darkCustomThemeId: null,
      customThemes: [light, dark],
    };
    expect(resolveActiveThemeSelection(nullSlots, { mode: "light" })).toEqual({
      kind: "default",
      theme: null,
      slot: "light",
    });
    expect(resolveActiveThemeSelection(nullSlots, { mode: "dark" })).toEqual({
      kind: "default",
      theme: null,
      slot: "dark",
    });
    expect(
      resolveActiveThemeSelection(nullSlots, { mode: "system", systemPrefersDark: true }),
    ).toEqual({ kind: "default", theme: null, slot: "dark" });

    const defaultPair = {
      selectionMode: "pair" as const,
      lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
      darkCustomThemeId: DEFAULT_THEME_SLOT_ID,
      customThemes: [light, dark],
    };
    expect(resolveActiveThemeSelection(defaultPair, { mode: "light" })).toEqual({
      kind: "default",
      theme: null,
      slot: "light",
    });
    expect(resolveActiveThemeSelection(defaultPair, { mode: "dark" })).toEqual({
      kind: "default",
      theme: null,
      slot: "dark",
    });
    expect(
      resolveActiveThemeSelection(
        {
          selectionMode: "pair",
          lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
          darkCustomThemeId: null,
          customThemes: [],
        },
        { mode: "dark" },
      ),
    ).toEqual({ kind: "default", theme: null, slot: "dark" });
  });

  it("treats Single Theme as a forced override while preserving dormant pair selections", () => {
    const light = { id: "theme-light", name: "Day", baseMode: "light" as const, colors: {} };
    const dark = { id: "theme-dark", name: "Night", baseMode: "dark" as const, colors: {} };
    const singleOverride = {
      selectionMode: "single" as const,
      activeCustomThemeId: light.id,
      lightCustomThemeId: light.id,
      darkCustomThemeId: dark.id,
      customThemes: [light, dark],
    };
    for (const mode of ["light", "dark", "system"] as const) {
      expect(
        resolveActiveThemeSelection(singleOverride, { mode, systemPrefersDark: true }),
      ).toEqual({ kind: "custom", theme: light, slot: null });
    }

    const singleWithoutOverride = {
      ...singleOverride,
      activeCustomThemeId: null,
    };
    expect(resolveActiveThemeSelection(singleWithoutOverride, { mode: "light" })).toEqual({
      kind: "custom",
      theme: light,
      slot: "light",
    });
    expect(resolveActiveThemeSelection(singleWithoutOverride, { mode: "dark" })).toEqual({
      kind: "custom",
      theme: dark,
      slot: "dark",
    });
    expect(
      resolveActiveThemeSelection(singleWithoutOverride, {
        mode: "system",
        systemPrefersDark: true,
      }),
    ).toEqual({ kind: "custom", theme: dark, slot: "dark" });

    expect(
      resolveActiveThemeSelection(
        { activeCustomThemeId: null, customThemes: [light, dark] },
        { mode: "light" },
      ),
    ).toEqual({ kind: "none", theme: null, slot: null });
  });

  it("derives native theme source from explicit mode, System mode, or active single override", () => {
    const light = { id: "theme-light", name: "Day", baseMode: "light" as const, colors: {} };
    const dark = { id: "theme-dark", name: "Night", baseMode: "dark" as const, colors: {} };
    const pairLibrary = {
      selectionMode: "pair" as const,
      lightCustomThemeId: light.id,
      darkCustomThemeId: dark.id,
      customThemes: [light, dark],
    };
    expect(
      resolveNativeThemeSource({
        general: { theme: "light" },
        appearance: {
          appTheme: pairLibrary,
          readerTheme: { activeCustomThemeId: null, customThemes: [] },
        },
      }),
    ).toBe("light");
    expect(
      resolveNativeThemeSource({
        general: { theme: "dark" },
        appearance: {
          appTheme: pairLibrary,
          readerTheme: pairLibrary,
        },
      }),
    ).toBe("dark");
    expect(
      resolveNativeThemeSource({
        general: { theme: "system" },
        appearance: {
          appTheme: pairLibrary,
          readerTheme: { activeCustomThemeId: null, customThemes: [] },
        },
      }),
    ).toBe("system");
    expect(
      resolveNativeThemeSource({
        general: { theme: "light" },
        appearance: {
          appTheme: {
            activeCustomThemeId: dark.id,
            customThemes: [dark],
          },
          readerTheme: { activeCustomThemeId: null, customThemes: [] },
        },
      }),
    ).toBe("dark");
    expect(
      resolveNativeThemeSource({
        general: { theme: "dark" },
        appearance: {
          appTheme: {
            activeCustomThemeId: light.id,
            customThemes: [light],
          },
          readerTheme: { activeCustomThemeId: null, customThemes: [] },
        },
      }),
    ).toBe("light");
  });

  it("requires complete library objects in partial appearance updates", () => {
    expect(
      PartialAppearanceSettingsSchema.safeParse({
        appTheme: { activeCustomThemeId: "theme-1" },
      }).success,
    ).toBe(false);
    expect(
      PartialAppearanceSettingsSchema.safeParse({ appTheme: { customThemes: [] } }).success,
    ).toBe(false);
    expect(
      PartialAppearanceSettingsSchema.safeParse({
        readerTheme: { activeCustomThemeId: null },
      }).success,
    ).toBe(false);
    expect(
      PartialAppearanceSettingsSchema.safeParse({ readerTheme: { customThemes: [] } }).success,
    ).toBe(false);
    expect(
      PartialAppearanceSettingsSchema.parse({
        appTheme: { activeCustomThemeId: null, customThemes: [] },
      }),
    ).toEqual({ appTheme: { activeCustomThemeId: null, customThemes: [] } });
    expect(PartialAppearanceSettingsSchema.parse({ dimBookCoversInDarkMode: 0 })).toEqual({
      dimBookCoversInDarkMode: 0,
    });
    expect(PartialAppearanceSettingsSchema.parse({ dimBookCoversInDarkMode: 65 })).toEqual({
      dimBookCoversInDarkMode: 65,
    });
    expect(
      PartialAppearanceSettingsSchema.safeParse({ dimBookCoversInDarkMode: "yes" }).success,
    ).toBe(false);
    expect(
      PartialAppearanceSettingsSchema.safeParse({ dimBookCoversInDarkMode: 101 }).success,
    ).toBe(false);
    expect(PartialAppearanceSettingsSchema.safeParse({ dimBookCoversInDarkMode: -1 }).success).toBe(
      false,
    );
  });

  it("defaults, preserves, and repairs the dark-mode cover dimming preference", () => {
    const validThemes = {
      appTheme: { activeCustomThemeId: null, customThemes: [] },
      readerTheme: { activeCustomThemeId: null, customThemes: [] },
    };

    const missing = repairAppearanceSettings(validThemes);
    expect(missing.repaired).toBe(false);
    expect(missing.appearance.dimBookCoversInDarkMode).toBe(30);

    const custom = repairAppearanceSettings({
      ...validThemes,
      dimBookCoversInDarkMode: 55,
    });
    expect(custom.repaired).toBe(false);
    expect(custom.appearance.dimBookCoversInDarkMode).toBe(55);

    const legacyEnabled = repairAppearanceSettings({
      ...validThemes,
      dimBookCoversInDarkMode: true,
    });
    expect(legacyEnabled.repaired).toBe(false);
    expect(legacyEnabled.appearance.dimBookCoversInDarkMode).toBe(30);

    const legacyDisabled = repairAppearanceSettings({
      ...validThemes,
      dimBookCoversInDarkMode: false,
    });
    expect(legacyDisabled.repaired).toBe(false);
    expect(legacyDisabled.appearance.dimBookCoversInDarkMode).toBe(0);

    const malformed = repairAppearanceSettings({
      ...validThemes,
      dimBookCoversInDarkMode: "no",
    });
    expect(malformed.repaired).toBe(true);
    expect(malformed.appearance.dimBookCoversInDarkMode).toBe(30);
    expect(malformed.appearance.appTheme).toEqual(validThemes.appTheme);

    const outOfRange = repairAppearanceSettings({
      ...validThemes,
      dimBookCoversInDarkMode: 101,
    });
    expect(outOfRange.repaired).toBe(true);
    expect(outOfRange.appearance.dimBookCoversInDarkMode).toBe(30);

    const unknownKey = repairAppearanceSettings({
      ...validThemes,
      unexpectedSetting: true,
    });
    expect(unknownKey.repaired).toBe(true);
    expect(unknownKey.appearance.dimBookCoversInDarkMode).toBe(30);
  });

  it("generates stable prefixed local custom theme IDs", () => {
    expect(generateCustomThemeId("app", () => "uuid-1")).toBe("theme-app-uuid-1");
    expect(generateCustomThemeId("reader", () => "uuid-2")).toBe("theme-reader-uuid-2");
  });

  it("repairs invalid persisted appearance per kind without discarding unrelated settings", () => {
    const validReader = {
      activeCustomThemeId: null,
      customThemes: [
        { id: "r1", name: "Reader", baseMode: "dark", colors: { pageText: "#eeeeee" } },
      ],
    };
    const repaired = repairAppearanceSettings({
      appTheme: {
        activeCustomThemeId: "theme-1",
        customThemes: [{ id: "theme-1", name: "Bad", colors: { accent: "#ABCDEF" } }],
      },
      readerTheme: validReader,
    });
    expect(repaired.repaired).toBe(true);
    expect(repaired.appearance.appTheme).toEqual(DEFAULT_APPEARANCE_SETTINGS.appTheme);
    expect(repaired.appearance.readerTheme).toEqual(validReader);

    const dangling = repairAppearanceSettings({
      appTheme: {
        activeCustomThemeId: "missing",
        customThemes: [{ id: "kept", name: "Kept", baseMode: "light", colors: {} }],
      },
      readerTheme: DEFAULT_APPEARANCE_SETTINGS.readerTheme,
    });
    expect(dangling.repaired).toBe(true);
    expect(dangling.appearance.appTheme.activeCustomThemeId).toBeNull();
    expect(dangling.appearance.appTheme.customThemes).toHaveLength(1);

    const danglingPair = repairAppearanceSettings({
      appTheme: {
        selectionMode: "pair",
        lightCustomThemeId: "missing-light",
        darkCustomThemeId: "missing-dark",
        customThemes: [
          { id: "day", name: "Day", baseMode: "light", colors: {} },
          { id: "night", name: "Night", baseMode: "dark", colors: {} },
        ],
      },
      readerTheme: DEFAULT_APPEARANCE_SETTINGS.readerTheme,
    });
    expect(danglingPair.repaired).toBe(true);
    expect(danglingPair.appearance.appTheme).toMatchObject({
      selectionMode: "pair",
      lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
      darkCustomThemeId: DEFAULT_THEME_SLOT_ID,
      customThemes: [
        { id: "day", name: "Day", baseMode: "light", colors: {} },
        { id: "night", name: "Night", baseMode: "dark", colors: {} },
      ],
    });

    const defaultSlots = repairAppearanceSettings({
      appTheme: {
        selectionMode: "pair",
        lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
        darkCustomThemeId: "night",
        customThemes: [{ id: "night", name: "Night", baseMode: "dark", colors: {} }],
      },
      readerTheme: {
        selectionMode: "pair",
        lightCustomThemeId: "missing-light",
        darkCustomThemeId: DEFAULT_THEME_SLOT_ID,
        customThemes: [{ id: "day", name: "Day", baseMode: "light", colors: {} }],
      },
    });
    expect(defaultSlots.repaired).toBe(true);
    expect(defaultSlots.appearance.appTheme).toMatchObject({
      selectionMode: "pair",
      lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
      darkCustomThemeId: "night",
      customThemes: [{ id: "night" }],
    });
    expect(defaultSlots.appearance.readerTheme).toMatchObject({
      selectionMode: "pair",
      lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
      darkCustomThemeId: DEFAULT_THEME_SLOT_ID,
      customThemes: [{ id: "day" }],
    });

    const cleanDefaults = repairAppearanceSettings({
      appTheme: {
        selectionMode: "pair",
        lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
        darkCustomThemeId: DEFAULT_THEME_SLOT_ID,
        customThemes: [],
      },
      readerTheme: {
        activeCustomThemeId: null,
        selectionMode: "pair",
        lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
        darkCustomThemeId: "missing-dark",
        customThemes: [{ id: "night", name: "Night", baseMode: "dark", colors: {} }],
      },
    });
    expect(cleanDefaults.repaired).toBe(true);
    expect(cleanDefaults.appearance.appTheme).toMatchObject({
      selectionMode: "pair",
      lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
      darkCustomThemeId: DEFAULT_THEME_SLOT_ID,
      customThemes: [],
    });
    expect(cleanDefaults.appearance.readerTheme).toMatchObject({
      lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
      darkCustomThemeId: DEFAULT_THEME_SLOT_ID,
    });

    const missing = repairAppearanceSettings(undefined);
    expect(missing.repaired).toBe(false);
    expect(missing.appearance).toEqual(DEFAULT_APPEARANCE_SETTINGS);

    const malformed = repairAppearanceSettings("not-an-object");
    expect(malformed.repaired).toBe(true);
    expect(malformed.appearance).toEqual(DEFAULT_APPEARANCE_SETTINGS);
  });
});
