import {
  Field,
  FieldLabel,
  Input,
  Select,
  Slider,
  Stepper,
  Switch,
} from "@tranquility/design-system";
import type { JsonSchemaProperty } from "@tranquility/shared";
import { shouldShowRow } from "./search.js";

export interface SchemaConfigFieldsProps {
  idPrefix: string;
  properties: Record<string, JsonSchemaProperty>;
  values: Record<string, unknown>;
  searchQuery: string;
  sectionMatches: boolean;
  onChange: (key: string, value: unknown) => void;
}

function formatNumberValue(value: number, step?: number | null): string {
  const stepStr = (step ?? 0.1).toString();
  const dot = stepStr.indexOf(".");
  const decimals = dot === -1 ? 0 : stepStr.length - dot - 1;
  return value.toFixed(decimals);
}

/**
 * Renders dynamic provider/model settings_schema fields mapped to design-system controls.
 */
export function SchemaConfigFields({
  idPrefix,
  properties,
  values,
  searchQuery,
  sectionMatches,
  onChange,
}: SchemaConfigFieldsProps) {
  const entries = Object.entries(properties).filter(([key, prop]) =>
    shouldShowRow(searchQuery, sectionMatches, prop.title, prop.description, key),
  );

  if (entries.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-gutter-md">
      {entries.map(([key, prop]) => {
        const inputId = `${idPrefix}-${key}`;
        const rawValue = values[key] ?? prop.default;

        if (prop.enum && prop.enum.length > 0) {
          const currentEnum = rawValue !== undefined && rawValue !== null ? String(rawValue) : "";
          return (
            <Field key={key}>
              <FieldLabel htmlFor={inputId}>{prop.title}</FieldLabel>
              <Select
                id={inputId}
                value={currentEnum}
                onChange={(e) => {
                  const selected = prop.enum?.find((item) => String(item) === e.target.value);
                  onChange(key, selected ?? e.target.value);
                }}
              >
                {prop.enum.map((option) => (
                  <option key={String(option)} value={String(option)}>
                    {String(option)}
                  </option>
                ))}
              </Select>
            </Field>
          );
        }

        if (prop.type === "boolean") {
          return (
            <Switch
              key={key}
              id={inputId}
              label={prop.title}
              description={prop.description ?? undefined}
              checked={Boolean(rawValue)}
              onCheckedChange={(checked) => onChange(key, checked)}
            />
          );
        }

        if (prop.type === "integer") {
          const min = prop.minimum ?? 0;
          const max = prop.maximum ?? 100;
          const step = prop.step ?? 1;
          const numericValue = typeof rawValue === "number" ? rawValue : min;
          return (
            <Stepper
              key={key}
              label={prop.title}
              value={numericValue}
              min={min}
              max={max}
              step={step}
              onChange={(next) => onChange(key, next)}
            />
          );
        }

        if (prop.type === "number") {
          const min = prop.minimum ?? 0;
          const max = prop.maximum ?? 1;
          const step = prop.step ?? 0.1;
          const numericValue = typeof rawValue === "number" ? rawValue : min;
          return (
            <Slider
              key={key}
              id={inputId}
              label={prop.title}
              aria-label={prop.title}
              min={min}
              max={max}
              step={step}
              value={numericValue}
              displayValue={formatNumberValue(numericValue, step)}
              onChange={(e) => onChange(key, Number(e.target.value))}
            />
          );
        }

        return (
          <Field key={key}>
            <FieldLabel htmlFor={inputId}>{prop.title}</FieldLabel>
            <Input
              id={inputId}
              value={typeof rawValue === "string" ? rawValue : String(rawValue ?? "")}
              placeholder={prop.description ?? undefined}
              onChange={(e) => onChange(key, e.target.value)}
            />
          </Field>
        );
      })}
    </div>
  );
}
