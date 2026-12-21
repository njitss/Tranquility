// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  type AppRoute,
  type AppSettings,
  type Book,
  type Collection,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  type LibraryChangeEvent,
  type LibraryRepository,
  type LibraryRpcRequest,
  type SettingsSection,
  type TTSAudioStreamFrame,
  type TTSPlaybackConfig,
  type TTSStreamAck,
  type UpdateStateSnapshot,
} from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";
import { TEST_BOOKS, createTestLibraryRepository } from "./helpers/library-fixtures.js";

async function openCollectionOptions(row: HTMLElement, collectionName: string) {
  const trigger = within(row).getByRole("button", {
    name: `Collection options ${collectionName}`,
  });
  fireEvent.click(trigger);
  const menu = await screen.findByRole("dialog", {
    name: `Collection options ${collectionName}`,
  });
  return { trigger, menu };
}

function testCollection(
  id: string,
  name: string,
  parentId: string | null,
  createdAt: string,
): Collection {
  return { id, name, parentId, icon: null, createdAt };
}

function createDragDataTransfer(): DataTransfer {
  const store = new Map<string, string>();
  return {
    dropEffect: "none",
    effectAllowed: "all",
    setData: (format: string, value: string) => {
      store.set(format, value);
    },
    getData: (format: string) => store.get(format) ?? "",
    clearData: () => {
      store.clear();
    },
    setDragImage: () => {},
    files: [],
    items: [],
    types: [],
  } as unknown as DataTransfer;
}

function dispatchDragOver(element: Element, dataTransfer: DataTransfer): Event {
  const event = createEvent.dragOver(element, { dataTransfer });
  fireEvent(element, event);
  return event;
}

function testBook(
  id: string,
  title: string,
  collectionIds: string[],
  overrides: Partial<Book> = {},
): Book {
  const base = TEST_BOOKS[0];
  if (!base) {
    throw new Error("Expected TEST_BOOKS fixture");
  }
  return {
    ...base,
    id,
    title,
    collectionIds,
    ...overrides,
  };
}

function renderLibraryShell(ui: Parameters<typeof render>[0]) {
  const result = render(ui);
  fireEvent.click(screen.getByRole("button", { name: /Expand sidebar/i }));
  fireEvent.click(screen.getByRole("button", { name: /^All Books/ }));
  return result;
}

function installBridgeMock(overrides?: {
  usesNativeNowPlaying?: boolean;
  getSettings?: () => Promise<AppSettings>;
  updateSettings?: (patch: unknown) => Promise<AppSettings>;
  getState?: () => Promise<DesktopAppState>;
  onStateChanged?: (listener: (state: DesktopAppState) => void) => () => void;
  speak?: (request: unknown) => Promise<unknown>;
  controlSpeech?: (request: unknown) => Promise<unknown>;
  stopReadAloud?: (request?: unknown) => Promise<void>;
  onSettingsChanged?: (listener: (next: AppSettings) => void) => () => void;
  onNavigate?: (listener: (route: AppRoute) => void) => () => void;
  onSettingsFocus?: (listener: (event: SettingsSection) => void) => () => void;
  openBookWindow?: (bookId: string) => Promise<void>;
  libraryCall?: (request: LibraryRpcRequest) => Promise<unknown>;
  onLibraryChanged?: (listener: (event: LibraryChangeEvent) => void) => () => void;
  onTtsAudioFrame?: (listener: (frame: TTSAudioStreamFrame) => void) => () => void;
  ackTtsSentence?: (ack: TTSStreamAck) => Promise<void>;
  getTtsPlaybackConfig?: () => Promise<TTSPlaybackConfig>;
  onTtsPlaybackConfigChanged?: (listener: (config: TTSPlaybackConfig) => void) => () => void;
  getUpdateState?: () => Promise<UpdateStateSnapshot>;
  checkForUpdates?: () => Promise<UpdateStateSnapshot>;
  openUpdateRelease?: () => Promise<void>;
  onUpdateStateChanged?: (listener: (state: UpdateStateSnapshot) => void) => () => void;
}) {
  const original = window.tranquility;
  const mockBridge = {
    ...(overrides?.usesNativeNowPlaying !== undefined
      ? { usesNativeNowPlaying: overrides.usesNativeNowPlaying }
      : {}),
    getSettings: overrides?.getSettings ?? vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
    updateSettings: overrides?.updateSettings ?? vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
    ...(overrides?.getState ? { getState: overrides.getState } : {}),
    ...(overrides?.onStateChanged ? { onStateChanged: overrides.onStateChanged } : {}),
    ...(overrides?.speak ? { speak: overrides.speak } : {}),
    ...(overrides?.controlSpeech ? { controlSpeech: overrides.controlSpeech } : {}),
    ...(overrides?.stopReadAloud ? { stopReadAloud: overrides.stopReadAloud } : {}),
    onSettingsChanged: overrides?.onSettingsChanged ?? vi.fn().mockReturnValue(() => {}),
    onNavigate: overrides?.onNavigate ?? vi.fn().mockReturnValue(() => {}),
    ...(overrides?.onSettingsFocus ? { onSettingsFocus: overrides.onSettingsFocus } : {}),
    openBookWindow: overrides?.openBookWindow ?? vi.fn().mockResolvedValue(undefined),
    ...(overrides?.libraryCall ? { libraryCall: overrides.libraryCall } : {}),
    onLibraryChanged: overrides?.onLibraryChanged ?? vi.fn().mockReturnValue(() => {}),
    ...(overrides?.onTtsAudioFrame ? { onTtsAudioFrame: overrides.onTtsAudioFrame } : {}),
    ...(overrides?.ackTtsSentence ? { ackTtsSentence: overrides.ackTtsSentence } : {}),
    ...(overrides?.getTtsPlaybackConfig
      ? { getTtsPlaybackConfig: overrides.getTtsPlaybackConfig }
      : {}),
    ...(overrides?.onTtsPlaybackConfigChanged
      ? { onTtsPlaybackConfigChanged: overrides.onTtsPlaybackConfigChanged }
      : {}),
    ...(overrides?.getUpdateState ? { getUpdateState: overrides.getUpdateState } : {}),
    ...(overrides?.checkForUpdates ? { checkForUpdates: overrides.checkForUpdates } : {}),
    ...(overrides?.openUpdateRelease ? { openUpdateRelease: overrides.openUpdateRelease } : {}),
    ...(overrides?.onUpdateStateChanged
      ? { onUpdateStateChanged: overrides.onUpdateStateChanged }
      : {}),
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
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    cleanup();
    canvasContextSpy.mockRestore();
    delete document.documentElement.dataset.theme;
    document.documentElement.removeAttribute("style");
  });

  it("renders Library after choosing it and filters books by Collection and All Books", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      const { container } = renderLibraryShell(<AppShell repository={repository} />);

      const shellRoot = container.firstElementChild as HTMLElement;
      expect(shellRoot).toHaveClass("h-dvh", "overflow-hidden");
      const titlebar = screen.getByTestId("window-titlebar");
      expect(titlebar).toHaveClass("bg-transparent");
      expect(within(titlebar).queryByText("Tranquility")).not.toBeInTheDocument();

      const sidebar = await screen.findByRole("complementary", { name: /library sidebar/i });
      expect(sidebar).toHaveClass(
        "h-full",
        "w-64",
        "pt-(--tq-layout-window-titlebar-height)",
        "bg-surface-low",
      );
      expect(
        sidebar.querySelector('[class*="absolute"][class*="-webkit-app-region:drag"]'),
      ).not.toBeNull();
      expect(within(sidebar).getByText("Tranquility")).toBeInTheDocument();
      expect(within(sidebar).queryByText("Reading Room")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("E-Books")).not.toBeInTheDocument();

      const nav = within(sidebar).getByRole("navigation", { name: /library/i });
      expect(nav).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");
      expect(within(nav).queryByText("Tranquility")).not.toBeInTheDocument();
      const libraryToggle = within(nav).getByRole("button", { name: /^Library$/i });
      expect(libraryToggle).toHaveAttribute("aria-expanded", "true");
      const libraryChildren = libraryToggle.nextElementSibling as HTMLElement;
      expect(libraryChildren).toHaveClass("pl-gutter-md");
      expect(within(nav).getByText("Collections")).toBeInTheDocument();

      const main = screen.getByRole("main");
      expect(main).toHaveClass("h-full", "overflow-y-auto");

      const allBooksButton = await within(nav).findByRole("button", { name: /All Books.*4/i });
      expect(allBooksButton).toHaveTextContent("4");

      const craftButton = await within(nav).findByRole("button", {
        name: /^Craft & Design/,
      });
      expect(craftButton.textContent).toBe("Craft & Design");

      expect(await screen.findByText("Lanterns at Dusk")).toBeInTheDocument();
      expect(screen.getByText("Harbor Sketches")).toBeInTheDocument();

      fireEvent.click(craftButton);

      expect(await screen.findByText("Harbor Sketches")).toBeInTheDocument();
      expect(screen.queryByText("Lanterns at Dusk")).not.toBeInTheDocument();

      fireEvent.click(allBooksButton);

      expect(await screen.findByText("Lanterns at Dusk")).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("renders nested Collections as a creation-ordered tree with accessible chevrons, selection, and transient expansion", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-studio", "Studio", "col-beta", "2026-11-20T10:00:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-21T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      const { unmount } = renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      const fieldRow = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const craftRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      expect(
        fieldRow.compareDocumentPosition(craftRow) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        within(nav).queryByRole("button", { name: /Expand|Collapse Field Notes/ }),
      ).not.toBeInTheDocument();

      const collapseCraft = within(craftRow).getByRole("button", {
        name: "Collapse Craft & Design",
      });
      expect(collapseCraft).toHaveAttribute("aria-expanded", "true");

      const ceramicsButton = within(nav).getByRole("button", { name: /^Ceramics$/ });
      const studioButton = within(nav).getByRole("button", { name: /^Studio$/ });
      const glazeButton = within(nav).getByRole("button", { name: /^Glaze$/ });
      const craftItem = craftRow.closest("li");
      const ceramicsItem = ceramicsButton.closest("li");
      const craftChildList = ceramicsButton.closest("ul");
      const glazeChildList = glazeButton.closest("ul");
      expect(craftItem).not.toBeNull();
      expect(ceramicsItem).not.toBeNull();
      expect(craftChildList).not.toBeNull();
      expect(glazeChildList).not.toBeNull();
      expect(craftItem).toContainElement(craftChildList);
      expect(ceramicsItem).toContainElement(glazeChildList);
      expect(craftChildList).toHaveClass("pl-gutter-md");
      expect(glazeChildList).toHaveClass("pl-gutter-md");
      expect(
        ceramicsButton.compareDocumentPosition(studioButton) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(within(nav).getByRole("button", { name: "Collapse Ceramics" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );

      const ceramicsRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
      const { menu } = await openCollectionOptions(ceramicsRow, "Ceramics");
      const renameItem = within(menu).getByRole("button", {
        name: "Rename Collection Ceramics",
      });
      const newInsideItem = within(menu).getByRole("button", {
        name: "New Collection Inside Ceramics",
      });
      const moveItem = within(menu).getByRole("button", {
        name: "Move Collection Ceramics",
      });
      const deleteItem = within(menu).getByRole("button", {
        name: "Delete Collection Ceramics",
      });
      expect(moveItem).toHaveTextContent("Move Collection…");
      for (const [before, after] of [
        [renameItem, newInsideItem],
        [newInsideItem, moveItem],
        [moveItem, deleteItem],
      ] as const) {
        expect(
          before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      }
      fireEvent.keyDown(document, { key: "Escape" });

      fireEvent.click(ceramicsButton);
      expect(await screen.findByRole("heading", { name: "Ceramics" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /^Ceramics$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );

      fireEvent.click(collapseCraft);
      expect(
        within(craftRow).getByRole("button", { name: "Expand Craft & Design" }),
      ).toHaveAttribute("aria-expanded", "false");
      expect(within(nav).queryByRole("button", { name: /^Ceramics$/ })).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Ceramics" })).toBeInTheDocument();

      fireEvent.click(within(craftRow).getByRole("button", { name: "Expand Craft & Design" }));
      expect(within(nav).getByRole("button", { name: /^Ceramics$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );

      fireEvent.click(within(craftRow).getByRole("button", { name: "Collapse Craft & Design" }));
      unmount();
      renderLibraryShell(<AppShell repository={repository} />);
      const remountedNav = await screen.findByRole("navigation", { name: /library/i });
      const remountedCraftRow = await within(remountedNav).findByRole("group", {
        name: "Collection Craft & Design",
      });
      expect(
        within(remountedCraftRow).getByRole("button", { name: "Collapse Craft & Design" }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(
        await within(remountedNav).findByRole("button", { name: /^Ceramics$/ }),
      ).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("aligns parent, child, grandchild, and leaf Collection rows with consistent toggle slots and indentation", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-fiction", "Fiction", null, "2026-12-01T00:00:00.000Z"),
        testCollection(
          "col-harry-potter",
          "Harry Potter",
          "col-fiction",
          "2026-12-01T00:00:01.000Z",
        ),
        testCollection("col-test-nested", "test", "col-harry-potter", "2026-12-01T00:00:02.000Z"),
        testCollection("col-test-root", "test", null, "2026-12-01T00:00:03.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const fictionRow = await within(nav).findByRole("group", { name: "Collection Fiction" });
      const harryRow = within(nav).getByRole("group", { name: "Collection Harry Potter" });
      const rootList = within(nav).getByRole("list", { name: "Collections" });
      const testRows = within(nav).getAllByRole("group", { name: "Collection test" });
      expect(testRows).toHaveLength(2);
      const rootTestRow = testRows.find((row) => row.closest("ul") === rootList);
      const nestedTestRow = testRows.find((row) => row.closest("ul") !== rootList);
      if (!rootTestRow || !nestedTestRow) {
        throw new Error("Expected root and nested leaf Collection rows");
      }

      expect(rootList).toHaveClass("p-0");
      const harryList = harryRow.closest("ul");
      const nestedTestList = nestedTestRow.closest("ul");
      expect(harryList).not.toBeNull();
      expect(nestedTestList).not.toBeNull();
      expect(harryList).not.toBe(rootList);
      expect(nestedTestList).not.toBe(harryList);
      expect(harryList).toHaveClass("pl-gutter-md");
      expect(nestedTestList).toHaveClass("pl-gutter-md");
      expect(fictionRow.closest("li")).toContainElement(harryList);
      expect(harryRow.closest("li")).toContainElement(nestedTestList);
      expect(rootTestRow.closest("ul")).toBe(rootList);

      const fictionToggle = within(fictionRow).getByRole("button", { name: "Collapse Fiction" });
      const harryToggle = within(harryRow).getByRole("button", {
        name: "Collapse Harry Potter",
      });
      expect(fictionToggle).toHaveAttribute("aria-expanded", "true");
      expect(harryToggle).toHaveAttribute("aria-expanded", "true");
      expect(fictionToggle).toHaveClass("w-(--tq-layout-control-icon-xs)", "shrink-0");
      expect(harryToggle).toHaveClass("w-(--tq-layout-control-icon-xs)", "shrink-0");
      expect((fictionRow.firstElementChild as HTMLElement).firstElementChild).toBe(fictionToggle);
      expect((harryRow.firstElementChild as HTMLElement).firstElementChild).toBe(harryToggle);

      for (const row of [nestedTestRow, rootTestRow]) {
        const rowBody = row.firstElementChild as HTMLElement;
        const toggleSlot = rowBody.firstElementChild as HTMLElement;
        expect(
          within(row).queryByRole("button", { name: /Expand|Collapse/ }),
        ).not.toBeInTheDocument();
        expect(toggleSlot.tagName).toBe("SPAN");
        expect(toggleSlot).toHaveAttribute("aria-hidden", "true");
        expect(toggleSlot).toHaveClass("w-5", "h-6", "shrink-0");
        const iconAndName = rowBody.children[1] as HTMLElement;
        expect(iconAndName).toContainElement(
          within(row).getByRole("button", { name: "Change icon for Collection test" }),
        );
        const nameButton = within(row).getByRole("button", { name: /^test$/ });
        expect(iconAndName).toContainElement(nameButton);
        expect(nameButton).toHaveClass("justify-start");
      }

      fireEvent.click(
        within(harryRow).getByRole("button", { name: "New Collection Inside Harry Potter" }),
      );
      const createForm = within(harryRow.closest("li") as HTMLElement)
        .getByLabelText("Collection name")
        .closest("form");
      expect(createForm).toHaveClass("pl-gutter-md", "pr-gutter-xs");
    } finally {
      restore();
    }
  });

  it("sets and removes a Lucide Collection icon from the sidebar icon picker and persists it", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z")],
    });
    const updateSpy = vi.spyOn(repository, "updateCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const rowElement = row as HTMLElement;

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(
        within(dialog).getByRole("heading", { name: "Change Collection Icon" }),
      ).toBeInTheDocument();
      expect(within(dialog).getByRole("tab", { name: "Lucide" })).toBeInTheDocument();
      expect(within(dialog).getByText("Default Collection icon")).toBeInTheDocument();
      const search = within(dialog).getByRole("textbox", { name: "Search Lucide icons" });
      await vi.waitFor(() => {
        expect(search).toHaveFocus();
      });
      fireEvent.change(search, { target: { value: "book open" } });
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Select Lucide icon book-open" }),
      );
      expect(within(dialog).getByText("book-open")).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      await vi.waitFor(() => {
        const icon = rowElement.querySelector("svg.lucide-book-open");
        expect(icon).not.toBeNull();
        expect(icon).toHaveClass("text-primary");
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "lucide",
        name: "book-open",
        color: null,
      });
      expect(updateSpy).toHaveBeenLastCalledWith("col-alpha", {
        icon: { kind: "lucide", name: "book-open", color: null },
      });

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const removeDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(within(removeDialog).getByText("book-open")).toBeInTheDocument();
      fireEvent.click(within(removeDialog).getByRole("button", { name: "Remove icon" }));
      expect(within(removeDialog).getByText("Default Collection icon")).toBeInTheDocument();
      fireEvent.click(within(removeDialog).getByRole("button", { name: "Apply" }));

      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toBeNull();
      await vi.waitFor(() => {
        expect(rowElement.querySelector("svg.lucide-book-open")).toBeNull();
      });
    } finally {
      restore();
    }
  });

  it("opens the icon picker from the options menu, discards drafts on Escape and Cancel, and keeps icon clicks separate from selection", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z")],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const nameButton = within(row).getByRole("button", { name: "Field Notes" });

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      const lucideGrid = within(dialog).getByRole("group", { name: "Lucide icons" });
      expect(
        within(dialog).queryByRole("button", { name: "Next icon page" }),
      ).not.toBeInTheDocument();
      expect(within(lucideGrid).getAllByRole("button").length).toBeLessThan(100);
      expect(
        within(lucideGrid).queryByRole("button", { name: "Select Lucide icon zap" }),
      ).not.toBeInTheDocument();
      fireEvent.scroll(lucideGrid, { target: { scrollTop: 1_000_000 } });
      expect(
        await within(lucideGrid).findByRole("button", { name: "Select Lucide icon zap" }),
      ).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(within(dialog).getByRole("tab", { name: "Lucide" }));
      expect(
        within(dialog).getByRole("button", { name: "Select Lucide icon a-arrow-down" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: "Select Lucide icon zap" }),
      ).not.toBeInTheDocument();
      const remountedLucideGrid = within(dialog).getByRole("group", { name: "Lucide icons" });
      remountedLucideGrid.focus();
      fireEvent.keyDown(remountedLucideGrid, { key: "End" });
      expect(
        await within(dialog).findByRole("button", { name: "Select Lucide icon zap" }),
      ).toBeInTheDocument();
      fireEvent.keyDown(remountedLucideGrid, { key: "Home" });
      expect(
        within(dialog).getByRole("button", { name: "Select Lucide icon a-arrow-down" }),
      ).toBeInTheDocument();
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Search Lucide icons" }), {
        target: { value: "star" },
      });
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Select Lucide icon star" }),
      );
      expect(within(dialog).getByText("star")).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "Escape" });
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toBeNull();
      expect(screen.queryByRole("heading", { name: "Field Notes" })).not.toBeInTheDocument();

      fireEvent.click(nameButton);
      expect(await screen.findByRole("heading", { name: "Field Notes" })).toBeInTheDocument();

      const { menu } = await openCollectionOptions(row, "Field Notes");
      fireEvent.click(within(menu).getByRole("button", { name: "Change Icon Field Notes" }));
      const menuDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      fireEvent.change(within(menuDialog).getByRole("textbox", { name: "Search Lucide icons" }), {
        target: { value: "star" },
      });
      fireEvent.click(
        await within(menuDialog).findByRole("button", { name: "Select Lucide icon star" }),
      );
      fireEvent.click(within(menuDialog).getByRole("button", { name: "Cancel" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toBeNull();
    } finally {
      restore();
    }
  });

  it("renders stored custom-colored Lucide and emoji Collection icons through the shared sidebar renderer", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        {
          id: "col-colored",
          name: "Colored",
          parentId: null,
          icon: { kind: "lucide", name: "book-heart", color: "#3a7d44" },
          createdAt: "2026-11-15T10:00:00.000Z",
        },
        {
          id: "col-emoji",
          name: "Emoji",
          parentId: null,
          icon: { kind: "emoji", emoji: "📚" },
          createdAt: "2026-11-16T10:00:00.000Z",
        },
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const coloredRow = await within(nav).findByRole("group", { name: "Collection Colored" });
      await vi.waitFor(() => {
        const icon = coloredRow.querySelector("svg.lucide-book-heart");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#3a7d44");
        expect(icon).not.toHaveClass("text-primary");
      });

      const emojiRow = within(nav).getByRole("group", { name: "Collection Emoji" });
      const emoji = emojiRow.querySelector('[data-collection-icon="emoji"]');
      expect(emoji).toHaveTextContent("📚");
      expect(emoji).not.toHaveClass("text-primary");
      fireEvent.click(within(emojiRow).getByRole("button", { name: "Emoji" }));
      await vi.waitFor(() => {
        expect(within(emojiRow).getByRole("button", { name: "Emoji" })).toHaveAttribute(
          "aria-current",
          "page",
        );
      });
      expect(emoji).not.toHaveClass("text-primary");
    } finally {
      restore();
    }
  });

  it("edits, validates, clears, and persists a Lucide Collection icon color from the picker", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z")],
    });
    const customSettings = structuredClone(DEFAULT_APP_SETTINGS);
    customSettings.appearance.appTheme = {
      activeCustomThemeId: "theme-app-color",
      customThemes: [
        {
          id: "theme-app-color",
          name: "Color Theme",
          baseMode: "standard",
          colors: {
            accent: "#123456",
          },
        },
      ],
    };
    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(customSettings),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await vi.waitFor(() => {
        expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      });
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const rowElement = row as HTMLElement;

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      const hexInput = within(dialog).getByRole("textbox", { name: "Lucide icon hex color" });
      const colorPicker = within(dialog).getByLabelText("Lucide icon color picker");
      expect(hexInput).toHaveValue("#123456");
      expect(colorPicker).toHaveValue("#123456");
      expect(within(dialog).queryByRole("button", { name: /default/i })).not.toBeInTheDocument();

      fireEvent.change(within(dialog).getByRole("textbox", { name: "Search Lucide icons" }), {
        target: { value: "book-open" },
      });
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Select Lucide icon book-open" }),
      );
      const preview = within(dialog).getByRole("img", { name: "Collection icon preview" });
      await vi.waitFor(() => {
        expect(preview.querySelector("svg.lucide-book-open")).toHaveClass("text-primary");
      });

      fireEvent.change(hexInput, { target: { value: "not-a-color" } });
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Enter a 6-digit hex color like #3A7D44.",
      );
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeDisabled();
      expect((await repository.listCollections())[0]?.icon).toBeNull();

      fireEvent.change(hexInput, { target: { value: "#AA3344" } });
      expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
      await vi.waitFor(() => {
        const icon = preview.querySelector("svg.lucide-book-open");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#aa3344");
        expect(icon).not.toHaveClass("text-primary");
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "lucide",
        name: "book-open",
        color: "#aa3344",
      });
      await vi.waitFor(() => {
        const icon = rowElement.querySelector("svg.lucide-book-open");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#aa3344");
        expect(icon).not.toHaveClass("text-primary");
      });

      fireEvent.click(within(row).getByRole("button", { name: "Field Notes" }));
      expect(await screen.findByRole("heading", { name: "Field Notes" })).toBeInTheDocument();
      await vi.waitFor(() => {
        const icon = rowElement.querySelector("svg.lucide-book-open");
        expect(icon).toHaveAttribute("stroke", "#aa3344");
        expect(icon).not.toHaveClass("text-primary");
      });

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const reopenDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      const reopenHex = within(reopenDialog).getByRole("textbox", {
        name: "Lucide icon hex color",
      });
      const reopenPicker = within(reopenDialog).getByLabelText("Lucide icon color picker");
      expect(reopenHex).toHaveValue("#AA3344");
      expect(reopenPicker).toHaveValue("#aa3344");

      fireEvent.change(reopenPicker, { target: { value: "#00ff00" } });
      expect(reopenHex).toHaveValue("#00FF00");
      const reopenPreview = within(reopenDialog).getByRole("img", {
        name: "Collection icon preview",
      });
      await vi.waitFor(() => {
        const icon = reopenPreview.querySelector("svg.lucide-book-open");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#00ff00");
      });

      fireEvent.change(reopenHex, { target: { value: "" } });
      await vi.waitFor(() => {
        expect(reopenPreview.querySelector("svg.lucide-book-open")).toHaveClass("text-primary");
      });
      fireEvent.blur(reopenHex);
      expect(reopenHex).toHaveValue("#123456");
      fireEvent.click(within(reopenDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "lucide",
        name: "book-open",
        color: null,
      });
      await vi.waitFor(() => {
        expect(rowElement.querySelector("svg.lucide-book-open")).toHaveClass("text-primary");
      });
    } finally {
      restore();
    }
  });

  it("selects an emoji from the Emoji tab, preserves Lucide drafts across tabs, and drops Lucide color on Apply", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        {
          ...testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
          icon: { kind: "lucide", name: "star", color: "#aa3344" },
        },
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const rowElement = row as HTMLElement;

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(within(dialog).getByRole("tab", { name: "Lucide" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(within(dialog).getByRole("tab", { name: "Emoji" })).toHaveAttribute(
        "aria-selected",
        "false",
      );
      const preview = within(dialog).getByRole("img", { name: "Collection icon preview" });
      await vi.waitFor(() => {
        const icon = preview.querySelector("svg.lucide-star");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#aa3344");
      });

      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      expect(
        within(dialog).queryByRole("textbox", { name: "Lucide icon hex color" }),
      ).not.toBeInTheDocument();
      expect(within(dialog).queryByLabelText("Lucide icon color picker")).not.toBeInTheDocument();
      const emojiSearch = within(dialog).getByRole("textbox", { name: "Search emoji" });
      fireEvent.change(emojiSearch, { target: { value: "coffee" } });
      expect(
        await within(dialog).findByRole("button", { name: "Select emoji ☕" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: "Select emoji 📚" }),
      ).not.toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Nature" }));
      fireEvent.change(emojiSearch, { target: { value: "books" } });
      expect(within(dialog).getByText(/No emoji match/)).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: "Select emoji 📚" }),
      ).not.toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "herb" } });
      expect(
        await within(dialog).findByRole("button", { name: "Select emoji 🌿" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: "Select emoji 📚" }),
      ).not.toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "All" }));
      fireEvent.change(emojiSearch, { target: { value: "books" } });
      fireEvent.click(await within(dialog).findByRole("button", { name: "Select emoji 📚" }));
      expect(within(dialog).getByRole("textbox", { name: "Custom emoji" })).toHaveValue("📚");
      expect(preview.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");

      fireEvent.click(within(dialog).getByRole("tab", { name: "Lucide" }));
      expect(within(dialog).getByRole("textbox", { name: "Lucide icon hex color" })).toHaveValue(
        "#AA3344",
      );
      await vi.waitFor(() => {
        const icon = preview.querySelector("svg.lucide-star");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#aa3344");
      });

      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      expect(preview.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "emoji",
        emoji: "📚",
      });
      await vi.waitFor(() => {
        const icon = rowElement.querySelector('[data-collection-icon="emoji"]');
        expect(icon).toHaveTextContent("📚");
        expect(icon).not.toHaveClass("text-primary");
        expect(rowElement.querySelector("svg.lucide-star")).toBeNull();
      });

      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const reopenDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(within(reopenDialog).getByRole("tab", { name: "Emoji" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(within(reopenDialog).getByRole("textbox", { name: "Custom emoji" })).toHaveValue("📚");
      fireEvent.click(within(reopenDialog).getByRole("tab", { name: "Lucide" }));
      const hexInput = within(reopenDialog).getByRole("textbox", {
        name: "Lucide icon hex color",
      });
      expect((hexInput as HTMLInputElement).value).toMatch(/^#[0-9A-F]{6}$/);
      expect(hexInput).not.toHaveValue("#AA3344");

      fireEvent.click(within(reopenDialog).getByRole("button", { name: "Remove icon" }));
      expect(within(reopenDialog).getByText("Default Collection icon")).toBeInTheDocument();
      fireEvent.click(within(reopenDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toBeNull();
      await vi.waitFor(() => {
        expect(rowElement.querySelector('[data-collection-icon="emoji"]')).toBeNull();
      });
    } finally {
      restore();
    }
  });

  it("searches and virtualizes the full Unicode emoji catalog", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z")],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      const emojiGrid = within(dialog).getByRole("group", { name: "Emoji icons" });
      expect(within(emojiGrid).getAllByRole("button").length).toBeLessThan(200);
      const emojiSearch = within(dialog).getByRole("textbox", { name: "Search emoji" });

      emojiGrid.focus();
      fireEvent.keyDown(emojiGrid, { key: "End" });
      expect(
        await within(emojiGrid).findByRole("button", {
          name: "Select emoji 🏴󠁧󠁢󠁷󠁬󠁳󠁿",
        }),
      ).toBeInTheDocument();
      expect(
        within(emojiGrid).queryByRole("button", { name: "Select emoji 📚" }),
      ).not.toBeInTheDocument();
      fireEvent.keyDown(emojiGrid, { key: "Home" });
      expect(
        await within(emojiGrid).findByRole("button", { name: "Select emoji 📚" }),
      ).toBeInTheDocument();
      fireEvent.scroll(emojiGrid, { target: { scrollTop: 1_000_000 } });
      expect(
        await within(emojiGrid).findByRole("button", {
          name: "Select emoji 🏴󠁧󠁢󠁷󠁬󠁳󠁿",
        }),
      ).toBeInTheDocument();
      expect(
        within(emojiGrid).queryByRole("button", { name: "Select emoji 😀" }),
      ).not.toBeInTheDocument();
      expect(within(emojiGrid).getAllByRole("button").length).toBeLessThan(200);

      fireEvent.change(emojiSearch, { target: { value: "fox" } });
      expect(
        await within(dialog).findByRole("button", { name: "Select emoji 🦊" }),
      ).toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "coffee" } });
      expect(
        await within(dialog).findByRole("button", { name: "Select emoji ☕" }),
      ).toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Flags" }));
      expect(
        await within(emojiGrid).findByRole("button", { name: "Select emoji 🏁" }),
      ).toBeInTheDocument();
      expect(
        within(emojiGrid).queryByRole("button", { name: "Select emoji 😀" }),
      ).not.toBeInTheDocument();
      fireEvent.change(emojiSearch, { target: { value: "Japan" } });
      expect(
        await within(dialog).findByRole("button", { name: "Select emoji 🇯🇵" }),
      ).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("accepts any single emoji typed in the Emoji tab and rejects invalid input without saving", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z")],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      fireEvent.click(
        within(row).getByRole("button", { name: "Change icon for Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      const emojiInput = within(dialog).getByRole("textbox", { name: "Custom emoji" });
      const preview = within(dialog).getByRole("img", { name: "Collection icon preview" });

      fireEvent.change(emojiInput, { target: { value: "a" } });
      expect(emojiInput).toHaveValue("");
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a single emoji.");
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeDisabled();
      fireEvent.change(emojiInput, { target: { value: "abc" } });
      expect(emojiInput).toHaveValue("");
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a single emoji.");
      fireEvent.change(emojiInput, { target: { value: "📚📖" } });
      expect(emojiInput).toHaveValue("");
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a single emoji.");
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeDisabled();
      expect((await repository.listCollections())[0]?.icon).toBeNull();

      fireEvent.change(emojiInput, { target: { value: "🦊" } });
      expect(emojiInput).toHaveValue("🦊");
      expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
      expect(preview.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("🦊");
      fireEvent.change(emojiInput, { target: { value: "🦊x" } });
      expect(emojiInput).toHaveValue("🦊");
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a single emoji.");
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeEnabled();
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "emoji",
        emoji: "🦊",
      });
      await vi.waitFor(() => {
        expect(row.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("🦊");
      });
    } finally {
      restore();
    }
  });

  it("stages and commits a top-level New Collection icon with modal Apply, Remove icon reset, outer cancel, and error retry", async () => {
    const repository = createTestLibraryRepository({ collections: [] });
    const createSpy = vi.spyOn(repository, "createCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      fireEvent.click(within(nav).getByRole("button", { name: "New collection" }));
      const input = within(nav).getByLabelText("Collection name");
      const form = input.closest("form") as HTMLFormElement;
      const iconButton = within(form).getByRole("button", { name: "Choose Collection icon" });
      expect(iconButton.querySelector("svg.lucide-folder-open")).not.toBeNull();

      fireEvent.change(input, { target: { value: "New Top" } });
      fireEvent.click(iconButton);
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon New Top",
      });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Search Lucide icons" }), {
        target: { value: "book-open" },
      });
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Select Lucide icon book-open" }),
      );
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Lucide icon hex color" }), {
        target: { value: "#AA3344" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon New Top" }),
        ).not.toBeInTheDocument();
      });
      expect(createSpy).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        const staged = iconButton.querySelector("svg.lucide-book-open");
        expect(staged).not.toBeNull();
        expect(staged).toHaveAttribute("stroke", "#aa3344");
        expect(staged).not.toHaveClass("text-primary");
      });

      createSpy.mockRejectedValueOnce(new Error("Disk write failed"));
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to create Collection/i);
      expect(within(form).getByLabelText("Collection name")).toHaveValue("New Top");
      expect(iconButton.querySelector("svg.lucide-book-open")).toHaveAttribute("stroke", "#aa3344");

      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^New Top$/ })).toBeInTheDocument();
      });
      expect(createSpy).toHaveBeenLastCalledWith({
        name: "New Top",
        icon: { kind: "lucide", name: "book-open", color: "#aa3344" },
      });

      fireEvent.click(within(nav).getByRole("button", { name: "New collection" }));
      const resetInput = within(nav).getByLabelText("Collection name");
      const resetForm = resetInput.closest("form") as HTMLFormElement;
      const resetIconButton = within(resetForm).getByRole("button", {
        name: "Choose Collection icon",
      });
      fireEvent.change(resetInput, { target: { value: "Reset Icon" } });
      fireEvent.click(resetIconButton);
      const emojiDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Reset Icon",
      });
      fireEvent.click(within(emojiDialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(await within(emojiDialog).findByRole("button", { name: "Select emoji 📚" }));
      fireEvent.click(within(emojiDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Reset Icon" }),
        ).not.toBeInTheDocument();
      });
      expect(resetIconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent(
        "📚",
      );
      fireEvent.click(resetIconButton);
      const removeDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Reset Icon",
      });
      fireEvent.click(within(removeDialog).getByRole("button", { name: "Remove icon" }));
      fireEvent.click(within(removeDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Reset Icon" }),
        ).not.toBeInTheDocument();
      });
      expect(resetIconButton.querySelector('[data-collection-icon="emoji"]')).toBeNull();
      expect(resetIconButton.querySelector("svg.lucide-folder-open")).not.toBeNull();
      const callsBeforeResetCreate = createSpy.mock.calls.length;
      fireEvent.click(within(resetForm).getByRole("button", { name: "Create" }));
      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^Reset Icon$/ })).toBeInTheDocument();
      });
      expect(createSpy).toHaveBeenCalledTimes(callsBeforeResetCreate + 1);
      expect(createSpy).toHaveBeenLastCalledWith({ name: "Reset Icon" });

      fireEvent.click(within(nav).getByRole("button", { name: "New collection" }));
      const cancelInput = within(nav).getByLabelText("Collection name");
      const cancelForm = cancelInput.closest("form") as HTMLFormElement;
      const cancelIconButton = within(cancelForm).getByRole("button", {
        name: "Choose Collection icon",
      });
      fireEvent.change(cancelInput, { target: { value: "Abandoned" } });
      fireEvent.click(cancelIconButton);
      const cancelDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Abandoned",
      });
      fireEvent.click(within(cancelDialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(await within(cancelDialog).findByRole("button", { name: "Select emoji 📚" }));
      fireEvent.click(within(cancelDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Abandoned" }),
        ).not.toBeInTheDocument();
      });
      expect(cancelIconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent(
        "📚",
      );
      const callsBeforeCancel = createSpy.mock.calls.length;
      fireEvent.click(within(cancelForm).getByRole("button", { name: "Cancel" }));
      expect(within(nav).queryByLabelText("Collection name")).not.toBeInTheDocument();
      expect(within(nav).queryByRole("button", { name: /^Abandoned$/ })).not.toBeInTheDocument();
      expect(createSpy).toHaveBeenCalledTimes(callsBeforeCancel);
    } finally {
      restore();
    }
  });

  it("stages an emoji icon in the New Collection Inside form, preserves it when modal cancels, and commits it", async () => {
    const repository = createTestLibraryRepository({
      collections: [testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z")],
    });
    const createSpy = vi.spyOn(repository, "createCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const parentRow = await within(nav).findByRole("group", {
        name: "Collection Craft & Design",
      });
      fireEvent.click(
        within(parentRow).getByRole("button", {
          name: "New Collection Inside Craft & Design",
        }),
      );
      const input = within(parentRow.closest("li") as HTMLElement).getByLabelText(
        "Collection name",
      );
      const form = input.closest("form") as HTMLFormElement;
      const iconButton = within(form).getByRole("button", { name: "Choose Collection icon" });
      expect(iconButton.querySelector("svg.lucide-folder-open")).not.toBeNull();

      fireEvent.click(iconButton);
      const dialog = await screen.findByRole("dialog", {
        name: "Change Collection icon New Collection",
      });
      fireEvent.click(within(dialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(await within(dialog).findByRole("button", { name: "Select emoji 📚" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon New Collection" }),
        ).not.toBeInTheDocument();
      });
      expect(iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");
      expect(createSpy).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: "Art" } });
      fireEvent.click(iconButton);
      const cancelDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Art",
      });
      expect(within(cancelDialog).getByRole("tab", { name: "Emoji" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(within(cancelDialog).getByRole("textbox", { name: "Custom emoji" })).toHaveValue("📚");
      fireEvent.click(within(cancelDialog).getByRole("button", { name: "Select emoji 🎨" }));
      fireEvent.click(within(cancelDialog).getByRole("button", { name: "Cancel" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Art" }),
        ).not.toBeInTheDocument();
      });
      expect(iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");

      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^Art$/ })).toBeInTheDocument();
      });
      expect(createSpy).toHaveBeenLastCalledWith({
        name: "Art",
        parentId: "col-beta",
        icon: { kind: "emoji", emoji: "📚" },
      });
      const artRow = within(nav).getByRole("group", { name: "Collection Art" });
      expect(artRow.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent("📚");
    } finally {
      restore();
    }
  });

  it("stages, commits, preserves, and clears Collection icons through the inline rename form", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        {
          ...testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
          icon: { kind: "lucide", name: "star", color: "#aa3344" },
        },
      ],
    });
    const updateSpy = vi.spyOn(repository, "updateCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      const openRename = async (name: string) => {
        const row = await within(nav).findByRole("group", { name: `Collection ${name}` });
        const { menu } = await openCollectionOptions(row, name);
        fireEvent.click(within(menu).getByRole("button", { name: `Rename Collection ${name}` }));
        const input = within(row).getByLabelText("Collection name") as HTMLInputElement;
        const form = input.closest("form") as HTMLFormElement;
        const iconButton = within(form).getByRole("button", { name: "Choose Collection icon" });
        return { row, input, form, iconButton };
      };

      const first = await openRename("Field Notes");
      expect(first.input).toHaveValue("Field Notes");
      await vi.waitFor(() => {
        const icon = first.iconButton.querySelector("svg.lucide-star");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#aa3344");
        expect(icon).not.toHaveClass("text-primary");
      });

      fireEvent.click(first.iconButton);
      const firstDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(within(firstDialog).getByRole("tab", { name: "Lucide" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      fireEvent.click(within(firstDialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(await within(firstDialog).findByRole("button", { name: "Select emoji 📚" }));
      fireEvent.click(within(firstDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect(first.iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent(
        "📚",
      );
      fireEvent.click(within(first.form).getByRole("button", { name: "Cancel" }));
      expect(updateSpy).not.toHaveBeenCalled();
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "lucide",
        name: "star",
        color: "#aa3344",
      });

      const staged = await openRename("Field Notes");
      fireEvent.click(staged.iconButton);
      const stageDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      fireEvent.click(within(stageDialog).getByRole("tab", { name: "Emoji" }));
      fireEvent.click(await within(stageDialog).findByRole("button", { name: "Select emoji 📚" }));
      fireEvent.click(within(stageDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect(staged.iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent(
        "📚",
      );

      fireEvent.click(staged.iconButton);
      const modalCancelDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes",
      });
      expect(within(modalCancelDialog).getByRole("textbox", { name: "Custom emoji" })).toHaveValue(
        "📚",
      );
      fireEvent.click(within(modalCancelDialog).getByRole("tab", { name: "Lucide" }));
      fireEvent.change(
        within(modalCancelDialog).getByRole("textbox", { name: "Search Lucide icons" }),
        { target: { value: "book-open" } },
      );
      fireEvent.click(
        await within(modalCancelDialog).findByRole("button", {
          name: "Select Lucide icon book-open",
        }),
      );
      fireEvent.click(within(modalCancelDialog).getByRole("button", { name: "Cancel" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes" }),
        ).not.toBeInTheDocument();
      });
      expect(staged.iconButton.querySelector('[data-collection-icon="emoji"]')).toHaveTextContent(
        "📚",
      );
      fireEvent.change(staged.input, { target: { value: "  Field Notes Renamed  " } });
      fireEvent.click(within(staged.form).getByRole("button", { name: "Save" }));
      await vi.waitFor(() => {
        expect(
          within(nav).getByRole("button", { name: /^Field Notes Renamed$/ }),
        ).toBeInTheDocument();
      });
      expect(updateSpy).toHaveBeenLastCalledWith("col-alpha", {
        name: "Field Notes Renamed",
        icon: { kind: "emoji", emoji: "📚" },
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "emoji",
        emoji: "📚",
      });

      const untouched = await openRename("Field Notes Renamed");
      expect(
        untouched.iconButton.querySelector('[data-collection-icon="emoji"]'),
      ).toHaveTextContent("📚");
      fireEvent.change(untouched.input, { target: { value: "Field Notes Kept Icon" } });
      fireEvent.click(within(untouched.form).getByRole("button", { name: "Save" }));
      await vi.waitFor(() => {
        expect(
          within(nav).getByRole("button", { name: /^Field Notes Kept Icon$/ }),
        ).toBeInTheDocument();
      });
      expect(updateSpy).toHaveBeenLastCalledWith("col-alpha", {
        name: "Field Notes Kept Icon",
      });
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "emoji",
        emoji: "📚",
      });

      const cancelClear = await openRename("Field Notes Kept Icon");
      fireEvent.click(cancelClear.iconButton);
      const clearCancelDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes Kept Icon",
      });
      expect(within(clearCancelDialog).getByRole("tab", { name: "Emoji" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      fireEvent.click(within(clearCancelDialog).getByRole("button", { name: "Remove icon" }));
      fireEvent.click(within(clearCancelDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes Kept Icon" }),
        ).not.toBeInTheDocument();
      });
      expect(cancelClear.iconButton.querySelector("[data-collection-icon]")).toBeNull();
      fireEvent.click(within(cancelClear.form).getByRole("button", { name: "Cancel" }));
      expect((await repository.listCollections())[0]?.icon).toEqual({
        kind: "emoji",
        emoji: "📚",
      });

      const clear = await openRename("Field Notes Kept Icon");
      fireEvent.click(clear.iconButton);
      const clearDialog = await screen.findByRole("dialog", {
        name: "Change Collection icon Field Notes Kept Icon",
      });
      fireEvent.click(within(clearDialog).getByRole("button", { name: "Remove icon" }));
      fireEvent.click(within(clearDialog).getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Change Collection icon Field Notes Kept Icon" }),
        ).not.toBeInTheDocument();
      });
      expect(clear.iconButton.querySelector("[data-collection-icon]")).toBeNull();
      fireEvent.click(within(clear.form).getByRole("button", { name: "Save" }));
      await vi.waitFor(() => {
        expect(updateSpy).toHaveBeenLastCalledWith("col-alpha", {
          name: "Field Notes Kept Icon",
          icon: null,
        });
      });
      expect((await repository.listCollections())[0]?.icon).toBeNull();
      await vi.waitFor(() => {
        const row = within(nav).getByRole("group", { name: "Collection Field Notes Kept Icon" });
        expect(row.querySelector("[data-collection-icon]")).toBeNull();
      });
    } finally {
      restore();
    }
  });

  it("opens Move Collection from the sidebar menu with cycle-safe indented destinations and preselected effective parent", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-20T10:00:00.000Z"),
        testCollection("col-studio", "Studio", "col-beta", "2026-11-21T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const ceramicsRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const { menu } = await openCollectionOptions(ceramicsRow, "Ceramics");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Ceramics" }));

      const dialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      expect(within(dialog).getByRole("heading", { name: /Move Collection/ })).toBeInTheDocument();
      const destinations = within(dialog).getByRole("radiogroup", {
        name: "Destination collection",
      });
      const topLevel = within(destinations).getByRole("radio", { name: "Top level" });
      const fieldNotes = within(destinations).getByRole("radio", { name: "Field Notes" });
      const craft = within(destinations).getByRole("radio", { name: "Craft & Design" });
      const studio = within(destinations).getByRole("radio", { name: "Studio" });
      expect(studio).toBeDisabled();
      expect(
        within(destinations).queryByRole("radio", { name: "Ceramics" }),
      ).not.toBeInTheDocument();
      expect(within(destinations).queryByRole("radio", { name: "Glaze" })).not.toBeInTheDocument();
      expect(
        topLevel.compareDocumentPosition(fieldNotes) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        fieldNotes.compareDocumentPosition(craft) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(craft.compareDocumentPosition(studio) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      expect(craft).toBeChecked();
      expect(topLevel).not.toBeChecked();
      expect(within(dialog).getByRole("button", { name: /^Move$/ })).toBeDisabled();
      expect(within(dialog).getByRole("button", { name: /^Cancel$/ })).toBeEnabled();

      const craftItem = craft.closest("li");
      const studioList = studio.closest("ul");
      expect(craftItem).not.toBeNull();
      expect(studioList).not.toBeNull();
      expect(craftItem).toContainElement(studioList);
      expect(studioList).toHaveClass("pl-gutter-md");
      expect(fieldNotes.closest("ul")).toBe(destinations.querySelector("ul"));
      expect(fieldNotes.closest("ul")).not.toHaveClass("pl-gutter-md");

      fireEvent.keyDown(document, { key: "Escape" });
      await vi.waitFor(() => {
        expect(screen.queryByRole("dialog", { name: /Move Collection/ })).not.toBeInTheDocument();
      });

      const fieldRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const { menu: fieldMenu } = await openCollectionOptions(fieldRow, "Field Notes");
      fireEvent.click(
        within(fieldMenu).getByRole("button", { name: "Move Collection Field Notes" }),
      );
      const fieldDialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      expect(within(fieldDialog).getByRole("radio", { name: "Top level" })).toBeChecked();
      expect(within(fieldDialog).getByRole("button", { name: /^Move$/ })).toBeDisabled();
    } finally {
      restore();
    }
  });

  it("renders custom icons in Move Collection destinations with selection styling and unset fallbacks", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-source", "Source", null, "2026-11-15T10:00:00.000Z"),
        {
          ...testCollection("col-lucid", "Lucid", null, "2026-11-16T10:00:00.000Z"),
          icon: { kind: "lucide", name: "book-open", color: null },
        },
        {
          ...testCollection("col-colored", "Colored", null, "2026-11-17T10:00:00.000Z"),
          icon: { kind: "lucide", name: "star", color: "#3a7d44" },
        },
        {
          ...testCollection("col-emoji", "Emoji", null, "2026-11-18T10:00:00.000Z"),
          icon: { kind: "emoji", emoji: "📚" },
        },
        testCollection("col-unset", "Plain", null, "2026-11-19T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Source" });
      const { menu } = await openCollectionOptions(sourceRow, "Source");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Source" }));

      const dialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      const destinations = within(dialog).getByRole("radiogroup", {
        name: "Destination collection",
      });
      const topLevel = within(destinations).getByRole("radio", { name: "Top level" });
      const lucid = within(destinations).getByRole("radio", { name: "Lucid" });
      const colored = within(destinations).getByRole("radio", { name: "Colored" });
      const emoji = within(destinations).getByRole("radio", { name: "Emoji" });
      const plain = within(destinations).getByRole("radio", { name: "Plain" });

      expect(
        (topLevel.closest("label") as HTMLElement).querySelector("svg.lucide-folder"),
      ).toHaveClass("text-primary");
      await vi.waitFor(() => {
        const icon = lucid.closest("label")?.querySelector("svg.lucide-book-open");
        expect(icon).not.toBeNull();
        expect(icon).toHaveClass("text-primary");
      });

      fireEvent.click(colored);
      expect(colored).toBeChecked();
      const coloredLabel = colored.closest("label") as HTMLElement;
      await vi.waitFor(() => {
        const icon = coloredLabel.querySelector("svg.lucide-star");
        expect(icon).not.toBeNull();
        expect(icon).toHaveAttribute("stroke", "#3a7d44");
        expect(icon).not.toHaveClass("text-primary");
      });

      fireEvent.click(emoji);
      expect(emoji).toBeChecked();
      const emojiIcon = (emoji.closest("label") as HTMLElement).querySelector(
        '[data-collection-icon="emoji"]',
      );
      expect(emojiIcon).toHaveTextContent("📚");
      expect(emojiIcon).not.toHaveClass("text-primary");

      fireEvent.click(plain);
      expect(plain).toBeChecked();
      expect(
        (plain.closest("label") as HTMLElement).querySelector("svg.lucide-folder"),
      ).toHaveClass("text-primary");
      expect(
        screen.queryByRole("dialog", { name: /Change Collection icon/ }),
      ).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("moves an active Collection with busy and dismissal guards, keeps selection, auto-expands the destination, and restores row focus", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-20T10:00:00.000Z"),
        testCollection("col-target", "Philosophy", null, "2026-11-21T10:00:00.000Z"),
        testCollection("col-inner", "Aesthetics", "col-target", "2026-11-22T10:00:00.000Z"),
      ],
    });
    await repository.assignBookToCollection("book-sample-1", "col-ceramics");
    const originalMove = repository.moveCollection.bind(repository);
    let resolveMove: (() => Promise<void>) | undefined;
    const moveSpy = vi.spyOn(repository, "moveCollection").mockImplementationOnce(
      (collectionId, input) =>
        new Promise<Collection>((resolve) => {
          resolveMove = async () => {
            resolve(await originalMove(collectionId, input));
          };
        }),
    );
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      fireEvent.click(await within(nav).findByRole("button", { name: /^Ceramics$/ }));
      expect(await screen.findByRole("heading", { name: "Ceramics" })).toBeInTheDocument();

      const philosophyRow = within(nav).getByRole("group", {
        name: "Collection Philosophy",
      });
      fireEvent.click(within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }));
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();

      const ceramicsRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
      const { menu } = await openCollectionOptions(ceramicsRow, "Ceramics");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Ceramics" }));
      const dialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      const moveButton = within(dialog).getByRole("button", { name: /^Move$/ });
      expect(moveButton).toBeDisabled();

      const topLevel = within(dialog).getByRole("radio", { name: "Top level" });
      const currentParent = within(dialog).getByRole("radio", { name: "Craft & Design" });
      const aesthetics = within(dialog).getByRole("radio", { name: "Aesthetics" });
      const philosophy = within(dialog).getByRole("radio", { name: "Philosophy" });
      expect(aesthetics).toBeDisabled();
      fireEvent.click(topLevel);
      expect(moveButton).toBeEnabled();
      fireEvent.click(currentParent);
      expect(moveButton).toBeDisabled();
      fireEvent.click(philosophy);
      expect(moveButton).toBeEnabled();
      expect(philosophy).toBeChecked();

      const backdrop = dialog.parentElement as HTMLElement;
      fireEvent.click(moveButton);
      await vi.waitFor(() => {
        expect(moveSpy).toHaveBeenCalledWith("col-ceramics", { parentId: "col-target" });
      });
      const busyButton = within(dialog).getByRole("button", { name: "Moving…" });
      expect(busyButton).toBeDisabled();
      expect(within(dialog).getByRole("button", { name: /^Cancel$/ })).toBeDisabled();
      expect(within(dialog).getByRole("radio", { name: "Philosophy" })).toBeDisabled();
      fireEvent.keyDown(document, { key: "Escape" });
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);
      expect(screen.getByRole("dialog", { name: /Move Collection/ })).toBeInTheDocument();

      await act(async () => {
        await resolveMove?.();
      });

      await vi.waitFor(() => {
        expect(screen.queryByRole("dialog", { name: /Move Collection/ })).not.toBeInTheDocument();
      });
      expect(await screen.findByRole("heading", { name: "Ceramics" })).toBeInTheDocument();

      const expandedPhilosophyRow = within(nav).getByRole("group", {
        name: "Collection Philosophy",
      });
      expect(
        within(expandedPhilosophyRow).getByRole("button", { name: "Collapse Philosophy" }),
      ).toHaveAttribute("aria-expanded", "true");
      const aestheticsButton = within(nav).getByRole("button", { name: /^Aesthetics$/ });
      const ceramicsButton = within(nav).getByRole("button", { name: /^Ceramics$/ });
      const glazeButton = within(nav).getByRole("button", { name: /^Glaze$/ });
      expect(ceramicsButton).toHaveAttribute("aria-current", "page");
      expect(ceramicsButton.closest("ul")).toHaveClass("pl-gutter-md");
      expect(expandedPhilosophyRow.closest("li")).toContainElement(aestheticsButton.closest("li"));
      expect(expandedPhilosophyRow.closest("li")).toContainElement(ceramicsButton.closest("li"));
      expect(ceramicsButton.closest("li")).toContainElement(glazeButton.closest("li"));
      expect(
        (await repository.listCollections()).find((c) => c.id === "col-ceramics")?.parentId,
      ).toBe("col-target");
      expect(await repository.listBooks({ collectionId: "col-ceramics" })).toEqual([
        expect.objectContaining({ id: "book-sample-1" }),
      ]);
      expect(await repository.listBooks({ collectionId: "col-inner" })).toEqual([]);
      await vi.waitFor(() => {
        const movedRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
        expect(
          within(movedRow).getByRole("button", { name: "Collection options Ceramics" }),
        ).toHaveFocus();
      });
    } finally {
      restore();
    }
  });

  it("shows an inline move failure alert inside the open dialog, preserves the destination, and allows retry", async () => {
    const repository = createTestLibraryRepository();
    const moveSpy = vi
      .spyOn(repository, "moveCollection")
      .mockRejectedValueOnce(new Error("Disk write failed"));
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Craft & Design" });
      const { menu } = await openCollectionOptions(row, "Craft & Design");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Craft & Design" }));
      const dialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      fireEvent.click(within(dialog).getByRole("radio", { name: "Field Notes" }));
      fireEvent.click(within(dialog).getByRole("button", { name: /^Move$/ }));

      const alerts = await screen.findAllByRole("alert");
      expect(alerts).toHaveLength(1);
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Unable to move Collection.");
      expect(screen.getByRole("dialog", { name: /Move Collection/ })).toBeInTheDocument();
      expect(within(dialog).getByRole("radio", { name: "Field Notes" })).toBeChecked();
      expect(within(dialog).getByRole("button", { name: /^Move$/ })).toBeEnabled();
      expect(within(dialog).getByRole("button", { name: /^Cancel$/ })).toBeEnabled();
      expect(within(dialog).getByRole("radio", { name: "Top level" })).toBeEnabled();
      expect(moveSpy).toHaveBeenCalledTimes(1);
      expect(moveSpy).toHaveBeenCalledWith("col-beta", { parentId: "col-alpha" });

      fireEvent.click(within(dialog).getByRole("button", { name: /^Move$/ }));
      await vi.waitFor(() => {
        expect(screen.queryByRole("dialog", { name: /Move Collection/ })).not.toBeInTheDocument();
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(moveSpy).toHaveBeenCalledTimes(2);
      expect(moveSpy).toHaveBeenLastCalledWith("col-beta", { parentId: "col-alpha" });
      expect((await repository.listCollections()).find((c) => c.id === "col-beta")?.parentId).toBe(
        "col-alpha",
      );
      await vi.waitFor(() => {
        const alphaRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
        const movedRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
        expect(alphaRow.closest("li")).toContainElement(movedRow);
      });
    } finally {
      restore();
    }
  });

  it("cancels Move Collection with Escape and backdrop only while idle and restores trigger focus", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const { trigger, menu } = await openCollectionOptions(row, "Field Notes");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Field Notes" }));
      const openedDialog = await screen.findByRole("dialog", {
        name: /Move Collection Field Notes/,
      });
      expect(within(openedDialog).getByRole("radio", { name: "Top level" })).toHaveFocus();

      fireEvent.keyDown(document, { key: "Escape" });
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: /Move Collection Field Notes/ }),
        ).not.toBeInTheDocument();
      });
      expect(trigger).toHaveFocus();

      const { menu: nextMenu } = await openCollectionOptions(row, "Field Notes");
      fireEvent.click(
        within(nextMenu).getByRole("button", { name: "Move Collection Field Notes" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: /Move Collection Field Notes/,
      });
      const backdrop = dialog.parentElement as HTMLElement;
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: /Move Collection Field Notes/ }),
        ).not.toBeInTheDocument();
      });
      expect(trigger).toHaveFocus();
    } finally {
      restore();
    }
  });

  it("caps Move Collection destination indentation for legacy deeper Collections and disables destinations beyond three levels", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-move", "Field Notes", null, "2026-12-01T00:00:00.000Z"),
        testCollection("col-level-1", "Level 1", null, "2026-12-01T00:00:01.000Z"),
        testCollection("col-level-2", "Level 2", "col-level-1", "2026-12-01T00:00:02.000Z"),
        testCollection("col-level-3", "Level 3", "col-level-2", "2026-12-01T00:00:03.000Z"),
        testCollection("col-level-4", "Level 4", "col-level-3", "2026-12-01T00:00:04.000Z"),
        testCollection("col-level-5", "Level 5", "col-level-4", "2026-12-01T00:00:05.000Z"),
        testCollection("col-level-6", "Level 6", "col-level-5", "2026-12-01T00:00:06.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const { menu } = await openCollectionOptions(row, "Field Notes");
      fireEvent.click(within(menu).getByRole("button", { name: "Move Collection Field Notes" }));
      const dialog = await screen.findByRole("dialog", { name: /Move Collection/ });

      for (let level = 2; level <= 6; level += 1) {
        const radio = within(dialog).getByRole("radio", { name: `Level ${level}` });
        const parentList = radio.closest("ul");
        expect(parentList, `Level ${level} destination list`).not.toBeNull();
        if (level <= 2) {
          expect(radio).toBeEnabled();
        } else {
          expect(radio).toBeDisabled();
        }
        if (level <= 5) {
          expect(parentList).toHaveClass("pl-gutter-md");
        } else {
          expect(parentList).toHaveClass("pl-0");
          expect(parentList).not.toHaveClass("pl-gutter-md");
        }
      }
      expect(within(dialog).getByRole("radio", { name: "Level 1" }).closest("ul")).not.toHaveClass(
        "pl-gutter-md",
      );
    } finally {
      restore();
    }
  });

  it("reparents a Collection by dragging its sidebar row onto another Collection row", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-studio", "Studio", "col-beta", "2026-11-20T10:00:00.000Z"),
        testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-21T10:00:00.000Z"),
        testCollection("col-plates", "Plates", "col-alpha", "2026-11-22T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      expect(targetRow).toHaveAttribute("data-drop-target", "valid");
      expect(targetRow.firstElementChild).toHaveClass("ring-2");
      expect(dataTransfer.dropEffect).toBe("move");

      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      await vi.waitFor(() => {
        const fieldRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
        const ceramicsRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
        expect(fieldRow.closest("li")).toContainElement(ceramicsRow);
      });

      expect(targetRow).not.toHaveAttribute("data-drop-target");
      expect(
        (await repository.listCollections()).find((collection) => collection.id === "col-ceramics")
          ?.parentId,
      ).toBe("col-alpha");
      const ceramicsButton = within(nav).getByRole("button", { name: /^Ceramics$/ });
      const glazeButton = within(nav).getByRole("button", { name: /^Glaze$/ });
      const platesButton = within(nav).getByRole("button", { name: /^Plates$/ });
      expect(ceramicsButton.closest("li")).toContainElement(glazeButton.closest("li"));
      expect(ceramicsButton.closest("ul")).toBe(platesButton.closest("ul"));
      expect(
        ceramicsButton.compareDocumentPosition(platesButton) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      const craftRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      expect(
        within(nav)
          .getByRole("button", { name: /^Studio$/ })
          .closest("ul"),
      ).toBe(craftRow.closest("li")?.querySelector("ul"));
    } finally {
      restore();
    }
  });

  it("promotes a dragged Collection to the top level through the compact Top level drop target", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-studio", "Studio", "col-beta", "2026-11-20T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const dataTransfer = createDragDataTransfer();
      expect(
        within(nav).queryByRole("group", { name: "Top level drop target" }),
      ).not.toBeInTheDocument();

      fireEvent.dragStart(sourceRow, { dataTransfer });
      const topLevelTarget = within(nav).getByRole("group", {
        name: "Top level drop target",
      });
      expect(topLevelTarget).toHaveTextContent("Top level");
      expect(topLevelTarget).toHaveClass("absolute");
      const rootList = within(nav).getByRole("list", { name: "Collections" });
      expect(
        topLevelTarget.compareDocumentPosition(rootList) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      expect(dispatchDragOver(topLevelTarget, dataTransfer).defaultPrevented).toBe(true);
      expect(topLevelTarget).toHaveAttribute("data-drop-target", "valid");
      expect(dataTransfer.dropEffect).toBe("move");
      fireEvent.drop(topLevelTarget, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      await vi.waitFor(() => {
        expect(
          within(nav)
            .getByRole("button", { name: /^Ceramics$/ })
            .closest("ul"),
        ).toBe(rootList);
      });
      expect(
        within(nav).queryByRole("group", { name: "Top level drop target" }),
      ).not.toBeInTheDocument();
      expect(
        (await repository.listCollections()).find((collection) => collection.id === "col-ceramics")
          ?.parentId,
      ).toBeNull();
      const rootButtons = within(rootList).getAllByRole("button", {
        name: /^(Field Notes|Craft & Design|Ceramics)$/,
      });
      expect(rootButtons.map((button) => button.textContent)).toEqual([
        "Field Notes",
        "Craft & Design",
        "Ceramics",
      ]);
    } finally {
      restore();
    }
  });

  it("auto-expands a collapsed Collection after a brief hover during drag without changing selection", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-philosophy", "Philosophy", null, "2026-11-20T10:00:00.000Z"),
        testCollection("col-inner", "Aesthetics", "col-philosophy", "2026-11-21T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      fireEvent.click(await within(nav).findByRole("button", { name: /^Ceramics$/ }));
      expect(await screen.findByRole("heading", { name: "Ceramics" })).toBeInTheDocument();

      const philosophyRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.click(within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }));
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();

      const sourceRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
      const dataTransfer = createDragDataTransfer();
      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(dispatchDragOver(philosophyRow, dataTransfer).defaultPrevented).toBe(true);
      expect(philosophyRow).toHaveAttribute("data-drop-target", "valid");
      expect(
        within(philosophyRow).getByRole("button", { name: "Expand Philosophy" }),
      ).toHaveAttribute("aria-expanded", "false");
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /^Ceramics$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );

      await vi.waitFor(
        () => {
          expect(
            within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }),
          ).toHaveAttribute("aria-expanded", "true");
          expect(within(nav).getByRole("button", { name: /^Aesthetics$/ })).toBeInTheDocument();
        },
        { timeout: 1500 },
      );
      expect(screen.getByRole("heading", { name: "Ceramics" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /^Ceramics$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );

      const childRow = within(nav).getByRole("group", { name: "Collection Aesthetics" });
      expect(dispatchDragOver(childRow, dataTransfer).defaultPrevented).toBe(true);
      expect(childRow).toHaveAttribute("data-drop-target", "valid");
      fireEvent.drop(childRow, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      await vi.waitFor(() => {
        expect(
          within(nav).getByRole("group", { name: "Collection Philosophy" }).closest("li"),
        ).toContainElement(
          within(nav).getByRole("group", { name: "Collection Ceramics" }).closest("li"),
        );
      });
      expect(
        (await repository.listCollections()).find((collection) => collection.id === "col-ceramics")
          ?.parentId,
      ).toBe("col-inner");
    } finally {
      restore();
    }
  });

  it("rejects self, descendant, and depth-cap-violating Collection drops with an invalid target indication", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-20T10:00:00.000Z"),
        testCollection("col-philosophy", "Philosophy", null, "2026-11-21T10:00:00.000Z"),
        testCollection("col-inner", "Aesthetics", "col-philosophy", "2026-11-22T10:00:00.000Z"),
      ],
    });
    const moveSpy = vi.spyOn(repository, "moveCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const currentParentRow = within(nav).getByRole("group", {
        name: "Collection Craft & Design",
      });
      const descendantRow = within(nav).getByRole("group", { name: "Collection Glaze" });
      const depthTargetRow = within(nav).getByRole("group", { name: "Collection Aesthetics" });
      const dataTransfer = createDragDataTransfer();

      for (const invalidTarget of [sourceRow, currentParentRow, descendantRow, depthTargetRow]) {
        fireEvent.dragStart(sourceRow, { dataTransfer });
        expect(dispatchDragOver(invalidTarget, dataTransfer).defaultPrevented).toBe(false);
        expect(invalidTarget).toHaveAttribute("data-drop-target", "invalid");
        expect(invalidTarget.firstElementChild).toHaveClass("ring-error/60");
        expect(dataTransfer.dropEffect).toBe("none");
        fireEvent.drop(invalidTarget, { dataTransfer });
        fireEvent.dragEnd(sourceRow, { dataTransfer });
        expect(invalidTarget).not.toHaveAttribute("data-drop-target");
      }

      expect(moveSpy).not.toHaveBeenCalled();
      expect(
        (await repository.listCollections()).find((collection) => collection.id === "col-ceramics")
          ?.parentId,
      ).toBe("col-beta");
      expect(
        within(nav).getByRole("group", { name: "Collection Craft & Design" }).closest("li"),
      ).toContainElement(
        within(nav).getByRole("group", { name: "Collection Ceramics" }).closest("li"),
      );
    } finally {
      restore();
    }
  });

  it("leaves the Collection hierarchy unchanged and shows non-blocking feedback when a dragged move fails", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-studio", "Studio", "col-beta", "2026-11-20T10:00:00.000Z"),
      ],
    });
    const moveSpy = vi
      .spyOn(repository, "moveCollection")
      .mockRejectedValueOnce(new Error("Disk write failed"));
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      expect(await screen.findByRole("alert")).toHaveTextContent("Unable to move Collection.");
      expect(moveSpy).toHaveBeenCalledWith("col-ceramics", { parentId: "col-alpha" });
      expect(
        within(nav).queryByRole("group", { name: "Top level drop target" }),
      ).not.toBeInTheDocument();
      expect(targetRow).not.toHaveAttribute("data-drop-target");
      expect(
        (await repository.listCollections()).find((collection) => collection.id === "col-ceramics")
          ?.parentId,
      ).toBe("col-beta");
      const craftRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      const ceramicsButton = within(nav).getByRole("button", { name: /^Ceramics$/ });
      const studioButton = within(nav).getByRole("button", { name: /^Studio$/ });
      expect(craftRow.closest("li")).toContainElement(ceramicsButton.closest("li"));
      expect(
        ceramicsButton.compareDocumentPosition(studioButton) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    } finally {
      restore();
    }
  });

  it("keeps the active Collection selected and refreshes breadcrumbs and child previews after dragged moves", async () => {
    const collections: Collection[] = [
      testCollection("col-philosophy", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection(
        "col-phenomenology",
        "Phenomenology",
        "col-philosophy",
        "2026-11-02T10:00:00.000Z",
      ),
      testCollection(
        "col-spatiality",
        "Spatiality",
        "col-phenomenology",
        "2026-11-03T10:00:00.000Z",
      ),
      testCollection("col-ethics", "Ethics", null, "2026-11-04T10:00:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-phen-1", "Being and Time", ["col-phenomenology"]),
      testBook("book-spatial-1", "Space and Place", ["col-spatiality"]),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      fireEvent.click(await within(nav).findByRole("button", { name: /^Phenomenology$/ }));
      expect(
        await within(main).findByRole("heading", { name: "Phenomenology" }),
      ).toBeInTheDocument();
      const initialBreadcrumb = within(main).getByRole("navigation", { name: "Breadcrumb" });
      expect(
        within(initialBreadcrumb)
          .getAllByRole("listitem")
          .map((item) => item.textContent?.trim()),
      ).toEqual(["Philosophy", "Phenomenology"]);
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();

      const dataTransfer = createDragDataTransfer();
      const phenomRow = within(nav).getByRole("group", { name: "Collection Phenomenology" });
      const ethicsRow = within(nav).getByRole("group", { name: "Collection Ethics" });
      fireEvent.dragStart(phenomRow, { dataTransfer });
      expect(dispatchDragOver(ethicsRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(ethicsRow, { dataTransfer });
      fireEvent.dragEnd(phenomRow, { dataTransfer });

      await vi.waitFor(() => {
        const breadcrumb = within(main).getByRole("navigation", { name: "Breadcrumb" });
        expect(
          within(breadcrumb)
            .getAllByRole("listitem")
            .map((item) => item.textContent?.trim()),
        ).toEqual(["Ethics", "Phenomenology"]);
      });
      expect(within(nav).getByRole("button", { name: /^Phenomenology$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(
        within(nav).getByRole("group", { name: "Collection Ethics" }).closest("li"),
      ).toContainElement(
        within(nav).getByRole("group", { name: "Collection Phenomenology" }).closest("li"),
      );

      const spatialityRow = within(nav).getByRole("group", { name: "Collection Spatiality" });
      const philosophyRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.dragStart(spatialityRow, { dataTransfer });
      expect(dispatchDragOver(philosophyRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(philosophyRow, { dataTransfer });
      fireEvent.dragEnd(spatialityRow, { dataTransfer });

      await vi.waitFor(() => {
        expect(
          within(nav).getByRole("group", { name: "Collection Philosophy" }).closest("li"),
        ).toContainElement(
          within(nav).getByRole("group", { name: "Collection Spatiality" }).closest("li"),
        );
      });
      expect(
        await within(main).findByRole("heading", { name: "Phenomenology" }),
      ).toBeInTheDocument();
      expect(
        within(main).queryByRole("heading", { name: /^Spatiality\s/ }),
      ).not.toBeInTheDocument();

      fireEvent.click(within(nav).getByRole("button", { name: /^Ethics$/ }));
      expect(await within(main).findByRole("heading", { name: "Ethics" })).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Phenomenology\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(within(main).getByText("Being and Time")).toBeInTheDocument();
      expect(within(main).queryByText("Space and Place")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("cancels hover auto-expand and clears drag state when a drag ends without dropping", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-philosophy", "Philosophy", null, "2026-11-20T10:00:00.000Z"),
        testCollection("col-inner", "Aesthetics", "col-philosophy", "2026-11-21T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const philosophyRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.click(within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }));
      const dataTransfer = createDragDataTransfer();

      vi.useFakeTimers();
      try {
        fireEvent.dragStart(sourceRow, { dataTransfer });
        expect(
          within(nav).getByRole("group", { name: "Top level drop target" }),
        ).toBeInTheDocument();
        expect(dispatchDragOver(philosophyRow, dataTransfer).defaultPrevented).toBe(true);
        expect(philosophyRow).toHaveAttribute("data-drop-target", "valid");

        fireEvent.dragLeave(philosophyRow, { relatedTarget: nav });
        expect(philosophyRow).not.toHaveAttribute("data-drop-target");
        await act(async () => {
          await vi.advanceTimersByTimeAsync(650);
        });
        expect(
          within(philosophyRow).getByRole("button", { name: "Expand Philosophy" }),
        ).toHaveAttribute("aria-expanded", "false");
        expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();

        fireEvent.dragEnd(sourceRow, { dataTransfer });
        expect(
          within(nav).queryByRole("group", { name: "Top level drop target" }),
        ).not.toBeInTheDocument();
        expect(sourceRow.firstElementChild).not.toHaveClass("opacity-50");
      } finally {
        vi.useRealTimers();
      }
    } finally {
      restore();
    }
  });

  it("blocks new drags while a dragged Collection move is in flight", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
      ],
    });
    const originalMove = repository.moveCollection.bind(repository);
    let resolveMove: (() => Promise<void>) | undefined;
    vi.spyOn(repository, "moveCollection").mockImplementationOnce(
      (collectionId, input) =>
        new Promise<Collection>((resolve) => {
          resolveMove = async () => {
            resolve(await originalMove(collectionId, input));
          };
        }),
    );
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const sourceRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      await vi.waitFor(() => {
        expect(sourceRow).toHaveAttribute("draggable", "false");
      });
      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(
        within(nav).queryByRole("group", { name: "Top level drop target" }),
      ).not.toBeInTheDocument();

      await act(async () => {
        await resolveMove?.();
      });
      await vi.waitFor(() => {
        expect(within(nav).getByRole("group", { name: "Collection Ceramics" })).toHaveAttribute(
          "draggable",
          "true",
        );
      });
      expect(
        within(nav).getByRole("group", { name: "Collection Field Notes" }).closest("li"),
      ).toContainElement(
        within(nav).getByRole("group", { name: "Collection Ceramics" }).closest("li"),
      );
    } finally {
      restore();
    }
  });

  it("renders legacy Collections beyond three levels readable with capped indentation", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-level-1", "Level 1", null, "2026-12-01T00:00:01.000Z"),
        testCollection("col-level-2", "Level 2", "col-level-1", "2026-12-01T00:00:02.000Z"),
        testCollection("col-level-3", "Level 3", "col-level-2", "2026-12-01T00:00:03.000Z"),
        testCollection("col-level-4", "Level 4", "col-level-3", "2026-12-01T00:00:04.000Z"),
        testCollection("col-level-5", "Level 5", "col-level-4", "2026-12-01T00:00:05.000Z"),
        testCollection("col-level-6", "Level 6", "col-level-5", "2026-12-01T00:00:06.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      const levelButtons = Array.from({ length: 6 }, (_, index) =>
        within(nav).getByRole("button", { name: new RegExp(`^Level ${index + 1}$`) }),
      );
      for (let level = 2; level <= 6; level += 1) {
        const childList = levelButtons[level - 1]?.closest("ul");
        expect(childList, `Level ${level} nested list`).not.toBeNull();
        if (level <= 5) {
          expect(childList).toHaveClass("pl-gutter-md");
        } else {
          expect(childList).toHaveClass("pl-0");
          expect(childList).not.toHaveClass("pl-gutter-md");
        }
      }
      for (let level = 1; level <= 5; level += 1) {
        expect(
          within(nav).getByRole("button", { name: `Collapse Level ${level}` }),
        ).toHaveAttribute("aria-expanded", "true");
      }
      expect(
        within(nav).queryByRole("button", { name: /Expand|Collapse Level 6/ }),
      ).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("auto-expands active Collection ancestors when a Library refresh moves the active Collection under a collapsed branch", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
        testCollection("col-studio", "Studio", null, "2026-11-20T10:00:00.000Z"),
      ],
    });
    const libraryListeners = new Set<(event: LibraryChangeEvent) => void>();
    const { restore } = installBridgeMock({
      onLibraryChanged: vi.fn().mockImplementation((listener) => {
        libraryListeners.add(listener);
        return () => {
          libraryListeners.delete(listener);
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const studioButton = await within(nav).findByRole("button", { name: /^Studio$/ });
      fireEvent.click(studioButton);
      expect(await screen.findByRole("heading", { name: "Studio" })).toBeInTheDocument();

      const craftRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      fireEvent.click(within(craftRow).getByRole("button", { name: "Collapse Craft & Design" }));
      expect(within(nav).queryByRole("button", { name: /Ceramics/ })).not.toBeInTheDocument();

      await repository.moveCollection("col-studio", { parentId: "col-beta" });
      await act(async () => {
        for (const listener of libraryListeners) {
          listener({ kind: "library" });
        }
      });

      await vi.waitFor(() => {
        expect(
          within(within(nav).getByRole("group", { name: "Collection Craft & Design" })).getByRole(
            "button",
            { name: "Collapse Craft & Design" },
          ),
        ).toHaveAttribute("aria-expanded", "true");
      });
      const movedStudio = within(nav).getByRole("button", { name: /^Studio$/ });
      expect(movedStudio).toHaveAttribute("aria-current", "page");
      expect(
        within(nav).getByRole("group", { name: "Collection Craft & Design" }).closest("li"),
      ).toContainElement(movedStudio.closest("li"));
    } finally {
      restore();
    }
  });

  it("keeps a manually collapsed active Collection ancestor collapsed through unrelated Library refreshes", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
      ],
    });
    const listCollectionsSpy = vi.spyOn(repository, "listCollections");
    const libraryListeners = new Set<(event: LibraryChangeEvent) => void>();
    const { restore } = installBridgeMock({
      onLibraryChanged: vi.fn().mockImplementation((listener) => {
        libraryListeners.add(listener);
        return () => {
          libraryListeners.delete(listener);
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      fireEvent.click(await within(nav).findByRole("button", { name: /^Ceramics$/ }));
      expect(await screen.findByRole("heading", { name: "Ceramics" })).toBeInTheDocument();

      const craftRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      fireEvent.click(within(craftRow).getByRole("button", { name: "Collapse Craft & Design" }));
      expect(within(nav).getByRole("button", { name: "Expand Craft & Design" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      expect(within(nav).queryByRole("button", { name: /^Ceramics$/ })).not.toBeInTheDocument();

      const listCallsBeforeRefresh = listCollectionsSpy.mock.calls.length;
      await repository.updateReadingProgress("book-sample-3", { currentPage: 50 });
      await act(async () => {
        for (const listener of libraryListeners) {
          listener({ kind: "annotations", bookId: "book-sample-3" });
        }
      });
      await vi.waitFor(() => {
        expect(listCollectionsSpy.mock.calls.length).toBeGreaterThan(listCallsBeforeRefresh);
      });

      expect(within(nav).getByRole("button", { name: "Expand Craft & Design" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      expect(within(nav).queryByRole("button", { name: /^Ceramics$/ })).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Ceramics" })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("creates a child Collection inside a collapsed parent with inline form focus, failure retry, pending state, and Escape cancel", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
      ],
    });
    const createSpy = vi.spyOn(repository, "createCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const craftRow = await within(nav).findByRole("group", {
        name: "Collection Craft & Design",
      });
      const craftItem = craftRow.closest("li");
      expect(craftItem).not.toBeNull();
      const parentItem = craftItem as HTMLElement;

      fireEvent.click(within(craftRow).getByRole("button", { name: "Collapse Craft & Design" }));
      expect(within(nav).queryByRole("button", { name: /^Ceramics$/ })).not.toBeInTheDocument();

      const inlineAction = within(craftRow).getByRole("button", {
        name: "New Collection Inside Craft & Design",
      });
      expect(inlineAction).toHaveAttribute("title", "New Collection Inside");
      expect(inlineAction).toHaveClass(
        "opacity-0",
        "group-hover:opacity-100",
        "focus-visible:opacity-100",
      );
      fireEvent.click(inlineAction);
      expect(
        within(craftRow).getByRole("button", { name: "Collapse Craft & Design" }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(await within(nav).findByRole("button", { name: /^Ceramics$/ })).toBeInTheDocument();

      const input = within(parentItem).getByLabelText("Collection name");
      expect(input).toHaveFocus();
      fireEvent.change(input, { target: { value: "Abandoned" } });
      fireEvent.keyDown(input, { key: "Escape" });
      expect(within(parentItem).queryByLabelText("Collection name")).not.toBeInTheDocument();
      expect(createSpy).not.toHaveBeenCalled();

      fireEvent.click(
        within(craftRow).getByRole("button", { name: "New Collection Inside Craft & Design" }),
      );
      expect(within(parentItem).getByLabelText("Collection name")).toHaveFocus();
      fireEvent.click(within(parentItem).getByRole("button", { name: "Cancel" }));
      expect(within(parentItem).queryByLabelText("Collection name")).not.toBeInTheDocument();
      expect(createSpy).not.toHaveBeenCalled();

      const { menu: retryMenu } = await openCollectionOptions(craftRow, "Craft & Design");
      fireEvent.click(
        within(retryMenu).getByRole("button", { name: "New Collection Inside Craft & Design" }),
      );
      const failureInput = within(parentItem).getByLabelText("Collection name");
      expect(failureInput).toHaveFocus();
      createSpy.mockRejectedValueOnce(new Error("Disk write failed"));
      fireEvent.change(failureInput, { target: { value: "  Stoneware  " } });
      fireEvent.submit(failureInput.closest("form") as HTMLFormElement);

      expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to create Collection/i);
      expect(createSpy).toHaveBeenCalledWith({ name: "Stoneware", parentId: "col-beta" });
      expect(within(parentItem).getByLabelText("Collection name")).toHaveValue("  Stoneware  ");

      let resolveCreate: ((value: Collection) => void) | undefined;
      createSpy.mockImplementationOnce(
        () =>
          new Promise<Collection>((resolve) => {
            resolveCreate = resolve;
          }),
      );
      fireEvent.submit(
        within(parentItem).getByLabelText("Collection name").closest("form") as HTMLFormElement,
      );
      await vi.waitFor(() => {
        expect(createSpy).toHaveBeenCalledTimes(2);
      });
      expect(within(parentItem).getByLabelText("Collection name")).toBeDisabled();
      expect(within(parentItem).getByRole("button", { name: /^Create$/i })).toBeDisabled();

      await act(async () => {
        resolveCreate?.({
          id: "col-stoneware",
          name: "Stoneware",
          parentId: "col-beta",
          icon: null,
          createdAt: "2026-12-01T10:00:00.000Z",
        });
      });

      await vi.waitFor(() => {
        expect(within(parentItem).queryByLabelText("Collection name")).not.toBeInTheDocument();
      });
      const stonewareButton = await within(nav).findByRole("button", { name: /^Stoneware$/ });
      const ceramicsButton = within(nav).getByRole("button", { name: /^Ceramics$/ });
      expect(parentItem).toContainElement(stonewareButton.closest("li"));
      expect(stonewareButton.closest("ul")).toHaveClass("pl-gutter-md");
      expect(
        ceramicsButton.compareDocumentPosition(stonewareButton) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("hides child Collection creation at level 3 and disables Move destinations that exceed depth 3", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-parent", "Parent", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-child", "Child", "col-parent", "2026-11-16T10:00:00.000Z"),
        testCollection("col-grandchild", "Grandchild", "col-child", "2026-11-17T10:00:00.000Z"),
        testCollection("col-other", "Other", null, "2026-11-18T10:00:00.000Z"),
        testCollection("col-other-child", "Other Child", "col-other", "2026-11-19T10:00:00.000Z"),
        testCollection(
          "col-other-grandchild",
          "Other Grandchild",
          "col-other-child",
          "2026-11-20T10:00:00.000Z",
        ),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      const grandchildRow = await within(nav).findByRole("group", {
        name: "Collection Grandchild",
      });
      expect(
        within(grandchildRow).queryByRole("button", { name: "New Collection Inside Grandchild" }),
      ).not.toBeInTheDocument();
      const { menu: grandchildMenu } = await openCollectionOptions(grandchildRow, "Grandchild");
      expect(
        within(grandchildMenu).queryByRole("button", {
          name: "New Collection Inside Grandchild",
        }),
      ).not.toBeInTheDocument();
      expect(
        within(grandchildMenu).getByRole("button", { name: "Rename Collection Grandchild" }),
      ).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });

      const childRow = within(nav).getByRole("group", { name: "Collection Child" });
      expect(
        within(childRow).getByRole("button", { name: "New Collection Inside Child" }),
      ).toBeInTheDocument();
      const { menu: childMenu } = await openCollectionOptions(childRow, "Child");
      fireEvent.click(within(childMenu).getByRole("button", { name: "Move Collection Child" }));
      const childDialog = await screen.findByRole("dialog", { name: /Move Collection Child/ });
      expect(within(childDialog).getByRole("radio", { name: "Top level" })).toBeEnabled();
      expect(within(childDialog).getByRole("radio", { name: "Parent" })).toBeEnabled();
      expect(within(childDialog).getByRole("radio", { name: "Other" })).toBeEnabled();
      expect(within(childDialog).getByRole("radio", { name: "Other Child" })).toBeDisabled();
      expect(within(childDialog).getByRole("radio", { name: "Other Grandchild" })).toBeDisabled();
      expect(within(childDialog).queryByRole("radio", { name: "Child" })).not.toBeInTheDocument();
      expect(
        within(childDialog).queryByRole("radio", { name: "Grandchild" }),
      ).not.toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: /Move Collection Child/ }),
        ).not.toBeInTheDocument();
      });

      const { menu: grandchildMoveMenu } = await openCollectionOptions(grandchildRow, "Grandchild");
      fireEvent.click(
        within(grandchildMoveMenu).getByRole("button", { name: "Move Collection Grandchild" }),
      );
      const grandchildDialog = await screen.findByRole("dialog", {
        name: /Move Collection Grandchild/,
      });
      expect(within(grandchildDialog).getByRole("radio", { name: "Other Child" })).toBeEnabled();
      expect(
        within(grandchildDialog).getByRole("radio", { name: "Other Grandchild" }),
      ).toBeDisabled();
    } finally {
      restore();
    }
  });

  it("renames a nested Collection inline with focus, Escape cancel, and failure keeping the form open", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
        testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
      ],
    });
    const renameSpy = vi.spyOn(repository, "updateCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const craftRow = await within(nav).findByRole("group", {
        name: "Collection Craft & Design",
      });
      const ceramicsRow = await within(nav).findByRole("group", { name: "Collection Ceramics" });
      const ceramicsItem = ceramicsRow.closest("li");
      expect(ceramicsItem).not.toBeNull();

      const { menu } = await openCollectionOptions(ceramicsRow, "Ceramics");
      fireEvent.click(within(menu).getByRole("button", { name: "Rename Collection Ceramics" }));
      const input = within(ceramicsRow).getByLabelText("Collection name");
      expect(input).toHaveValue("Ceramics");
      expect(input).toHaveFocus();
      expect(craftRow.closest("li")).toContainElement(ceramicsItem);
      expect(ceramicsItem?.parentElement).toHaveClass("pl-gutter-md");

      fireEvent.keyDown(input, { key: "Escape" });
      expect(within(ceramicsRow).queryByLabelText("Collection name")).not.toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /^Ceramics$/ })).toBeInTheDocument();

      const { menu: retryMenu } = await openCollectionOptions(ceramicsRow, "Ceramics");
      fireEvent.click(
        within(retryMenu).getByRole("button", { name: "Rename Collection Ceramics" }),
      );
      renameSpy.mockRejectedValueOnce(new Error("Disk write failed"));
      const failureInput = within(ceramicsRow).getByLabelText("Collection name");
      fireEvent.change(failureInput, { target: { value: "Glaze Studio" } });
      fireEvent.submit(failureInput.closest("form") as HTMLFormElement);
      expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to rename Collection/i);
      expect(within(ceramicsRow).getByLabelText("Collection name")).toHaveValue("Glaze Studio");

      fireEvent.submit(
        within(ceramicsRow).getByLabelText("Collection name").closest("form") as HTMLFormElement,
      );
      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^Glaze Studio$/ })).toBeInTheDocument();
      });
      expect(within(nav).queryByRole("button", { name: /^Ceramics$/ })).not.toBeInTheDocument();
      expect(
        within(nav)
          .getByRole("button", { name: /^Glaze Studio$/ })
          .closest("ul"),
      ).toHaveClass("pl-gutter-md");
      expect(renameSpy).toHaveBeenCalledWith("col-ceramics", { name: "Glaze Studio" });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("collapses and expands LibrarySidebar while preserving navigation toggle", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");

      const collapseBtn = screen.getByRole("button", { name: /Collapse sidebar/i });
      expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(collapseBtn);

      const expandBtn = screen.getByRole("button", { name: /Expand sidebar/i });
      expect(expandBtn).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("button", { name: /^Library$/i })).not.toBeInTheDocument();

      fireEvent.click(expandBtn);

      expect(screen.getByRole("button", { name: /Collapse sidebar/i })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.getByRole("button", { name: /All Books/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Voice Design/i })).toHaveClass("justify-start");
      expect(screen.getByRole("button", { name: /^Settings$/ })).toHaveClass("justify-start");
    } finally {
      restore();
    }
  });

  it("shows empty Collection state and creates a Collection from Add and inline + form", async () => {
    const baseRepo = createTestLibraryRepository();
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
          parentId: null,
          createdAt: "2026-12-10T10:00:00.000Z",
        };
        emptyCollections.push(created);
        return created;
      }),
    };
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={emptyRepo} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      expect(await within(nav).findByText("No collections yet")).toBeInTheDocument();
      fireEvent.click(within(nav).getByRole("button", { name: /^Add$/i }));

      const input = within(nav).getByLabelText("Collection name");
      fireEvent.change(input, { target: { value: "   " } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);
      expect(emptyRepo.createCollection).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: "Architecture" } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);

      const createdBtn = await within(nav).findByRole("button", { name: /^Architecture/ });
      expect(createdBtn.textContent).toBe("Architecture");
      expect(within(nav).queryByText("No collections yet")).not.toBeInTheDocument();
      expect(emptyRepo.createCollection).toHaveBeenCalledWith({ name: "Architecture" });

      fireEvent.click(within(nav).getByRole("button", { name: "New collection" }));
      const nextInput = within(nav).getByLabelText("Collection name");
      fireEvent.change(nextInput, { target: { value: "Poetry" } });
      fireEvent.submit(nextInput.closest("form") as HTMLFormElement);

      expect(await within(nav).findByRole("button", { name: /^Poetry/ })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("cycles Appearance theme via bridge and respects onSettingsChanged ordering", async () => {
    const repository = createTestLibraryRepository();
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
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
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

  it("opens the Settings modal on Read-Aloud with deep-link focus and expands Provider & Voice on bridge.onSettingsFocus", async () => {
    const repository = createTestLibraryRepository();
    let focusListener: ((section: SettingsSection) => void) | null = null;
    const { restore } = installBridgeMock({
      onSettingsFocus: vi.fn().mockImplementation((listener) => {
        focusListener = listener;
        return () => {};
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();

      act(() => {
        focusListener?.("read-aloud");
      });
      const dialog = await screen.findByRole("dialog", { name: "Settings" });
      const readAloudNav = within(dialog).getByRole("button", { name: "Read-Aloud (TTS)" });
      expect(readAloudNav).toHaveFocus();
      expect(readAloudNav).toHaveAttribute("aria-current", "page");
      const section = screen.getByTestId("read-aloud-section");
      expect(section).toBeVisible();
      expect(within(section).getByRole("button", { name: "Provider & Voice" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(within(section).getByLabelText("Speech Engine")).toBeVisible();
      expect(
        within(section).queryByRole("button", { name: "Sleep timer" }),
      ).not.toBeInTheDocument();
      // The active route stays mounted behind the modal overlay.
      expect(screen.getByText("Lanterns at Dusk")).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("applies active custom App Theme overrides on the document root, updates live, and clears on preset switch", async () => {
    const repository = createTestLibraryRepository();
    const customSettings = structuredClone(DEFAULT_APP_SETTINGS);
    customSettings.appearance.appTheme = {
      activeCustomThemeId: "theme-app-1",
      customThemes: [
        {
          id: "theme-app-1",
          name: "Cozy Evening",
          baseMode: "standard",
          colors: {
            accent: "#123456",
            background: "#f0f0f0",
            cardSurface: "#ffffff",
            primaryText: "#101010",
            mutedText: "#555555",
            selection: "#eeeeee",
          },
        },
      ],
    };
    const presetSettings = structuredClone(DEFAULT_APP_SETTINGS);
    presetSettings.general.theme = "dark";

    let settingsListener: ((next: AppSettings) => void) | null = null;
    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(customSettings),
      onSettingsChanged: vi.fn((listener) => {
        settingsListener = listener;
        return () => {};
      }),
    });

    try {
      const { unmount } = renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      });
      expect(document.documentElement.style.getPropertyValue("--tq-on-primary")).toBe("#ffffff");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("#f0f0f0");
      expect(document.documentElement.style.getPropertyValue("--tq-surface-card")).toBe("#ffffff");
      expect(document.documentElement.style.getPropertyValue("--tq-glass-bg")).toBe(
        "rgba(255, 255, 255, 0.86)",
      );
      expect(document.documentElement.style.getPropertyValue("--tq-on-surface")).toBe("#101010");
      expect(document.documentElement.style.getPropertyValue("--tq-selection")).toBe("#eeeeee");

      await act(async () => {
        settingsListener?.(presetSettings);
      });
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tq-selection")).toBe("");

      await act(async () => {
        settingsListener?.(customSettings);
      });
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      unmount();
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");
    } finally {
      restore();
    }
  });

  it("switches an active custom App Theme light/dark pair live when the OS appearance changes", async () => {
    const repository = createTestLibraryRepository();
    const originalMatchMedia = window.matchMedia;
    let prefersDark = false;
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: prefersDark,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        dispatchEvent: () => true,
      })),
    });

    const pairSettings = structuredClone(DEFAULT_APP_SETTINGS);
    pairSettings.general.theme = "system";
    pairSettings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "app-day",
      darkCustomThemeId: "app-night",
      customThemes: [
        {
          id: "app-day",
          name: "Day",
          baseMode: "light",
          colors: { accent: "#123456" },
        },
        {
          id: "app-night",
          name: "Night",
          baseMode: "dark",
          colors: { accent: "#abcdef" },
        },
      ],
    };
    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(pairSettings),
    });

    try {
      const { unmount } = renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      });
      const sidebar = screen.getByRole("complementary", { name: /library sidebar/i });
      const appearanceButton = within(sidebar).getByRole("button", { name: /Appearance/i });
      expect(within(appearanceButton).getByText("Custom")).toBeInTheDocument();

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#abcdef");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");

      unmount();
      expect(changeListeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
      restore();
    }
  });

  it("switches default App Theme pair slots live with OS appearance and shows Custom on the sidebar", async () => {
    const repository = createTestLibraryRepository();
    const originalMatchMedia = window.matchMedia;
    let prefersDark = false;
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: prefersDark,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        dispatchEvent: () => true,
      })),
    });

    const pairSettings = structuredClone(DEFAULT_APP_SETTINGS);
    pairSettings.general.theme = "system";
    pairSettings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "app-night",
      customThemes: [
        {
          id: "app-day",
          name: "Day",
          baseMode: "light",
          colors: { accent: "#123456" },
        },
        {
          id: "app-night",
          name: "Night",
          baseMode: "dark",
          colors: { accent: "#abcdef" },
        },
      ],
    };
    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(pairSettings),
    });

    try {
      const { unmount } = renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
      });
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      const sidebar = screen.getByRole("complementary", { name: /library sidebar/i });
      const appearanceButton = within(sidebar).getByRole("button", { name: /Appearance/i });
      expect(within(appearanceButton).getByText("Custom")).toBeInTheDocument();

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#abcdef");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");

      unmount();
      expect(changeListeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
      restore();
    }
  });

  it("shows Custom on the sidebar Appearance control and clears active custom App Theme while cycling presets", async () => {
    const repository = createTestLibraryRepository();
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    initial.general.theme = "system";
    initial.appearance.appTheme = {
      activeCustomThemeId: "theme-app-1",
      customThemes: [
        {
          id: "theme-app-1",
          name: "Cozy Evening",
          baseMode: "standard",
          colors: { accent: "#123456" },
        },
      ],
    };
    const updated = structuredClone(initial);
    updated.general.theme = "light";
    updated.appearance.appTheme.activeCustomThemeId = null;
    const updateSettingsMock = vi.fn().mockResolvedValue(updated);

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockReturnValue(() => {}),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      const sidebar = screen.getByRole("complementary", { name: /library sidebar/i });

      const expandedAppearance = within(sidebar).getByRole("button", { name: /Appearance/i });
      expect(within(expandedAppearance).getByText("Custom")).toBeInTheDocument();

      fireEvent.click(within(sidebar).getByRole("button", { name: /Collapse sidebar/i }));
      expect(
        within(sidebar).getByRole("button", { name: "Appearance (Custom)" }),
      ).toBeInTheDocument();
      fireEvent.click(within(sidebar).getByRole("button", { name: /Expand sidebar/i }));

      await act(async () => {
        fireEvent.click(within(sidebar).getByRole("button", { name: /Appearance/i }));
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({
        general: { theme: "light" },
        appearance: {
          appTheme: {
            activeCustomThemeId: null,
            customThemes: initial.appearance.appTheme.customThemes,
          },
        },
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      await vi.waitFor(() => {
        const updatedAppearance = within(sidebar).getByRole("button", { name: /Appearance/i });
        expect(within(updatedAppearance).getByText("Light")).toBeInTheDocument();
      });
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
    } finally {
      restore();
    }
  });

  it("propagates App Theme save and delete failures from the AppShell bridge and surfaces inline alerts with preserved state", async () => {
    const repository = createTestLibraryRepository();
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = {
      id: "theme-app-1",
      name: "Cozy Evening",
      baseMode: "standard" as const,
      colors: { accent: "#123456" },
    };
    initial.appearance.appTheme = {
      activeCustomThemeId: theme.id,
      customThemes: [theme],
    };
    const updateSettingsMock = vi.fn().mockRejectedValue(new Error("IPC failed"));

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockReturnValue(() => {}),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
      await screen.findByTestId("general-section");
      const settingsDialog = screen.getByRole("dialog", { name: "Settings" });
      fireEvent.click(within(settingsDialog).getByRole("button", { name: "Appearance" }));
      const appDisclosure = screen.getByRole("button", { name: "App Appearance" });
      if (appDisclosure.getAttribute("aria-expanded") !== "true") {
        fireEvent.click(appDisclosure);
      }

      const brush = screen.getByRole("button", { name: "Edit App Theme" });
      fireEvent.click(brush);
      const dialog = screen.getByRole("dialog", { name: "Edit Theme" });
      const accentHex = within(dialog).getByLabelText("Accent hex color");
      expect(accentHex).toHaveValue("#123456");

      fireEvent.change(accentHex, { target: { value: "#3a7d44" } });
      expect(
        await within(dialog).findByText("Couldn’t save this theme. Try again."),
      ).toHaveAttribute("role", "alert");
      expect(updateSettingsMock).toHaveBeenCalledWith({
        appearance: {
          appTheme: {
            activeCustomThemeId: theme.id,
            customThemes: [{ ...theme, colors: { accent: "#3a7d44" } }],
          },
        },
      });

      fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
      fireEvent.click(brush);
      const reopened = screen.getByRole("dialog", { name: "Edit Theme" });
      expect(within(reopened).getByLabelText("Accent hex color")).toHaveValue("#123456");

      fireEvent.click(within(reopened).getByRole("button", { name: "Delete" }));
      const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
      await act(async () => {
        fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
      });
      expect(
        await within(confirmDialog).findByText("Couldn’t delete this theme. Try again."),
      ).toHaveAttribute("role", "alert");
      expect(
        screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" }),
      ).toBeInTheDocument();
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Cancel" }));
      expect(within(reopened).getByRole("button", { name: "Cozy Evening" })).toBeInTheDocument();
      expect(within(reopened).getByLabelText("Theme name")).toHaveValue("Cozy Evening");
    } finally {
      restore();
    }
  });

  it("opens Settings as a modal over the current route, keeps sidebar navigation working, closes with focus return, and routes bridge.onNavigate", async () => {
    const repository = createTestLibraryRepository();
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
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");

      const settingsButton = screen.getByRole("button", { name: /^Settings$/ });
      settingsButton.focus();
      fireEvent.click(settingsButton);

      const dialog = await screen.findByRole("dialog", { name: "Settings" });
      expect(dialog).toBeVisible();
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
      expect(screen.getByText("Lanterns at Dusk")).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: /library/i })).toBeInTheDocument();
      expect(settingsButton).toHaveAttribute("aria-current", "page");

      await act(async () => {
        fireEvent.change(screen.getByTestId("general-dock-mode"), {
          target: { value: "always" },
        });
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({ general: { dockMode: "always" } });

      fireEvent.click(within(dialog).getByRole("button", { name: "Close Settings" }));
      expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
      expect(settingsButton).toHaveFocus();
      expect(screen.getByText("Lanterns at Dusk")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /Voice Design/i }));
      expect(await screen.findByTestId("saved-voices-section")).toBeInTheDocument();
      expect(
        within(screen.getByRole("navigation", { name: "Library navigation" })).getByRole("button", {
          name: /Voice Design/i,
        }),
      ).toHaveAttribute("aria-current", "page");

      act(() => {
        navigateListener?.("voice-design");
      });
      expect(await screen.findByTestId("clone-from-audio-section")).toBeInTheDocument();

      act(() => {
        navigateListener?.("library");
      });
      expect(await screen.findByText("Lanterns at Dusk")).toBeInTheDocument();

      // bridge.onNavigate closes an open Settings modal when the main window navigates.
      fireEvent.click(settingsButton);
      await screen.findByRole("dialog", { name: "Settings" });
      act(() => {
        navigateListener?.("library");
      });
      expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("keeps session undo banner and action available after leaving and returning to Library", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);

      const card = await screen.findByRole("article", { name: "Paper and Ink" });
      fireEvent.click(within(card).getByRole("button", { name: /Paper and Ink by / }), {
        metaKey: true,
      });
      fireEvent.click(
        within(screen.getByRole("toolbar", { name: "Book selection actions" })).getByRole(
          "button",
          { name: /Delete Books? for/ },
        ),
      );
      const dialog = await screen.findByRole("alertdialog", { name: "Delete “Paper and Ink”?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
      await vi.waitFor(() => {
        expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
      });
      expect(await screen.findByRole("status")).toHaveTextContent("Deleted 1 book.");

      fireEvent.click(screen.getByRole("button", { name: /Voice Design/i }));
      expect(await screen.findByTestId("saved-voices-section")).toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^All Books/ }));
      const undoBanner = await screen.findByRole("status");
      expect(undoBanner).toHaveTextContent("Deleted 1 book.");
      fireEvent.click(within(undoBanner).getByRole("button", { name: "Undo" }));
      expect(await screen.findByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
      await vi.waitFor(() => {
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
      });
    } finally {
      restore();
    }
  });

  it("restores the latest removed book with Cmd/Ctrl+Z while another route is open", async () => {
    const repository = createTestLibraryRepository();
    const undoSpy = vi.spyOn(repository, "undoLastBookRemoval");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);

      const card = await screen.findByRole("article", { name: "Paper and Ink" });
      fireEvent.click(within(card).getByRole("button", { name: /Paper and Ink by / }), {
        metaKey: true,
      });
      fireEvent.click(
        within(screen.getByRole("toolbar", { name: "Book selection actions" })).getByRole(
          "button",
          { name: /Delete Books? for/ },
        ),
      );
      const dialog = await screen.findByRole("alertdialog", { name: "Delete “Paper and Ink”?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
      await vi.waitFor(() => {
        expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
      });
      expect(await screen.findByRole("status")).toHaveTextContent("Deleted 1 book.");

      fireEvent.click(screen.getByRole("button", { name: /Voice Design/i }));
      expect(await screen.findByTestId("saved-voices-section")).toBeInTheDocument();
      const transcript = screen.getByRole("textbox", { name: "Spoken Transcript" });
      transcript.focus();
      fireEvent.keyDown(transcript, { key: "z", metaKey: true });
      expect(undoSpy).not.toHaveBeenCalled();
      expect(await repository.getBook("book-sample-4")).toBeNull();

      transcript.blur();
      fireEvent.keyDown(document, { key: "z", metaKey: true });
      await vi.waitFor(() => {
        expect(undoSpy).toHaveBeenCalledTimes(1);
      });
      expect(await repository.getBook("book-sample-4")).not.toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /^All Books/ }));
      expect(await screen.findByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("opens books in dedicated windows via bridge.openBookWindow without mounting Reading Room inline, and refreshes on onLibraryChanged", async () => {
    const repository = createTestLibraryRepository();
    const libraryListeners = new Set<(event: LibraryChangeEvent) => void>();
    const openBookWindow = vi.fn().mockResolvedValue(undefined);
    const { restore } = installBridgeMock({
      openBookWindow,
      onLibraryChanged: vi.fn().mockImplementation((listener) => {
        libraryListeners.add(listener);
        return () => {
          libraryListeners.delete(listener);
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);

      const bookButton = await screen.findByRole("button", { name: /^Lanterns at Dusk/i });
      fireEvent.click(bookButton);

      expect(openBookWindow).toHaveBeenCalledWith("book-sample-1");
      expect(screen.queryByRole("region", { name: /Reading Room/i })).not.toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: /library/i })).toBeInTheDocument();

      await repository.assignBookToCollection("book-sample-1", "col-beta");
      await repository.updateReadingProgress("book-sample-3", {
        currentPage: 50,
      });

      await act(async () => {
        for (const listener of libraryListeners) {
          listener({ kind: "library", bookId: "book-sample-3" });
        }
      });

      await vi.waitFor(() => {
        const sample3Card = screen.getByRole("article", { name: "Quiet Workshops" });
        expect(within(sample3Card).getByText("50%")).toBeInTheDocument();
      });
    } finally {
      restore();
    }
  });

  it("renames a Collection inline from LibrarySidebar and shows non-blocking feedback on failure", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Craft & Design" });
      const { menu, trigger } = await openCollectionOptions(row, "Craft & Design");
      expect(trigger).toHaveClass("opacity-100");
      fireEvent.click(
        within(menu).getByRole("button", { name: "Rename Collection Craft & Design" }),
      );

      const input = within(row).getByLabelText("Collection name");
      expect(input).toHaveValue("Craft & Design");
      fireEvent.change(input, { target: { value: "  Studio Craft  " } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);

      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^Studio Craft/ })).toBeInTheDocument();
      });
      expect((await repository.listCollections()).find((c) => c.id === "col-beta")?.name).toBe(
        "Studio Craft",
      );

      const renameSpy = vi
        .spyOn(repository, "updateCollection")
        .mockRejectedValueOnce(new Error("Disk write failed"));
      const fieldRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const { menu: fieldMenu } = await openCollectionOptions(fieldRow, "Field Notes");
      fireEvent.click(
        within(fieldMenu).getByRole("button", { name: "Rename Collection Field Notes" }),
      );
      const failureInput = within(fieldRow).getByLabelText("Collection name");
      fireEvent.change(failureInput, { target: { value: "Garden Notes" } });
      fireEvent.submit(failureInput.closest("form") as HTMLFormElement);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(/Unable to rename Collection/i);
      expect(within(fieldRow).getByLabelText("Collection name")).toHaveValue("Garden Notes");
      expect((await repository.listCollections()).find((c) => c.id === "col-alpha")?.name).toBe(
        "Field Notes",
      );
      expect(renameSpy).toHaveBeenCalledWith("col-alpha", { name: "Garden Notes" });
      expect(screen.getByRole("alert")).toHaveTextContent(/Unable to rename Collection/i);

      // Successful retry clears the stale failure state and completes the rename
      fireEvent.submit(
        within(fieldRow).getByLabelText("Collection name").closest("form") as HTMLFormElement,
      );
      await vi.waitFor(() => {
        expect(within(nav).getByRole("button", { name: /^Garden Notes/ })).toBeInTheDocument();
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect((await repository.listCollections()).find((c) => c.id === "col-alpha")?.name).toBe(
        "Garden Notes",
      );
    } finally {
      restore();
    }
  });

  it("clears LibrarySidebar failure feedback when navigating to another route", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      vi.spyOn(repository, "updateCollection").mockRejectedValueOnce(
        new Error("Disk write failed"),
      );
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Field Notes" });
      const { menu } = await openCollectionOptions(row, "Field Notes");
      fireEvent.click(within(menu).getByRole("button", { name: "Rename Collection Field Notes" }));
      const input = within(row).getByLabelText("Collection name");
      fireEvent.change(input, { target: { value: "Garden Notes" } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);
      expect(await screen.findByRole("alert")).toHaveTextContent(/Unable to rename Collection/i);

      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("deletes a Collection with confirmation, resets the active Collection to All Books, and keeps books", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const craftButton = await within(nav).findByRole("button", { name: /^Craft & Design/ });
      fireEvent.click(craftButton);
      expect(await screen.findByRole("heading", { name: "Craft & Design" })).toBeInTheDocument();

      const row = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      const { trigger: optionsButton, menu: craftMenu } = await openCollectionOptions(
        row,
        "Craft & Design",
      );
      const deleteButton = within(craftMenu).getByRole("button", {
        name: "Delete Collection Craft & Design",
      });
      fireEvent.click(deleteButton);
      const cancelDialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      const cancelButton = within(cancelDialog).getByRole("button", { name: /^Cancel$/i });
      const confirmButton = within(cancelDialog).getByRole("button", { name: /^Delete$/i });

      // Modal focuses first action, traps Tab/Shift+Tab, and restores focus on Escape
      await vi.waitFor(() => {
        expect(cancelButton).toHaveFocus();
      });
      fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
      expect(confirmButton).toHaveFocus();
      fireEvent.keyDown(document, { key: "Tab" });
      expect(cancelButton).toHaveFocus();
      fireEvent.keyDown(document, { key: "Escape" });
      await vi.waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(optionsButton).toHaveFocus();
      expect(within(nav).getByRole("button", { name: /^Craft & Design/ })).toBeInTheDocument();

      const { menu: retryMenu } = await openCollectionOptions(row, "Craft & Design");
      fireEvent.click(
        within(retryMenu).getByRole("button", { name: "Delete Collection Craft & Design" }),
      );
      const confirmDialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      expect(confirmDialog).toHaveTextContent(
        "This removes the Collection from your Library. Books and Annotations stay in your Library.",
      );
      fireEvent.click(within(confirmDialog).getByRole("button", { name: /^Delete$/i }));

      await vi.waitFor(() => {
        expect(
          within(nav).queryByRole("button", { name: /^Craft & Design/ }),
        ).not.toBeInTheDocument();
      });
      expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
      expect(await screen.findByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
      expect((await repository.listCollections()).some((c) => c.id === "col-beta")).toBe(false);
      expect(await repository.getBook("book-sample-2")).not.toBeNull();

      vi.spyOn(repository, "deleteCollection").mockRejectedValueOnce(
        new Error("Disk write failed"),
      );
      const fieldRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const { menu: fieldDeleteMenu } = await openCollectionOptions(fieldRow, "Field Notes");
      fireEvent.click(
        within(fieldDeleteMenu).getByRole("button", { name: "Delete Collection Field Notes" }),
      );
      const failureDialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      fireEvent.click(within(failureDialog).getByRole("button", { name: /^Delete$/i }));
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(/Unable to delete Collection/i);
      expect(within(nav).getByRole("button", { name: /^Field Notes/ })).toBeInTheDocument();

      // Successful retry clears the stale failure notice
      const { menu: fieldRetryMenu } = await openCollectionOptions(fieldRow, "Field Notes");
      fireEvent.click(
        within(fieldRetryMenu).getByRole("button", { name: "Delete Collection Field Notes" }),
      );
      const retryDialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      fireEvent.click(within(retryDialog).getByRole("button", { name: /^Delete$/i }));
      await vi.waitFor(() => {
        expect(within(nav).queryByRole("button", { name: /^Field Notes/ })).not.toBeInTheDocument();
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("promotes child Collections to the effective parent when deleting a nested active Collection", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-phil", "Philosophy", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-phenom", "Phenomenology", "col-phil", "2026-11-16T10:00:00.000Z"),
        testCollection("col-aesthetics", "Aesthetics", "col-phenom", "2026-11-17T10:00:00.000Z"),
        testCollection("col-herm", "Hermeneutics", "col-aesthetics", "2026-11-18T10:00:00.000Z"),
      ],
    });
    await repository.assignBookToCollection("book-sample-1", "col-phenom");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      fireEvent.click(await within(nav).findByRole("button", { name: /^Phenomenology$/ }));
      expect(await screen.findByRole("heading", { name: "Phenomenology" })).toBeInTheDocument();

      const row = within(nav).getByRole("group", { name: "Collection Phenomenology" });
      const { menu } = await openCollectionOptions(row, "Phenomenology");
      fireEvent.click(
        within(menu).getByRole("button", { name: "Delete Collection Phenomenology" }),
      );
      const dialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      expect(dialog).toHaveTextContent("Delete “Phenomenology”?");
      expect(dialog).toHaveTextContent(
        "This removes the Collection from your Library. Its child Collections move to “Philosophy”. Books and Annotations stay in your Library.",
      );
      expect(within(dialog).getByRole("button", { name: /^Cancel$/ })).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: /^Delete$/ })).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("button", { name: /^Delete$/ }));

      await vi.waitFor(() => {
        expect(
          within(nav).queryByRole("button", { name: /^Phenomenology$/ }),
        ).not.toBeInTheDocument();
      });
      expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
      const philosophyRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      const aestheticsButton = within(nav).getByRole("button", { name: /^Aesthetics$/ });
      const hermeneuticsButton = within(nav).getByRole("button", { name: /^Hermeneutics$/ });
      expect(philosophyRow.closest("li")).toContainElement(aestheticsButton.closest("li"));
      expect(aestheticsButton.closest("li")).toContainElement(hermeneuticsButton.closest("li"));
      const collections = await repository.listCollections();
      expect(collections.some((collection) => collection.id === "col-phenom")).toBe(false);
      expect(collections.find((collection) => collection.id === "col-aesthetics")?.parentId).toBe(
        "col-phil",
      );
      expect(collections.find((collection) => collection.id === "col-herm")?.parentId).toBe(
        "col-aesthetics",
      );
      expect(await repository.listBooks({ collectionId: "col-phenom" })).toEqual([]);
      expect(
        (await repository.getBook("book-sample-1"))?.collectionIds.includes("col-phenom"),
      ).toBe(false);
    } finally {
      restore();
    }
  });

  it("promotes direct child Collections to the top level when deleting a top-level Collection", async () => {
    const repository = createTestLibraryRepository({
      collections: [
        testCollection("col-phil", "Philosophy", null, "2026-11-15T10:00:00.000Z"),
        testCollection("col-phenom", "Phenomenology", "col-phil", "2026-11-16T10:00:00.000Z"),
        testCollection("col-aesthetics", "Aesthetics", "col-phil", "2026-11-17T10:00:00.000Z"),
        testCollection("col-herm", "Hermeneutics", "col-phenom", "2026-11-18T10:00:00.000Z"),
      ],
    });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const row = await within(nav).findByRole("group", { name: "Collection Philosophy" });
      const { menu } = await openCollectionOptions(row, "Philosophy");
      fireEvent.click(within(menu).getByRole("button", { name: "Delete Collection Philosophy" }));
      const dialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      expect(dialog).toHaveTextContent(
        "This removes the Collection from your Library. Its child Collections move to the top level. Books and Annotations stay in your Library.",
      );
      fireEvent.click(within(dialog).getByRole("button", { name: /^Delete$/ }));

      await vi.waitFor(() => {
        expect(within(nav).queryByRole("button", { name: /^Philosophy$/ })).not.toBeInTheDocument();
      });
      const rootList = within(nav).getByRole("list", { name: "Collections" });
      const phenomenologyButton = within(nav).getByRole("button", { name: /^Phenomenology$/ });
      const aestheticsButton = within(nav).getByRole("button", { name: /^Aesthetics$/ });
      const hermeneuticsButton = within(nav).getByRole("button", { name: /^Hermeneutics$/ });
      expect(phenomenologyButton.closest("ul")).toBe(rootList);
      expect(aestheticsButton.closest("ul")).toBe(rootList);
      expect(phenomenologyButton.closest("li")).toContainElement(hermeneuticsButton.closest("li"));
      const collections = await repository.listCollections();
      expect(collections.find((collection) => collection.id === "col-phenom")?.parentId).toBe(null);
      expect(collections.find((collection) => collection.id === "col-aesthetics")?.parentId).toBe(
        null,
      );
      expect(collections.find((collection) => collection.id === "col-herm")?.parentId).toBe(
        "col-phenom",
      );
    } finally {
      restore();
    }
  });

  it("reflects sidebar Move and Delete Collection actions in breadcrumbs, parent views, and child previews", async () => {
    const collections: Collection[] = [
      testCollection("col-philosophy", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection(
        "col-phenomenology",
        "Phenomenology",
        "col-philosophy",
        "2026-11-02T10:00:00.000Z",
      ),
      testCollection(
        "col-spatiality",
        "Spatiality",
        "col-phenomenology",
        "2026-11-03T10:00:00.000Z",
      ),
      testCollection("col-aesthetics", "Aesthetics", "col-philosophy", "2026-11-04T10:00:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-phil-1", "Direct Essays", ["col-philosophy"]),
      testBook("book-phen-1", "Being and Time", ["col-phenomenology"]),
      testBook("book-spatial-1", "Space and Place", ["col-spatiality"]),
      testBook("book-aes-1", "Aesthetic Theory", ["col-aesthetics"]),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");

      fireEvent.click(await within(nav).findByRole("button", { name: /^Phenomenology$/ }));
      expect(
        await within(main).findByRole("heading", { name: "Phenomenology" }),
      ).toBeInTheDocument();
      const initialBreadcrumb = within(main).getByRole("navigation", { name: "Breadcrumb" });
      expect(
        within(initialBreadcrumb)
          .getAllByRole("listitem")
          .map((item) => item.textContent?.trim()),
      ).toEqual(["Philosophy", "Phenomenology"]);
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(within(main).getByText("Space and Place")).toBeInTheDocument();

      const phenomRow = within(nav).getByRole("group", { name: "Collection Phenomenology" });
      const { menu: movePhenomMenu } = await openCollectionOptions(phenomRow, "Phenomenology");
      fireEvent.click(
        within(movePhenomMenu).getByRole("button", { name: "Move Collection Phenomenology" }),
      );
      const moveDialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      fireEvent.click(within(moveDialog).getByRole("radio", { name: "Top level" }));
      fireEvent.click(within(moveDialog).getByRole("button", { name: /^Move$/ }));
      await vi.waitFor(() => {
        expect(screen.queryByRole("dialog", { name: /Move Collection/ })).not.toBeInTheDocument();
      });

      await vi.waitFor(() => {
        expect(within(main).getByRole("heading", { name: "Phenomenology" })).toBeInTheDocument();
        expect(
          within(main).queryByRole("navigation", { name: "Breadcrumb" }),
        ).not.toBeInTheDocument();
      });
      expect(await within(main).findByText("Being and Time")).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();

      fireEvent.click(within(nav).getByRole("button", { name: /^Philosophy$/ }));
      expect(await within(main).findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
      expect(
        within(main).queryByRole("navigation", { name: "Breadcrumb" }),
      ).not.toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Aesthetics\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(
        within(main).queryByRole("heading", { name: /^Phenomenology\s/ }),
      ).not.toBeInTheDocument();
      expect(within(main).queryByText("Being and Time")).not.toBeInTheDocument();

      const { menu: moveBackMenu } = await openCollectionOptions(
        within(nav).getByRole("group", { name: "Collection Phenomenology" }),
        "Phenomenology",
      );
      fireEvent.click(
        within(moveBackMenu).getByRole("button", { name: "Move Collection Phenomenology" }),
      );
      const moveBackDialog = await screen.findByRole("dialog", { name: /Move Collection/ });
      fireEvent.click(within(moveBackDialog).getByRole("radio", { name: "Philosophy" }));
      fireEvent.click(within(moveBackDialog).getByRole("button", { name: /^Move$/ }));
      await vi.waitFor(() => {
        expect(screen.queryByRole("dialog", { name: /Move Collection/ })).not.toBeInTheDocument();
      });
      await vi.waitFor(() => {
        expect(
          within(main).getByRole("heading", { name: /^Phenomenology\s+1 book$/ }),
        ).toBeInTheDocument();
        expect(within(main).getByText("Being and Time")).toBeInTheDocument();
        expect(
          within(main).queryByRole("heading", { name: /^Spatiality\s/ }),
        ).not.toBeInTheDocument();
      });

      fireEvent.click(within(nav).getByRole("button", { name: /^Phenomenology$/ }));
      expect(
        await within(main).findByRole("heading", { name: "Phenomenology" }),
      ).toBeInTheDocument();
      const nestedBreadcrumb = within(main).getByRole("navigation", { name: "Breadcrumb" });
      expect(
        within(nestedBreadcrumb)
          .getAllByRole("listitem")
          .map((item) => item.textContent?.trim()),
      ).toEqual(["Philosophy", "Phenomenology"]);
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();

      const { menu: deleteMenu } = await openCollectionOptions(
        within(nav).getByRole("group", { name: "Collection Phenomenology" }),
        "Phenomenology",
      );
      fireEvent.click(
        within(deleteMenu).getByRole("button", { name: "Delete Collection Phenomenology" }),
      );
      const deleteDialog = await screen.findByRole("alertdialog", { name: /Delete Collection/i });
      expect(deleteDialog).toHaveTextContent(
        "This removes the Collection from your Library. Its child Collections move to “Philosophy”. Books and Annotations stay in your Library.",
      );
      fireEvent.click(within(deleteDialog).getByRole("button", { name: /^Delete$/ }));
      await vi.waitFor(() => {
        expect(within(main).getByRole("heading", { name: "All Books" })).toBeInTheDocument();
        expect(
          within(main).queryByRole("navigation", { name: "Breadcrumb" }),
        ).not.toBeInTheDocument();
      });
      expect(
        within(nav).queryByRole("button", { name: /^Phenomenology$/ }),
      ).not.toBeInTheDocument();
      const philosophyItem = within(nav)
        .getByRole("group", { name: "Collection Philosophy" })
        .closest("li");
      const promotedSpatiality = within(nav).getByRole("button", { name: /^Spatiality$/ });
      expect(philosophyItem).toContainElement(promotedSpatiality.closest("li"));

      fireEvent.click(within(nav).getByRole("button", { name: /^Philosophy$/ }));
      expect(await within(main).findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Aesthetics\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Spatiality\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(within(main).getByText("Space and Place")).toBeInTheDocument();
      expect(
        within(main).queryByRole("heading", { name: /^Phenomenology\s/ }),
      ).not.toBeInTheDocument();
      expect(within(main).queryByText("Being and Time")).not.toBeInTheDocument();
      expect(
        (await repository.listCollections()).find((c) => c.id === "col-spatiality")?.parentId,
      ).toBe("col-philosophy");
    } finally {
      restore();
    }
  });

  it("removes a book from an active Collection when unassigned and keeps it in All Books", async () => {
    const repository = createTestLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const craftButton = await within(nav).findByRole("button", { name: /^Craft & Design/ });
      fireEvent.click(craftButton);

      const card = await screen.findByRole("article", { name: "Harbor Sketches" });
      fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
      const menu = await screen.findByRole("dialog", { name: "Book options" });
      fireEvent.click(within(menu).getByRole("button", { name: "Add to Collection" }));
      const collectionMenu = await screen.findByRole("dialog", {
        name: "Add to Collection",
      });
      fireEvent.click(
        within(collectionMenu).getByRole("button", { name: "Remove from Craft & Design" }),
      );

      await vi.waitFor(() => {
        expect(screen.queryByRole("article", { name: "Harbor Sketches" })).not.toBeInTheDocument();
      });
      expect(await repository.getBook("book-sample-2")).not.toBeNull();

      fireEvent.click(within(nav).getByRole("button", { name: /All Books/i }));
      expect(await screen.findByRole("article", { name: "Harbor Sketches" })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("uses IPC libraryCall adapter when repository prop is omitted and invokes optional onOpenBook callback", async () => {
    const repository = createTestLibraryRepository();
    const libraryCall = vi.fn(async (req: LibraryRpcRequest) => {
      if (req.method === "listBooks") {
        return repository.listBooks(req.query);
      }
      if (req.method === "listCollections") {
        return repository.listCollections();
      }
      return [];
    });
    const onOpenBook = vi.fn();
    const { mockBridge, restore } = installBridgeMock({ libraryCall });

    try {
      renderLibraryShell(<AppShell onOpenBook={onOpenBook} />);

      const bookButton = await screen.findByRole("button", { name: /^Lanterns at Dusk/i });
      expect(libraryCall).toHaveBeenCalledWith({ method: "listBooks" });
      expect(libraryCall).toHaveBeenCalledWith({ method: "listCollections" });

      fireEvent.click(bookButton);
      expect(onOpenBook).toHaveBeenCalledWith("book-sample-1");
      expect(mockBridge.openBookWindow).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("ignores stale updateSettings responses and keeps footer controls working when collapsed", async () => {
    const repository = createTestLibraryRepository();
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
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");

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

  it("routes media-session Stop through the owner-aware stopReadAloud bridge contract", async () => {
    const repository = createTestLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;
    const mediaHandlers = new Map<string, (() => void) | null>();

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      createBuffer(_ch: number, len: number, sr: number) {
        return { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
      }
      createBufferSource() {
        return {
          buffer: null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });
    const originalMediaSession = Object.getOwnPropertyDescriptor(navigator, "mediaSession");
    Object.defineProperty(navigator, "mediaSession", {
      configurable: true,
      value: {
        metadata: null,
        playbackState: "none",
        setActionHandler: (action: string, handler: (() => void) | null) => {
          mediaHandlers.set(action, handler);
        },
      },
    });

    const stopReadAloud = vi.fn().mockResolvedValue(undefined);
    const controlSpeech = vi.fn().mockResolvedValue({
      session_id: "sess-media",
      status: "paused",
      sentence_index: 0,
    });
    const { restore } = installBridgeMock({
      controlSpeech,
      stopReadAloud,
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      const pcm = new Uint8Array(new Float32Array([0.1, 0.2, 0.3, 0.4]).buffer);
      act(() => {
        audioListener?.({
          event: {
            type: "sentence",
            session_id: "sess-media",
            sentence_index: 0,
            total_sentences: 1,
            text: "Media session sentence.",
            sample_rate: 24000,
            channels: 1,
            sample_format: "f32le",
            byte_length: pcm.byteLength,
            timestamp_ms: 100,
          },
          pcmBytes: pcm,
        });
      });

      act(() => {
        mediaHandlers.get("stop")?.();
      });

      expect(stopReadAloud).toHaveBeenCalledWith({ expectedSessionId: "sess-media" });
      expect(controlSpeech).not.toHaveBeenCalledWith(expect.objectContaining({ action: "cancel" }));
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      if (originalMediaSession) {
        Object.defineProperty(navigator, "mediaSession", originalMediaSession);
      } else {
        Reflect.deleteProperty(navigator, "mediaSession");
      }
      restore();
    }
  });

  it("enables renderer mediaSession fallback while native Now Playing is unavailable and disables it once native is ready", async () => {
    const repository = createTestLibraryRepository();
    const originalMediaSession = Object.getOwnPropertyDescriptor(navigator, "mediaSession");
    const mediaSession = {
      metadata: null,
      playbackState: "none",
      setActionHandler: vi.fn(),
    };
    Object.defineProperty(navigator, "mediaSession", {
      configurable: true,
      value: mediaSession,
    });
    let stateListener: ((state: DesktopAppState) => void) | null = null;
    const getState = vi.fn(
      async () => ({ nativeNowPlayingAvailable: false }) as unknown as DesktopAppState,
    );
    const onStateChanged = vi.fn((listener: (state: DesktopAppState) => void) => {
      stateListener = listener;
      return () => {
        stateListener = null;
      };
    });
    const { restore } = installBridgeMock({
      usesNativeNowPlaying: true,
      getState,
      onStateChanged,
      onTtsAudioFrame: vi.fn(() => () => {}),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => {
        expect(mediaSession.setActionHandler).toHaveBeenCalledWith("play", expect.any(Function));
      });
      expect(mediaSession.setActionHandler).toHaveBeenCalledWith("stop", expect.any(Function));
      expect(mediaSession.playbackState).toBe("none");
      mediaSession.setActionHandler.mockClear();

      act(() => {
        stateListener?.({
          nativeNowPlayingAvailable: true,
        } as unknown as DesktopAppState);
      });

      expect(mediaSession.setActionHandler).toHaveBeenCalledWith("play", null);
      expect(mediaSession.setActionHandler).toHaveBeenCalledWith("stop", null);
      expect(mediaSession.playbackState).toBe("none");
      expect(mediaSession.metadata).toBeNull();
    } finally {
      if (originalMediaSession) {
        Object.defineProperty(navigator, "mediaSession", originalMediaSession);
      } else {
        Reflect.deleteProperty(navigator, "mediaSession");
      }
      restore();
    }
  });

  it("keeps native macOS Now Playing authoritative by not registering renderer mediaSession handlers", async () => {
    const repository = createTestLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      createBuffer(_ch: number, len: number, sr: number) {
        return { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
      }
      createBufferSource() {
        return {
          buffer: null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });
    const originalMediaSession = Object.getOwnPropertyDescriptor(navigator, "mediaSession");
    const mediaSession = {
      metadata: null,
      playbackState: "none",
      setActionHandler: vi.fn(),
    };
    Object.defineProperty(navigator, "mediaSession", {
      configurable: true,
      value: mediaSession,
    });

    const controlSpeech = vi.fn().mockResolvedValue({
      session_id: "sess-native",
      status: "paused",
      sentence_index: 0,
    });
    const { restore } = installBridgeMock({
      usesNativeNowPlaying: true,
      controlSpeech,
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      const pcm = new Uint8Array(new Float32Array([0.1, 0.2, 0.3, 0.4]).buffer);
      act(() => {
        audioListener?.({
          event: {
            type: "sentence",
            session_id: "sess-native",
            sentence_index: 0,
            total_sentences: 1,
            text: "Native Now Playing sentence.",
            sample_rate: 24000,
            channels: 1,
            sample_format: "f32le",
            byte_length: pcm.byteLength,
            timestamp_ms: 100,
          },
          pcmBytes: pcm,
        });
      });

      expect(mediaSession.setActionHandler).not.toHaveBeenCalled();
      expect(mediaSession.playbackState).toBe("none");
      expect(mediaSession.metadata).toBeNull();
      expect(controlSpeech).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      if (originalMediaSession) {
        Object.defineProperty(navigator, "mediaSession", originalMediaSession);
      } else {
        Reflect.deleteProperty(navigator, "mediaSession");
      }
      restore();
    }
  });

  it("plays Read-Aloud test panel speech through the main-window Web Audio host and sends acks", async () => {
    const repository = createTestLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;
    let lastSource: { onended: (() => void) | null } | null = null;

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      createBuffer(_ch: number, len: number, sr: number) {
        return { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
      }
      createBufferSource() {
        const src = {
          buffer: null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        lastSource = src;
        return src;
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }

    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });

    const ackTtsSentence = vi.fn().mockResolvedValue(undefined);
    const speak = vi.fn().mockImplementation(async () => {
      const pcm = new Uint8Array(new Float32Array([0.1, 0.2, 0.3, 0.4]).buffer);
      audioListener?.({
        event: {
          type: "sentence",
          session_id: "sess-panel",
          sentence_index: 0,
          total_sentences: 1,
          text: "Tranquility reads aloud with calm local precision.",
          sample_rate: 24000,
          channels: 1,
          sample_format: "f32le",
          byte_length: pcm.byteLength,
          timestamp_ms: 100,
        },
        pcmBytes: pcm,
      });
      return { session_id: "sess-panel", sentence_count: 1, status: "started" };
    });

    const { restore } = installBridgeMock({
      speak,
      controlSpeech: vi.fn().mockResolvedValue({
        session_id: "sess-panel",
        status: "paused",
        sentence_index: 0,
      }),
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
      ackTtsSentence,
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");

      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
      const settingsDialog = screen.getByRole("dialog", { name: "Settings" });
      fireEvent.click(within(settingsDialog).getByRole("button", { name: "Read-Aloud (TTS)" }));
      const tuneDisclosure = await screen.findByRole("button", { name: "Tune your model" });
      if (tuneDisclosure.getAttribute("aria-expanded") !== "true") {
        fireEvent.click(tuneDisclosure);
      }
      const speakButton = await screen.findByRole("button", { name: /^Play$/i });
      await act(async () => {
        fireEvent.click(speakButton);
      });

      expect(speak).toHaveBeenCalledTimes(1);
      expect(lastSource).not.toBeNull();
      act(() => {
        lastSource?.onended?.();
      });
      expect(ackTtsSentence).toHaveBeenCalledWith({
        type: "ack",
        session_id: "sess-panel",
        sentence_index: 0,
      });
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      restore();
    }
  });

  it("applies retrieved and broadcast active-book playback config to the Web Audio host without restarting synthesis", async () => {
    const repository = createTestLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;
    let configListener: ((config: TTSPlaybackConfig) => void) | null = null;
    const sources: Array<{
      buffer: { length: number } | null;
      playbackRate: { value: number };
      onended: (() => void) | null;
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
      start: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
    }> = [];
    const buffers: Array<{ length: number }> = [];
    let activeContext: MockAudioContext | null = null;

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      gainNode = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };

      constructor() {
        activeContext = this;
      }
      createGain() {
        return this.gainNode;
      }
      createBuffer(_ch: number, len: number, sr: number) {
        const buffer = { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
        buffers.push(buffer);
        return buffer;
      }
      createBufferSource() {
        const src = {
          buffer: null as { length: number } | null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        sources.push(src);
        return src;
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });

    const controlSpeech = vi.fn().mockResolvedValue({
      session_id: "sess-config",
      status: "cancelled",
      sentence_index: 0,
    });
    const getTtsPlaybackConfig = vi.fn().mockResolvedValue({
      speed: 1.5,
      volume: 0.9,
      nativeSpeed: false,
      ownerBookId: null,
    });
    const { restore } = installBridgeMock({
      controlSpeech,
      getTtsPlaybackConfig,
      onTtsPlaybackConfigChanged: vi.fn().mockImplementation((listener) => {
        configListener = listener;
        return () => {
          configListener = null;
        };
      }),
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => expect(getTtsPlaybackConfig).toHaveBeenCalledTimes(1));
      await act(async () => {
        await Promise.resolve();
      });

      const pcm = new Uint8Array(new Float32Array(4800).fill(0.25).buffer);
      act(() => {
        audioListener?.({
          event: {
            type: "sentence",
            session_id: "sess-config",
            sentence_index: 0,
            total_sentences: 1,
            text: "Configurable sentence.",
            sample_rate: 24000,
            channels: 1,
            sample_format: "f32le",
            byte_length: pcm.byteLength,
            timestamp_ms: 100,
          },
          pcmBytes: pcm,
        });
      });

      expect(sources).toHaveLength(1);
      expect(activeContext?.gainNode.gain.value).toBe(0.9);
      // Client-stretched at 1.5x: 4800 source samples -> 3200 output samples.
      expect(buffers[0]?.length).toBeCloseTo(3200, -1);

      if (!activeContext) {
        throw new Error("Expected audio context");
      }
      activeContext.currentTime = 0.05;
      act(() => {
        configListener?.({
          speed: 2.0,
          volume: 1.0,
          nativeSpeed: false,
          ownerBookId: "book-a",
        });
      });

      expect(sources[0]?.stop).toHaveBeenCalled();
      expect(sources).toHaveLength(2);
      expect(buffers[1]?.length).toBeCloseTo(2400, -1);
      // Offset preserved in source time: 0.05s * 1.5 = 0.075s source -> 0.0375s at 2.0x.
      expect(sources[1]?.start).toHaveBeenCalledWith(0, expect.closeTo(0.0375, 3));
      expect(controlSpeech).not.toHaveBeenCalled();

      activeContext.currentTime = 0.1;
      act(() => {
        configListener?.({
          speed: 1.0,
          volume: 0.9,
          nativeSpeed: false,
          ownerBookId: null,
        });
      });
      expect(sources[2]?.stop).not.toHaveBeenCalled();
      expect(sources).toHaveLength(3);
      expect(buffers[2]?.length).toBe(4800);
      // Elapsed 0.05s at 2.0x = 0.1s source; total source offset 0.175s at 1.0x.
      expect(sources[2]?.start).toHaveBeenCalledWith(0, expect.closeTo(0.175, 2));
      expect(controlSpeech).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      restore();
    }
  });

  it("ignores an older initial playback-config retrieval after a newer broadcast has applied", async () => {
    const repository = createTestLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;
    let configListener: ((config: TTSPlaybackConfig) => void) | null = null;
    const buffers: Array<{ length: number }> = [];
    let activeContext: { currentTime: number; gainNode: { gain: { value: number } } } | null = null;
    let resolveInitialConfig!: (config: TTSPlaybackConfig) => void;

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      gainNode = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };

      constructor() {
        activeContext = this;
      }
      createGain() {
        return this.gainNode;
      }
      createBuffer(_ch: number, len: number, sr: number) {
        const buffer = { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
        buffers.push(buffer);
        return buffer;
      }
      createBufferSource() {
        return {
          buffer: null as { length: number } | null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });

    const getTtsPlaybackConfig = vi.fn(
      () =>
        new Promise<TTSPlaybackConfig>((resolve) => {
          resolveInitialConfig = resolve;
        }),
    );
    const { restore } = installBridgeMock({
      getTtsPlaybackConfig,
      onTtsPlaybackConfigChanged: vi.fn().mockImplementation((listener) => {
        configListener = listener;
        return () => {
          configListener = null;
        };
      }),
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => expect(getTtsPlaybackConfig).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(configListener).not.toBeNull());

      act(() => {
        configListener?.({
          speed: 2.0,
          volume: 0.75,
          nativeSpeed: false,
          ownerBookId: "book-a",
        });
      });
      await act(async () => {
        resolveInitialConfig({
          speed: 0.5,
          volume: 1.0,
          nativeSpeed: false,
          ownerBookId: null,
        });
        await Promise.resolve();
        await Promise.resolve();
      });

      const pcm = new Uint8Array(new Float32Array(4800).fill(0.25).buffer);
      act(() => {
        audioListener?.({
          event: {
            type: "sentence",
            session_id: "sess-guard",
            sentence_index: 0,
            total_sentences: 1,
            text: "Guard sentence.",
            sample_rate: 24000,
            channels: 1,
            sample_format: "f32le",
            byte_length: pcm.byteLength,
            timestamp_ms: 100,
          },
          pcmBytes: pcm,
        });
      });

      expect(activeContext?.gainNode.gain.value).toBe(0.75);
      // Broadcast speed 2.0 -> 2400 output samples; stale initial 0.5 would produce 9600.
      expect(buffers[0]?.length).toBeCloseTo(2400, -1);
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      restore();
    }
  });

  it("owns a single update-state subscription, shows and clears the sidebar Settings dot, and routes Updates actions through the bridge", async () => {
    const repository = createTestLibraryRepository();
    const idleState: UpdateStateSnapshot = {
      phase: "idle",
      currentVersion: "0.1.0",
      checkingTrigger: null,
      release: null,
      failure: null,
      disabledReason: null,
    };
    const availableState: UpdateStateSnapshot = {
      ...idleState,
      phase: "update-available",
      release: {
        version: "0.2.0",
        tag: "v0.2.0",
        title: "Tranquility v0.2.0",
        notes: "Release notes body",
        releaseUrl: "https://github.com/njitss/Tranquility/releases/tag/v0.2.0",
        publishedAt: null,
      },
    };
    const upToDateState: UpdateStateSnapshot = {
      ...idleState,
      phase: "up-to-date",
    };
    const checkingState: UpdateStateSnapshot = {
      ...idleState,
      phase: "checking",
      checkingTrigger: "manual",
    };
    const unavailableState: UpdateStateSnapshot = {
      ...idleState,
      phase: "unavailable",
      failure: { reason: "network", trigger: "automatic" },
    };
    const disabledState: UpdateStateSnapshot = {
      ...idleState,
      phase: "disabled",
      disabledReason: "mock",
    };

    let updateListener: ((state: UpdateStateSnapshot) => void) | null = null;
    const unsubscribe = vi.fn();
    const getUpdateState = vi.fn().mockResolvedValue(structuredClone(idleState));
    const checkForUpdates = vi.fn().mockResolvedValue(structuredClone(availableState));
    const openUpdateRelease = vi.fn().mockResolvedValue(undefined);
    const onUpdateStateChanged = vi.fn().mockImplementation((listener) => {
      updateListener = listener;
      return unsubscribe;
    });
    const { restore } = installBridgeMock({
      getUpdateState,
      checkForUpdates,
      openUpdateRelease,
      onUpdateStateChanged,
    });

    try {
      const { unmount } = renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => expect(getUpdateState).toHaveBeenCalledTimes(1));
      expect(onUpdateStateChanged).toHaveBeenCalledTimes(1);

      expect(screen.queryByTestId("settings-update-dot")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Settings$/ })).toBeVisible();

      act(() => {
        updateListener?.(structuredClone(availableState));
      });

      const settingsButton = screen.getByRole("button", {
        name: "Settings — update available",
      });
      expect(settingsButton).toBeVisible();
      const dot = screen.getByTestId("settings-update-dot");
      expect(dot).toHaveAttribute("aria-hidden", "true");
      expect(dot).toHaveClass("bg-primary");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /dismiss/i })).not.toBeInTheDocument();
      expect(
        screen.queryByText(/update available/i, { selector: "[role='banner']" }),
      ).not.toBeInTheDocument();

      fireEvent.click(settingsButton);
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
      expect(screen.getByTestId("settings-update-dot")).toBeInTheDocument();
      expect(getUpdateState).toHaveBeenCalledTimes(1);
      expect(
        within(screen.getByTestId("updates-row")).getByText("· v0.2.0 available"),
      ).toBeVisible();

      fireEvent.click(screen.getByRole("button", { name: /Collapse sidebar/i }));
      expect(screen.getByRole("button", { name: "Settings — update available" })).toBeVisible();
      expect(screen.getByTestId("settings-update-dot")).toBeInTheDocument();

      const row = screen.getByTestId("updates-row");
      await act(async () => {
        fireEvent.click(within(row).getByRole("button", { name: "Check for updates" }));
      });
      expect(checkForUpdates).toHaveBeenCalledTimes(1);
      fireEvent.click(within(row).getByRole("button", { name: "Download update v0.2.0" }));
      fireEvent.click(within(row).getByRole("button", { name: "View release notes" }));
      expect(openUpdateRelease).toHaveBeenCalledTimes(2);
      expect(openUpdateRelease.mock.calls.every((call) => call.length === 0)).toBe(true);

      act(() => {
        updateListener?.(structuredClone(upToDateState));
      });
      expect(screen.queryByTestId("settings-update-dot")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Settings$/ })).toBeVisible();
      expect(within(screen.getByTestId("updates-row")).getByText("Up to date")).toBeVisible();

      for (const state of [checkingState, unavailableState, disabledState]) {
        act(() => {
          updateListener?.(structuredClone(state));
        });
        expect(screen.queryByTestId("settings-update-dot")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: /^Settings$/ })).toBeVisible();
      }

      unmount();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    } finally {
      restore();
    }
  });

  it("does not fabricate an Updates row or sidebar dot while update state is unresolved", async () => {
    const repository = createTestLibraryRepository();
    const getUpdateState = vi.fn(() => new Promise<UpdateStateSnapshot>(() => {}));
    const onUpdateStateChanged = vi.fn().mockReturnValue(() => {});
    const { restore } = installBridgeMock({
      getUpdateState,
      onUpdateStateChanged,
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => expect(getUpdateState).toHaveBeenCalledTimes(1));
      expect(onUpdateStateChanged).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("settings-update-dot")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Settings$/ })).toBeVisible();

      fireEvent.click(screen.getByRole("button", { name: /^Settings$/ }));
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
      expect(screen.queryByTestId("updates-row")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Check for updates" })).not.toBeInTheDocument();
      expect(screen.queryByText("Updates")).not.toBeInTheDocument();
      expect(screen.queryByText(/^v0\.1\.0$/)).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("navigates parent Collection child sections and breadcrumbs and refreshes content and active Collection deletes on LIBRARY_CHANGED", async () => {
    const collections: Collection[] = [
      testCollection("col-philosophy", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection(
        "col-phenomenology",
        "Phenomenology",
        "col-philosophy",
        "2026-11-03T10:00:00.000Z",
      ),
      testCollection("col-aesthetics", "Aesthetics", "col-philosophy", "2026-11-02T10:00:00.000Z"),
      testCollection(
        "col-spatiality",
        "Spatiality",
        "col-phenomenology",
        "2026-11-04T10:00:00.000Z",
      ),
    ];
    const books: Book[] = [
      testBook("book-phil-1", "Direct Essays", ["col-philosophy"], {
        lastOpenedAt: "2026-12-05T10:00:00.000Z",
      }),
      testBook("book-phen-1", "Being and Time", ["col-phenomenology"], {
        lastOpenedAt: "2026-12-03T10:00:00.000Z",
      }),
      testBook("book-aes-1", "Aesthetic Theory", ["col-aesthetics"], {
        lastOpenedAt: "2026-12-04T10:00:00.000Z",
      }),
      testBook("book-grand-1", "Grandchild Only", ["col-spatiality"], {
        lastOpenedAt: "2026-12-02T10:00:00.000Z",
      }),
      testBook("book-new", "Fresh Aesthetics", [], {
        lastOpenedAt: "2026-12-01T10:00:00.000Z",
      }),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const libraryListeners = new Set<(event: LibraryChangeEvent) => void>();
    const onOpenBook = vi.fn();
    const { restore } = installBridgeMock({
      onLibraryChanged: vi.fn().mockImplementation((listener) => {
        libraryListeners.add(listener);
        return () => {
          libraryListeners.delete(listener);
        };
      }),
    });
    const emitLibraryChanged = async () => {
      await act(async () => {
        for (const listener of libraryListeners) {
          listener({ kind: "library" });
        }
      });
    };

    try {
      renderLibraryShell(<AppShell repository={repository} onOpenBook={onOpenBook} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      fireEvent.click(await within(nav).findByRole("button", { name: /^Philosophy$/ }));
      const main = screen.getByRole("main");

      expect(await within(main).findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
      expect(
        within(main).queryByRole("navigation", { name: "Breadcrumb" }),
      ).not.toBeInTheDocument();
      expect(
        within(main).queryByRole("region", { name: "Continue Reading" }),
      ).not.toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Aesthetics\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Phenomenology\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(within(main).queryByText("Grandchild Only")).not.toBeInTheDocument();

      const aestheticsSection = within(main).getByRole("region", { name: /^Aesthetics/ });
      fireEvent.click(
        within(aestheticsSection).getByRole("button", { name: /^Aesthetic Theory by / }),
      );
      expect(onOpenBook).toHaveBeenCalledWith("book-aes-1");

      const childHeadingButton = within(main).getByRole("button", { name: "Phenomenology" });
      expect(childHeadingButton.tagName).toBe("BUTTON");
      expect(childHeadingButton).toHaveAttribute("type", "button");
      expect(childHeadingButton).toHaveClass(
        "focus-visible:outline-2",
        "focus-visible:outline-primary",
      );
      childHeadingButton.focus();
      expect(childHeadingButton).toHaveFocus();
      fireEvent.click(childHeadingButton);
      expect(
        await within(main).findByRole("heading", { name: "Phenomenology" }),
      ).toBeInTheDocument();
      const nestedBreadcrumb = within(main).getByRole("navigation", { name: "Breadcrumb" });
      expect(
        within(nestedBreadcrumb)
          .getAllByRole("listitem")
          .map((item) => item.textContent?.trim()),
      ).toEqual(["Philosophy", "Phenomenology"]);
      expect(within(nestedBreadcrumb).getByText("Phenomenology")).toHaveAttribute(
        "aria-current",
        "page",
      );
      fireEvent.click(within(nestedBreadcrumb).getByRole("button", { name: "Philosophy" }));
      expect(await within(main).findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
      expect(
        within(main).queryByRole("navigation", { name: "Breadcrumb" }),
      ).not.toBeInTheDocument();

      await repository.updateCollection("col-philosophy", { name: "Wisdom" });
      await repository.updateCollection("col-phenomenology", { name: "Hermeneutics" });
      await repository.assignBookToCollection("book-new", "col-aesthetics");
      await emitLibraryChanged();

      await vi.waitFor(() => {
        expect(within(main).getByRole("heading", { name: "Wisdom" })).toBeInTheDocument();
        expect(
          within(main).getByRole("heading", { name: /^Aesthetics\s+2 books$/ }),
        ).toBeInTheDocument();
        expect(
          within(main).getByRole("heading", { name: /^Hermeneutics\s+1 book$/ }),
        ).toBeInTheDocument();
        const refreshedAesthetics = within(main).getByRole("region", { name: /^Aesthetics/ });
        expect(within(refreshedAesthetics).getByText("Fresh Aesthetics")).toBeInTheDocument();
      });

      fireEvent.click(within(main).getByRole("button", { name: "Hermeneutics" }));
      expect(
        await within(main).findByRole("heading", { name: "Hermeneutics" }),
      ).toBeInTheDocument();
      const refreshedBreadcrumb = within(main).getByRole("navigation", { name: "Breadcrumb" });
      expect(
        within(refreshedBreadcrumb)
          .getAllByRole("listitem")
          .map((item) => item.textContent?.trim()),
      ).toEqual(["Wisdom", "Hermeneutics"]);

      await repository.deleteCollection("col-phenomenology");
      await emitLibraryChanged();
      await vi.waitFor(() => {
        expect(within(main).getByRole("heading", { name: "All Books" })).toBeInTheDocument();
        expect(
          within(main).queryByRole("navigation", { name: "Breadcrumb" }),
        ).not.toBeInTheDocument();
      });
      expect(
        await within(main).findByRole("button", { name: /^Fresh Aesthetics by / }),
      ).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("adds a dragged single book to root and nested Collection rows without removing existing memberships", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
      testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
      testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-lanterns", "Lanterns at Dusk", ["col-alpha"]),
      testBook("book-harbor", "Harbor Sketches", []),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const lanternsCard = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const nestedRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(lanternsCard, { dataTransfer });
      expect(dispatchDragOver(nestedRow, dataTransfer).defaultPrevented).toBe(true);
      expect(nestedRow).toHaveAttribute("data-drop-target", "valid");
      expect(dataTransfer.dropEffect).toBe("copy");
      fireEvent.drop(nestedRow, { dataTransfer });
      fireEvent.dragEnd(lanternsCard, { dataTransfer });

      await vi.waitFor(() => {
        expect(assignSpy).toHaveBeenCalledWith(["book-lanterns"], "col-ceramics");
      });
      await vi.waitFor(async () => {
        expect((await repository.getBook("book-lanterns"))?.collectionIds).toEqual([
          "col-alpha",
          "col-ceramics",
        ]);
      });
      expect(nestedRow).not.toHaveAttribute("data-drop-target");

      const harborCard = within(main).getByRole("article", { name: "Harbor Sketches" });
      const rootRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      fireEvent.dragStart(harborCard, { dataTransfer });
      expect(dispatchDragOver(rootRow, dataTransfer).defaultPrevented).toBe(true);
      expect(rootRow).toHaveAttribute("data-drop-target", "valid");
      fireEvent.drop(rootRow, { dataTransfer });
      fireEvent.dragEnd(harborCard, { dataTransfer });

      await vi.waitFor(async () => {
        expect((await repository.getBook("book-harbor"))?.collectionIds).toEqual(["col-alpha"]);
      });
      expect((await repository.getBook("book-lanterns"))?.collectionIds).toEqual([
        "col-alpha",
        "col-ceramics",
      ]);
    } finally {
      restore();
    }
  });

  it("drags the whole selection with a visible selected count and skips books already in the target Collection", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
      testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-chosen-1", "Chosen One", ["col-beta"]),
      testBook("book-chosen-2", "Chosen Two", ["col-alpha"]),
      testBook("book-chosen-3", "Chosen Three", []),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const firstCard = await within(main).findByRole("article", { name: "Chosen One" });
      const secondCard = within(main).getByRole("article", { name: "Chosen Two" });
      const thirdCard = within(main).getByRole("article", { name: "Chosen Three" });
      fireEvent.click(within(firstCard).getByRole("button", { name: /Chosen One by / }), {
        metaKey: true,
      });
      fireEvent.click(within(secondCard).getByRole("button", { name: /Chosen Two by / }), {
        metaKey: true,
      });
      fireEvent.click(within(thirdCard).getByRole("button", { name: /Chosen Three by / }), {
        metaKey: true,
      });
      expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
        "3 selected",
      );

      const targetRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      const dataTransfer = createDragDataTransfer();
      fireEvent.dragStart(secondCard, { dataTransfer });
      expect(screen.getByRole("status", { name: "Dragging 3 selected books" })).toHaveTextContent(
        "3 selected",
      );
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      expect(targetRow).toHaveAttribute("data-drop-target", "valid");
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(secondCard, { dataTransfer });

      await vi.waitFor(() => {
        expect(assignSpy).toHaveBeenCalledTimes(1);
      });
      const [assignedIds, targetCollectionId] = assignSpy.mock.calls[0] ?? [];
      expect([...(assignedIds ?? [])].sort()).toEqual(["book-chosen-2", "book-chosen-3"]);
      expect(targetCollectionId).toBe("col-beta");
      await vi.waitFor(async () => {
        expect((await repository.getBook("book-chosen-1"))?.collectionIds).toEqual(["col-beta"]);
        expect((await repository.getBook("book-chosen-2"))?.collectionIds).toEqual([
          "col-alpha",
          "col-beta",
        ]);
        expect((await repository.getBook("book-chosen-3"))?.collectionIds).toEqual(["col-beta"]);
      });
      expect(screen.queryByRole("status", { name: /Dragging/ })).not.toBeInTheDocument();
      expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
        "3 selected",
      );
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("drags only an unselected book and clears the existing selection", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
      testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-selected-1", "Selected One", []),
      testBook("book-selected-2", "Selected Two", []),
      testBook("book-unselected", "Unselected Book", []),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const firstCard = await within(main).findByRole("article", { name: "Selected One" });
      const secondCard = within(main).getByRole("article", { name: "Selected Two" });
      const unselectedCard = within(main).getByRole("article", { name: "Unselected Book" });
      fireEvent.click(within(firstCard).getByRole("button", { name: /Selected One by / }), {
        metaKey: true,
      });
      fireEvent.click(within(secondCard).getByRole("button", { name: /Selected Two by / }), {
        metaKey: true,
      });
      expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
        "2 selected",
      );

      const targetRow = within(nav).getByRole("group", { name: "Collection Craft & Design" });
      const dataTransfer = createDragDataTransfer();
      fireEvent.dragStart(unselectedCard, { dataTransfer });
      expect(screen.getByRole("status", { name: "Dragging 1 book" })).toHaveTextContent("1 book");
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("toolbar", { name: "Book selection actions" }),
        ).not.toBeInTheDocument();
      });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(unselectedCard, { dataTransfer });

      await vi.waitFor(() => {
        expect(assignSpy).toHaveBeenCalledWith(["book-unselected"], "col-beta");
      });
      expect((await repository.getBook("book-unselected"))?.collectionIds).toEqual(["col-beta"]);
      expect((await repository.getBook("book-selected-1"))?.collectionIds).toEqual([]);
      expect((await repository.getBook("book-selected-2"))?.collectionIds).toEqual([]);
      expect(screen.queryByRole("status", { name: /Dragging/ })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("auto-expands a collapsed Collection row on book drag hover and drops onto its nested child", async () => {
    const collections: Collection[] = [
      testCollection("col-beta", "Craft & Design", null, "2026-11-18T11:30:00.000Z"),
      testCollection("col-ceramics", "Ceramics", "col-beta", "2026-11-19T10:00:00.000Z"),
      testCollection("col-philosophy", "Philosophy", null, "2026-11-20T10:00:00.000Z"),
      testCollection("col-inner", "Aesthetics", "col-philosophy", "2026-11-21T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-drag", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const philosophyRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.click(within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }));
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();

      const dataTransfer = createDragDataTransfer();
      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(philosophyRow, dataTransfer).defaultPrevented).toBe(true);
      expect(philosophyRow).toHaveAttribute("data-drop-target", "valid");
      expect(philosophyRow.firstElementChild).toHaveClass("ring-2");
      expect(
        within(philosophyRow).getByRole("button", { name: "Expand Philosophy" }),
      ).toHaveAttribute("aria-expanded", "false");

      await vi.waitFor(
        () => {
          expect(
            within(philosophyRow).getByRole("button", { name: "Collapse Philosophy" }),
          ).toHaveAttribute("aria-expanded", "true");
          expect(within(nav).getByRole("button", { name: /^Aesthetics$/ })).toBeInTheDocument();
        },
        { timeout: 1500 },
      );

      const childRow = within(nav).getByRole("group", { name: "Collection Aesthetics" });
      expect(dispatchDragOver(childRow, dataTransfer).defaultPrevented).toBe(true);
      expect(childRow).toHaveAttribute("data-drop-target", "valid");
      fireEvent.drop(childRow, { dataTransfer });
      fireEvent.dragEnd(card, { dataTransfer });

      await vi.waitFor(async () => {
        expect((await repository.getBook("book-drag"))?.collectionIds).toEqual(["col-inner"]);
      });
      expect(screen.getByRole("heading", { name: "All Books" })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("silently skips books already assigned to the drop target Collection", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-assigned", "Lanterns at Dusk", ["col-alpha"])];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(card, { dataTransfer });

      await vi.waitFor(() => {
        expect(targetRow).not.toHaveAttribute("data-drop-target");
      });
      expect(assignSpy).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect((await repository.getBook("book-assigned"))?.collectionIds).toEqual(["col-alpha"]);
    } finally {
      restore();
    }
  });

  it("rejects All Books as a book drop target without changing memberships", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-unassigned", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const allBooks = within(nav).getByRole("button", { name: /^All Books/ });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(allBooks, dataTransfer).defaultPrevented).toBe(false);
      expect(allBooks).not.toHaveAttribute("data-drop-target");
      expect(dataTransfer.dropEffect).toBe("none");
      expect(
        within(nav).queryByRole("group", { name: "Top level drop target" }),
      ).not.toBeInTheDocument();
      fireEvent.drop(allBooks, { dataTransfer });
      fireEvent.dragEnd(card, { dataTransfer });

      await act(async () => {
        await Promise.resolve();
      });
      expect(assignSpy).not.toHaveBeenCalled();
      expect((await repository.getBook("book-unassigned"))?.collectionIds).toEqual([]);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("leaves memberships unchanged and shows non-blocking error feedback when a book drop fails", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-fail", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi
      .spyOn(repository, "assignBooksToCollection")
      .mockRejectedValueOnce(new Error("Disk write failed"));
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(card, { dataTransfer });

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Unable to add book to Collection.",
      );
      expect(assignSpy).toHaveBeenCalledWith(["book-fail"], "col-alpha");
      expect(targetRow).not.toHaveAttribute("data-drop-target");
      expect((await repository.getBook("book-fail"))?.collectionIds).toEqual([]);
      expect(within(main).getByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Dismiss Library notice" })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("drags a book from a child Collection preview in list view and refreshes the active Collection view", async () => {
    const collections: Collection[] = [
      testCollection("col-parent", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-child", "Phenomenology", "col-parent", "2026-11-02T10:00:00.000Z"),
      testCollection("col-target", "Ethics", null, "2026-11-03T10:00:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-child", "Being and Time", ["col-child"]),
      testBook("book-target", "After Virtue", ["col-target"]),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      fireEvent.click(await within(nav).findByRole("button", { name: /^Philosophy$/ }));
      expect(await within(main).findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
      expect(
        within(main).getByRole("heading", { name: /^Phenomenology\s+1 book$/ }),
      ).toBeInTheDocument();

      fireEvent.click(within(main).getByRole("radio", { name: "Editorial list view" }));
      const childSection = within(main).getByRole("region", { name: /^Phenomenology/ });
      const childPreviewItem = within(childSection).getByRole("listitem", {
        name: "Being and Time",
      });
      const parentRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(childPreviewItem, { dataTransfer });
      expect(dispatchDragOver(parentRow, dataTransfer).defaultPrevented).toBe(true);
      expect(parentRow).toHaveAttribute("data-drop-target", "valid");
      fireEvent.drop(parentRow, { dataTransfer });
      fireEvent.dragEnd(childPreviewItem, { dataTransfer });

      await vi.waitFor(() => {
        expect(within(main).getAllByRole("listitem", { name: "Being and Time" })).toHaveLength(2);
      });
      expect((await repository.getBook("book-child"))?.collectionIds).toEqual([
        "col-child",
        "col-parent",
      ]);
      expect(
        within(main).getByRole("heading", { name: /^Phenomenology\s+1 book$/ }),
      ).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /^All Books\s+2$/ })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("ignores drag starts from book options menu overlays and keeps the existing selection", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
    ];
    const books: Book[] = [
      testBook("book-overlay-1", "Selected One", []),
      testBook("book-overlay-2", "Selected Two", []),
    ];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const firstCard = await within(main).findByRole("article", { name: "Selected One" });
      const secondCard = within(main).getByRole("article", { name: "Selected Two" });
      fireEvent.click(within(firstCard).getByRole("button", { name: /Selected One by / }), {
        metaKey: true,
      });
      fireEvent.click(within(secondCard).getByRole("button", { name: /Selected Two by / }), {
        metaKey: true,
      });
      expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
        "2 selected",
      );

      fireEvent.click(within(firstCard).getByRole("button", { name: "Book options" }));
      const bookMenu = await screen.findByRole("dialog", { name: "Book options" });
      fireEvent.click(within(bookMenu).getByRole("button", { name: "Add to Collection" }));
      const collectionMenu = await screen.findByRole("dialog", { name: "Add to Collection" });
      fireEvent.click(within(collectionMenu).getByRole("button", { name: "New Collection" }));
      const overlayInput = await within(collectionMenu).findByLabelText("New Collection name");
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      for (const dragSource of [overlayInput, firstCard]) {
        fireEvent.dragStart(dragSource, { dataTransfer });
        expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
          "2 selected",
        );
        expect(screen.queryByRole("status", { name: /Dragging/ })).not.toBeInTheDocument();
        expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(false);
        expect(targetRow).not.toHaveAttribute("data-drop-target");
        fireEvent.drop(targetRow, { dataTransfer });
        fireEvent.dragEnd(dragSource, { dataTransfer });
      }

      expect(assignSpy).not.toHaveBeenCalled();
      expect((await repository.getBook("book-overlay-1"))?.collectionIds).toEqual([]);
      expect((await repository.getBook("book-overlay-2"))?.collectionIds).toEqual([]);
    } finally {
      restore();
    }
  });

  it("drops directly onto a collapsed Collection row after book hover auto-expands it", async () => {
    const collections: Collection[] = [
      testCollection("col-root", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-child", "Aesthetics", "col-root", "2026-11-02T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-collapsed", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const rootRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.click(within(rootRow).getByRole("button", { name: "Collapse Philosophy" }));
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();

      const dataTransfer = createDragDataTransfer();
      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(rootRow, dataTransfer).defaultPrevented).toBe(true);
      expect(rootRow).toHaveAttribute("data-drop-target", "valid");
      await vi.waitFor(
        () => {
          expect(
            within(rootRow).getByRole("button", { name: "Collapse Philosophy" }),
          ).toHaveAttribute("aria-expanded", "true");
        },
        { timeout: 1500 },
      );

      fireEvent.drop(rootRow, { dataTransfer });
      fireEvent.dragEnd(card, { dataTransfer });

      await vi.waitFor(async () => {
        expect((await repository.getBook("book-collapsed"))?.collectionIds).toEqual(["col-root"]);
      });
      expect(screen.queryByRole("status", { name: /Dragging/ })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("clears book drag preview, drop target, and pending hover expansion when a drag is cancelled", async () => {
    const collections: Collection[] = [
      testCollection("col-root", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-child", "Aesthetics", "col-root", "2026-11-02T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-cancel", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const rootRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      fireEvent.click(within(rootRow).getByRole("button", { name: "Collapse Philosophy" }));
      const dataTransfer = createDragDataTransfer();
      vi.useFakeTimers();

      fireEvent.dragStart(card, { dataTransfer });
      expect(screen.getByRole("status", { name: "Dragging 1 book" })).toBeInTheDocument();
      expect(dispatchDragOver(rootRow, dataTransfer).defaultPrevented).toBe(true);
      expect(rootRow).toHaveAttribute("data-drop-target", "valid");

      fireEvent.dragEnd(card, { dataTransfer });
      expect(screen.queryByRole("status", { name: /Dragging/ })).not.toBeInTheDocument();
      expect(rootRow).not.toHaveAttribute("data-drop-target");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(650);
      });
      expect(within(rootRow).getByRole("button", { name: "Expand Philosophy" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      expect(within(nav).queryByRole("button", { name: /^Aesthetics$/ })).not.toBeInTheDocument();
      expect(assignSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      restore();
    }
  });

  it("clears an unfinished book drag before starting a Collection drag", async () => {
    const collections: Collection[] = [
      testCollection("col-alpha", "Field Notes", null, "2026-11-15T10:00:00.000Z"),
      testCollection("col-ceramics", "Ceramics", null, "2026-11-18T11:30:00.000Z"),
    ];
    const books: Book[] = [testBook("book-unfinished", "Lanterns at Dusk", [])];
    const repository = createTestLibraryRepository({ collections, books });
    const moveSpy = vi.spyOn(repository, "moveCollection");
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const { restore } = installBridgeMock();

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      const card = await within(main).findByRole("article", { name: "Lanterns at Dusk" });
      const sourceRow = within(nav).getByRole("group", { name: "Collection Ceramics" });
      const targetRow = within(nav).getByRole("group", { name: "Collection Field Notes" });
      const dataTransfer = createDragDataTransfer();

      fireEvent.dragStart(card, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      expect(dataTransfer.dropEffect).toBe("copy");

      fireEvent.dragStart(sourceRow, { dataTransfer });
      expect(dispatchDragOver(targetRow, dataTransfer).defaultPrevented).toBe(true);
      expect(dataTransfer.dropEffect).toBe("move");
      fireEvent.drop(targetRow, { dataTransfer });
      fireEvent.dragEnd(sourceRow, { dataTransfer });

      await vi.waitFor(() => {
        expect(moveSpy).toHaveBeenCalledWith("col-ceramics", { parentId: "col-alpha" });
      });
      expect(assignSpy).not.toHaveBeenCalled();
      expect((await repository.getBook("book-unfinished"))?.collectionIds).toEqual([]);
    } finally {
      restore();
    }
  });

  it("reloads Library through the IPC Library broadcast path without an extra drop refresh", async () => {
    const collections: Collection[] = [
      testCollection("col-parent", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-child", "Phenomenology", "col-parent", "2026-11-02T10:00:00.000Z"),
    ];
    const books: Book[] = [testBook("book-child", "Being and Time", ["col-child"])];
    const repository = createTestLibraryRepository({ collections, books });
    const assignSpy = vi.spyOn(repository, "assignBooksToCollection");
    const libraryChangedListeners: Array<(event: LibraryChangeEvent) => void> = [];
    const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
      if (request.method === "listBooks") {
        return repository.listBooks(request.query);
      }
      if (request.method === "listCollections") {
        return repository.listCollections();
      }
      if (request.method === "assignBooksToCollection") {
        return repository.assignBooksToCollection(request.bookIds, request.collectionId);
      }
      return [];
    });
    const { restore } = installBridgeMock({
      libraryCall,
      onLibraryChanged: vi
        .fn()
        .mockImplementation((listener: (event: LibraryChangeEvent) => void) => {
          libraryChangedListeners.push(listener);
          return () => {
            const index = libraryChangedListeners.indexOf(listener);
            if (index >= 0) {
              libraryChangedListeners.splice(index, 1);
            }
          };
        }),
    });

    try {
      renderLibraryShell(<AppShell />);
      const nav = await screen.findByRole("navigation", { name: /library/i });
      const main = screen.getByRole("main");
      fireEvent.click(await within(nav).findByRole("button", { name: /^Philosophy$/ }));
      expect(await within(main).findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
      const childCard = await within(main).findByRole("article", { name: "Being and Time" });
      const parentRow = within(nav).getByRole("group", { name: "Collection Philosophy" });
      const dataTransfer = createDragDataTransfer();
      const listBooksCallCount = () =>
        libraryCall.mock.calls.filter(([request]) => {
          return (request as LibraryRpcRequest).method === "listBooks";
        }).length;
      const listCallsBeforeDrop = listBooksCallCount();

      fireEvent.dragStart(childCard, { dataTransfer });
      expect(dispatchDragOver(parentRow, dataTransfer).defaultPrevented).toBe(true);
      fireEvent.drop(parentRow, { dataTransfer });
      fireEvent.dragEnd(childCard, { dataTransfer });

      await vi.waitFor(() => {
        expect(assignSpy).toHaveBeenCalledWith(["book-child"], "col-parent");
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(listBooksCallCount()).toBe(listCallsBeforeDrop);
      expect(within(main).getAllByRole("article", { name: "Being and Time" })).toHaveLength(1);

      await act(async () => {
        for (const listener of [...libraryChangedListeners]) {
          listener({ kind: "library" });
        }
        await Promise.resolve();
      });
      await vi.waitFor(() => {
        expect(within(main).getAllByRole("article", { name: "Being and Time" })).toHaveLength(2);
      });
      expect(libraryChangedListeners).toHaveLength(2);
      expect(listBooksCallCount()).toBe(listCallsBeforeDrop + 3);
    } finally {
      restore();
    }
  });

  it("opens on Home with a collapsed sidebar, resumes the recent book, and navigates Home, Library, and Voice Design", async () => {
    const repository = createTestLibraryRepository();
    const onOpenBook = vi.fn();
    const { restore } = installBridgeMock();

    try {
      render(<AppShell repository={repository} onOpenBook={onOpenBook} />);

      expect(
        await screen.findByRole("heading", { level: 1, name: "Tranquility" }),
      ).toBeInTheDocument();
      expect(screen.getByText("Select a space to begin")).toBeInTheDocument();

      const sidebar = await screen.findByRole("complementary", { name: /library sidebar/i });
      expect(sidebar).toHaveClass("w-16");
      const homeButton = within(sidebar).getByRole("button", { name: "Home" });
      expect(homeButton).toHaveAttribute("aria-current", "page");
      expect(within(sidebar).getByRole("button", { name: /Expand sidebar/i })).toBeInTheDocument();

      const continueCard = await screen.findByRole("button", {
        name: "Continue reading Lanterns at Dusk by Clara Vance, 20% complete",
      });
      fireEvent.click(continueCard);
      expect(onOpenBook).toHaveBeenCalledWith("book-sample-1");

      const main = screen.getByRole("main");
      fireEvent.click(within(main).getByRole("button", { name: "Voice Design" }));
      expect(await screen.findByTestId("saved-voices-section")).toBeInTheDocument();
      expect(within(sidebar).getByRole("button", { name: "Home" })).not.toHaveAttribute(
        "aria-current",
      );

      fireEvent.click(within(sidebar).getByRole("button", { name: "Home" }));
      expect(
        await screen.findByRole("heading", { level: 1, name: "Tranquility" }),
      ).toBeInTheDocument();

      fireEvent.click(within(main).getByRole("button", { name: "Library" }));
      expect(await within(main).findByRole("heading", { name: "All Books" })).toBeInTheDocument();
      expect(within(sidebar).getByRole("button", { name: "Home" })).not.toHaveAttribute(
        "aria-current",
      );

      fireEvent.click(within(sidebar).getByRole("button", { name: "Home" }));
      fireEvent.click(within(sidebar).getByRole("button", { name: /Expand sidebar/i }));
      expect(within(sidebar).getByRole("button", { name: /^Home$/ })).toHaveAttribute(
        "aria-current",
        "page",
      );
    } finally {
      restore();
    }
  });

  it("does not render the Continue Reading hover card when no book has been opened", async () => {
    const unreadBooks = TEST_BOOKS.map((book) => ({
      ...book,
      progressPercent: 0,
      lastOpenedAt: null,
    }));
    const repository = createTestLibraryRepository({ books: unreadBooks });
    const { restore } = installBridgeMock();

    try {
      render(<AppShell repository={repository} />);
      await screen.findByRole("heading", { level: 1, name: "Tranquility" });
      const sidebar = await screen.findByRole("complementary", { name: /library sidebar/i });
      fireEvent.click(within(sidebar).getByRole("button", { name: /Expand sidebar/i }));
      await within(sidebar).findByRole("button", { name: /^All Books\s+4$/ });

      const libraryButton = within(screen.getByRole("main")).getByRole("button", {
        name: "Library",
      });
      fireEvent.focus(libraryButton);
      fireEvent.mouseEnter(libraryButton);
      expect(screen.queryByTestId("home-continue-reading-popover")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Continue reading/i })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });
});
