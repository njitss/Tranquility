// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Tooltip } from "../src/index.js";

describe("@tranquility/design-system Tooltip", () => {
  afterEach(() => {
    cleanup();
  });

  it("reveals a Stitch-styled tooltip on hover and associates it with the trigger", () => {
    render(
      <Tooltip content="Coming soon">
        <button type="button" aria-disabled="true">
          Aurelius AI
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole("button", { name: "Aurelius AI" });
    expect(trigger).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.mouseEnter(trigger);

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Coming soon");
    expect(tooltip).toHaveAttribute("id");
    expect(trigger).toHaveAttribute("aria-describedby", tooltip.id);
    expect(tooltip).toHaveClass(
      "rounded-sm",
      "bg-inverse-surface",
      "text-inverse-on-surface",
      "font-ui",
      "text-ui-sm",
      "px-2.5",
      "py-1",
    );

    fireEvent.mouseLeave(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(trigger).not.toHaveAttribute("aria-describedby");
  });

  it("supports keyboard focus, Escape dismissal, and preserves existing descriptions", () => {
    render(
      <div>
        <span id="existing-description">Future space</span>
        <Tooltip content="Coming soon">
          <button type="button" aria-describedby="existing-description">
            Aurelius AI
          </button>
        </Tooltip>
      </div>,
    );

    const trigger = screen.getByRole("button", { name: "Aurelius AI" });
    fireEvent.focus(trigger);

    const tooltip = screen.getByRole("tooltip");
    expect(trigger).toHaveAttribute("aria-describedby", `existing-description ${tooltip.id}`);

    fireEvent.mouseEnter(trigger);
    fireEvent.mouseLeave(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-describedby", `existing-description ${tooltip.id}`);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-describedby", "existing-description");

    fireEvent.focus(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.blur(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
