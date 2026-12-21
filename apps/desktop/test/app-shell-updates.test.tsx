// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import type {
  Book,
  Collection,
  LibraryChangeEvent,
  LibraryRpcRequest,
  UpdateStateSnapshot,
} from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";
import {
  createDragDataTransfer,
  dispatchDragOver,
  installBridgeMock,
  renderLibraryShell,
  testBook,
  testCollection,
} from "./helpers/app-shell-fixtures.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("AppShell — updates", () => {
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    canvasContextSpy.mockRestore();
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
});
