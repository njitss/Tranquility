// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { SyncConnectResult, SyncFolderPickResult } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import {
  ANOTHER_FOLDER_OPTION_DESCRIPTION,
  GOOGLE_DRIVE_OPTION_DESCRIPTION,
  ICLOUD_DRIVE_OPTION_DESCRIPTION,
  LIBRARY_BACKUP_DESCRIPTION,
  STORAGE_SYNC_TOOLTIP_COPY,
  StorageSection,
} from "../src/renderer/src/views/settings/StorageSection.js";
import { CANDIDATES, renderStorage } from "./helpers/storage-settings-fixtures.js";

describe("StorageSettings — sync", () => {
  it("renders flat Storage header, collapsed cards, combined Sync tooltip copy, and inline provider list without modal or old visible copy", async () => {
    renderStorage(undefined, { collapsed: true });

    const section = screen.getByTestId("storage-section");
    expect(within(section).getByRole("heading", { name: "Storage" })).toBeVisible();
    expect(within(section).getByTestId("storage-status-badge")).toHaveTextContent("Not connected");
    const card = within(section).getByTestId("sync-backup-card");
    expect(within(card).getByText("Sync & Backup")).toBeVisible();
    const syncToggle = within(card).getByRole("button", { name: "Sync & Backup" });
    expect(syncToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(card).getByTestId("sync-backup-panel")).not.toBeVisible();
    expect(within(card).getByText("Keep your Library in a local or synced folder.")).toBeVisible();
    const tooltipButton = within(card).getByRole("button", { name: "About Sync and Backup" });
    expect(tooltipButton).toBeVisible();
    expect(tooltipButton).not.toHaveAccessibleDescription();
    fireEvent.focus(tooltipButton);
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent(STORAGE_SYNC_TOOLTIP_COPY);
    expect(tooltipButton).toHaveAccessibleDescription(STORAGE_SYNC_TOOLTIP_COPY);
    fireEvent.blur(tooltipButton);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    expect(
      within(card).queryByText(/Tranquility saves unencrypted Library data/),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const backupCard = within(section).getByTestId("library-backup-card");
    const backupToggle = within(backupCard).getByRole("button", { name: "Library Backup" });
    expect(backupToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(backupCard).getByTestId("library-backup-panel")).not.toBeVisible();
    expect(within(backupCard).getByText(LIBRARY_BACKUP_DESCRIPTION)).toBeVisible();

    fireEvent.click(syncToggle);
    expect(syncToggle).toHaveAttribute("aria-expanded", "true");
    const expandedCard = within(section).getByTestId("sync-backup-card");
    expect(within(expandedCard).getByRole("status")).toHaveTextContent("Not connected");
    expect(
      within(expandedCard).queryByText(
        /Sync your Library across Macs using a folder in iCloud Drive, Google Drive, or another folder/,
      ),
    ).not.toBeInTheDocument();
    expect(
      within(expandedCard).queryByText(/Tranquility saves unencrypted Library data/),
    ).not.toBeInTheDocument();
    expect(within(expandedCard).getByRole("list", { name: "Sync providers" })).toBeInTheDocument();
    expect(
      within(expandedCard).queryByRole("region", { name: "iCloud Drive sync option" }),
    ).not.toBeInTheDocument();
    const googleOption = within(expandedCard).getByRole("region", {
      name: "Google Drive sync option",
    });
    expect(within(googleOption).getByText("Google Drive")).toBeVisible();
    expect(within(googleOption).getByText(GOOGLE_DRIVE_OPTION_DESCRIPTION)).toBeVisible();
    expect(
      within(googleOption).getByRole("button", { name: "Connect Google Drive…" }),
    ).toBeEnabled();
    const anotherOption = within(expandedCard).getByRole("region", {
      name: "Another folder sync option",
    });
    expect(within(anotherOption).getByText("Another Folder")).toBeVisible();
    expect(within(anotherOption).getByText(ANOTHER_FOLDER_OPTION_DESCRIPTION)).toBeVisible();
    expect(
      within(anotherOption).getByRole("button", { name: "Choose Another Folder…" }),
    ).toBeEnabled();
    expect(within(expandedCard).queryByText(/Sync folder:/)).not.toBeInTheDocument();
    expect(
      within(expandedCard).queryByRole("button", { name: "Sync now" }),
    ).not.toBeInTheDocument();
    expect(within(expandedCard).queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    expect(within(expandedCard).queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
    expect(
      within(expandedCard).queryByRole("button", { name: "Disconnect" }),
    ).not.toBeInTheDocument();
    fireEvent.click(syncToggle);
    expect(syncToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(section).getByTestId("sync-backup-panel")).not.toBeVisible();
  }, 15000);

  it("shows iCloud Drive with its icon and provider copy only when detected", () => {
    const { unmount } = renderStorage({ candidates: CANDIDATES });
    const card = screen.getByTestId("sync-backup-card");
    const iCloudOption = within(card).getByRole("region", {
      name: "iCloud Drive sync option",
    });
    expect(within(iCloudOption).getByText("iCloud Drive")).toBeVisible();
    expect(within(iCloudOption).getByText(ICLOUD_DRIVE_OPTION_DESCRIPTION)).toBeVisible();
    expect(
      within(iCloudOption).getByRole("button", { name: "Connect iCloud Drive" }),
    ).toBeEnabled();
    expect(iCloudOption.querySelectorAll("svg").length).toBeGreaterThan(0);
    const googleOption = within(card).getByRole("region", {
      name: "Google Drive sync option",
    });
    expect(googleOption.querySelectorAll("path").length).toBeGreaterThan(0);
    unmount();

    renderStorage({ candidates: [] });
    const cardWithoutIcloud = screen.getByTestId("sync-backup-card");
    expect(
      within(cardWithoutIcloud).queryByRole("region", { name: "iCloud Drive sync option" }),
    ).not.toBeInTheDocument();
    expect(
      within(cardWithoutIcloud).getByRole("region", { name: "Google Drive sync option" }),
    ).toBeVisible();
  });

  it("enables Connect Google Drive out of the box and invokes connect with no not-configured UI path", async () => {
    const onConnectGoogleDrive = vi.fn(async () => ({ status: "connected" as const }));
    renderStorage({ onConnectGoogleDrive });
    const card = screen.getByTestId("sync-backup-card");
    const googleOption = within(card).getByRole("region", {
      name: "Google Drive sync option",
    });
    const connectButton = within(googleOption).getByRole("button", {
      name: "Connect Google Drive…",
    });
    expect(connectButton).toBeEnabled();
    expect(googleOption).not.toHaveTextContent(/isn’t available in this build|not-configured/i);
    expect(within(googleOption).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(connectButton);
    await waitFor(() => expect(onConnectGoogleDrive).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(connectButton).toBeEnabled());
  });

  it("connects iCloud Drive inline with busy states, guards concurrent actions, and shows no modal", async () => {
    let resolveConnect!: (result: SyncConnectResult) => void;
    const onConnectFolder = vi.fn(
      () =>
        new Promise<SyncConnectResult>((resolve) => {
          resolveConnect = resolve;
        }),
    );
    const onPickFolder = vi.fn(async () => ({ status: "cancelled" as const }));
    renderStorage({ candidates: CANDIDATES, onConnectFolder, onPickFolder });

    const card = screen.getByTestId("sync-backup-card");
    const iCloudOption = within(card).getByRole("region", {
      name: "iCloud Drive sync option",
    });
    const connectButton = within(iCloudOption).getByRole("button", {
      name: "Connect iCloud Drive",
    });
    connectButton.focus();
    fireEvent.click(connectButton);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onConnectFolder).toHaveBeenCalledWith(CANDIDATES[0].path);
    const connectingButton = await within(iCloudOption).findByRole("button", {
      name: "Connecting to iCloud Drive…",
    });
    expect(connectingButton).toBeDisabled();
    expect(connectingButton).toHaveAttribute("aria-busy", "true");
    const connectingStatus = within(card).getByRole("status");
    expect(connectingStatus).toHaveTextContent("Connecting…");
    expect(connectingStatus).toHaveAttribute("aria-busy", "true");
    expect(within(card).getByRole("button", { name: "Connect Google Drive…" })).toBeDisabled();
    expect(within(card).getByRole("button", { name: "Choose Another Folder…" })).toBeDisabled();
    fireEvent.click(within(card).getByRole("button", { name: "Choose Another Folder…" }));
    expect(onPickFolder).not.toHaveBeenCalled();

    await act(async () => {
      resolveConnect({ status: "connected" });
    });
    await waitFor(() => {
      expect(
        within(iCloudOption).getByRole("button", { name: "Connect iCloud Drive" }),
      ).toBeEnabled();
    });
  });

  it("chooses another folder directly through the native picker, connects on selection, and cancels silently", async () => {
    const onPickFolder = vi
      .fn<() => Promise<SyncFolderPickResult>>()
      .mockResolvedValueOnce({ status: "cancelled" })
      .mockResolvedValueOnce({ status: "picked", path: "/Users/reader/Dropbox/Tranquility" });
    const onConnectFolder = vi.fn(async () => ({ status: "connected" as const }));
    renderStorage({ candidates: CANDIDATES, onPickFolder, onConnectFolder });

    const card = screen.getByTestId("sync-backup-card");
    const chooseButton = within(card).getByRole("button", { name: "Choose Another Folder…" });
    fireEvent.click(chooseButton);
    await waitFor(() => expect(onPickFolder).toHaveBeenCalledTimes(1));
    expect(onConnectFolder).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(within(card).getByRole("region", { name: "Google Drive sync option" })).toBeVisible();

    fireEvent.click(chooseButton);
    await waitFor(() => {
      expect(onConnectFolder).toHaveBeenCalledWith("/Users/reader/Dropbox/Tranquility");
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("surfaces folder connect validation errors inline with provider actions still available and clears them on retry", async () => {
    const onClearConnectError = vi.fn();
    const cases = [
      ["invalid-folder", "That folder can’t be used for sync. Choose another folder."],
      [
        "permission-denied",
        "Tranquility can’t access that folder. Check Files and Folders permission in System Settings or choose another folder.",
      ],
      ["folder-unavailable", "Can’t use that folder right now. Choose another folder."],
      ["provider-timeout", "Can’t use that folder right now. Choose another folder."],
      [
        "newer-format",
        "This folder was saved by a newer version of Tranquility. Update Tranquility before syncing.",
      ],
      ["corrupt-remote", "Can’t use that folder right now. Choose another folder."],
      ["write-failed", "Can’t use that folder right now. Choose another folder."],
    ] as const;

    for (const [reason, copy] of cases) {
      onClearConnectError.mockClear();
      const onConnectFolder = vi.fn(async () => ({ status: "error" as const, reason }));
      renderStorage({
        candidates: CANDIDATES,
        connectError: null,
        onClearConnectError,
        onConnectFolder,
      });
      const card = screen.getByTestId("sync-backup-card");
      fireEvent.click(within(card).getByRole("button", { name: "Connect iCloud Drive" }));
      await waitFor(() => {
        expect(within(card).getByRole("alert")).toHaveTextContent(copy);
      });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(within(card).getByRole("button", { name: "Connect iCloud Drive" })).toBeEnabled();
      expect(onClearConnectError).toHaveBeenCalled();
      cleanup();
    }
  }, 15000);

  it("surfaces picker failures and bridge connect errors inline without opening a modal", async () => {
    const onPickFolder = vi.fn(async () => {
      throw new Error("picker failed");
    });
    renderStorage({ candidates: CANDIDATES, onPickFolder });
    fireEvent.click(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", {
        name: "Choose Another Folder…",
      }),
    );
    await waitFor(() => {
      expect(within(screen.getByTestId("sync-backup-card")).getByRole("alert")).toHaveTextContent(
        "Can’t use that folder right now. Choose another folder.",
      );
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    cleanup();

    renderStorage({
      candidates: CANDIDATES,
      connectError: "permission-denied",
    });
    expect(within(screen.getByTestId("sync-backup-card")).getByRole("alert")).toHaveTextContent(
      "Tranquility can’t access that folder. Check Files and Folders permission in System Settings or choose another folder.",
    );
  });

  it("renders Synced status with localized last-synced copy, accessible folder path, pending counts, and enabled actions", () => {
    const path = "/Users/reader/Library/Mobile Documents/com~apple~CloudDocs/Tranquility/Library";
    const lastSyncedAt = "2026-12-20T17:14:00.000Z";
    const formatted = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(lastSyncedAt));
    const onSyncNow = vi.fn();
    const onPause = vi.fn();
    const { rerender, props } = renderStorage({
      syncState: {
        phase: "synced",
        connectedFolderPath: path,
        lastSyncedAt,
        pendingCount: 1,
        errorReason: null,
      },
      onSyncNow,
      onPause,
    });

    expect(
      within(screen.getByTestId("storage-section")).getByTestId("storage-status-badge"),
    ).toHaveTextContent("Synced");
    const card = screen.getByTestId("sync-backup-card");
    expect(within(card).getByRole("status")).toHaveTextContent("Synced");
    expect(within(card).getByText(`Last synced at ${formatted}`)).toBeVisible();
    expect(within(card).getByText("1 item still downloading")).toBeVisible();

    const pathEl = within(card).getByText(`Sync folder: ${path}`);
    expect(pathEl).toHaveAttribute("title", path);
    expect(pathEl).toHaveAttribute("aria-label", `Sync folder: ${path}`);

    expect(within(card).queryByRole("list", { name: "Sync providers" })).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Connect iCloud Drive" }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Connect Google Drive…" }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Choose Another Folder…" }),
    ).not.toBeInTheDocument();
    const syncNow = within(card).getByRole("button", { name: "Sync now" });
    expect(syncNow).toBeEnabled();
    expect(syncNow).toHaveAttribute("title", "Sync now");
    const pause = within(card).getByRole("button", { name: "Pause" });
    expect(pause).toBeEnabled();
    expect(pause).toHaveAttribute("title", "Pause");
    const disconnect = within(card).getByRole("button", { name: "Disconnect" });
    expect(disconnect).toBeEnabled();
    expect(disconnect).toHaveAttribute("title", "Disconnect");
    expect(within(card).queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();

    fireEvent.click(syncNow);
    fireEvent.click(pause);
    expect(onSyncNow).toHaveBeenCalledTimes(1);
    expect(onPause).toHaveBeenCalledTimes(1);

    rerender(
      <StorageSection
        {...props}
        syncState={{
          phase: "synced",
          connectedFolderPath: path,
          lastSyncedAt,
          pendingCount: 3,
          errorReason: null,
        }}
      />,
    );
    expect(within(card).getByText("3 items still downloading")).toBeVisible();
    expect(within(card).queryByText("1 item still downloading")).not.toBeInTheDocument();

    rerender(
      <StorageSection
        {...props}
        syncState={{
          phase: "synced",
          connectedFolderPath: path,
          lastSyncedAt,
          pendingCount: 0,
          errorReason: null,
        }}
      />,
    );
    expect(within(card).queryByText(/still downloading/)).not.toBeInTheDocument();
  });

  it("renders Paused copy with disabled Sync now and enabled Resume and Disconnect", () => {
    const onResume = vi.fn();
    renderStorage({
      syncState: {
        phase: "paused",
        connectedFolderPath: "/Users/reader/Dropbox/Tranquility",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 2,
        errorReason: null,
      },
      onResume,
    });

    const card = screen.getByTestId("sync-backup-card");
    expect(within(card).getByRole("status")).toHaveTextContent("Paused");
    expect(within(card).getByText("Sync is paused on this Mac.")).toBeVisible();
    expect(within(card).getByText("2 items still downloading")).toBeVisible();
    expect(within(card).getByRole("button", { name: "Sync now" })).toBeDisabled();
    expect(within(card).queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    const resume = within(card).getByRole("button", { name: "Resume" });
    expect(resume).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Disconnect" })).toBeEnabled();

    fireEvent.click(resume);
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("renders Syncing and Connecting busy states with aria-busy and disabled controls", () => {
    const { rerender, props } = renderStorage({
      syncState: {
        phase: "syncing",
        connectedFolderPath: "/Users/reader/Drive/Tranquility",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      },
    });

    const card = screen.getByTestId("sync-backup-card");
    const status = within(card).getByRole("status");
    expect(status).toHaveTextContent("Syncing…");
    expect(status).toHaveAttribute("aria-busy", "true");
    const syncingButton = within(card).getByRole("button", { name: "Syncing…" });
    expect(syncingButton).toBeDisabled();
    expect(syncingButton).toHaveAttribute("aria-busy", "true");
    expect(within(card).getByRole("button", { name: "Pause" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Disconnect" })).toBeEnabled();

    rerender(<StorageSection {...props} connecting />);
    const connectingCard = screen.getByTestId("sync-backup-card");
    const connectingStatus = within(connectingCard).getByRole("status");
    expect(connectingStatus).toHaveTextContent("Connecting…");
    expect(connectingStatus).toHaveAttribute("aria-busy", "true");
    expect(within(connectingCard).getByRole("button", { name: "Syncing…" })).toBeDisabled();
    expect(within(connectingCard).getByRole("button", { name: "Pause" })).toBeDisabled();
    expect(within(connectingCard).getByRole("button", { name: "Disconnect" })).toBeDisabled();
    expect(
      within(connectingCard).queryByRole("list", { name: "Sync providers" }),
    ).not.toBeInTheDocument();
  });

  it("maps every Couldn’t sync reason to calm detail with actions still enabled", () => {
    const path = "/Users/reader/Drive/Tranquility";
    const cases = [
      [
        "folder-unavailable",
        "Can’t reach the sync folder right now. Your Library is safe on this Mac.",
      ],
      [
        "provider-timeout",
        "Can’t reach the sync folder right now. Your Library is safe on this Mac.",
      ],
      [
        "permission-denied",
        "Tranquility can’t access the sync folder. Check Files and Folders permission in System Settings or choose another folder.",
      ],
      [
        "newer-format",
        "This folder was saved by a newer version of Tranquility. Update Tranquility before syncing.",
      ],
      [
        "corrupt-remote",
        "Some files in the sync folder couldn’t be read, so Tranquility skipped them. Your Library is safe on this Mac.",
      ],
      [
        "write-failed",
        "Couldn’t save changes to the sync folder. Your Library is safe on this Mac.",
      ],
      [null, "Couldn’t save changes to the sync folder. Your Library is safe on this Mac."],
    ] as const;

    for (const [reason, copy] of cases) {
      renderStorage({
        syncState: {
          phase: "error",
          connectedFolderPath: path,
          lastSyncedAt: "2026-12-20T17:14:00.000Z",
          pendingCount: 0,
          errorReason: reason,
        },
      });
      const card = screen.getByTestId("sync-backup-card");
      expect(within(card).getByRole("status")).toHaveTextContent("Couldn’t sync");
      expect(within(card).getByRole("alert")).toHaveTextContent(copy);
      expect(within(card).getByRole("button", { name: "Sync now" })).toBeEnabled();
      expect(within(card).getByRole("button", { name: "Pause" })).toBeEnabled();
      expect(within(card).getByRole("button", { name: "Disconnect" })).toBeEnabled();
      cleanup();
    }
  });
});
