// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  type AppRoute,
  type AppSettings,
  type Collection,
  DEFAULT_APP_SETTINGS,
  InMemoryLibraryRepository,
  type LibraryRepository,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";

function installBridgeMock(overrides?: {
  getSettings?: () => Promise<AppSettings>;
  updateSettings?: (patch: unknown) => Promise<AppSettings>;
  onSettingsChanged?: (listener: (next: AppSettings) => void) => () => void;
  onNavigate?: (listener: (route: AppRoute) => void) => () => void;
}) {
  const original = window.tranquility;
  const mockBridge = {
    getSettings: overrides?.getSettings ?? vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
    updateSettings: overrides?.updateSettings ?? vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
    onSettingsChanged: overrides?.onSettingsChanged ?? vi.fn().mockReturnValue(() => {}),
    onNavigate: overrides?.onNavigate ?? vi.fn().mockReturnValue(() => {}),
  };

  Object.defineProperty(window, "tranquility", {
    configurable: true,
    value: mockBridge,
  });

  return {
    mockBridge,
    restore: () => {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: original,
      });
    },
  };
}

describe("AppShell", () => {
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.theme;
  });

  it("renders Library route by default and filters books by Collection and All Books", async () => {
    const repository = new InMemoryLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      const { container } = render(<AppShell repository={repository} />);

      const shellRoot = container.firstElementChild as HTMLElement;
      expect(shellRoot).toHaveClass("h-screen", "overflow-hidden");

      const sidebar = await screen.findByRole("complementary", { name: /library sidebar/i });
      expect(sidebar).toHaveClass("h-full");
      expect(within(sidebar).getByText("Tranquility")).toBeInTheDocument();
      expect(within(sidebar).getByText("Reading Room")).toBeInTheDocument();

      const nav = within(sidebar).getByRole("navigation", { name: /library/i });
      expect(nav).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");
      expect(within(nav).queryByText("Tranquility")).not.toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /E-Books/i })).toHaveAttribute(
        "aria-expanded",
        "true",
      );

      const main = screen.getByRole("main");
      expect(main).toHaveClass("h-full", "overflow-y-auto");

      const allBooksButton = within(nav).getByRole("button", { name: /All Books/i });
      expect(allBooksButton).toHaveTextContent("6");

      const fictionButton = await within(nav).findByRole("button", {
        name: /Fiction & Classics/i,
      });
      expect(fictionButton).toHaveTextContent("2");

      expect(await screen.findByText("The Poetics of Space")).toBeInTheDocument();
      expect(screen.getByText("Invisible Cities")).toBeInTheDocument();

      fireEvent.click(fictionButton);

      expect(await screen.findByText("Invisible Cities")).toBeInTheDocument();
      expect(screen.queryByText("The Poetics of Space")).not.toBeInTheDocument();

      fireEvent.click(allBooksButton);

      expect(await screen.findByText("The Poetics of Space")).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("collapses and expands LibrarySidebar while preserving navigation toggle", async () => {
    const repository = new InMemoryLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      render(<AppShell repository={repository} />);
      await screen.findByText("The Poetics of Space");

      const collapseBtn = screen.getByRole("button", { name: /Collapse sidebar/i });
      expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(collapseBtn);

      const expandBtn = screen.getByRole("button", { name: /Expand sidebar/i });
      expect(expandBtn).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("button", { name: /E-Books/i })).not.toBeInTheDocument();

      fireEvent.click(expandBtn);

      expect(screen.getByRole("button", { name: /Collapse sidebar/i })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.getByRole("button", { name: /All Books/i })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("shows empty Collection state and creates a Collection from Add and inline + form", async () => {
    const baseRepo = new InMemoryLibraryRepository();
    const emptyCollections: Collection[] = [];
    const emptyRepo: LibraryRepository = {
      ...baseRepo,
      listBooks: (query) => baseRepo.listBooks(query),
      getBook: (bookId) => baseRepo.getBook(bookId),
      listCollections: vi.fn(async () => [...emptyCollections]),
      createCollection: vi.fn(async ({ name }) => {
        const created: Collection = {
          id: `col-${emptyCollections.length + 1}`,
          name: name.trim(),
          createdAt: "2026-12-10T10:00:00.000Z",
        };
        emptyCollections.push(created);
        return created;
      }),
    };
    const { restore } = installBridgeMock();

    try {
      render(<AppShell repository={emptyRepo} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      expect(await within(nav).findByText("No sections yet")).toBeInTheDocument();
      fireEvent.click(within(nav).getByRole("button", { name: /^Add$/i }));

      const input = within(nav).getByLabelText("Collection name");
      fireEvent.change(input, { target: { value: "   " } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);
      expect(emptyRepo.createCollection).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: "Architecture" } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);

      const createdBtn = await within(nav).findByRole("button", { name: /Architecture/i });
      expect(createdBtn).toHaveTextContent("0");
      expect(within(nav).queryByText("No sections yet")).not.toBeInTheDocument();
      expect(emptyRepo.createCollection).toHaveBeenCalledWith({ name: "Architecture" });

      fireEvent.click(within(nav).getByRole("button", { name: /New collection/i }));
      const nextInput = within(nav).getByLabelText("Collection name");
      fireEvent.change(nextInput, { target: { value: "Poetry" } });
      fireEvent.submit(nextInput.closest("form") as HTMLFormElement);

      expect(await within(nav).findByRole("button", { name: /Poetry/i })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("cycles Appearance theme via bridge and respects onSettingsChanged ordering", async () => {
    const repository = new InMemoryLibraryRepository();
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    const light = structuredClone(initial);
    light.general.theme = "light";
    const dark = structuredClone(initial);
    dark.general.theme = "dark";

    let settingsListener: ((next: AppSettings) => void) | null = null;
    const updateSettingsMock = vi.fn().mockResolvedValueOnce(light).mockResolvedValueOnce(dark);

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockImplementation((listener) => {
        settingsListener = listener;
        return () => {};
      }),
    });

    try {
      render(<AppShell repository={repository} />);
      await screen.findByText("The Poetics of Space");
      expect(document.documentElement.dataset.theme).toBe("system");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Appearance/i }));
      });
      expect(updateSettingsMock).toHaveBeenNthCalledWith(1, { general: { theme: "light" } });
      expect(document.documentElement.dataset.theme).toBe("light");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Appearance/i }));
      });
      expect(updateSettingsMock).toHaveBeenNthCalledWith(2, { general: { theme: "dark" } });
      expect(document.documentElement.dataset.theme).toBe("dark");

      act(() => {
        settingsListener?.(initial);
      });
      expect(document.documentElement.dataset.theme).toBe("system");
    } finally {
      restore();
    }
  });

  it("switches to Settings via sidebar and bridge.onNavigate while keeping sidebar navigation", async () => {
    const repository = new InMemoryLibraryRepository();
    let navigateListener: ((route: AppRoute) => void) | null = null;
    const updated = structuredClone(DEFAULT_APP_SETTINGS);
    updated.general.dockMode = "always";
    const updateSettingsMock = vi.fn().mockResolvedValue(updated);

    const { restore } = installBridgeMock({
      updateSettings: updateSettingsMock,
      onNavigate: vi.fn().mockImplementation((listener) => {
        navigateListener = listener;
        return () => {};
      }),
    });

    try {
      render(<AppShell repository={repository} />);
      await screen.findByText("The Poetics of Space");

      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));

      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
      expect(screen.queryByText("The Poetics of Space")).not.toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: /library/i })).toBeInTheDocument();

      await act(async () => {
        fireEvent.change(screen.getByTestId("general-dock-mode"), {
          target: { value: "always" },
        });
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({ general: { dockMode: "always" } });

      fireEvent.click(screen.getByRole("button", { name: /All Books/i }));
      expect(await screen.findByText("The Poetics of Space")).toBeInTheDocument();

      act(() => {
        navigateListener?.("settings");
      });
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();

      act(() => {
        navigateListener?.("library");
      });
      expect(await screen.findByText("The Poetics of Space")).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("opens Reading Room when selecting a book, hides sidebar, and returns to Library", async () => {
    const repository = new InMemoryLibraryRepository();
    let navigateListener: ((route: AppRoute) => void) | null = null;
    const { restore } = installBridgeMock({
      onNavigate: vi.fn().mockImplementation((listener) => {
        navigateListener = listener;
        return () => {};
      }),
    });

    try {
      render(<AppShell repository={repository} />);

      const bookButton = await screen.findByRole("button", { name: /^The Poetics of Space/i });
      fireEvent.click(bookButton);

      const readingRoom = await screen.findByRole("region", { name: /Reading Room/i });
      expect(within(readingRoom).getByText("The Poetics of Space")).toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: /library/i })).not.toBeInTheDocument();

      fireEvent.click(within(readingRoom).getByRole("button", { name: /Library/i }));

      expect(await screen.findByRole("navigation", { name: /library/i })).toBeInTheDocument();
      expect(await screen.findByText("Invisible Cities")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^The Poetics of Space/i }));
      await screen.findByRole("region", { name: /Reading Room/i });

      act(() => {
        navigateListener?.("settings");
      });
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: /library/i })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("ignores stale updateSettings responses and keeps footer controls working when collapsed", async () => {
    const repository = new InMemoryLibraryRepository();
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    const staleResponse = structuredClone(initial);
    staleResponse.general.theme = "light";
    const pushedUpdate = structuredClone(initial);
    pushedUpdate.general.theme = "dark";

    let resolveFirst: ((value: AppSettings) => void) | undefined;
    let settingsListener: ((next: AppSettings) => void) | null = null;
    const updateSettingsMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<AppSettings>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockRejectedValueOnce(new Error("IPC failed"));

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockImplementation((listener) => {
        settingsListener = listener;
        return () => {};
      }),
    });

    try {
      render(<AppShell repository={repository} />);
      await screen.findByText("The Poetics of Space");

      fireEvent.click(screen.getByRole("button", { name: /Collapse sidebar/i }));

      fireEvent.click(screen.getByRole("button", { name: /Appearance/i }));
      act(() => {
        settingsListener?.(pushedUpdate);
      });
      await act(async () => {
        resolveFirst?.(staleResponse);
      });
      expect(document.documentElement.dataset.theme).toBe("dark");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Appearance/i }));
      });
      expect(document.documentElement.dataset.theme).toBe("dark");

      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
    } finally {
      restore();
    }
  });
});
