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

  it("renders the Home title, subtitle, navigation pills, and disabled Aurelius AI pill", () => {
    const { props } = renderHomeView();

    expect(screen.getByRole("heading", { level: 1, name: "Tranquility" })).toBeInTheDocument();
    expect(screen.getByText("Select a space to begin")).toBeInTheDocument();

    const library = screen.getByRole("button", { name: "Library" });
    const voiceDesign = screen.getByRole("button", { name: "Voice Design" });
    const aureliusAi = screen.getByRole("button", { name: "Aurelius AI" });

    expect(screen.queryByRole("button", { name: "Placeholder" })).not.toBeInTheDocument();
    expect(aureliusAi).toHaveAttribute("aria-disabled", "true");
    expect(aureliusAi).not.toBeDisabled();
    expect(aureliusAi).toHaveClass("cursor-not-allowed");
    expect(aureliusAi).not.toHaveClass("border-dashed");
    fireEvent.click(aureliusAi);
    expect(props.onOpenLibrary).not.toHaveBeenCalled();
    expect(props.onOpenVoiceDesign).not.toHaveBeenCalled();

    fireEvent.click(library);
    expect(props.onOpenLibrary).toHaveBeenCalledTimes(1);

    fireEvent.click(voiceDesign);
    expect(props.onOpenVoiceDesign).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Continue Reading/i })).not.toBeInTheDocument();
  });

  it("reveals the Coming soon tooltip for the Aurelius AI pill on hover, focus, and Escape", () => {
    renderHomeView();

    const aureliusAi = screen.getByRole("button", { name: "Aurelius AI" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.mouseEnter(aureliusAi);
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Coming soon");
    expect(aureliusAi).toHaveAttribute("aria-describedby", tooltip.id);

    fireEvent.mouseLeave(aureliusAi);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.focus(aureliusAi);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Coming soon");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.blur(aureliusAi);
  });

  it("renders each Home hero animation as its own decorative canvas layer with Hankies active by default", () => {
    renderHomeView();

    const hero = screen.getByTestId("home-hero");
    expect(hero).toHaveAttribute("data-active-hero", "hankies");

    for (const [testId, layerTestId] of [
      ["cloth-wireframe-hero", "home-hero-hankies"],
      ["aurelius-hero", "home-hero-aurelius"],
      ["voice-bars-hero", "home-hero-voice-design"],
    ] as const) {
      const canvas = screen.getByTestId(testId);
      expect(canvas.tagName).toBe("CANVAS");
      expect(canvas).toHaveAttribute("aria-hidden", "true");
      expect(screen.getByTestId(layerTestId)).toBeInTheDocument();
    }

    expect(screen.getByTestId("home-hero-hankies")).toHaveAttribute("aria-hidden", "false");
    expect(screen.getByTestId("home-hero-aurelius")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTestId("home-hero-voice-design")).toHaveAttribute("aria-hidden", "true");

    const inkConstellation = screen.getByTestId("ink-constellation-field");
    expect(inkConstellation.tagName).toBe("CANVAS");
    expect(inkConstellation).toHaveAttribute("aria-hidden", "true");
  });

  it("switches the hero to the last hovered or focused pill and resets to Hankies on remount", () => {
    const book = TEST_BOOKS[0];
    if (!book) {
      throw new Error("Expected TEST_BOOKS fixture");
    }
    const { unmount } = renderHomeView({ continueBook: book });

    const library = screen.getByRole("button", { name: "Library" });
    const voiceDesign = screen.getByRole("button", { name: "Voice Design" });
    const aureliusAi = screen.getByRole("button", { name: "Aurelius AI" });
    const continueReadingPopover = screen.getByTestId("home-continue-reading-popover");
    const activeHero = () => screen.getByTestId("home-hero").getAttribute("data-active-hero");

    expect(activeHero()).toBe("hankies");

    fireEvent.mouseEnter(voiceDesign);
    expect(activeHero()).toBe("voice-design");
    expect(continueReadingPopover).toHaveClass("opacity-0", "pointer-events-none");
    fireEvent.mouseLeave(voiceDesign);
    expect(activeHero()).toBe("voice-design");

    fireEvent.mouseEnter(aureliusAi);
    expect(activeHero()).toBe("aurelius-ai");
    fireEvent.mouseLeave(aureliusAi);
    expect(activeHero()).toBe("aurelius-ai");

    fireEvent.mouseEnter(library);
    expect(activeHero()).toBe("hankies");
    fireEvent.mouseLeave(library);
    expect(activeHero()).toBe("hankies");

    fireEvent.focus(voiceDesign);
    expect(activeHero()).toBe("voice-design");
    expect(continueReadingPopover).toHaveClass("opacity-0", "pointer-events-none");
    fireEvent.blur(voiceDesign);
    expect(activeHero()).toBe("voice-design");

    fireEvent.focus(aureliusAi);
    expect(activeHero()).toBe("aurelius-ai");
    fireEvent.blur(aureliusAi);
    expect(activeHero()).toBe("aurelius-ai");

    fireEvent.focus(library);
    expect(activeHero()).toBe("hankies");
    fireEvent.blur(library);
    expect(activeHero()).toBe("hankies");

    unmount();
    renderHomeView();
    expect(activeHero()).toBe("hankies");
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
