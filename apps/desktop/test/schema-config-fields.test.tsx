// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { JsonSchemaProperty } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SchemaConfigFields } from "../src/renderer/src/views/settings/SchemaConfigFields.js";

type PropertyOverrides = Partial<JsonSchemaProperty> & Pick<JsonSchemaProperty, "type" | "title">;

function property(overrides: PropertyOverrides): JsonSchemaProperty {
  return { ...overrides };
}

function renderFields(
  options: {
    properties?: Record<string, JsonSchemaProperty>;
    values?: Record<string, unknown>;
    searchQuery?: string;
    sectionMatches?: boolean;
  } = {},
) {
  const onChange = vi.fn();
  const view = render(
    <SchemaConfigFields
      idPrefix="provider"
      properties={options.properties ?? {}}
      values={options.values ?? {}}
      searchQuery={options.searchQuery ?? ""}
      sectionMatches={options.sectionMatches ?? false}
      onChange={onChange}
    />,
  );
  return { ...view, onChange };
}

afterEach(() => {
  cleanup();
});

describe("SchemaConfigFields", () => {
  it("preserves matching typed enum option values and falls back to the raw string", () => {
    const { onChange } = renderFields({
      properties: {
        mode: property({ type: "string", title: "Mode", enum: [1, 2, "custom"] }),
      },
      values: { mode: 1 },
    });

    const select = screen.getByLabelText("Mode");
    expect(select).toHaveValue("1");
    expect(screen.getByRole("option", { name: "1" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "2" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "custom" })).toBeInTheDocument();

    fireEvent.change(select, { target: { value: "2" } });
    expect(onChange).toHaveBeenLastCalledWith("mode", 2);

    const fallbackOption = document.createElement("option");
    fallbackOption.value = "unexpected";
    fallbackOption.textContent = "Unexpected";
    select.append(fallbackOption);
    fireEvent.change(select, { target: { value: "unexpected" } });
    expect(onChange).toHaveBeenLastCalledWith("mode", "unexpected");
  });

  it("reports boolean switch changes from current and default values", () => {
    const { onChange } = renderFields({
      properties: {
        enabled: property({
          type: "boolean",
          title: "Enabled",
          description: "Enable this provider option",
        }),
        autostart: property({ type: "boolean", title: "Autostart", default: true }),
      },
    });

    const enabledSwitch = screen.getByRole("switch", { name: "Enabled" });
    const autostartSwitch = screen.getByRole("switch", { name: "Autostart" });
    expect(enabledSwitch).not.toBeChecked();
    expect(enabledSwitch).toHaveAccessibleDescription("Enable this provider option");
    expect(autostartSwitch).toBeChecked();

    fireEvent.click(enabledSwitch);
    expect(onChange).toHaveBeenLastCalledWith("enabled", true);
    fireEvent.click(autostartSwitch);
    expect(onChange).toHaveBeenLastCalledWith("autostart", false);
  });

  it("renders integer steppers with default bounds, step, and default value", () => {
    const { onChange } = renderFields({
      properties: {
        tokens: property({ type: "integer", title: "Tokens", default: 4 }),
      },
    });

    expect(screen.getByText("4")).toBeVisible();
    const decrement = screen.getByRole("button", { name: "Decrease Tokens" });
    const increment = screen.getByRole("button", { name: "Increase Tokens" });
    expect(decrement).toBeEnabled();
    expect(increment).toBeEnabled();

    fireEvent.click(increment);
    expect(onChange).toHaveBeenLastCalledWith("tokens", 5);
    fireEvent.click(decrement);
    expect(onChange).toHaveBeenLastCalledWith("tokens", 3);
  });

  it("renders integer steppers with explicit min/max/step clamping", () => {
    const { onChange } = renderFields({
      properties: {
        low: property({ type: "integer", title: "Low", minimum: 2, maximum: 6, step: 2 }),
        high: property({
          type: "integer",
          title: "High",
          minimum: 2,
          maximum: 6,
          step: 2,
          default: 6,
        }),
      },
    });

    const decreaseLow = screen.getByRole("button", { name: "Decrease Low" });
    const increaseLow = screen.getByRole("button", { name: "Increase Low" });
    expect(screen.getByText("2")).toBeVisible();
    expect(decreaseLow).toBeDisabled();
    expect(increaseLow).toBeEnabled();
    fireEvent.click(increaseLow);
    expect(onChange).toHaveBeenLastCalledWith("low", 4);

    const decreaseHigh = screen.getByRole("button", { name: "Decrease High" });
    const increaseHigh = screen.getByRole("button", { name: "Increase High" });
    expect(screen.getByText("6")).toBeVisible();
    expect(decreaseHigh).toBeEnabled();
    expect(increaseHigh).toBeDisabled();
    fireEvent.click(decreaseHigh);
    expect(onChange).toHaveBeenLastCalledWith("high", 4);
  });

  it("renders number sliders with formatted display and numeric change conversion", () => {
    const { onChange } = renderFields({
      properties: {
        rate: property({
          type: "number",
          title: "Rate",
          minimum: 0,
          maximum: 1,
          step: 0.05,
          default: 0.5,
        }),
        bias: property({
          type: "number",
          title: "Bias",
          minimum: 0,
          maximum: 1,
          default: 0.2,
        }),
        fallback: property({ type: "number", title: "Fallback" }),
      },
    });

    expect(screen.getByText("0.50")).toBeVisible();
    const rateSlider = screen.getByRole("slider", { name: "Rate" });
    expect(rateSlider).toHaveAttribute("min", "0");
    expect(rateSlider).toHaveAttribute("max", "1");
    expect(rateSlider).toHaveAttribute("step", "0.05");
    expect(rateSlider).toHaveValue("0.5");
    fireEvent.change(rateSlider, { target: { value: "0.75" } });
    expect(onChange).toHaveBeenLastCalledWith("rate", 0.75);

    expect(screen.getByText("0.2")).toBeVisible();
    const biasSlider = screen.getByRole("slider", { name: "Bias" });
    expect(biasSlider).toHaveAttribute("step", "0.1");
    expect(biasSlider).toHaveValue("0.2");
    fireEvent.change(biasSlider, { target: { value: "0.8" } });
    expect(onChange).toHaveBeenLastCalledWith("bias", 0.8);

    expect(screen.getByText("0.0")).toBeVisible();
    const fallbackSlider = screen.getByRole("slider", { name: "Fallback" });
    expect(fallbackSlider).toHaveAttribute("min", "0");
    expect(fallbackSlider).toHaveAttribute("max", "1");
    expect(fallbackSlider).toHaveAttribute("step", "0.1");
    expect(fallbackSlider).toHaveValue("0");
  });

  it("renders text inputs with current and default values, placeholders, and changes", () => {
    const { onChange } = renderFields({
      properties: {
        path: property({
          type: "string",
          title: "Model path",
          description: "Path to local model files",
          default: "ignored-default",
        }),
        locale: property({
          type: "string",
          title: "Locale",
          description: "Language tag",
          default: "en-GB",
        }),
      },
      values: { path: "/models/voices" },
    });

    const pathInput = screen.getByLabelText("Model path");
    expect(pathInput).toHaveValue("/models/voices");
    expect(pathInput).toHaveAttribute("placeholder", "Path to local model files");
    fireEvent.change(pathInput, { target: { value: "/tmp/voices" } });
    expect(onChange).toHaveBeenLastCalledWith("path", "/tmp/voices");

    const localeInput = screen.getByLabelText("Locale");
    expect(localeInput).toHaveValue("en-GB");
    expect(localeInput).toHaveAttribute("placeholder", "Language tag");
    fireEvent.change(localeInput, { target: { value: "fr-FR" } });
    expect(onChange).toHaveBeenLastCalledWith("locale", "fr-FR");
  });

  it("filters rows by title, description, or key and respects section matches", () => {
    const properties = {
      chime: property({
        type: "string",
        title: "Pace",
        description: "Playback speed override",
      }),
      other: property({ type: "string", title: "Volume" }),
    };
    const { rerender } = renderFields({
      properties,
      searchQuery: "pace",
    });

    expect(screen.getByLabelText("Pace")).toBeVisible();
    expect(screen.queryByLabelText("Volume")).not.toBeInTheDocument();

    rerender(
      <SchemaConfigFields
        idPrefix="provider"
        properties={properties}
        values={{}}
        searchQuery="SPEED"
        sectionMatches={false}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Pace")).toBeVisible();
    expect(screen.queryByLabelText("Volume")).not.toBeInTheDocument();

    rerender(
      <SchemaConfigFields
        idPrefix="provider"
        properties={properties}
        values={{}}
        searchQuery="chime"
        sectionMatches={false}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Pace")).toBeVisible();
    expect(screen.queryByLabelText("Volume")).not.toBeInTheDocument();

    rerender(
      <SchemaConfigFields
        idPrefix="provider"
        properties={properties}
        values={{}}
        searchQuery="no-row-match"
        sectionMatches={true}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Pace")).toBeVisible();
    expect(screen.getByLabelText("Volume")).toBeVisible();
  });

  it("renders nothing when no row is visible", () => {
    const { container } = renderFields({
      properties: { pace: property({ type: "string", title: "Pace" }) },
      searchQuery: "missing",
      sectionMatches: false,
    });

    expect(container).toBeEmptyDOMElement();
  });
});
