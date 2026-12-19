// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TextSelectionPopover } from "../src/renderer/src/components/TextSelectionPopover.js";
import {
  type AnnotationPopoverRect,
  computeAnnotationColorPalettePlacement,
  computeAnnotationPopoverPosition,
  getRangeAnchorRect,
} from "../src/renderer/src/components/annotationPopoverPosition.js";

const BOUNDS: AnnotationPopoverRect = {
  top: 0,
  left: 0,
  right: 800,
  bottom: 600,
  width: 800,
  height: 600,
};

function mockRect(rect: Partial<AnnotationPopoverRect> & { width: number; height: number }) {
  const left = rect.left ?? 0;
  const top = rect.top ?? 0;
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + rect.width,
    bottom: top + rect.height,
    width: rect.width,
    height: rect.height,
    toJSON: () => ({}),
  } as DOMRect;
}

describe("annotation popover positioning", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("prefers placing the popup above the anchor and centers it horizontally", () => {
    const position = computeAnnotationPopoverPosition({
      anchor: {
        top: 300,
        left: 300,
        right: 400,
        bottom: 320,
        width: 100,
        height: 20,
      },
      bounds: BOUNDS,
      popupHeight: 120,
    });
    expect(position).toEqual({
      placement: "above",
      left: 222,
      top: 172,
      width: 256,
      maxHeight: 284,
    });
  });

  it("flips below when there is not enough room above", () => {
    const position = computeAnnotationPopoverPosition({
      anchor: {
        top: 60,
        left: 300,
        right: 400,
        bottom: 80,
        width: 100,
        height: 20,
      },
      bounds: BOUNDS,
      popupHeight: 120,
    });
    expect(position.placement).toBe("below");
    expect(position.top).toBe(88);
    expect(position.maxHeight).toBe(504);
  });

  it("clamps horizontally and narrows to fit the ebook bounds", () => {
    const narrowBounds: AnnotationPopoverRect = {
      top: 40,
      left: 20,
      right: 340,
      bottom: 640,
      width: 320,
      height: 600,
    };
    const leftEdge = computeAnnotationPopoverPosition({
      anchor: {
        top: 300,
        left: 30,
        right: 50,
        bottom: 320,
        width: 20,
        height: 20,
      },
      bounds: narrowBounds,
      popupHeight: 100,
    });
    expect(leftEdge.width).toBe(256);
    expect(leftEdge.left).toBe(28);

    const rightEdge = computeAnnotationPopoverPosition({
      anchor: {
        top: 300,
        left: 310,
        right: 330,
        bottom: 320,
        width: 20,
        height: 20,
      },
      bounds: narrowBounds,
      popupHeight: 100,
    });
    expect(rightEdge.left).toBe(76);
  });

  it("caps height to the roomier side when neither side fits the full popup", () => {
    const shortBounds: AnnotationPopoverRect = {
      top: 0,
      left: 0,
      right: 800,
      bottom: 300,
      width: 800,
      height: 300,
    };
    const position = computeAnnotationPopoverPosition({
      anchor: {
        top: 150,
        left: 300,
        right: 400,
        bottom: 170,
        width: 100,
        height: 20,
      },
      bounds: shortBounds,
      popupHeight: 250,
    });
    expect(position.placement).toBe("above");
    expect(position.maxHeight).toBe(134);
    expect(position.top).toBe(8);
    expect(position.top + 134).toBeLessThanOrEqual(292);
  });

  it("derives the anchor rect from a Range and maps iframe coordinates into the host window", () => {
    const frameRect = mockRect({ top: 40, left: 200, width: 600, height: 500 });
    const range = {
      startContainer: {
        ownerDocument: {
          defaultView: {
            frameElement: { getBoundingClientRect: () => frameRect },
          },
        },
      },
      getClientRects: () => [
        mockRect({ top: 10, left: 20, width: 40, height: 12 }),
        mockRect({ top: 28, left: 20, width: 60, height: 12 }),
      ],
      getBoundingClientRect: () => mockRect({ width: 0, height: 0 }),
    } as unknown as Range;
    expect(getRangeAnchorRect(range)).toEqual({
      top: 50,
      left: 220,
      right: 280,
      bottom: 80,
      width: 60,
      height: 30,
    });
    expect(getRangeAnchorRect(null)).toBeNull();
  });

  it("keeps the popup inside bounds when the anchor is outside and the popup is tall", () => {
    const position = computeAnnotationPopoverPosition({
      anchor: {
        top: -100,
        left: 300,
        right: 400,
        bottom: -80,
        width: 100,
        height: 20,
      },
      bounds: BOUNDS,
      popupHeight: 1000,
    });
    expect(position.top).toBeGreaterThanOrEqual(8);
    expect(position.top + position.maxHeight).toBeLessThanOrEqual(592);
    expect(position.maxHeight).toBeLessThanOrEqual(584);
  });

  it("places the color palette above the popup, flipping below when space above is short", () => {
    expect(
      computeAnnotationColorPalettePlacement({
        popupTop: 200,
        popupHeight: 70,
        bounds: BOUNDS,
      }),
    ).toBe("above");
    expect(
      computeAnnotationColorPalettePlacement({
        popupTop: 40,
        popupHeight: 70,
        bounds: BOUNDS,
      }),
    ).toBe("below");
    const shortBounds: AnnotationPopoverRect = {
      top: 0,
      left: 0,
      right: 800,
      bottom: 110,
      width: 800,
      height: 110,
    };
    expect(
      computeAnnotationColorPalettePlacement({
        popupTop: 55,
        popupHeight: 30,
        bounds: shortBounds,
      }),
    ).toBe("above");
  });

  it("applies computed placement inside the ebook bounds in the popup component", () => {
    const text = document.createElement("span");
    text.textContent = "Anchored passage";
    document.body.appendChild(text);
    const range = document.createRange();
    range.selectNodeContents(text);
    Object.defineProperty(range, "getClientRects", {
      configurable: true,
      value: () => [mockRect({ top: 300, left: 300, width: 100, height: 20 })],
    });
    Object.defineProperty(range, "getBoundingClientRect", {
      configurable: true,
      value: () => mockRect({ width: 0, height: 0 }),
    });
    const boundary = document.createElement("div");
    vi.spyOn(boundary, "getBoundingClientRect").mockReturnValue(mockRect(BOUNDS));

    render(
      <TextSelectionPopover
        open={true}
        onOpenChange={vi.fn()}
        passageQuote="Anchored passage"
        anchorRange={range}
        boundaryElement={boundary}
        highlight={null}
        note={null}
        onSelectColor={vi.fn()}
        onSaveNote={vi.fn()}
        onRemoveHighlight={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Text selection actions" });
    const wrapper = dialog.parentElement as HTMLElement;
    expect(wrapper).toHaveAttribute("data-placement", "above");
    expect(wrapper.style.left).toBe("222px");
    expect(wrapper.style.top).toBe("292px");
    expect(wrapper.style.width).toBe("256px");
    text.remove();
  });

  it("includes Popover padding and borders when measuring popup height", () => {
    const text = document.createElement("span");
    text.textContent = "Padded passage";
    document.body.appendChild(text);
    const range = document.createRange();
    range.selectNodeContents(text);
    Object.defineProperty(range, "getClientRects", {
      configurable: true,
      value: () => [mockRect({ top: 300, left: 300, width: 100, height: 20 })],
    });
    Object.defineProperty(range, "getBoundingClientRect", {
      configurable: true,
      value: () => mockRect({ top: 300, left: 300, width: 100, height: 20 }),
    });
    const boundary = document.createElement("div");
    vi.spyOn(boundary, "getBoundingClientRect").mockReturnValue(mockRect(BOUNDS));

    render(
      <TextSelectionPopover
        open={true}
        onOpenChange={vi.fn()}
        passageQuote="Padded passage"
        anchorRange={range}
        boundaryElement={boundary}
        highlight={null}
        note={null}
        onSelectColor={vi.fn()}
        onSaveNote={vi.fn()}
        onRemoveHighlight={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Text selection actions" });
    const wrapper = dialog.parentElement as HTMLElement;
    const content = dialog.firstElementChild as HTMLElement;
    vi.spyOn(content, "getBoundingClientRect").mockReturnValue(
      mockRect({ width: 328, height: 120 }),
    );
    const originalGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudoElt) => {
      if (element === dialog) {
        return {
          paddingTop: "20px",
          paddingBottom: "20px",
          borderTopWidth: "1px",
          borderBottomWidth: "1px",
        } as CSSStyleDeclaration;
      }
      return originalGetComputedStyle(element, pseudoElt);
    });

    fireEvent(window, new Event("resize"));
    expect(wrapper.style.top).toBe("130px");
    expect(wrapper.style.left).toBe("222px");
    text.remove();
  });

  it("retains the last anchored position when a Range is transiently unavailable", () => {
    const text = document.createElement("span");
    text.textContent = "Detached passage";
    document.body.appendChild(text);
    const range = document.createRange();
    range.selectNodeContents(text);
    Object.defineProperty(range, "getClientRects", {
      configurable: true,
      value: () => [mockRect({ top: 300, left: 300, width: 100, height: 20 })],
    });
    Object.defineProperty(range, "getBoundingClientRect", {
      configurable: true,
      value: () => mockRect({ top: 300, left: 300, width: 100, height: 20 }),
    });
    const missingRange = document.createRange();
    Object.defineProperty(missingRange, "getClientRects", {
      configurable: true,
      value: () => [],
    });
    Object.defineProperty(missingRange, "getBoundingClientRect", {
      configurable: true,
      value: () => mockRect({ width: 0, height: 0 }),
    });
    const boundary = document.createElement("div");
    vi.spyOn(boundary, "getBoundingClientRect").mockReturnValue(mockRect(BOUNDS));

    const { rerender } = render(
      <TextSelectionPopover
        open={true}
        onOpenChange={vi.fn()}
        passageQuote="Detached passage"
        anchorRange={range}
        boundaryElement={boundary}
        highlight={null}
        note={null}
        onSelectColor={vi.fn()}
        onSaveNote={vi.fn()}
        onRemoveHighlight={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "Text selection actions" });
    const wrapper = dialog.parentElement as HTMLElement;
    expect(wrapper.style.top).toBe("292px");
    expect(wrapper.style.left).toBe("222px");

    rerender(
      <TextSelectionPopover
        open={true}
        onOpenChange={vi.fn()}
        passageQuote="Detached passage"
        anchorRange={missingRange}
        boundaryElement={boundary}
        highlight={null}
        note={null}
        onSelectColor={vi.fn()}
        onSaveNote={vi.fn()}
        onRemoveHighlight={vi.fn()}
      />,
    );
    const wrapperAfter = screen.getByRole("dialog", { name: "Text selection actions" })
      .parentElement as HTMLElement;
    expect(wrapperAfter.style.top).toBe("292px");
    expect(wrapperAfter.style.left).toBe("222px");
    text.remove();
  });

  it("flips the color palette below the popup when there is no room above in the ebook bounds", () => {
    const renderAtAnchor = (anchorTop: number) => {
      const text = document.createElement("span");
      text.textContent = "Palette anchor";
      document.body.appendChild(text);
      const range = document.createRange();
      range.selectNodeContents(text);
      const rect = mockRect({ top: anchorTop, left: 300, width: 100, height: 20 });
      Object.defineProperty(range, "getClientRects", {
        configurable: true,
        value: () => [rect],
      });
      Object.defineProperty(range, "getBoundingClientRect", {
        configurable: true,
        value: () => rect,
      });
      const boundary = document.createElement("div");
      vi.spyOn(boundary, "getBoundingClientRect").mockReturnValue(mockRect(BOUNDS));
      render(
        <TextSelectionPopover
          open={true}
          onOpenChange={vi.fn()}
          passageQuote="Palette anchor"
          anchorRange={range}
          boundaryElement={boundary}
          highlight={null}
          note={null}
          onSelectColor={vi.fn()}
          onSaveNote={vi.fn()}
          onRemoveHighlight={vi.fn()}
        />,
      );
      fireEvent.mouseEnter(screen.getByRole("button", { name: /^Annotate with .* highlight$/i }));
      const palette = screen.getByRole("group", { name: "Highlight colors" });
      const placement = palette.getAttribute("data-placement");
      text.remove();
      cleanup();
      return placement;
    };

    expect(renderAtAnchor(10)).toBe("below");
    expect(renderAtAnchor(300)).toBe("above");
  });

  it("anchors the palette horizontally above the Annotate pencil", async () => {
    const text = document.createElement("span");
    text.textContent = "Pencil anchor";
    document.body.appendChild(text);
    const range = document.createRange();
    range.selectNodeContents(text);
    const rect = mockRect({ top: 300, left: 300, width: 100, height: 20 });
    Object.defineProperty(range, "getClientRects", { configurable: true, value: () => [rect] });
    Object.defineProperty(range, "getBoundingClientRect", {
      configurable: true,
      value: () => rect,
    });
    const boundary = document.createElement("div");
    vi.spyOn(boundary, "getBoundingClientRect").mockReturnValue(mockRect(BOUNDS));
    render(
      <TextSelectionPopover
        open={true}
        onOpenChange={vi.fn()}
        passageQuote="Pencil anchor"
        anchorRange={range}
        boundaryElement={boundary}
        highlight={null}
        note={null}
        onSelectColor={vi.fn()}
        onSaveNote={vi.fn()}
        onRemoveHighlight={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "Text selection actions" });
    const wrapper = dialog.parentElement as HTMLElement;
    vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue(
      mockRect({ top: 300, left: 200, width: 256, height: 68 }),
    );
    const annotateButton = screen.getByRole("button", { name: /^Annotate with .* highlight$/i });
    vi.spyOn(annotateButton, "getBoundingClientRect").mockReturnValue(
      mockRect({ top: 312, left: 212, width: 44, height: 32 }),
    );

    fireEvent.mouseEnter(annotateButton);
    const palette = await screen.findByRole("group", { name: "Highlight colors" });
    await waitFor(() => {
      expect(palette.style.left).toBe("34px");
    });
    text.remove();
  });
});
