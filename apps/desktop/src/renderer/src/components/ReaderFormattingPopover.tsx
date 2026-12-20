import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Button,
  Card,
  ChevronDown,
  Columns2,
  Icon,
  Maximize2,
  Minimize2,
  Popover,
  SegmentedControl,
  Slider,
  Switch,
  Text,
  cn,
  resolveReaderTheme,
} from "@tranquility/design-system";
import type {
  PartialReaderFormatting,
  ReaderAlignment,
  ReaderFontFamily,
  ReaderFormatting,
  ReaderMargins,
  ReaderSurfaceTheme,
} from "@tranquility/shared";
import { type CSSProperties, type RefObject, useCallback } from "react";

export interface ReaderFormattingPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  formatting: ReaderFormatting;
  onUpdateFormatting: (patch: PartialReaderFormatting) => void;
  onResetFormatting: () => void;
}

const SURFACE_THEME_VALUES: ReadonlyArray<{
  value: ReaderSurfaceTheme;
  label: string;
}> = [
  { value: "paper", label: "Paper" },
  { value: "warm", label: "Warm" },
  { value: "obsidian", label: "Obsidian" },
];

function buildSurfaceThemeOptions(): ReadonlyArray<{
  value: ReaderSurfaceTheme;
  label: string;
  cardStyle: CSSProperties;
}> {
  return SURFACE_THEME_VALUES.map((option) => {
    const colors = resolveReaderTheme({
      formatting: { surfaceTheme: option.value, matchSystemTheme: false },
      systemPrefersDark: false,
    }).colors;
    return {
      ...option,
      cardStyle: {
        "--tq-swatch-bg": colors.pageBackground,
        "--tq-swatch-fg": colors.pageText,
        backgroundColor: "var(--tq-swatch-bg)",
        color: "var(--tq-swatch-fg)",
      } as CSSProperties,
    };
  });
}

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
  onUpdateFormatting,
  onResetFormatting,
}: ReaderFormattingPopoverProps) {
  const currentFontLabel = FONT_FAMILY_LABEL[formatting.fontFamily];
  const currentFontIndex = FONT_FAMILY_CYCLE.indexOf(formatting.fontFamily);
  const surfaceThemeOptions = buildSurfaceThemeOptions();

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

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      aria-label="Themes and Settings"
      className="tq-glass absolute right-0 top-full mt-2 z-30 w-80 max-h-[min(32rem,calc(100vh-5rem))] overflow-y-auto overscroll-contain flex flex-col gap-3"
    >
      <Slider
        label="Page Brightness"
        min={40}
        max={100}
        step={5}
        value={formatting.brightness}
        displayValue={`${formatting.brightness}%`}
        onChange={(event) => onUpdateFormatting({ brightness: Number(event.target.value) })}
      />

      <fieldset className="flex flex-col gap-gutter-xs border-0 m-0 p-0">
        <legend className="sr-only">Surface Theme</legend>
        <div className="grid grid-cols-3 gap-2">
          {surfaceThemeOptions.map((option) => {
            const isSelected = formatting.surfaceTheme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onUpdateFormatting({ surfaceTheme: option.value })}
                style={option.cardStyle}
                className={cn(
                  "flex flex-col items-center gap-0.5 py-2 rounded border transition-colors duration-state-change cursor-pointer",
                  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                  isSelected
                    ? "border-2 border-primary"
                    : "border border-outline-variant hover:border-primary/60",
                  formatting.matchSystemTheme && "opacity-65",
                )}
              >
                <span aria-hidden="true" className="font-body text-ui-md">
                  Aa
                </span>
                <span className="font-label text-label-sm font-medium">{option.label}</span>
              </button>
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
            <div className="grid grid-cols-2 p-0.5 rounded bg-surface-container">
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
          <div className="max-w-[144px] w-full min-w-0">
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

        <div className="px-3 py-2">
          <Switch
            label="Match macOS"
            checked={formatting.matchSystemTheme}
            onCheckedChange={(checked) => onUpdateFormatting({ matchSystemTheme: checked })}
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
