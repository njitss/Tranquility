import {
  Button,
  Field,
  FieldLabel,
  Popover,
  SegmentedControl,
  Select,
  Slider,
  Stepper,
  Switch,
  Text,
  cn,
} from "@tranquility/design-system";
import type {
  PartialReaderFormatting,
  ReaderFontFamily,
  ReaderFontWeight,
  ReaderFormatting,
  ReaderMargins,
  ReaderSurfaceTheme,
} from "@tranquility/shared";
import { type RefObject, useId } from "react";

export interface ReaderFormattingPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  formatting: ReaderFormatting;
  onUpdateFormatting: (patch: PartialReaderFormatting) => void;
  onResetFormatting: () => void;
}

const SURFACE_THEME_OPTIONS: ReadonlyArray<{
  value: ReaderSurfaceTheme;
  label: string;
  swatchClass: string;
}> = [
  {
    value: "paper",
    label: "Paper",
    swatchClass: "bg-[#FEFEFC] text-[#1D1D1F] border-outline-variant",
  },
  {
    value: "warm",
    label: "Warm",
    swatchClass: "bg-[#EFEAD6] text-[#242524] border-[#D8D0B8]",
  },
  {
    value: "obsidian",
    label: "Obsidian",
    swatchClass: "bg-[#242524] text-[#F4F0E6] border-outline-variant",
  },
];

const FONT_FAMILY_OPTIONS: ReadonlyArray<{ value: ReaderFontFamily; label: string }> = [
  { value: "gelasio", label: "Gelasio" },
  { value: "commissioner", label: "Commissioner" },
  { value: "open-dyslexic", label: "OpenDyslexic" },
  { value: "red-hat-mono", label: "Red Hat Mono" },
];

const FONT_WEIGHT_OPTIONS: ReadonlyArray<{ value: ReaderFontWeight; label: string }> = [
  { value: "regular", label: "Regular" },
  { value: "medium", label: "Medium" },
];

const MARGIN_OPTIONS: ReadonlyArray<{ value: ReaderMargins; label: string }> = [
  { value: "tight", label: "Tight" },
  { value: "standard", label: "Std" },
  { value: "wide", label: "Wide" },
];

const BOOLEAN_TOGGLE_OPTIONS = [
  ["justifyText", "Justify Text"],
  ["autoHyphenation", "Auto-Hyphenation"],
  ["publisherFont", "Publisher Font"],
  ["showPageNumbers", "Page Numbers"],
  ["matchSystemTheme", "Match macOS"],
  ["zenMode", "Zen Mode (Hide UI)"],
] as const;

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
  const fontFamilyId = useId();

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      aria-label="Themes and Settings"
      className="absolute right-0 top-full mt-2 z-30 w-80 max-h-[32rem] overflow-y-auto flex flex-col gap-gutter-md"
    >
      <div className="flex items-center justify-between gap-gutter-sm pb-gutter-xs border-b border-outline-variant">
        <Text as="h2" variant="title-md">
          Themes &amp; Settings
        </Text>
      </div>

      <Slider
        label="Page Brightness"
        min={40}
        max={100}
        step={5}
        value={formatting.brightness}
        displayValue={`${formatting.brightness}%`}
        onChange={(event) => onUpdateFormatting({ brightness: Number(event.target.value) })}
      />

      <Stepper
        label="Font Size"
        value={formatting.fontSizePx}
        min={12}
        max={32}
        step={1}
        formatValue={(value) => `${value} px`}
        decrementLabel="Decrease Font Size (A-)"
        incrementLabel="Increase Font Size (A+)"
        onChange={(fontSizePx) => onUpdateFormatting({ fontSizePx })}
      />

      <fieldset className="flex flex-col gap-gutter-xs border-0 m-0 p-0">
        <legend className="font-label text-label-md text-on-surface mb-1">Surface Theme</legend>
        <div className="grid grid-cols-3 gap-gutter-sm">
          {SURFACE_THEME_OPTIONS.map((option) => {
            const isSelected = formatting.surfaceTheme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onUpdateFormatting({ surfaceTheme: option.value })}
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-default border px-2 py-2",
                  "font-label text-label-md transition-all duration-state-change ease-state-change cursor-pointer",
                  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                  isSelected
                    ? "border-primary ring-2 ring-primary/40 bg-surface-container-high text-on-surface"
                    : "border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface",
                  formatting.matchSystemTheme && "opacity-65",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn("h-3.5 w-3.5 rounded-full border shrink-0", option.swatchClass)}
                />
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <Field>
        <FieldLabel htmlFor={fontFamilyId}>Font Family</FieldLabel>
        <Select
          id={fontFamilyId}
          value={formatting.fontFamily}
          onChange={(event) =>
            onUpdateFormatting({ fontFamily: event.target.value as ReaderFontFamily })
          }
        >
          {FONT_FAMILY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>

      <div className="flex items-center justify-between gap-gutter-sm">
        <Text as="span" variant="label-md">
          Font Weight
        </Text>
        <SegmentedControl
          aria-label="Font Weight"
          size="sm"
          value={formatting.fontWeight}
          onChange={(fontWeight) => onUpdateFormatting({ fontWeight })}
          options={FONT_WEIGHT_OPTIONS}
        />
      </div>

      <Slider
        label="Line Spacing"
        min={1.35}
        max={2.1}
        step={0.05}
        value={formatting.lineHeight}
        displayValue={formatting.lineHeight.toFixed(2)}
        onChange={(event) => onUpdateFormatting({ lineHeight: Number(event.target.value) })}
      />

      <Slider
        label="Paragraph Spacing"
        min={8}
        max={36}
        step={1}
        value={formatting.paragraphSpacingPx}
        displayValue={`${formatting.paragraphSpacingPx} px`}
        onChange={(event) => onUpdateFormatting({ paragraphSpacingPx: Number(event.target.value) })}
      />

      <div className="flex items-center justify-between gap-gutter-sm">
        <Text as="span" variant="label-md">
          Margins
        </Text>
        <SegmentedControl
          aria-label="Margins"
          size="sm"
          value={formatting.margins}
          onChange={(margins) => onUpdateFormatting({ margins })}
          options={MARGIN_OPTIONS}
        />
      </div>

      <Slider
        label="Column Gap"
        min={32}
        max={96}
        step={8}
        value={formatting.columnGapPx}
        displayValue={`${formatting.columnGapPx} px`}
        onChange={(event) => onUpdateFormatting({ columnGapPx: Number(event.target.value) })}
      />

      <div className="flex flex-col gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
        {BOOLEAN_TOGGLE_OPTIONS.map(([key, label]) => (
          <Switch
            key={key}
            label={label}
            checked={formatting[key]}
            onCheckedChange={(checked) => onUpdateFormatting({ [key]: checked })}
          />
        ))}
      </div>

      <div className="pt-gutter-xs border-t border-outline-variant flex justify-end">
        <Button variant="tertiary" size="sm" onClick={onResetFormatting}>
          Reset to Defaults
        </Button>
      </div>
    </Popover>
  );
}
