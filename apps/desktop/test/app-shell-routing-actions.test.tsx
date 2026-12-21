// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import {
  type AppSettings,
  type Book,
  type Collection,
  DEFAULT_APP_SETTINGS,
  type LibraryChangeEvent,
  type LibraryRpcRequest,
} from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";
import {
  installBridgeMock,
  renderLibraryShell,
  testBook,
  testCollection,
} from "./helpers/app-shell-fixtures.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("AppShell — routing actions", () => {
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    canvasContextSpy.mockRestore();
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
});
