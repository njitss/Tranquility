// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { GoogleDriveConnectResult } from "@tranquility/shared";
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
    expect(within(card).getByText("Synced")).toBeVisible();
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
});
