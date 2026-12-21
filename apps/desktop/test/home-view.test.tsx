// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../src/renderer/src/components/ThemeProvider.js";
import { HomeView } from "../src/renderer/src/views/home/HomeView.js";
import { TEST_BOOKS } from "./helpers/library-fixtures.js";

let getContextSpy: ReturnType<typeof vi.spyOn>;

function renderHomeView(overrides: Partial<Parameters<typeof HomeView>[0]> = {}) {
  const props: Parameters<typeof HomeView>[0] = {
    continueBook: null,
    onOpenLibrary: vi.fn(),
    onOpenVoiceDesign: vi.fn(),
    onOpenBook: vi.fn(),
    ...overrides,
  };
  const result = render(
    <ThemeProvider settings={DEFAULT_APP_SETTINGS}>{() => <HomeView {...props} />}</ThemeProvider>,
  );
  return { ...result, props };
}

describe("HomeView", () => {
  beforeEach(() => {
    getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    cleanup();
    getContextSpy.mockRestore();
    delete document.documentElement.dataset.theme;
    document.documentElement.removeAttribute("style");
  });

  it("renders the Home title, subtitle, navigation pills, and inert Placeholder pill", () => {
    const { props } = renderHomeView();

    expect(screen.getByRole("heading", { level: 1, name: "Tranquility" })).toBeInTheDocument();
    expect(screen.getByText("Select a space to begin")).toBeInTheDocument();

    const library = screen.getByRole("button", { name: "Library" });
    const voiceDesign = screen.getByRole("button", { name: "Voice Design" });
    const placeholder = screen.getByRole("button", { name: "Placeholder" });

    expect(placeholder).toBeDisabled();
    expect(placeholder).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(placeholder);
    expect(props.onOpenLibrary).not.toHaveBeenCalled();
    expect(props.onOpenVoiceDesign).not.toHaveBeenCalled();

    fireEvent.click(library);
    expect(props.onOpenLibrary).toHaveBeenCalledTimes(1);

    fireEvent.click(voiceDesign);
    expect(props.onOpenVoiceDesign).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Continue Reading/i })).not.toBeInTheDocument();
  });

  it("renders the ClothWireframeHero and InkConstellationField canvases as decorative layers", () => {
    renderHomeView();

    const hero = screen.getByTestId("cloth-wireframe-hero");
    expect(hero.tagName).toBe("CANVAS");
    expect(hero).toHaveAttribute("aria-hidden", "true");

    const constellation = screen.getByTestId("ink-constellation-field");
    expect(constellation.tagName).toBe("CANVAS");
    expect(constellation).toHaveAttribute("aria-hidden", "true");
  });

  it("reveals the Continue Reading hover card for the recent book and resumes it from the card", () => {
    const book = TEST_BOOKS[0];
    if (!book) {
      throw new Error("Expected TEST_BOOKS fixture");
    }

    const { props } = renderHomeView({ continueBook: book });
    const libraryGroup = screen.getByTestId("home-library-pill-group");
    expect(libraryGroup).toHaveClass("group/library", "relative", "inline-flex", "flex-col");

    const card = screen.getByRole("button", {
      name: "Continue reading Lanterns at Dusk by Clara Vance, 20% complete",
    });
    expect(card).toBeEnabled();
    expect(card.parentElement).toHaveClass(
      "opacity-0",
      "pointer-events-none",
      "translate-y-1",
      "group-hover/library:opacity-100",
      "group-hover/library:pointer-events-auto",
      "group-hover/library:translate-y-0",
      "group-focus-within/library:opacity-100",
      "group-focus-within/library:pointer-events-auto",
      "group-focus-within/library:translate-y-0",
    );
    expect(card.parentElement).toHaveClass("duration-state-change", "ease-state-change");

    expect(within(card).getByText("Continue Reading")).toBeInTheDocument();
    expect(within(card).getByText("20%")).toBeInTheDocument();
    expect(within(card).getByText("Lanterns at Dusk")).toBeInTheDocument();
    expect(within(card).getByText("Clara Vance · II. Quiet Corners")).toBeInTheDocument();
    expect(within(card).queryByRole("img")).not.toBeInTheDocument();

    fireEvent.click(card);
    expect(props.onOpenBook).toHaveBeenCalledWith("book-sample-1");
  });

  it("uses the active book's cover image in the hover card when one is available", () => {
    const book = TEST_BOOKS[0];
    if (!book) {
      throw new Error("Expected TEST_BOOKS fixture");
    }

    renderHomeView({
      continueBook: {
        ...book,
        coverSha256: "cover-sha-123",
        coverExt: "jpg",
      },
    });

    const cover = screen.getByRole("img", { name: "Lanterns at Dusk cover" });
    expect(cover).toHaveAttribute("src", "tranquility-blob://covers/cover-sha-123.jpg");
  });
});
