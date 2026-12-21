import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Button,
  Card,
  ChevronDown,
  Columns2,
  Contrast,
  Icon,
  Input,
  Maximize2,
  Minimize2,
  Popover,
  SegmentedControl,
  Slider,
  Switch,
  Text,
  cn,
  resolveReaderTheme,
  useSystemPrefersDark,
} from "@tranquility/design-system";
import type {
  AppearanceSettings,
  PartialReaderFormatting,
  ReaderAlignment,
  ReaderFontFamily,
  ReaderFormatting,
  ReaderMargins,
} from "@tranquility/shared";
import { type CSSProperties, type RefObject, useCallback, useId } from "react";

export interface ReaderFormattingPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  formatting: ReaderFormatting;
  appearance?: AppearanceSettings;
  onUpdateFormatting: (patch: PartialReaderFormatting) => void;
  onResetFormatting: () => void;
  customReaderThemeName?: string | null;
}

type ReaderThemeCardValue = "light" | "warm" | "dark" | "system";

const FONT_FAMILY_CYCLE: readonly ReaderFontFamily[] = ["gelasio", "commissioner", "red-hat-mono"];

const FONT_FAMILY_LABEL: Record<ReaderFontFamily, string> = {
  gelasio: "Gelasio",
  commissioner: "Commissioner",
  "open-dyslexic": "OpenDyslexic",
  "red-hat-mono": "Red Hat Mono",
};

const MARGIN_OPTIONS: ReadonlyArray<{
  value: ReaderMargins;
  icon: typeof AlignLeft;
  ariaLabel: string;
}> = [
  { value: "tight", icon: Minimize2, ariaLabel: "Tight" },
  { value: "standard", icon: Columns2, ariaLabel: "Standard" },
  { value: "wide", icon: Maximize2, ariaLabel: "Wide" },
];

const ALIGNMENT_OPTIONS: ReadonlyArray<{
  value: ReaderAlignment;
  icon: typeof AlignLeft;
  ariaLabel: string;
}> = [
  { value: "left", icon: AlignLeft, ariaLabel: "Left" },
  { value: "center", icon: AlignCenter, ariaLabel: "Center" },
  { value: "right", icon: AlignRight, ariaLabel: "Right" },
];

const MIN_FONT_SIZE_PX = 12;
const MAX_FONT_SIZE_PX = 32;

/**
 * Floating glass Themes and Settings popover for live Reading Room typography and layout controls.
 */
export function ReaderFormattingPopover({
  open,
  onOpenChange,
  anchorRef,
  formatting,
  appearance,
  onUpdateFormatting,
  onResetFormatting,
  customReaderThemeName = null,
}: ReaderFormattingPopoverProps) {
  const themeGroupName = useId();
  const systemPrefersDark = useSystemPrefersDark();
  const hasCustomTheme = Boolean(customReaderThemeName);
  const currentFontLabel = FONT_FAMILY_LABEL[formatting.fontFamily];
  const currentFontIndex = FONT_FAMILY_CYCLE.indexOf(formatting.fontFamily);

  const cycleFont = useCallback(() => {
    const next =
      FONT_FAMILY_CYCLE[(currentFontIndex + 1) % FONT_FAMILY_CYCLE.length] ?? FONT_FAMILY_CYCLE[0];
    if (next) {
      onUpdateFormatting({ fontFamily: next });
    }
  }, [currentFontIndex, onUpdateFormatting]);

  const adjustFontSize = (delta: -1 | 1) => {
    const next = Math.min(
      MAX_FONT_SIZE_PX,
      Math.max(MIN_FONT_SIZE_PX, formatting.fontSizePx + delta),
    );
    if (next !== formatting.fontSizePx) {
      onUpdateFormatting({ fontSizePx: next });
    }
  };

  const warmOverride = !formatting.matchSystemTheme && formatting.surfaceTheme === "warm";
  const activeThemeCard: ReaderThemeCardValue = warmOverride
    ? "warm"
    : formatting.matchSystemTheme
      ? "system"
      : formatting.surfaceTheme === "obsidian"
        ? "dark"
        : "light";
  const lightPreview = resolveReaderTheme({
    appearance,
    formatting: { surfaceTheme: "paper", matchSystemTheme: false },
    systemPrefersDark: false,
  });
  const darkPreview = resolveReaderTheme({
    appearance,
    formatting: { surfaceTheme: "obsidian", matchSystemTheme: false },
    systemPrefersDark: false,
  });
  const systemPreview = resolveReaderTheme({
    appearance,
    formatting: { surfaceTheme: "paper", matchSystemTheme: true },
    systemPrefersDark,
  });
  const warmPreview = resolveReaderTheme({
    formatting: { surfaceTheme: "warm", matchSystemTheme: false },
    systemPrefersDark: false,
  });
  const themeCards: ReadonlyArray<{
    value: ReaderThemeCardValue;
    label: string;
    customName: string | null;
    colors: typeof lightPreview.colors;
  }> = [
    {
      value: "light",
      label: "Light",
      customName: lightPreview.activeCustomTheme?.name ?? null,
      colors: lightPreview.colors,
    },
    {
      value: "warm",
      label: "Warm",
      customName: null,
      colors: warmPreview.colors,
    },
    {
      value: "dark",
      label: "Dark",
      customName: darkPreview.activeCustomTheme?.name ?? null,
      colors: darkPreview.colors,
    },
    {
      value: "system",
      label: "System",
      customName: systemPreview.activeCustomTheme?.name ?? null,
      colors: systemPreview.colors,
    },
  ];

  const selectThemeCard = (value: ReaderThemeCardValue) => {
    switch (value) {
      case "light":
        onUpdateFormatting({ surfaceTheme: "paper", matchSystemTheme: false });
        return;
      case "warm":
        onUpdateFormatting({ surfaceTheme: "warm", matchSystemTheme: false });
        return;
      case "dark":
        onUpdateFormatting({ surfaceTheme: "obsidian", matchSystemTheme: false });
        return;
      case "system":
        onUpdateFormatting({ matchSystemTheme: true });
        return;
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      aria-label="Themes and Settings"
      className="tq-glass absolute right-0 top-full mt-2 z-30 w-80 max-h-(--tq-layout-popover-max-height-md) overflow-y-auto overscroll-contain flex flex-col gap-3"
    >
      <Slider
        label="Page Brightness"
        aria-label="Page Brightness"
        min={40}
        max={100}
        step={5}
        value={formatting.brightness}
        displayValue={`${formatting.brightness}%`}
        onChange={(event) => onUpdateFormatting({ brightness: Number(event.target.value) })}
      />

      {hasCustomTheme ? (
        <div
          data-testid="custom-reader-theme-banner"
          className="px-2.5 py-1.5 rounded-default bg-primary/10 border border-primary/30 flex items-center justify-between gap-2"
        >
          <span className="font-label text-label-md font-medium text-on-surface truncate">
            {`Custom Reader Theme: ${customReaderThemeName}`}
          </span>
        </div>
      ) : null}

      <fieldset className="border-0 m-0 p-0">
        <legend className="sr-only">Reader themes</legend>
        <div role="radiogroup" aria-label="Reader themes" className="grid grid-cols-4 gap-1.5">
          {themeCards.map((card) => {
            const isSelected = activeThemeCard === card.value;
            const cardStyle = {
              "--tq-swatch-bg": card.colors.pageBackground,
              "--tq-swatch-fg": card.colors.pageText,
              backgroundColor: "var(--tq-swatch-bg)",
              color: "var(--tq-swatch-fg)",
            } as CSSProperties;
            return (
              <label
                key={card.value}
                htmlFor={`reader-surface-theme-${card.value}`}
                style={cardStyle}
                className={cn(
                  "relative min-w-0 flex flex-col items-center gap-0.5 py-2 px-1 rounded-default border transition-colors duration-state-change cursor-pointer",
                  "focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-primary",
                  isSelected
                    ? "border-2 border-primary"
                    : "border border-outline-variant hover:border-primary/60",
                )}
              >
                <Input
                  id={`reader-surface-theme-${card.value}`}
                  type="radio"
                  name={themeGroupName}
                  value={card.value}
                  checked={isSelected}
                  aria-checked={isSelected}
                  style={cardStyle}
                  onChange={() => selectThemeCard(card.value)}
                  className="sr-only"
                />
                {card.value === "system" ? (
                  <Icon icon={Contrast} size="xs" aria-hidden="true" className="leading-none" />
                ) : (
                  <span aria-hidden="true" className="font-body text-ui-md leading-none">
                    Aa
                  </span>
                )}
                <span className="font-label text-label-md font-medium">{card.label}</span>
                {card.customName ? (
                  <span className="max-w-full truncate font-ui text-label-sm leading-none">
                    {card.customName}
                  </span>
                ) : null}
              </label>
            );
          })}
        </div>
      </fieldset>

      <Card
        as="div"
        variant="nested"
        className="shrink-0 p-0 bg-surface-container-lowest/90 divide-y divide-outline-variant/50 overflow-hidden"
      >
        <div className="px-3 py-2 flex items-center justify-between gap-2">
          <Text as="span" variant="label-md" className="font-ui text-ui-md font-normal">
            Font
          </Text>
          <Button
            variant="utility"
            size="sm"
            className="px-2 py-0.5 gap-1 text-on-surface-variant"
            aria-label={`Font: ${currentFontLabel}`}
            onClick={cycleFont}
          >
            <span>{currentFontLabel}</span>
            <Icon icon={ChevronDown} size="xs" />
          </Button>
        </div>

        <div className="px-3 py-2 flex items-center justify-between gap-2">
          <Text as="span" variant="label-md" className="font-ui text-ui-md font-normal shrink-0">
            Text Size
          </Text>
          <div className="flex items-center gap-2">
            <span className="font-mono text-mono-sm tabular-nums text-primary">
              {formatting.fontSizePx} px
            </span>
            <div className="grid grid-cols-2 p-0.5 rounded-default bg-surface-container">
              <Button
                variant="utility"
                size="sm"
                aria-label="Decrease font size (A-)"
                title="Smaller text"
                disabled={formatting.fontSizePx <= MIN_FONT_SIZE_PX}
                onClick={() => adjustFontSize(-1)}
                className="w-7 h-6 px-0 py-0 rounded-sm"
              >
                <span className="font-body text-label-sm font-medium">A</span>
              </Button>
              <Button
                variant="utility"
                size="sm"
                aria-label="Increase font size (A+)"
                title="Larger text"
                disabled={formatting.fontSizePx >= MAX_FONT_SIZE_PX}
                onClick={() => adjustFontSize(1)}
                className="w-7 h-6 px-0 py-0 rounded-sm"
              >
                <span className="font-body text-ui-md font-medium">A</span>
              </Button>
            </div>
          </div>
        </div>

        <div className="px-3 py-2 flex justify-end">
          <div
            data-testid="line-spacing-slider-row"
            className="max-w-(--tq-layout-popover-formatting-slider-width) w-full min-w-0"
          >
            <Slider
              label="Line Spacing"
              min={1.35}
              max={2.1}
              step={0.05}
              value={formatting.lineHeight}
              displayValue={formatting.lineHeight.toFixed(2)}
              onChange={(event) => onUpdateFormatting({ lineHeight: Number(event.target.value) })}
            />
          </div>
        </div>

        <div className="px-3 py-2 flex items-center justify-between gap-2">
          <Text as="span" variant="label-md" className="font-ui text-ui-md font-normal">
            Margins
          </Text>
          <SegmentedControl
            aria-label="Margins"
            size="sm"
            value={formatting.margins}
            onChange={(margins) => onUpdateFormatting({ margins })}
            options={MARGIN_OPTIONS.map((option) => ({
              value: option.value,
              label: <Icon icon={option.icon} size="xs" />,
              "aria-label": option.ariaLabel,
            }))}
          />
        </div>

        <div className="px-3 py-2 flex items-center justify-between gap-2">
          <Text as="span" variant="label-md" className="font-ui text-ui-md font-normal">
            Alignment
          </Text>
          <SegmentedControl
            aria-label="Alignment"
            size="sm"
            value={formatting.alignment}
            onChange={(alignment) => onUpdateFormatting({ alignment })}
            options={ALIGNMENT_OPTIONS.map((option) => ({
              value: option.value,
              label: <Icon icon={option.icon} size="xs" />,
              "aria-label": option.ariaLabel,
            }))}
          />
        </div>

        <div className="px-3 py-2">
          <Switch
            label="Page Numbers"
            checked={formatting.showPageNumbers}
            onCheckedChange={(checked) => onUpdateFormatting({ showPageNumbers: checked })}
          />
        </div>

        <div className="px-3 py-2">
          <Switch
            label="Zen Mode"
            checked={formatting.zenMode}
            onCheckedChange={(checked) => onUpdateFormatting({ zenMode: checked })}
          />
        </div>
      </Card>

      <div className="flex items-center justify-center">
        <Button variant="utility" size="sm" onClick={onResetFormatting}>
          Reset to Defaults
        </Button>
      </div>
    </Popover>
  );
}
