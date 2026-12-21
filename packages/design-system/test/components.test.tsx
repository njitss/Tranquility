// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AppleICloudIcon,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  CatalogIcon,
  Checkbox,
  Chip,
  Field,
  FieldLabel,
  GoogleDriveIcon,
  Input,
  RangeSlider,
  Select,
  Slider,
  Text,
  Textarea,
  applyDocumentTheme,
  chipVariants,
  cn,
  isLucideCatalogIconName,
  searchLucideCatalogIconNames,
} from "../src/index.js";

describe("@tranquility/design-system components", () => {
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.theme;
  });

  it("renders Button variants with stadium pill geometry and safe button default type", () => {
    render(
      <div>
        <Button variant="primary">Apply preset</Button>
        <Button variant="icon" aria-label="Settings">
          ⚙
        </Button>
        <Button variant="utility">Load</Button>
      </div>,
    );

    const primary = screen.getByRole("button", { name: "Apply preset" });
    expect(primary).toHaveAttribute("type", "button");
    expect(primary).toHaveClass("rounded-full", "bg-primary", "text-on-primary");

    const icon = screen.getByRole("button", { name: "Settings" });
    expect(icon).toHaveClass(
      "rounded-full",
      "h-(--tq-layout-control-icon-xl)",
      "w-(--tq-layout-control-icon-xl)",
    );

    const utility = screen.getByRole("button", { name: "Load" });
    expect(utility).toHaveClass("bg-transparent", "border-0", "text-on-surface-variant");
  });

  it("renders Card shell and nested hairline variants", () => {
    render(
      <Card variant="shell" data-testid="shell-card">
        <Card variant="nested" data-testid="nested-card">
          Inner hairline
        </Card>
      </Card>,
    );

    const shell = screen.getByTestId("shell-card");
    expect(shell).toHaveClass(
      "rounded-shell",
      "bg-surface-card",
      "border-outline-variant",
      "shadow-card",
    );

    const nested = screen.getByTestId("nested-card");
    expect(nested).toHaveClass("rounded-control", "bg-transparent", "border-outline-variant");
    expect(nested).not.toHaveClass("rounded-lg", "rounded-shell", "bg-surface-card");
  });

  it("renders Card variants and interactive Chip states", () => {
    const onDismiss = vi.fn();
    render(
      <Card variant="elevated" data-testid="glass-card">
        <CardHeader>
          <CardTitle>Settings</CardTitle>
          <Chip variant="status" tone="ok">
            ready
          </Chip>
        </CardHeader>
        <CardContent>
          <Chip variant="filter" selected>
            Annotations
          </Chip>
          <Chip variant="input" onDismiss={onDismiss} dismissLabel="Remove file">
            Voice.wav
          </Chip>
        </CardContent>
      </Card>,
    );

    expect(screen.getByTestId("glass-card")).toHaveClass("tq-glass", "rounded-lg");
    expect(screen.getByRole("button", { name: "Annotations" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove file" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders action and input Chips with text-on-surface instead of text-on-surface-variant", () => {
    render(
      <div>
        <Chip variant="action">Action</Chip>
        <Chip variant="input">Label</Chip>
        <Chip variant="pill" tone="warn">
          Overlay Pill
        </Chip>
      </div>,
    );

    const actionChip = screen.getByRole("button", { name: "Action" });
    expect(actionChip).toHaveClass("text-on-surface");
    expect(actionChip).not.toHaveClass("text-on-surface-variant");

    const inputChip = screen.getByText("Label");
    expect(inputChip).toHaveClass("text-on-surface");
    expect(inputChip).not.toHaveClass("text-on-surface-variant");

    expect(screen.getByText("Overlay Pill")).toHaveClass("text-status-warn");
  });

  it("applies text-on-surface-variant directly in chipVariants for status and lets tone override via cn()", () => {
    const defaultStatus = cn(chipVariants({ variant: "status" }));
    expect(defaultStatus.split(/\s+/)).toContain("text-on-surface-variant");

    const okStatus = cn(chipVariants({ variant: "status", tone: "ok" }));
    expect(okStatus.split(/\s+/)).toContain("text-status-ok");
    expect(okStatus.split(/\s+/)).not.toContain("text-on-surface-variant");
  });

  it("stops propagation when clicking the dismiss button on a Chip", () => {
    const parentClick = vi.fn();
    const onDismiss = vi.fn();
    render(
      <div onClick={parentClick}>
        <Chip variant="input" onDismiss={onDismiss} dismissLabel="Remove label">
          Label
        </Chip>
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove label" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(parentClick).not.toHaveBeenCalled();
  });

  it("renders a semantic button when a non-dismiss Chip receives onClick", () => {
    const onClick = vi.fn();
    render(
      <Chip variant="status" onClick={onClick}>
        Ready
      </Chip>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Ready" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders Slider, RangeSlider, Typography, and FormControls", () => {
    const onLow = vi.fn();
    const onHigh = vi.fn();
    render(
      <div>
        <Text as="h1" variant="display-lg">
          Quiet Attention
        </Text>
        <Slider
          label="Temperature"
          displayValue="0.70"
          min={0}
          max={100}
          value={70}
          onChange={() => {}}
          ticks={[{ value: 50, label: "0.5" }]}
        />
        <RangeSlider
          label="Context Window"
          displayValue="16k - 128k"
          min={4}
          max={128}
          lowValue={16}
          highValue={128}
          onLowChange={onLow}
          onHighChange={onHigh}
        />
        <Field>
          <FieldLabel htmlFor="sample-input">Preset</FieldLabel>
          <Input id="sample-input" defaultValue="Editorial" />
          <Select aria-label="Mode" defaultValue="light">
            <option value="light">Light</option>
          </Select>
          <Checkbox id="sample-check" label="Enable focus" defaultChecked />
          <Textarea id="sample-textarea" rows={3} placeholder="Voice description..." />
        </Field>
      </div>,
    );

    expect(screen.getByRole("heading", { name: "Quiet Attention" })).toHaveClass("font-display");
    const textarea = screen.getByPlaceholderText("Voice description...");
    expect(textarea.tagName).toBe("TEXTAREA");
    expect(textarea).toHaveAttribute("rows", "3");
    expect(textarea).toHaveClass(
      "rounded-default",
      "border-outline-variant",
      "bg-surface-container-low",
    );
    expect(screen.getByText("0.70")).toHaveClass("tabular-nums");
    const tempSlider = screen.getByRole("slider", { name: /Temperature/i }) as HTMLInputElement;
    expect(tempSlider).toHaveClass("tq-slider");
    expect(tempSlider).not.toHaveClass("h-1.5", "bg-surface-container-highest");
    expect(tempSlider.style.getPropertyValue("--pct")).toBe("70%");
    const lowRange = screen.getByLabelText("Context Window minimum");
    const highRange = screen.getByLabelText("Context Window maximum");
    expect(lowRange).toHaveClass(
      "focus-visible:outline-2",
      "focus-visible:outline-offset-2",
      "focus-visible:outline-primary",
    );
    expect(highRange).toHaveClass(
      "focus-visible:outline-2",
      "focus-visible:outline-offset-2",
      "focus-visible:outline-primary",
    );
    fireEvent.change(lowRange, { target: { value: "200" } });
    expect(onLow).toHaveBeenCalledWith(128);
  });

  it("updates Slider --pct CSS variable on controlled value and uncontrolled input changes", () => {
    const { rerender } = render(
      <Slider label="Speed" min={50} max={200} value={100} onChange={() => {}} />,
    );
    const controlled = screen.getByLabelText("Speed") as HTMLInputElement;
    expect(controlled.style.getPropertyValue("--pct")).toBe("33.33%");

    rerender(<Slider label="Speed" min={50} max={200} value={155} onChange={() => {}} />);
    expect(controlled.style.getPropertyValue("--pct")).toBe("70%");

    fireEvent.input(controlled, { target: { value: "200" } });
    expect(controlled.style.getPropertyValue("--pct")).toBe("70%");

    expect(controlled).toHaveClass(
      "focus-visible:outline-2",
      "focus-visible:outline-offset-2",
      "focus-visible:outline-primary",
    );

    render(<Slider label="Uncontrolled" min={0} max={100} defaultValue={25} />);
    const uncontrolled = screen.getByLabelText("Uncontrolled") as HTMLInputElement;
    expect(uncontrolled.style.getPropertyValue("--pct")).toBe("25%");

    fireEvent.input(uncontrolled, { target: { value: "80" } });
    expect(uncontrolled.style.getPropertyValue("--pct")).toBe("80%");

    render(<Slider label="Zero span" min={10} max={10} value={10} onChange={() => {}} />);
    expect(
      (screen.getByLabelText("Zero span") as HTMLInputElement).style.getPropertyValue("--pct"),
    ).toBe("0%");
  });

  it("places legend as the first direct child of RangeSlider fieldset for accessible grouping", () => {
    render(
      <RangeSlider
        label="Price"
        displayValue="$10 - $50"
        min={0}
        max={100}
        lowValue={10}
        highValue={50}
        onLowChange={() => {}}
        onHighChange={() => {}}
      />,
    );

    const fieldset = screen.getByRole("group", { name: "Price" });
    expect(fieldset.tagName).toBe("FIELDSET");
    expect(fieldset.firstElementChild?.tagName).toBe("LEGEND");
  });

  it("renders Slider headerAction as an interactive sibling outside the range label", () => {
    const onAction = vi.fn();
    render(
      <Slider
        label="Expressiveness"
        displayValue="35%"
        min={0}
        max={100}
        value={35}
        onChange={() => {}}
        headerAction={
          <button type="button" onClick={onAction}>
            Use global
          </button>
        }
      />,
    );
    expect(screen.getByText("Expressiveness")).toBeInTheDocument();
    expect(screen.getByText("35%")).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Expressiveness" })).toHaveValue("35");
    const action = screen.getByRole("button", { name: "Use global" });
    expect(action.closest("label")).toBeNull();
    fireEvent.click(action);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("renders CardDescription, CardFooter, and brand icons with resolved sizes", () => {
    render(
      <Card>
        <CardDescription className="custom-description">Quiet description</CardDescription>
        <CardFooter className="custom-footer">Footer action</CardFooter>
        <AppleICloudIcon size={32} aria-label="iCloud sync" />
        <AppleICloudIcon size="28" />
        <AppleICloudIcon size="not-a-number" />
        <AppleICloudIcon />
        <GoogleDriveIcon size={20} aria-label="Drive sync" />
      </Card>,
    );

    expect(screen.getByText("Quiet description")).toHaveClass("custom-description");
    expect(screen.getByText("Footer action")).toHaveClass("custom-footer");
    expect(screen.getByLabelText("iCloud sync")).toHaveAttribute("width", "32");
    expect(screen.getByLabelText("iCloud sync")).toHaveAttribute("height", "32");
    expect(screen.getByLabelText("Drive sync")).toHaveAttribute("width", "20");
  });

  it("exposes catalog icon lookup, search normalization, valid rendering, and fallbacks", async () => {
    expect(isLucideCatalogIconName("book-open")).toBe(true);
    expect(isLucideCatalogIconName("not-a-real-icon")).toBe(false);
    expect(searchLucideCatalogIconNames("")).toContain("book-open");
    expect(searchLucideCatalogIconNames("  Book   Open ")).toContain("book-open");
    expect(searchLucideCatalogIconNames("zzzz-no-match")).toEqual([]);

    const fallback = () => <span data-testid="icon-fallback">Missing</span>;
    const missing = render(<CatalogIcon name="not-a-real-icon" fallback={fallback} />);
    expect(screen.getByTestId("icon-fallback")).toBeInTheDocument();
    missing.unmount();
    const empty = render(<CatalogIcon name="not-a-real-icon" />);
    expect(empty.container.firstChild).toBeNull();
    empty.unmount();

    const valid = render(
      <CatalogIcon name="book-open" size={18} strokeWidth={2} className="custom-icon" />,
    );
    await waitFor(() => expect(valid.container.querySelector("svg")).not.toBeNull());

    const named = render(<CatalogIcon name="book-open" size="lg" fallback={fallback} />);
    await waitFor(() => expect(named.container.querySelector("svg")).not.toBeNull());
  });

  it("synchronizes data-theme on documentElement", () => {
    applyDocumentTheme("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");

    applyDocumentTheme("light");
    expect(document.documentElement.dataset.theme).toBe("light");

    applyDocumentTheme("system");
    expect(document.documentElement.dataset.theme).toBe("system");
  });

  it("preserves both text color and custom editorial text-size utilities in cn()", () => {
    expect(cn("text-on-primary text-label-lg")).toBe("text-on-primary text-label-lg");
    expect(cn("text-label-md text-label-lg")).toBe("text-label-lg");
    expect(cn("text-on-primary text-error")).toBe("text-error");
  });
});
