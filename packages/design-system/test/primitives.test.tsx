// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AppleICloudIcon,
  Badge,
  BookOpen,
  Brush,
  CollapsibleSection,
  FabPill,
  GoogleDriveIcon,
  Icon,
  IconButton,
  LoaderCircle,
  MenuItem,
  Modal,
  PilcrowLeft,
  PilcrowRight,
  Popover,
  ProgressBar,
  SectionHeader,
  SegmentedControl,
  Sparkles,
  Stepper,
  Switch,
  Tab,
  TabList,
  TabPanel,
  Tabs,
} from "../src/index.js";

function NewCollectionNameInput() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  return <input ref={inputRef} aria-label="New Collection name" />;
}

describe("@tranquility/design-system primitives", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the exported Brush icon through the Icon primitive", () => {
    render(<Icon icon={Brush} aria-label="Edit App Theme" />);
    expect(screen.getByLabelText("Edit App Theme")).toBeInTheDocument();
  });

  it("exports Apple iCloud and Google Drive provider marks through the Icon primitive", () => {
    const { container } = render(
      <div>
        <Icon icon={AppleICloudIcon} data-testid="icloud-mark" />
        <Icon icon={GoogleDriveIcon} data-testid="google-drive-mark" />
      </div>,
    );
    const icloud = container.querySelector('[data-testid="icloud-mark"]');
    const googleDrive = container.querySelector('[data-testid="google-drive-mark"]');
    expect(icloud).toHaveAttribute("width", "18");
    expect(icloud).toHaveAttribute("aria-hidden", "true");
    expect(googleDrive).toHaveAttribute("width", "18");
    expect(googleDrive?.querySelectorAll("path")).toHaveLength(3);
  });

  it("renders Icon with consistent Tranquility defaults and accessible semantics", () => {
    const { container } = render(
      <div>
        <Icon icon={BookOpen} data-testid="decorative-icon" />
        <Icon icon={BookOpen} size="sm" aria-label="Reading Room" />
      </div>,
    );

    const decorative = container.querySelector('[data-testid="decorative-icon"]');
    expect(decorative).toHaveAttribute("width", "18");
    expect(decorative).toHaveAttribute("height", "18");
    expect(decorative).toHaveAttribute("stroke-width", "1.75");
    expect(decorative).toHaveAttribute("aria-hidden", "true");

    const labeled = screen.getByLabelText("Reading Room");
    expect(labeled).toHaveAttribute("width", "16");
    expect(labeled).not.toHaveAttribute("aria-hidden");
  });

  it("exports PilcrowLeft and PilcrowRight icons for Paragraph Read-Aloud controls", () => {
    const { container } = render(
      <div>
        <Icon icon={PilcrowLeft} data-testid="pilcrow-left" />
        <Icon icon={PilcrowRight} data-testid="pilcrow-right" />
      </div>,
    );

    expect(container.querySelector('[data-testid="pilcrow-left"]')).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(container.querySelector('[data-testid="pilcrow-right"]')).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("exports decorative LoaderCircle spinner icon for pending download states", () => {
    const { container } = render(
      <Icon icon={LoaderCircle} className="animate-spin" data-testid="pending-spinner" />,
    );
    const spinner = container.querySelector('[data-testid="pending-spinner"]');
    expect(spinner).toHaveClass("animate-spin");
    expect(spinner).toHaveAttribute("aria-hidden", "true");
  });

  it("renders Badge status, count, and NEW pill variants with semantic tones", () => {
    render(
      <div>
        <Badge>Neutral</Badge>
        <Badge variant="status" tone="ok">
          Ready
        </Badge>
        <Badge variant="status" tone="warn">
          Warming
        </Badge>
        <Badge variant="status" tone="err">
          Error
        </Badge>
        <Badge variant="count">12</Badge>
        <Badge variant="new" tone="primary">
          NEW
        </Badge>
      </div>,
    );

    expect(screen.getByText("Neutral")).toHaveClass("rounded-full", "text-on-surface-variant");
    expect(screen.getByText("Ready")).toHaveClass("text-status-ok");
    expect(screen.getByText("Warming")).toHaveClass("text-status-warn");
    expect(screen.getByText("Error")).toHaveClass("text-status-err");
    expect(screen.getByText("12")).toHaveClass("font-mono", "tabular-nums");
    expect(screen.getByText("NEW")).toHaveClass("uppercase", "bg-primary", "text-on-primary");
  });

  it("renders ProgressBar with progressbar semantics, clamping, and indeterminate mode", () => {
    render(
      <div>
        <ProgressBar label="Reading progress" value={140} min={0} max={100} displayValue="100%" />
        <ProgressBar label="Indexing" value={0} indeterminate />
      </div>,
    );

    const determinate = screen.getByRole("progressbar", { name: "Reading progress" });
    expect(determinate).toHaveAttribute("aria-valuemin", "0");
    expect(determinate).toHaveAttribute("aria-valuemax", "100");
    expect(determinate).toHaveAttribute("aria-valuenow", "100");
    expect(screen.getByText("100%")).toHaveClass("tabular-nums");

    const indeterminate = screen.getByRole("progressbar", { name: "Indexing" });
    expect(indeterminate).not.toHaveAttribute("aria-valuenow");
  });

  it("renders Switch with role=switch, aria-checked, label/description, and disabled guard", () => {
    const onCheckedChange = vi.fn();
    render(
      <div>
        <Switch
          label="Two-page spread"
          description="Show facing pages in wide windows"
          checked={false}
          onCheckedChange={onCheckedChange}
        />
        <Switch label="Locked option" defaultChecked disabled onCheckedChange={onCheckedChange} />
      </div>,
    );

    const spreadSwitch = screen.getByRole("switch", { name: "Two-page spread" });
    expect(spreadSwitch).toHaveAttribute("aria-checked", "false");
    expect(spreadSwitch).toHaveAttribute("data-checked", "false");
    expect(spreadSwitch).toHaveClass(
      "tq-switch",
      "w-(--tq-layout-control-switch-width)",
      "h-(--tq-layout-control-switch-height)",
      "bg-switch-off",
    );
    expect(spreadSwitch.firstElementChild).toHaveClass(
      "tq-switch-knob",
      "w-(--tq-layout-control-switch-knob)",
      "h-(--tq-layout-control-switch-knob)",
      "bg-switch-knob",
      "translate-x-(--tq-layout-control-switch-offset-off)",
    );
    expect(spreadSwitch).toHaveAccessibleDescription("Show facing pages in wide windows");

    fireEvent.click(spreadSwitch);
    expect(onCheckedChange).toHaveBeenCalledWith(true);

    const lockedSwitch = screen.getByRole("switch", { name: "Locked option" });
    expect(lockedSwitch).toHaveAttribute("aria-checked", "true");
    expect(lockedSwitch).toHaveAttribute("data-checked", "true");
    expect(lockedSwitch).toHaveClass("bg-primary");
    expect(lockedSwitch.firstElementChild).toHaveClass(
      "translate-x-(--tq-layout-control-switch-offset-on)",
    );
    expect(lockedSwitch).toBeDisabled();
    fireEvent.click(lockedSwitch);
    expect(onCheckedChange).toHaveBeenCalledTimes(1);

    const utilitiesCss = readFileSync(resolve(__dirname, "../src/styles/utilities.css"), "utf-8");
    expect(utilitiesCss).not.toMatch(/\.tq-switch\b/);
    expect(utilitiesCss).not.toMatch(/\.tq-switch-knob\b/);
  });

  it("renders IconButton, MenuItem, and SectionHeader primitives with tokenized styling", () => {
    const onMenu = vi.fn();
    render(
      <div>
        <IconButton aria-label="More actions" variant="danger" size="sm">
          <Icon icon={Brush} size="xs" />
        </IconButton>
        <MenuItem icon={BookOpen} tone="danger" onClick={onMenu}>
          Remove Book
        </MenuItem>
        <SectionHeader title="Settings Section" icon={Brush} trailing={<span>Trailing</span>} />
      </div>,
    );

    const iconButton = screen.getByRole("button", { name: "More actions" });
    expect(iconButton).toHaveAttribute("type", "button");
    expect(iconButton).toHaveClass("text-error", "w-(--tq-layout-control-icon-sm)");

    const menuItem = screen.getByRole("button", { name: "Remove Book" });
    expect(menuItem).toHaveClass("text-error");
    fireEvent.click(menuItem);
    expect(onMenu).toHaveBeenCalledTimes(1);

    expect(screen.getByRole("heading", { name: "Settings Section" })).toHaveClass("text-label-lg");
    expect(screen.getByText("Trailing")).toBeInTheDocument();
  });

  it("renders Stepper with decrease/increase buttons, formatted readout, and min/max/step clamping", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Stepper
        label="Line height"
        value={1.4}
        min={1.2}
        max={1.5}
        step={0.1}
        formatValue={(v) => v.toFixed(1)}
        onChange={onChange}
      />,
    );

    expect(screen.getByText("1.4")).toHaveClass("tabular-nums");
    const dec = screen.getByRole("button", { name: "Decrease Line height" });
    const inc = screen.getByRole("button", { name: "Increase Line height" });

    fireEvent.click(inc);
    expect(onChange).toHaveBeenCalledWith(1.5);

    rerender(
      <Stepper
        label="Line height"
        value={1.5}
        min={1.2}
        max={1.5}
        step={0.1}
        formatValue={(v) => v.toFixed(1)}
        onChange={onChange}
      />,
    );
    expect(inc).toBeDisabled();
    expect(dec).not.toBeDisabled();

    fireEvent.click(dec);
    expect(onChange).toHaveBeenCalledWith(1.4);

    rerender(
      <Stepper
        label="Line height"
        value={1.2}
        min={1.2}
        max={1.5}
        step={0.1}
        formatValue={(v) => v.toFixed(1)}
        onChange={onChange}
      />,
    );
    expect(dec).toBeDisabled();
  });

  it("renders SegmentedControl with radiogroup semantics, click selection, and arrow-key navigation", () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        label="Margins"
        value="balanced"
        onChange={onChange}
        options={[
          { value: "tight", label: "Tight" },
          { value: "balanced", label: "Balanced" },
          { value: "extra", label: "Extra", disabled: true },
          { value: "wide", label: "Wide" },
        ]}
      />,
    );

    const group = screen.getByRole("radiogroup", { name: "Margins" });
    expect(group).toBeInTheDocument();

    const tight = screen.getByRole("radio", { name: "Tight" });
    const balanced = screen.getByRole("radio", { name: "Balanced" });
    const wide = screen.getByRole("radio", { name: "Wide" });

    expect(balanced).toHaveAttribute("aria-checked", "true");
    expect(balanced).toHaveAttribute("tabindex", "0");
    expect(tight).toHaveAttribute("aria-checked", "false");
    expect(tight).toHaveAttribute("tabindex", "-1");

    fireEvent.click(tight);
    expect(onChange).toHaveBeenCalledWith("tight");

    fireEvent.keyDown(balanced, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("wide");
    expect(wide).toHaveFocus();

    fireEvent.keyDown(balanced, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenCalledWith("tight");
    expect(tight).toHaveFocus();
  });

  it("renders Tabs with tablist, tab, aria-selected, tabpanel, and arrow-key navigation", () => {
    const onValueChange = vi.fn();
    render(
      <Tabs defaultValue="highlights" onValueChange={onValueChange}>
        <TabList aria-label="Annotation filters">
          <Tab value="highlights">Highlights</Tab>
          <Tab value="notes">Notes</Tab>
          <Tab value="locked" disabled>
            Locked
          </Tab>
          <Tab value="bookmarks">Bookmarks</Tab>
        </TabList>
        <TabPanel value="highlights">Highlight items</TabPanel>
        <TabPanel value="notes">Note items</TabPanel>
        <TabPanel value="locked">Locked items</TabPanel>
        <TabPanel value="bookmarks">Bookmark items</TabPanel>
      </Tabs>,
    );

    expect(screen.getByRole("tablist", { name: "Annotation filters" })).toBeInTheDocument();
    const highlightsTab = screen.getByRole("tab", { name: "Highlights" });
    const notesTab = screen.getByRole("tab", { name: "Notes" });
    const bookmarksTab = screen.getByRole("tab", { name: "Bookmarks" });

    expect(highlightsTab).toHaveAttribute("aria-selected", "true");
    expect(notesTab).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel", { name: "Highlights" })).toHaveTextContent(
      "Highlight items",
    );
    expect(screen.queryByText("Note items")).not.toBeInTheDocument();

    fireEvent.keyDown(highlightsTab, { key: "ArrowRight" });
    expect(onValueChange).toHaveBeenCalledWith("notes");
    expect(notesTab).toHaveAttribute("aria-selected", "true");
    expect(notesTab).toHaveFocus();
    expect(screen.getByRole("tabpanel", { name: "Notes" })).toHaveTextContent("Note items");

    fireEvent.keyDown(notesTab, { key: "ArrowRight" });
    expect(bookmarksTab).toHaveAttribute("aria-selected", "true");
    expect(bookmarksTab).toHaveFocus();

    fireEvent.keyDown(bookmarksTab, { key: "Home" });
    expect(highlightsTab).toHaveAttribute("aria-selected", "true");
    expect(highlightsTab).toHaveFocus();
  });

  it("renders CollapsibleSection with aria-expanded and toggles content visibility", () => {
    const onOpenChange = vi.fn();
    render(
      <CollapsibleSection title="Collections" onOpenChange={onOpenChange}>
        <p>Architecture & Space</p>
      </CollapsibleSection>,
    );

    const trigger = screen.getByRole("button", { name: "Collections" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Architecture & Space")).not.toBeVisible();

    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Architecture & Space")).toBeVisible();
  });

  it("renders CollapsibleSection header icon inline without a bordered tile wrapper", () => {
    render(
      <CollapsibleSection title="Voice Design" icon={Sparkles}>
        <p>Controls</p>
      </CollapsibleSection>,
    );

    const trigger = screen.getByRole("button", { name: "Voice Design" });
    const icons = trigger.querySelectorAll("svg");
    expect(icons).toHaveLength(2);
    const sectionIcon = icons[1];
    expect(sectionIcon).toHaveAttribute("aria-hidden", "true");
    expect(sectionIcon?.parentElement?.tagName).toBe("SPAN");
    expect(sectionIcon?.parentElement).not.toHaveClass("border", "bg-surface-container");
  });

  it("renders Popover dialog and dismisses on Escape and outside click only", () => {
    const onOpenChange = vi.fn();

    function PopoverHarness({ open }: { open: boolean }) {
      const anchorRef = useRef<HTMLButtonElement | null>(null);
      return (
        <div>
          <button ref={anchorRef} type="button">
            Aa
          </button>
          <button type="button">Outside</button>
          <Popover
            open={open}
            onOpenChange={onOpenChange}
            anchorRef={anchorRef}
            aria-label="Reader Formatting"
          >
            <button type="button">Inside action</button>
          </Popover>
        </div>
      );
    }

    const { rerender } = render(<PopoverHarness open={false} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    rerender(<PopoverHarness open={true} />);
    const dialog = screen.getByRole("dialog", { name: "Reader Formatting" });
    expect(dialog).toHaveClass("tq-glass");

    fireEvent.mouseDown(screen.getByRole("button", { name: "Inside action" }));
    fireEvent.click(screen.getByRole("button", { name: "Inside action" }));
    fireEvent.mouseDown(screen.getByRole("button", { name: "Aa" }));
    fireEvent.click(screen.getByRole("button", { name: "Aa" }));
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Outside" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("dismisses Popover on synthetic click outside after a prior mouseDown-dismiss and reopen", () => {
    const onOpenChange = vi.fn();

    const { rerender } = render(
      <div>
        <button type="button">Outside</button>
        <Popover open={true} onOpenChange={onOpenChange} aria-label="Reader Formatting">
          <span>Content</span>
        </Popover>
      </div>,
    );

    const outside = screen.getByRole("button", { name: "Outside" });
    fireEvent.mouseDown(outside);
    expect(onOpenChange).toHaveBeenCalledWith(false);

    rerender(
      <div>
        <button type="button">Outside</button>
        <Popover open={false} onOpenChange={onOpenChange} aria-label="Reader Formatting">
          <span>Content</span>
        </Popover>
      </div>,
    );

    onOpenChange.mockClear();
    rerender(
      <div>
        <button type="button">Outside</button>
        <Popover open={true} onOpenChange={onOpenChange} aria-label="Reader Formatting">
          <span>Content</span>
        </Popover>
      </div>,
    );

    fireEvent.click(outside);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps Popover document listeners stable across parent re-renders with new callbacks", () => {
    const addListenerSpy = vi.spyOn(document, "addEventListener");
    const removeListenerSpy = vi.spyOn(document, "removeEventListener");
    const clickAdds = () =>
      addListenerSpy.mock.calls.filter(([eventName]) => eventName === "click").length;
    const clickRemoves = () =>
      removeListenerSpy.mock.calls.filter(([eventName]) => eventName === "click").length;

    try {
      const { rerender } = render(
        <Popover open={true} onOpenChange={() => {}} aria-label="Reader Formatting">
          <button type="button">Inside</button>
        </Popover>,
      );
      const addsBefore = clickAdds();
      const removesBefore = clickRemoves();

      rerender(
        <Popover open={true} onOpenChange={() => {}} aria-label="Reader Formatting">
          <button type="button">Inside</button>
        </Popover>,
      );

      expect(clickAdds()).toBe(addsBefore);
      expect(clickRemoves()).toBe(removesBefore);
    } finally {
      addListenerSpy.mockRestore();
      removeListenerSpy.mockRestore();
    }
  });

  it("keeps Popover open when an inside action replaces the clicked control during click dispatch", () => {
    const onOpenChange = vi.fn();

    function PopoverHarness() {
      const [open, setOpen] = useState(true);
      const [creating, setCreating] = useState(false);
      return (
        <Popover
          open={open}
          onOpenChange={(nextOpen) => {
            setOpen(nextOpen);
            onOpenChange(nextOpen);
          }}
          aria-label="Add to Collection"
        >
          {creating ? (
            <NewCollectionNameInput />
          ) : (
            <button type="button" onClick={() => setCreating(true)}>
              New Collection
            </button>
          )}
        </Popover>
      );
    }

    render(<PopoverHarness />);
    const trigger = screen.getByRole("button", { name: "New Collection" });
    fireEvent.mouseDown(trigger);
    fireEvent.click(trigger);

    expect(screen.getByLabelText("New Collection name")).toHaveFocus();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("keeps Popover open on keyboard activation that replaces the activated control", () => {
    const onOpenChange = vi.fn();

    function PopoverHarness() {
      const [open, setOpen] = useState(true);
      const [creating, setCreating] = useState(false);
      return (
        <Popover
          open={open}
          onOpenChange={(nextOpen) => {
            setOpen(nextOpen);
            onOpenChange(nextOpen);
          }}
          aria-label="Add to Collection"
        >
          {creating ? (
            <NewCollectionNameInput />
          ) : (
            <button type="button" onClick={() => setCreating(true)}>
              New Collection
            </button>
          )}
        </Popover>
      );
    }

    render(<PopoverHarness />);
    fireEvent.click(screen.getByRole("button", { name: "New Collection" }));

    expect(screen.getByLabelText("New Collection name")).toHaveFocus();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("renders Modal dialog when open and dismisses on backdrop click or Escape only", () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <Modal open={false} onOpenChange={onOpenChange} aria-label="Voice Details">
        <button type="button">Inside button</button>
      </Modal>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    rerender(
      <Modal open={true} onOpenChange={onOpenChange} aria-label="Voice Details">
        <button type="button">Inside button</button>
      </Modal>,
    );

    const dialog = screen.getByRole("dialog", { name: "Voice Details" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveClass(
      "rounded-shell",
      "bg-surface-card",
      "shadow-card",
      "focus-visible:outline-2",
      "focus-visible:outline-primary",
    );
    expect(dialog).not.toHaveClass("focus:outline-none");

    fireEvent.click(screen.getByRole("button", { name: "Inside button" }));
    expect(onOpenChange).not.toHaveBeenCalled();

    const backdrop = dialog.parentElement;
    expect(backdrop).not.toBeNull();
    if (backdrop) {
      // Dragging from inside the dialog onto the backdrop must not dismiss
      fireEvent.mouseDown(screen.getByRole("button", { name: "Inside button" }));
      fireEvent.click(backdrop);
      expect(onOpenChange).not.toHaveBeenCalled();

      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);
    }
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    const preventedEscape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    preventedEscape.preventDefault();
    document.dispatchEvent(preventedEscape);
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("moves initial focus into Modal, traps Tab/Shift+Tab, and restores focus on close or unmount", () => {
    const onOpenChange = vi.fn();

    function ModalHarness({ open }: { open: boolean }) {
      return (
        <div>
          <button type="button">Trigger</button>
          <Modal open={open} onOpenChange={onOpenChange} aria-label="Manage Voices">
            <button type="button">First action</button>
            <button type="button">Second action</button>
          </Modal>
        </div>
      );
    }

    const { rerender, unmount } = render(<ModalHarness open={false} />);
    const trigger = screen.getByRole("button", { name: "Trigger" });
    trigger.focus();
    expect(trigger).toHaveFocus();

    rerender(<ModalHarness open={true} />);
    const first = screen.getByRole("button", { name: "First action" });
    const second = screen.getByRole("button", { name: "Second action" });
    expect(first).toHaveFocus();

    // Shift+Tab on first element wraps to last element
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(second).toHaveFocus();

    // Tab on last element wraps to first element
    fireEvent.keyDown(document, { key: "Tab" });
    expect(first).toHaveFocus();

    // Closing restores focus to trigger
    rerender(<ModalHarness open={false} />);
    expect(trigger).toHaveFocus();

    // Unmounting while open also restores focus to trigger
    rerender(<ModalHarness open={true} />);
    expect(screen.getByRole("button", { name: "First action" })).toHaveFocus();
    unmount();
    expect(document.body).toHaveFocus();
  });

  it("moves initial Modal focus during commit before passive effects observe the document", () => {
    let focusObservedInPassiveEffect: Element | null = null;

    function PassiveFocusObserver() {
      useEffect(() => {
        focusObservedInPassiveEffect = document.activeElement;
      }, []);
      return null;
    }

    render(
      <Modal open onOpenChange={() => {}} aria-label="Focus timing">
        <PassiveFocusObserver />
        <button type="button">First action</button>
      </Modal>,
    );

    expect(focusObservedInPassiveEffect).toBe(screen.getByRole("button", { name: "First action" }));
  });

  it("focuses the Modal initialFocusRef target when it is focusable inside the dialog", () => {
    function InitialFocusHarness() {
      const preferredRef = useRef<HTMLButtonElement | null>(null);
      return (
        <Modal open onOpenChange={() => {}} aria-label="Edit Theme" initialFocusRef={preferredRef}>
          <button type="button">Close</button>
          <button ref={preferredRef} type="button">
            Theme name
          </button>
        </Modal>
      );
    }

    render(<InitialFocusHarness />);
    expect(screen.getByRole("button", { name: "Theme name" })).toHaveFocus();
  });

  it("restores focus to a surviving trigger when an open Modal unmounts and falls back to dialog focus", () => {
    const { unmount } = render(
      <div>
        <button type="button">Outside trigger</button>
      </div>,
    );
    const trigger = screen.getByRole("button", { name: "Outside trigger" });
    trigger.focus();

    const modalMount = render(
      <Modal open={true} onOpenChange={() => {}} aria-label="Empty notice">
        <p>Read-only message</p>
      </Modal>,
    );
    expect(screen.getByRole("dialog", { name: "Empty notice" })).toHaveFocus();

    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByRole("dialog", { name: "Empty notice" })).toHaveFocus();

    modalMount.unmount();
    expect(trigger).toHaveFocus();
    unmount();
  });

  it("renders FabPill morphing glass capsule with rest icon and expanded bar", () => {
    render(
      <FabPill aria-label="Read-Aloud playback controls" rest={<span>Rest Icon</span>}>
        <button type="button">Play</button>
      </FabPill>,
    );

    const region = screen.getByRole("region", { name: "Read-Aloud playback controls" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region.style.getPropertyValue("--tq-fab-open-width")).toBe("");
    expect(region).toHaveClass(
      "tq-fab-pill",
      "tq-glass",
      "rounded-pill",
      "focus-visible:outline-2",
      "focus-visible:outline-offset-2",
      "focus-visible:outline-primary",
    );
    const restIcon = region.querySelector(".tq-fab-rest-icon");
    expect(restIcon).toHaveTextContent("Rest Icon");
    expect(restIcon).toHaveAttribute("aria-hidden", "true");
    expect(region.querySelector(".tq-fab-expanded-bar")).toContainElement(
      screen.getByRole("button", { name: "Play" }),
    );

    const utilitiesCss = readFileSync(resolve(__dirname, "../src/styles/utilities.css"), "utf-8");
    expect(utilitiesCss).toContain("@layer components");
    expect(utilitiesCss).toContain(".tq-fab-pill");
    expect(utilitiesCss).toContain("visibility: hidden");
    expect(utilitiesCss).toContain("visibility: visible");
    expect(utilitiesCss).toContain("var(--tq-fab-rest-size)");
    expect(utilitiesCss).toContain("var(--tq-fab-open-width)");
    expect(utilitiesCss).toContain("var(--tq-fab-open-height)");
    expect(utilitiesCss).toContain("var(--tq-ease-surface-enter)");

    // Token-backed wider pill variants stay viewport-clamped instead of using inline magic widths.
    cleanup();
    render(
      <FabPill aria-label="Wide Read-Aloud playback controls" openWidth="wider" rest={null}>
        <button type="button">Play</button>
      </FabPill>,
    );
    const wideRegion = screen.getByRole("region", { name: "Wide Read-Aloud playback controls" });
    expect(wideRegion.style.getPropertyValue("--tq-fab-open-width")).toBe(
      "var(--tq-fab-open-width-wider)",
    );
  });
});
