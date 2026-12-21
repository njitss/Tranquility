// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("lucide-react/dynamic", async () => {
  const React = await import("react");
  return {
    iconNames: ["zap", "book-open", "house"],
    DynamicIcon: (props: Record<string, unknown>) =>
      React.createElement("svg", {
        ...props,
        "data-icon": props.name,
        width: props.size,
        height: props.size,
      }),
  };
});

import {
  CatalogIcon,
  isLucideCatalogIconName,
  lucideCatalogIconNames,
  searchLucideCatalogIconNames,
} from "../src/index.js";

describe("CatalogIcon", () => {
  afterEach(() => {
    cleanup();
  });

  it("validates and searches the Lucide catalog names deterministically", () => {
    expect(lucideCatalogIconNames).toContain("book-open");
    expect(lucideCatalogIconNames).toEqual([...lucideCatalogIconNames].sort());
    expect(isLucideCatalogIconName("book-open")).toBe(true);
    expect(isLucideCatalogIconName("not-a-real-icon")).toBe(false);
    expect(searchLucideCatalogIconNames("")).toBe(lucideCatalogIconNames);
    expect(searchLucideCatalogIconNames("  Book   Open ")).toContain("book-open");
    expect(searchLucideCatalogIconNames("zzzz-no-match")).toEqual([]);
  });

  it("renders a catalog icon by name with numeric or token sizing", async () => {
    render(
      <div>
        <CatalogIcon name="book-open" size={20} aria-label="Catalog Book" />
        <CatalogIcon name="book-open" size="sm" aria-label="Token Book" strokeWidth={2} />
      </div>,
    );

    const numeric = await screen.findByLabelText("Catalog Book");
    expect(numeric.tagName.toLowerCase()).toBe("svg");
    expect(numeric).toHaveAttribute("width", "20");
    const token = await screen.findByLabelText("Token Book");
    expect(token).toHaveAttribute("width", "16");
  });

  it("returns null or invokes the fallback for unknown icon names", () => {
    const { container, rerender } = render(<CatalogIcon name="not-a-real-icon" />);
    expect(container).toBeEmptyDOMElement();

    rerender(
      <CatalogIcon
        name="not-a-real-icon"
        fallback={() => <span data-testid="icon-fallback">Missing icon</span>}
      />,
    );
    expect(screen.getByTestId("icon-fallback")).toHaveTextContent("Missing icon");
  });
});
