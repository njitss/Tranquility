// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type {
  GoogleDriveConnectResult,
  RemoteBooksResult,
  SyncFolderCandidate,
  SyncStateSnapshot,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import {
  GOOGLE_DRIVE_CONNECT_ERROR_COPY,
  GOOGLE_DRIVE_OPTION_DESCRIPTION,
  StorageSection,
} from "../src/renderer/src/views/settings/StorageSection.js";
import {
  FOLDER_REMOTE_BOOKS_EMPTY_COPY,
  FOLDER_REMOTE_BOOKS_ERROR_COPY,
  GOOGLE_DRIVE_REMOTE_BOOKS_EMPTY_COPY,
  ICLOUD_DRIVE_REMOTE_BOOKS_EMPTY_COPY,
  ICLOUD_DRIVE_REMOTE_BOOKS_ERROR_COPY,
} from "../src/renderer/src/views/settings/storageCopy.js";
import { CANDIDATES, NOT_CONNECTED, renderStorage } from "./helpers/storage-settings-fixtures.js";

describe("StorageSettings — connect", () => {
  it("does not allow disconnect confirmation while connecting", () => {
    renderStorage({
      syncState: {
        phase: "syncing",
        connectedFolderPath: "/Users/reader/Drive/Tranquility",
        lastSyncedAt: null,
        pendingCount: 0,
        errorReason: null,
      },
      connecting: true,
    });
    expect(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Disconnect" }),
    ).toBeDisabled();
  });

  it("offers inline Google Drive connect with connecting/waiting states, cancel support, and mutual-exclusion guards", async () => {
    let resolveConnect!: (result: GoogleDriveConnectResult) => void;
    const onConnectGoogleDrive = vi.fn(
      () =>
        new Promise<GoogleDriveConnectResult>((resolve) => {
          resolveConnect = resolve;
        }),
    );
    const onCancelGoogleDriveConnect = vi.fn(async () => undefined);
    const onConnectFolder = vi.fn(async () => ({ status: "connected" as const }));
    const { rerender, props } = renderStorage({
      candidates: CANDIDATES,
      onConnectGoogleDrive,
      onCancelGoogleDriveConnect,
      onConnectFolder,
    });
    const card = screen.getByTestId("sync-backup-card");
    const googleOption = within(card).getByRole("region", {
      name: "Google Drive sync option",
    });
    expect(within(googleOption).getByText("Google Drive")).toBeVisible();
    expect(within(googleOption).getByText(GOOGLE_DRIVE_OPTION_DESCRIPTION)).toBeVisible();
    const connectGoogle = within(googleOption).getByRole("button", {
      name: "Connect Google Drive…",
    });
    expect(connectGoogle).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Connect iCloud Drive" })).toBeEnabled();

    fireEvent.click(connectGoogle);
    expect(onConnectGoogleDrive).toHaveBeenCalledTimes(1);
    const connecting = await within(googleOption).findByRole("button", { name: "Connecting…" });
    expect(connecting).toBeDisabled();
    expect(connecting).toHaveAttribute("aria-busy", "true");
    expect(within(googleOption).getByRole("status")).toHaveTextContent(
      "Connecting to Google Drive…",
    );
    expect(within(googleOption).getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const iCloudButton = within(card).getByRole("button", { name: "Connect iCloud Drive" });
    expect(iCloudButton).toBeDisabled();
    expect(within(card).getByRole("button", { name: "Choose Another Folder…" })).toBeDisabled();
    fireEvent.click(iCloudButton);
    expect(onConnectFolder).not.toHaveBeenCalled();

    rerender(
      <StorageSection
        {...props}
        candidates={CANDIDATES}
        onConnectGoogleDrive={onConnectGoogleDrive}
        onCancelGoogleDriveConnect={onCancelGoogleDriveConnect}
        googleDriveConnectPhase="waiting"
      />,
    );
    expect(
      within(googleOption).getByRole("button", { name: "Waiting for browser…" }),
    ).toBeDisabled();
    expect(within(googleOption).getByRole("status")).toHaveTextContent(
      "Waiting for you to finish signing in with your browser…",
    );
    const cancel = within(googleOption).getByRole("button", { name: "Cancel" });
    expect(cancel).toBeEnabled();
    fireEvent.click(cancel);
    await waitFor(() => expect(onCancelGoogleDriveConnect).toHaveBeenCalledTimes(1));

    await act(async () => {
      resolveConnect({ status: "connected" });
    });
    await waitFor(() => {
      expect(
        within(googleOption).getByRole("button", { name: "Connect Google Drive…" }),
      ).toBeEnabled();
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows cancelled, denied, timeout, and error Google Drive states inline with retry available", async () => {
    const cases: Array<{
      result: GoogleDriveConnectResult;
      copy: string;
      role: "status" | "alert";
    }> = [
      {
        result: { status: "cancelled" },
        copy: "Google Drive sign-in was cancelled. Try again when you’re ready.",
        role: "status",
      },
      {
        result: { status: "denied" },
        copy: "Google Drive access was denied. Tranquility needs access to its app data folder to sync. Try again if you change your mind.",
        role: "alert",
      },
      {
        result: { status: "timeout" },
        copy: "Google Drive sign-in timed out. Try again.",
        role: "alert",
      },
      ...(
        Object.entries(GOOGLE_DRIVE_CONNECT_ERROR_COPY) as Array<
          [keyof typeof GOOGLE_DRIVE_CONNECT_ERROR_COPY, string]
        >
      ).map(([reason, copy]) => ({
        result: { status: "error" as const, reason },
        copy,
        role: "alert" as const,
      })),
    ];

    for (const testCase of cases) {
      const onConnectGoogleDrive = vi.fn(async () => testCase.result);
      renderStorage({ candidates: CANDIDATES, onConnectGoogleDrive });
      const card = screen.getByTestId("sync-backup-card");
      const googleOption = within(card).getByRole("region", {
        name: "Google Drive sync option",
      });
      fireEvent.click(within(googleOption).getByRole("button", { name: "Connect Google Drive…" }));
      await waitFor(() => {
        expect(within(googleOption).getByRole(testCase.role)).toHaveTextContent(testCase.copy);
      });
      expect(
        within(googleOption).getByRole("button", { name: "Connect Google Drive…" }),
      ).toBeEnabled();
      expect(
        within(googleOption).getByRole("button", { name: "Connect Google Drive…" }),
      ).not.toHaveAttribute("aria-busy");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("hides all connect actions when a folder is connected and restores options after disconnecting", () => {
    const connectedState: SyncStateSnapshot = {
      phase: "synced",
      connectedFolderPath: CANDIDATES[0].path,
      lastSyncedAt: "2026-12-20T17:14:00.000Z",
      pendingCount: 0,
      errorReason: null,
    };
    const { rerender, props } = renderStorage({
      candidates: CANDIDATES,
      syncState: connectedState,
      connectError: "permission-denied",
    });
    const card = screen.getByTestId("sync-backup-card");
    expect(within(card).getByText(`iCloud Drive: ${CANDIDATES[0].path}`)).toBeVisible();
    expect(within(card).queryByRole("list", { name: "Sync providers" })).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("region", { name: "iCloud Drive sync option" }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("region", { name: "Google Drive sync option" }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("region", { name: "Another folder sync option" }),
    ).not.toBeInTheDocument();
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();

    rerender(
      <StorageSection
        {...props}
        candidates={CANDIDATES}
        connectError={null}
        syncState={NOT_CONNECTED}
      />,
    );
    expect(within(card).getByRole("list", { name: "Sync providers" })).toBeVisible();
    expect(within(card).queryByText(/Sync folder:/)).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Connect iCloud Drive" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Connect Google Drive…" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Choose Another Folder…" })).toBeEnabled();
  });

  it("keeps the disconnect confirmation open with an inline alert when disconnect fails", async () => {
    renderStorage({
      syncState: {
        phase: "synced",
        connectedFolderPath: null,
        connectedProvider: "google-drive",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      },
      onDisconnect: vi.fn(async () => {
        throw new Error("token clear failed");
      }),
    });
    const card = screen.getByTestId("sync-backup-card");
    fireEvent.click(within(card).getByRole("button", { name: "Disconnect" }));
    const confirm = within(card).getByTestId("disconnect-confirm");
    fireEvent.click(within(confirm).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => {
      expect(within(confirm).getByRole("alert")).toHaveTextContent(
        "Couldn’t disconnect. Try again.",
      );
    });
    expect(within(card).getByTestId("disconnect-confirm")).toBeInTheDocument();
    expect(within(confirm).getByRole("button", { name: "Disconnect" })).toBeEnabled();
  });

  it("renders connected Google Drive provider copy, safe disconnect confirmation, and Google-specific sync errors", () => {
    const baseState: SyncStateSnapshot = {
      phase: "synced",
      connectedFolderPath: null,
      connectedProvider: "google-drive",
      lastSyncedAt: "2026-12-20T17:14:00.000Z",
      pendingCount: 0,
      errorReason: null,
    };
    const { rerender, props } = renderStorage({ syncState: baseState });
    const card = screen.getByTestId("sync-backup-card");
    const provider = within(card).getByText("Sync provider: Google Drive");
    expect(provider).toBeVisible();
    expect(provider).toHaveAttribute("aria-label", "Sync provider: Google Drive");
    expect(within(card).queryByText(/Sync folder:/)).not.toBeInTheDocument();
    expect(within(card).getByRole("status")).toHaveTextContent("Synced");
    expect(within(card).queryByRole("list", { name: "Sync providers" })).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Connect Google Drive…" }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Choose Another Folder…" }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: "Disconnect" }));
    expect(within(card).getByTestId("disconnect-confirm")).toHaveTextContent(
      "Disconnect Google Drive? Local books stay on this Mac. Data in Google Drive won’t be deleted.",
    );

    rerender(
      <StorageSection
        {...props}
        syncState={{
          ...baseState,
          phase: "error",
          errorReason: "permission-denied",
        }}
      />,
    );
    expect(within(card).getByRole("alert")).toHaveTextContent(
      "Tranquility can’t access Google Drive. Disconnect and reconnect Google Drive, or try again.",
    );
  });

  it("shows the Remote Books disclosure for every connected Sync Provider and hides it when disconnected", async () => {
    const disconnected = renderStorage({ syncState: NOT_CONNECTED });
    const disconnectedCard = within(disconnected.container).getByTestId("sync-backup-card");
    expect(
      within(disconnectedCard).queryByRole("button", {
        name: "See books stored in the cloud",
      }),
    ).not.toBeInTheDocument();
    expect(within(disconnectedCard).queryByTestId("remote-books")).not.toBeInTheDocument();
    disconnected.unmount();

    const providers = [
      {
        name: "Google Drive",
        syncState: {
          phase: "synced" as const,
          connectedFolderPath: null,
          connectedProvider: "google-drive" as const,
          lastSyncedAt: "2026-12-20T17:14:00.000Z",
          pendingCount: 0,
          errorReason: null,
        },
        candidates: [] as SyncFolderCandidate[],
        emptyCopy: GOOGLE_DRIVE_REMOTE_BOOKS_EMPTY_COPY,
      },
      {
        name: "iCloud Drive",
        syncState: {
          phase: "synced" as const,
          connectedFolderPath: CANDIDATES[0].path,
          connectedProvider: "local-folder" as const,
          lastSyncedAt: "2026-12-20T17:14:00.000Z",
          pendingCount: 0,
          errorReason: null,
        },
        candidates: CANDIDATES,
        emptyCopy: ICLOUD_DRIVE_REMOTE_BOOKS_EMPTY_COPY,
      },
      {
        name: "Another Folder",
        syncState: {
          phase: "synced" as const,
          connectedFolderPath: "/Users/reader/Dropbox/Tranquility",
          connectedProvider: "local-folder" as const,
          lastSyncedAt: "2026-12-20T17:14:00.000Z",
          pendingCount: 0,
          errorReason: null,
        },
        candidates: CANDIDATES,
        emptyCopy: FOLDER_REMOTE_BOOKS_EMPTY_COPY,
      },
    ];
    for (const provider of providers) {
      const onListRemoteBooks = vi.fn(
        async (): Promise<RemoteBooksResult> => ({ status: "listed", books: [] }),
      );
      const result = renderStorage({
        syncState: provider.syncState,
        candidates: provider.candidates,
        onListRemoteBooks,
      });
      const card = within(result.container).getByTestId("sync-backup-card");
      const trigger = within(card).getByRole("button", {
        name: "See books stored in the cloud",
      });
      expect(trigger, provider.name).toBeVisible();
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(trigger);
      const panel = within(card).getByTestId("remote-books-panel");
      expect(await within(panel).findByText(provider.emptyCopy)).toBeVisible();
      expect(onListRemoteBooks).toHaveBeenCalledTimes(1);
      result.unmount();
    }
  });

  it("supports Remote Books loading, list, search, no-match, bounded scroll, and provider-specific errors for both folder-backed providers", async () => {
    const providers = [
      {
        name: "iCloud Drive",
        syncState: {
          phase: "synced" as const,
          connectedFolderPath: CANDIDATES[0].path,
          connectedProvider: "local-folder" as const,
          lastSyncedAt: "2026-12-20T17:14:00.000Z",
          pendingCount: 0,
          errorReason: null,
        },
        errorCopy: ICLOUD_DRIVE_REMOTE_BOOKS_ERROR_COPY,
      },
      {
        name: "Another Folder",
        syncState: {
          phase: "synced" as const,
          connectedFolderPath: "/Users/reader/Dropbox/Tranquility",
          connectedProvider: "local-folder" as const,
          lastSyncedAt: "2026-12-20T17:14:00.000Z",
          pendingCount: 0,
          errorReason: null,
        },
        errorCopy: FOLDER_REMOTE_BOOKS_ERROR_COPY,
      },
    ];
    for (const provider of providers) {
      let resolveList!: (result: RemoteBooksResult) => void;
      const onListRemoteBooks = vi.fn(
        () =>
          new Promise<RemoteBooksResult>((resolve) => {
            resolveList = resolve;
          }),
      );
      const loaded = renderStorage({
        syncState: provider.syncState,
        candidates: CANDIDATES,
        onListRemoteBooks,
      });
      const card = within(loaded.container).getByTestId("sync-backup-card");
      fireEvent.click(within(card).getByRole("button", { name: "See books stored in the cloud" }));
      const panel = within(card).getByTestId("remote-books-panel");
      expect(within(panel).getByRole("status")).toHaveTextContent(
        "Loading books stored in the cloud…",
      );
      await act(async () => {
        resolveList({
          status: "listed",
          books: [
            { title: "Emma", author: "Jane Austen" },
            { title: "Middlemarch", author: "George Eliot" },
          ],
        });
      });
      expect(panel).toHaveTextContent("2 books stored in the cloud");
      const list = within(panel).getByRole("list", { name: "Books stored in the cloud" });
      expect(list.className).toContain("max-h-(--tq-layout-settings-remote-books-list-max-height)");
      expect(
        within(list)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["Emma — Jane Austen", "Middlemarch — George Eliot"]);
      const search = within(panel).getByRole("searchbox", {
        name: "Search books stored in the cloud",
      });
      fireEvent.change(search, { target: { value: "eliot" } });
      expect(
        within(list)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["Middlemarch — George Eliot"]);
      fireEvent.change(search, { target: { value: "missing" } });
      expect(within(panel).getByRole("status")).toHaveTextContent("No books match your search.");
      for (const hidden of ["Tranquility/devices", ".json", "device-", "blobs", "sha256"]) {
        expect(panel).not.toHaveTextContent(hidden);
      }
      loaded.unmount();

      const errorCases: Array<{
        reason:
          | "disconnected"
          | "cancelled"
          | "auth"
          | "permission"
          | "offline"
          | "timeout"
          | "error";
        role: "status" | "alert";
      }> = [
        { reason: "permission", role: "alert" },
        { reason: "offline", role: "alert" },
        { reason: "timeout", role: "alert" },
        { reason: "corrupt", role: "alert" },
        { reason: "error", role: "alert" },
        { reason: "auth", role: "alert" },
        { reason: "cancelled", role: "status" },
        { reason: "disconnected", role: "status" },
      ];
      for (const errorCase of errorCases) {
        const retrying = vi
          .fn<() => Promise<RemoteBooksResult>>()
          .mockResolvedValueOnce({ status: "error", reason: errorCase.reason })
          .mockResolvedValueOnce({
            status: "listed",
            books: [{ title: "Middlemarch", author: "George Eliot" }],
          });
        const errorRender = renderStorage({
          syncState: provider.syncState,
          candidates: CANDIDATES,
          onListRemoteBooks: retrying,
        });
        const errorCard = within(errorRender.container).getByTestId("sync-backup-card");
        fireEvent.click(
          within(errorCard).getByRole("button", { name: "See books stored in the cloud" }),
        );
        const errorPanel = within(errorCard).getByTestId("remote-books-panel");
        await waitFor(() => {
          expect(within(errorPanel).getByRole(errorCase.role)).toHaveTextContent(
            provider.errorCopy[errorCase.reason],
          );
        });
        if (errorCase.reason === "disconnected") {
          expect(
            within(errorPanel).queryByRole("button", { name: "Retry" }),
          ).not.toBeInTheDocument();
        } else {
          fireEvent.click(within(errorPanel).getByRole("button", { name: "Retry" }));
          expect(await within(errorPanel).findByText("Middlemarch — George Eliot")).toBeVisible();
          expect(errorPanel).toHaveTextContent("1 book stored in the cloud");
          expect(retrying).toHaveBeenCalledTimes(2);
        }
        errorRender.unmount();
      }
    }
  }, 30000);

  it("collapsed-by-default Remote Books loads lazily on expand, lists Title — Author rows, filters, and bounds scrolling", async () => {
    let resolveList!: (result: RemoteBooksResult) => void;
    const onListRemoteBooks = vi.fn(
      () =>
        new Promise<RemoteBooksResult>((resolve) => {
          resolveList = resolve;
        }),
    );
    renderStorage({
      syncState: {
        phase: "synced",
        connectedFolderPath: null,
        connectedProvider: "google-drive",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      },
      onListRemoteBooks,
    });
    const card = screen.getByTestId("sync-backup-card");
    expect(within(card).getByRole("button", { name: "Sync now" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Pause" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Disconnect" })).toBeEnabled();

    expect(within(card).getByRole("region", { name: "Remote Books" })).toBeVisible();
    const trigger = within(card).getByRole("button", {
      name: "See books stored in the cloud",
    });
    expect(trigger).toBeVisible();
    expect(trigger).toHaveClass("justify-start");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    const panel = within(card).getByTestId("remote-books-panel");
    expect(trigger).toHaveAttribute("aria-controls", panel.id);
    expect(panel.id).not.toBe("");
    expect(panel).not.toBeVisible();
    expect(within(card).queryByText(/Read-only list of Library snapshots/)).not.toBeInTheDocument();
    expect(onListRemoteBooks).not.toHaveBeenCalled();

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAccessibleName("Hide books stored in the cloud");
    expect(panel).toBeVisible();
    expect(onListRemoteBooks).toHaveBeenCalledTimes(1);
    const loading = within(panel).getByRole("status");
    expect(loading).toHaveTextContent("Loading books stored in the cloud…");
    expect(loading).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      resolveList({
        status: "listed",
        books: [
          { title: "Emma", author: "Jane Austen" },
          { title: "Middlemarch", author: "George Eliot" },
          { title: "Persuasion", author: "Jane Austen" },
        ],
      });
    });

    expect(within(panel).queryByRole("status")).not.toBeInTheDocument();
    expect(panel).toHaveTextContent("3 books stored in the cloud");
    const list = within(panel).getByRole("list", { name: "Books stored in the cloud" });
    expect(list).toHaveClass("overflow-y-auto");
    expect(list.className).toContain("max-h-(--tq-layout-settings-remote-books-list-max-height)");
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Emma — Jane Austen", "Middlemarch — George Eliot", "Persuasion — Jane Austen"]);
    for (const hidden of ["Tranquility/devices", ".json", "device-", "blobs", "sha256"]) {
      expect(panel).not.toHaveTextContent(hidden);
    }

    const search = within(panel).getByRole("searchbox", {
      name: "Search books stored in the cloud",
    });
    fireEvent.change(search, { target: { value: "george" } });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Middlemarch — George Eliot"]);
    fireEvent.change(search, { target: { value: "fitzgerald" } });
    expect(within(panel).getByRole("status")).toHaveTextContent("No books match your search.");
    expect(
      within(panel).queryByRole("list", { name: "Books stored in the cloud" }),
    ).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "austen" } });
    expect(within(panel).getAllByRole("listitem")).toHaveLength(2);

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveAccessibleName("See books stored in the cloud");
    expect(panel).not.toBeVisible();

    fireEvent.click(trigger);
    expect(onListRemoteBooks).toHaveBeenCalledTimes(2);
  });

  it("shows a calm empty Remote Books state when no book snapshots exist", async () => {
    const onListRemoteBooks = vi.fn(
      async (): Promise<RemoteBooksResult> => ({ status: "listed", books: [] }),
    );
    renderStorage({
      syncState: {
        phase: "synced",
        connectedFolderPath: null,
        connectedProvider: "google-drive",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      },
      onListRemoteBooks,
    });
    const card = screen.getByTestId("sync-backup-card");
    fireEvent.click(within(card).getByRole("button", { name: "See books stored in the cloud" }));
    const panel = within(card).getByTestId("remote-books-panel");
    expect(
      await within(panel).findByText(
        "No books stored in the cloud yet. After Tranquility syncs with Google Drive, your Library books appear here.",
      ),
    ).toBeVisible();
    expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(panel).queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("shows accessible auth/offline/timeout/error states with Retry and handles disconnected/cancelled safely", async () => {
    const cases: Array<{
      reason:
        | "disconnected"
        | "cancelled"
        | "auth"
        | "permission"
        | "offline"
        | "timeout"
        | "corrupt"
        | "error";
      copy: string;
      role: "status" | "alert";
      retry: boolean;
    }> = [
      {
        reason: "auth",
        copy: "Google Drive sign-in is no longer valid. Disconnect and reconnect Google Drive, then try again.",
        role: "alert",
        retry: true,
      },
      {
        reason: "permission",
        copy: "Tranquility can’t access Google Drive. Check that Google Drive access wasn’t revoked, then try again.",
        role: "alert",
        retry: true,
      },
      {
        reason: "offline",
        copy: "Can’t reach Google Drive right now. Check your internet connection and try again.",
        role: "alert",
        retry: true,
      },
      {
        reason: "timeout",
        copy: "Google Drive took too long to respond. Try again.",
        role: "alert",
        retry: true,
      },
      {
        reason: "corrupt",
        copy: "Books stored in Google Drive couldn’t be read because the remote files may be damaged. Try again.",
        role: "alert",
        retry: true,
      },
      {
        reason: "error",
        copy: "Couldn’t load books stored in the cloud from Google Drive. Try again.",
        role: "alert",
        retry: true,
      },
      {
        reason: "cancelled",
        copy: "Loading books stored in the cloud was cancelled. Try again.",
        role: "status",
        retry: true,
      },
      {
        reason: "disconnected",
        copy: "Google Drive isn’t connected. Connect Google Drive to view books stored in the cloud.",
        role: "status",
        retry: false,
      },
    ];
    for (const testCase of cases) {
      const onListRemoteBooks = vi
        .fn<() => Promise<RemoteBooksResult>>()
        .mockResolvedValueOnce({ status: "error", reason: testCase.reason })
        .mockResolvedValueOnce({
          status: "listed",
          books: [{ title: "Middlemarch", author: "George Eliot" }],
        });
      const { unmount } = renderStorage({
        syncState: {
          phase: "synced",
          connectedFolderPath: null,
          connectedProvider: "google-drive",
          lastSyncedAt: "2026-12-20T17:14:00.000Z",
          pendingCount: 0,
          errorReason: null,
        },
        onListRemoteBooks,
      });
      const card = screen.getByTestId("sync-backup-card");
      fireEvent.click(within(card).getByRole("button", { name: "See books stored in the cloud" }));
      const panel = within(card).getByTestId("remote-books-panel");
      await waitFor(() => {
        expect(within(panel).getByRole(testCase.role)).toHaveTextContent(testCase.copy);
      });
      if (testCase.retry) {
        const retry = within(panel).getByRole("button", { name: "Retry" });
        expect(retry).toBeEnabled();
        fireEvent.click(retry);
        expect(await within(panel).findByText("Middlemarch — George Eliot")).toBeVisible();
        expect(panel).toHaveTextContent("1 book stored in the cloud");
        expect(onListRemoteBooks).toHaveBeenCalledTimes(2);
      } else {
        expect(within(panel).queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      }
      unmount();
    }

    const throwing = vi
      .fn<() => Promise<RemoteBooksResult>>()
      .mockRejectedValueOnce(new Error("bridge failed"));
    renderStorage({
      syncState: {
        phase: "synced",
        connectedFolderPath: null,
        connectedProvider: "google-drive",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      },
      onListRemoteBooks: throwing,
    });
    const card = screen.getByTestId("sync-backup-card");
    fireEvent.click(within(card).getByRole("button", { name: "See books stored in the cloud" }));
    const panel = within(card).getByTestId("remote-books-panel");
    await waitFor(() => {
      expect(within(panel).getByRole("alert")).toHaveTextContent(
        "Couldn’t load books stored in the cloud from Google Drive. Try again.",
      );
    });
    expect(within(panel).getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("ignores a superseded Remote Books response after collapse and reload", async () => {
    const pending: Array<(result: RemoteBooksResult) => void> = [];
    const onListRemoteBooks = vi.fn(
      () =>
        new Promise<RemoteBooksResult>((resolve) => {
          pending.push(resolve);
        }),
    );
    renderStorage({
      syncState: {
        phase: "synced",
        connectedFolderPath: null,
        connectedProvider: "google-drive",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      },
      onListRemoteBooks,
    });
    const card = screen.getByTestId("sync-backup-card");
    const trigger = within(card).getByRole("button", { name: "See books stored in the cloud" });
    fireEvent.click(trigger);
    const panel = within(card).getByTestId("remote-books-panel");
    expect(within(panel).getByRole("status")).toHaveTextContent(
      "Loading books stored in the cloud…",
    );

    fireEvent.click(trigger);
    expect(panel).not.toBeVisible();
    fireEvent.click(trigger);
    expect(onListRemoteBooks).toHaveBeenCalledTimes(2);
    expect(within(panel).getByRole("status")).toHaveTextContent(
      "Loading books stored in the cloud…",
    );

    await act(async () => {
      pending[0]?.({ status: "listed", books: [{ title: "Stale Book", author: "Old Owner" }] });
    });
    expect(panel).not.toHaveTextContent("Stale Book");
    expect(within(panel).getByRole("status")).toHaveTextContent(
      "Loading books stored in the cloud…",
    );

    await act(async () => {
      pending[1]?.({
        status: "listed",
        books: [{ title: "Middlemarch", author: "George Eliot" }],
      });
    });
    expect(await within(panel).findByText("Middlemarch — George Eliot")).toBeVisible();
    expect(panel).not.toHaveTextContent("Stale Book");
  });

  it("resets Remote Books state on disconnect or provider change", async () => {
    const connectedState: SyncStateSnapshot = {
      phase: "synced",
      connectedFolderPath: null,
      connectedProvider: "google-drive",
      lastSyncedAt: "2026-12-20T17:14:00.000Z",
      pendingCount: 0,
      errorReason: null,
    };
    const onListRemoteBooks = vi.fn(
      async (): Promise<RemoteBooksResult> => ({
        status: "listed",
        books: [{ title: "Emma", author: "Jane Austen" }],
      }),
    );
    const { rerender, props } = renderStorage({
      syncState: connectedState,
      onListRemoteBooks,
    });
    const card = screen.getByTestId("sync-backup-card");
    fireEvent.click(within(card).getByRole("button", { name: "See books stored in the cloud" }));
    expect(await within(card).findByText("Emma — Jane Austen")).toBeVisible();
    expect(onListRemoteBooks).toHaveBeenCalledTimes(1);

    rerender(
      <StorageSection
        {...props}
        syncState={{
          ...connectedState,
          connectedFolderPath: "/Users/reader/Dropbox/Tranquility",
          connectedProvider: "local-folder",
        }}
      />,
    );
    const folderTrigger = within(card).getByRole("button", {
      name: "See books stored in the cloud",
    });
    expect(folderTrigger).toHaveAttribute("aria-expanded", "false");
    expect(within(card).getByTestId("remote-books-panel")).not.toBeVisible();
    expect(onListRemoteBooks).toHaveBeenCalledTimes(1);

    fireEvent.click(folderTrigger);
    await waitFor(() => expect(onListRemoteBooks).toHaveBeenCalledTimes(2));
    expect(await within(card).findByText("Emma — Jane Austen")).toBeVisible();

    rerender(<StorageSection {...props} syncState={NOT_CONNECTED} />);
    expect(within(card).queryByTestId("remote-books")).not.toBeInTheDocument();

    rerender(<StorageSection {...props} syncState={connectedState} />);
    const trigger = within(card).getByRole("button", {
      name: "See books stored in the cloud",
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(within(card).getByTestId("remote-books-panel")).not.toBeVisible();
    fireEvent.click(trigger);
    await waitFor(() => expect(onListRemoteBooks).toHaveBeenCalledTimes(3));
    expect(await within(card).findByText("Emma — Jane Austen")).toBeVisible();
  });
});
