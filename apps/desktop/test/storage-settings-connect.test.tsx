// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type {
  GoogleDriveConnectResult,
  GoogleDriveRemoteFilesResult,
  SyncStateSnapshot,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import {
  GOOGLE_DRIVE_CONNECT_ERROR_COPY,
  GOOGLE_DRIVE_OPTION_DESCRIPTION,
  StorageSection,
} from "../src/renderer/src/views/settings/StorageSection.js";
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
    expect(within(card).getByText(`Sync folder: ${CANDIDATES[0].path}`)).toBeVisible();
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

  it("hides the remote files disclosure unless Google Drive is connected", () => {
    const states: SyncStateSnapshot[] = [
      NOT_CONNECTED,
      {
        phase: "synced",
        connectedFolderPath: "/Users/reader/Drive/Tranquility",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      },
      {
        phase: "synced",
        connectedFolderPath: "/Users/reader/iCloud/Tranquility",
        connectedProvider: "local-folder",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      },
    ];
    for (const syncState of states) {
      const { unmount } = renderStorage({ syncState });
      const card = screen.getByTestId("sync-backup-card");
      expect(
        within(card).queryByRole("button", { name: "View remote files" }),
      ).not.toBeInTheDocument();
      expect(within(card).queryByTestId("google-drive-remote-files")).not.toBeInTheDocument();
      unmount();
    }
  });

  it("expands Remote files for connected Google Drive, shows loading then deterministic grouped counts, and preserves existing controls", async () => {
    let resolveList!: (result: GoogleDriveRemoteFilesResult) => void;
    const onListGoogleDriveRemoteFiles = vi.fn(
      () =>
        new Promise<GoogleDriveRemoteFilesResult>((resolve) => {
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
      onListGoogleDriveRemoteFiles,
    });
    const card = screen.getByTestId("sync-backup-card");
    expect(within(card).getByRole("button", { name: "Sync now" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Pause" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Disconnect" })).toBeEnabled();

    const trigger = within(card).getByRole("button", { name: "View remote files" });
    expect(trigger).toBeVisible();
    expect(trigger).toHaveClass("justify-start");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    const panel = within(card).getByTestId("google-drive-remote-files-panel");
    expect(trigger).toHaveAttribute("aria-controls", panel.id);
    expect(panel.id).not.toBe("");
    expect(panel).not.toBeVisible();
    expect(
      within(card).getByText(/Read-only list of Library snapshots and book files/),
    ).toBeVisible();

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAccessibleName("Hide remote files");
    expect(panel).toBeVisible();
    expect(onListGoogleDriveRemoteFiles).toHaveBeenCalledTimes(1);
    const loading = within(panel).getByRole("status");
    expect(loading).toHaveTextContent("Loading remote files…");
    expect(loading).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      resolveList({
        status: "listed",
        files: [
          { path: "Tranquility/devices/device-b.json" },
          { path: "Tranquility/blobs/epubs/bbbb.epub" },
          { path: "Tranquility/devices/device-a.json" },
          { path: "Tranquility/blobs/covers/aaaa.png" },
        ],
      });
    });

    expect(within(panel).queryByRole("status")).not.toBeInTheDocument();
    expect(panel).toHaveTextContent("4 files in Google Drive’s hidden app data folder.");
    const snapshots = within(panel).getByRole("region", {
      name: "Snapshots: Tranquility/devices",
    });
    expect(within(snapshots).getByText("2 files")).toBeVisible();
    expect(within(snapshots).getByText("Tranquility/devices")).toBeVisible();
    expect(
      within(snapshots)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["device-a.json", "device-b.json"]);

    const epubs = within(panel).getByRole("region", {
      name: "EPUB blobs: Tranquility/blobs/epubs",
    });
    expect(within(epubs).getByText("1 file")).toBeVisible();
    expect(within(epubs).getByRole("listitem")).toHaveTextContent("bbbb.epub");

    const covers = within(panel).getByRole("region", {
      name: "Cover blobs: Tranquility/blobs/covers",
    });
    expect(within(covers).getByText("1 file")).toBeVisible();
    expect(within(covers).getByRole("listitem")).toHaveTextContent("aaaa.png");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveAccessibleName("View remote files");
    expect(panel).not.toBeVisible();
  });

  it("shows a calm empty remote files state when Google Drive has no files", async () => {
    const onListGoogleDriveRemoteFiles = vi.fn(
      async (): Promise<GoogleDriveRemoteFilesResult> => ({ status: "listed", files: [] }),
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
      onListGoogleDriveRemoteFiles,
    });
    const card = screen.getByTestId("sync-backup-card");
    fireEvent.click(within(card).getByRole("button", { name: "View remote files" }));
    const panel = within(card).getByTestId("google-drive-remote-files-panel");
    expect(
      await within(panel).findByText(
        "No remote files yet. After Tranquility syncs, your Library snapshots and book files appear here from Google Drive’s hidden app data folder.",
      ),
    ).toBeVisible();
    expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(panel).queryByRole("region")).not.toBeInTheDocument();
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
        reason: "error",
        copy: "Couldn’t load remote files from Google Drive. Try again.",
        role: "alert",
        retry: true,
      },
      {
        reason: "cancelled",
        copy: "Loading remote files was cancelled. Try again.",
        role: "status",
        retry: true,
      },
      {
        reason: "disconnected",
        copy: "Google Drive isn’t connected. Connect Google Drive to view remote files.",
        role: "status",
        retry: false,
      },
    ];
    for (const testCase of cases) {
      const onListGoogleDriveRemoteFiles = vi
        .fn<() => Promise<GoogleDriveRemoteFilesResult>>()
        .mockResolvedValueOnce({ status: "error", reason: testCase.reason })
        .mockResolvedValueOnce({
          status: "listed",
          files: [{ path: "Tranquility/devices/device-a.json" }],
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
        onListGoogleDriveRemoteFiles,
      });
      const card = screen.getByTestId("sync-backup-card");
      fireEvent.click(within(card).getByRole("button", { name: "View remote files" }));
      const panel = within(card).getByTestId("google-drive-remote-files-panel");
      await waitFor(() => {
        expect(within(panel).getByRole(testCase.role)).toHaveTextContent(testCase.copy);
      });
      if (testCase.retry) {
        const retry = within(panel).getByRole("button", { name: "Retry" });
        expect(retry).toBeEnabled();
        fireEvent.click(retry);
        expect(
          await within(panel).findByRole("region", {
            name: "Snapshots: Tranquility/devices",
          }),
        ).toBeVisible();
        expect(onListGoogleDriveRemoteFiles).toHaveBeenCalledTimes(2);
      } else {
        expect(within(panel).queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      }
      unmount();
    }

    const throwing = vi
      .fn<() => Promise<GoogleDriveRemoteFilesResult>>()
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
      onListGoogleDriveRemoteFiles: throwing,
    });
    const card = screen.getByTestId("sync-backup-card");
    fireEvent.click(within(card).getByRole("button", { name: "View remote files" }));
    const panel = within(card).getByTestId("google-drive-remote-files-panel");
    await waitFor(() => {
      expect(within(panel).getByRole("alert")).toHaveTextContent(
        "Couldn’t load remote files from Google Drive. Try again.",
      );
    });
    expect(within(panel).getByRole("button", { name: "Retry" })).toBeEnabled();
  });
});
