// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  type GoogleDriveConnectPhase,
  type GoogleDriveConnectResult,
  type LibraryBackupExportResult,
  type LibraryBackupRestoreConfirmResult,
  type LibraryBackupRestorePrepareResult,
  type ProvidersResponse,
  type SyncConnectResult,
  type SyncFolderCandidate,
  type SyncFolderPickResult,
  type SyncStateSnapshot,
  type TranquilityBridge,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import providersFixture from "../../../packages/shared/fixtures/providers.json" with {
  type: "json",
};
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";
import {
  GOOGLE_DRIVE_CONNECT_ERROR_COPY,
  GOOGLE_DRIVE_OPTION_DESCRIPTION,
  LIBRARY_BACKUP_DESCRIPTION,
  RESTORE_LIBRARY_BACKUP_WARNING,
  STORAGE_PRIVACY_NOTE,
  StorageSection,
  type StorageSectionProps,
} from "../src/renderer/src/views/settings/StorageSection.js";

const NOT_CONNECTED: SyncStateSnapshot = {
  phase: "not-connected",
  connectedFolderPath: null,
  lastSyncedAt: null,
  pendingCount: 0,
  errorReason: null,
};

const CANDIDATES: SyncFolderCandidate[] = [
  {
    label: "iCloud Drive",
    path: "/Users/reader/Library/Mobile Documents/com~apple~CloudDocs/Tranquility",
  },
  {
    label: "Google Drive",
    path: "/Users/reader/Library/CloudStorage/GoogleDrive-reader/My Drive/Tranquility",
  },
];

function renderStorage(
  overrides?: Partial<StorageSectionProps>,
  options: { collapsed?: boolean } = {},
) {
  const props: StorageSectionProps = {
    syncState: NOT_CONNECTED,
    candidates: [],
    connecting: false,
    connectError: null,
    onClearConnectError: vi.fn(),
    onPickFolder: vi.fn(async () => ({ status: "cancelled" as const })),
    onConnectFolder: vi.fn(async () => ({ status: "connected" as const })),
    onSyncNow: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onDisconnect: vi.fn(),
    onExportBackup: vi.fn(async () => ({ status: "exported" as const })),
    onPrepareRestore: vi.fn(async () => ({ status: "cancelled" as const })),
    onConfirmRestore: vi.fn(async () => ({ status: "restored" as const })),
    onCancelRestore: vi.fn(async () => undefined),
    ...overrides,
  };
  const result = render(<StorageSection {...props} />);
  if (!options.collapsed) {
    const section = result.getByTestId("storage-section");
    const syncToggle = within(section).getByRole("button", { name: "Sync & Backup" });
    if (syncToggle.getAttribute("aria-expanded") === "false") {
      fireEvent.click(syncToggle);
    }
    const backupToggle = within(section).getByRole("button", { name: "Library Backup" });
    if (backupToggle.getAttribute("aria-expanded") === "false") {
      fireEvent.click(backupToggle);
    }
  }
  return { ...result, props };
}

describe("StorageSection", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders flat Storage header with collapsed Sync & Backup and Library Backup, Not connected setup copy, Connect Folder action, and privacy note", () => {
    renderStorage(undefined, { collapsed: true });

    const section = screen.getByTestId("storage-section");
    expect(within(section).getByRole("heading", { name: "Storage" })).toBeVisible();
    expect(section).not.toHaveClass("tq-nested-card");
    expect(within(section).getByTestId("storage-status-badge")).toHaveTextContent("Not connected");
    const card = within(section).getByTestId("sync-backup-card");
    expect(card).not.toHaveClass("tq-nested-card");
    expect(within(card).getByText("Sync & Backup")).toBeVisible();
    const syncToggle = within(card).getByRole("button", { name: "Sync & Backup" });
    expect(syncToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(card).getByTestId("sync-backup-panel")).not.toBeVisible();
    expect(within(card).getByText("Keep your Library in a local or synced folder.")).toBeVisible();
    expect(within(card).getByRole("button", { name: "About Sync and Backup" })).toBeVisible();
    expect(within(card).getByRole("button", { name: "Connect Folder…" })).toBeEnabled();
    expect(within(card).getByText(STORAGE_PRIVACY_NOTE)).toBeVisible();

    const backupCard = within(section).getByTestId("library-backup-card");
    expect(backupCard).not.toHaveClass("tq-nested-card");
    const backupToggle = within(backupCard).getByRole("button", { name: "Library Backup" });
    expect(backupToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(backupCard).getByTestId("library-backup-panel")).not.toBeVisible();
    expect(within(backupCard).getByText(LIBRARY_BACKUP_DESCRIPTION)).toBeVisible();

    fireEvent.click(syncToggle);
    expect(syncToggle).toHaveAttribute("aria-expanded", "true");
    const expandedCard = within(section).getByTestId("sync-backup-card");
    expect(within(expandedCard).getByRole("status")).toHaveTextContent("Not connected");
    expect(
      within(expandedCard).getByText(
        "Sync your Library across Macs using a folder in iCloud Drive, Google Drive, or another folder, or connect Google Drive directly. Tranquility creates the folder for you.",
      ),
    ).toBeVisible();
    expect(within(expandedCard).getByRole("button", { name: "Connect Folder…" })).toBeEnabled();
    expect(within(expandedCard).getByText(STORAGE_PRIVACY_NOTE)).toBeVisible();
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
    expect(pathEl).toHaveClass("truncate");

    expect(within(card).queryByRole("button", { name: "Connect Folder…" })).not.toBeInTheDocument();
    const syncNow = within(card).getByRole("button", { name: "Sync now" });
    expect(syncNow).toBeEnabled();
    expect(syncNow).toHaveAttribute("title", "Sync now");
    const pause = within(card).getByRole("button", { name: "Pause" });
    expect(pause).toBeEnabled();
    expect(pause).toHaveAttribute("title", "Pause");
    const disconnect = within(card).getByRole("button", { name: "Disconnect" });
    expect(disconnect).toBeEnabled();
    expect(disconnect).toHaveAttribute("title", "Disconnect");
    expect(within(card).getByRole("button", { name: "Choose Folder…" })).toHaveAttribute(
      "title",
      "Choose Folder…",
    );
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
    expect(within(connectingCard).getByRole("button", { name: "Choose Folder…" })).toBeDisabled();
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

  it("opens Choose a Sync Folder with default candidate selection, busy Connecting… state, and closes on success with focus return", async () => {
    let resolveConnect!: (result: SyncConnectResult) => void;
    const onConnectFolder = vi.fn(
      () =>
        new Promise<SyncConnectResult>((resolve) => {
          resolveConnect = resolve;
        }),
    );
    renderStorage({ candidates: CANDIDATES, onConnectFolder });

    const connectTrigger = screen.getByRole("button", { name: "Connect Folder…" });
    connectTrigger.focus();
    fireEvent.click(connectTrigger);

    const dialog = screen.getByRole("dialog", { name: "Choose a Sync Folder" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-describedby");
    expect(
      within(dialog).getByText(
        "Select a synced folder on your Mac (such as iCloud Drive or Dropbox). Tranquility stores your Library directly inside it.",
      ),
    ).toBeVisible();
    expect(dialog.contains(document.activeElement)).toBe(true);

    const radioGroup = within(dialog).getByRole("group", { name: "Sync folder options" });
    const radios = within(radioGroup).getAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect(radios[0]).toBeChecked();
    expect(within(radioGroup).getByText("iCloud Drive")).toBeVisible();
    expect(within(radioGroup).getByText(CANDIDATES[0].path)).toBeVisible();
    expect(within(radioGroup).getByText("Google Drive")).toBeVisible();

    fireEvent.click(radios[1]);
    expect(radios[1]).toBeChecked();

    const useSelected = within(dialog).getByRole("button", { name: "Use Folder" });
    expect(useSelected).toBeEnabled();
    fireEvent.click(useSelected);

    expect(onConnectFolder).toHaveBeenCalledWith(CANDIDATES[1].path);
    const connectingButton = await within(dialog).findByRole("button", { name: "Connecting…" });
    expect(connectingButton).toBeDisabled();
    expect(connectingButton).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("button", { name: "Choose Another Folder…" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Close Choose a Sync Folder" }),
    ).toBeDisabled();
    // Escape cannot dismiss while connecting.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Choose a Sync Folder" })).toBeInTheDocument();

    await act(async () => {
      resolveConnect({ status: "connected" });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Choose a Sync Folder" }),
      ).not.toBeInTheDocument();
    });
    expect(connectTrigger).toHaveFocus();
  });

  it("shows no-candidate copy, keeps the modal open on picker cancel, and immediately connects on picker selection", async () => {
    const onPickFolder = vi
      .fn<() => Promise<SyncFolderPickResult>>()
      .mockResolvedValueOnce({ status: "cancelled" })
      .mockResolvedValueOnce({ status: "picked", path: "/Users/reader/Dropbox/Tranquility" });
    const onConnectFolder = vi.fn(async () => ({ status: "connected" as const }));
    renderStorage({ candidates: [], onPickFolder, onConnectFolder });

    fireEvent.click(screen.getByRole("button", { name: "Connect Folder…" }));
    const dialog = screen.getByRole("dialog", { name: "Choose a Sync Folder" });
    expect(
      within(dialog).getByText("No suggested folders found. Choose a folder to continue."),
    ).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Use Folder" })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Choose Another Folder…" }));
    await waitFor(() => expect(onPickFolder).toHaveBeenCalledTimes(1));
    expect(onConnectFolder).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Choose a Sync Folder" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Choose Another Folder…" }));
    await waitFor(() => {
      expect(onConnectFolder).toHaveBeenCalledWith("/Users/reader/Dropbox/Tranquility");
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Choose a Sync Folder" }),
      ).not.toBeInTheDocument();
    });
  });

  it("shows calm inline connect errors with choices still available and clears the error when selecting a candidate", () => {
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
      renderStorage({ candidates: CANDIDATES, connectError: reason, onClearConnectError });
      fireEvent.click(screen.getByRole("button", { name: "Connect Folder…" }));
      const dialog = screen.getByRole("dialog", { name: "Choose a Sync Folder" });
      expect(within(dialog).getByRole("alert")).toHaveTextContent(copy);
      expect(within(dialog).getAllByRole("radio")).toHaveLength(2);
      expect(within(dialog).getByRole("button", { name: "Use Folder" })).toBeEnabled();

      const second = within(dialog).getAllByRole("radio")[1];
      fireEvent.click(second);
      expect(second).toBeChecked();
      expect(onClearConnectError).toHaveBeenCalled();
      cleanup();
    }
  });

  it("supports Escape, backdrop, Cancel, focus trapping, and focus return for the connect modal", () => {
    renderStorage({ candidates: CANDIDATES });
    const trigger = screen.getByRole("button", { name: "Connect Folder…" });

    fireEvent.click(trigger);
    let dialog = screen.getByRole("dialog", { name: "Choose a Sync Folder" });
    expect(dialog.contains(document.activeElement)).toBe(true);

    const closeButton = within(dialog).getByRole("button", { name: "Close Choose a Sync Folder" });
    closeButton.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    dialog = screen.getByRole("dialog", { name: "Choose a Sync Folder" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    dialog = screen.getByRole("dialog", { name: "Choose a Sync Folder" });
    const backdrop = dialog.parentElement as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("renders the Library Backup card with description and compact actions in every sync state", () => {
    const states: SyncStateSnapshot[] = [
      NOT_CONNECTED,
      {
        phase: "syncing",
        connectedFolderPath: "/Users/reader/Drive/Tranquility",
        lastSyncedAt: null,
        pendingCount: 0,
        errorReason: null,
      },
      {
        phase: "paused",
        connectedFolderPath: "/Users/reader/Drive/Tranquility",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      },
      {
        phase: "error",
        connectedFolderPath: "/Users/reader/Drive/Tranquility",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: "folder-unavailable",
      },
    ];
    for (const syncState of states) {
      renderStorage({ syncState });
      const card = screen.getByTestId("library-backup-card");
      expect(within(card).getByText("Library Backup")).toBeVisible();
      expect(within(card).getByText(LIBRARY_BACKUP_DESCRIPTION)).toBeVisible();
      expect(within(card).getByRole("button", { name: "Back Up Now…" })).toBeEnabled();
      expect(within(card).getByRole("button", { name: "Restore…" })).toBeEnabled();
      cleanup();
    }
  });

  it("runs backup export with busy labels, disables both actions, and shows concise success/error/cancel feedback", async () => {
    let resolveExport!: (result: LibraryBackupExportResult) => void;
    const onExportBackup = vi.fn(
      () =>
        new Promise<LibraryBackupExportResult>((resolve) => {
          resolveExport = resolve;
        }),
    );
    renderStorage({ onExportBackup });
    const card = screen.getByTestId("library-backup-card");

    fireEvent.click(within(card).getByRole("button", { name: "Back Up Now…" }));
    expect(onExportBackup).toHaveBeenCalledTimes(1);
    const busy = await within(card).findByRole("button", { name: "Backing up…" });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(within(card).getByRole("button", { name: "Restore…" })).toBeDisabled();

    await act(async () => {
      resolveExport({ status: "exported" });
    });
    await waitFor(() => {
      expect(within(card).getByRole("status")).toHaveTextContent("Library backup saved.");
    });
    expect(within(card).getByRole("button", { name: "Back Up Now…" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Restore…" })).toBeEnabled();

    const runErrorCase = async (
      result: LibraryBackupExportResult,
      expectedCopy: string,
    ): Promise<void> => {
      fireEvent.click(within(card).getByRole("button", { name: "Back Up Now…" }));
      await within(card).findByRole("button", { name: "Backing up…" });
      await act(async () => {
        resolveExport(result);
      });
      await waitFor(() => {
        expect(within(card).getByRole("alert")).toHaveTextContent(expectedCopy);
      });
      expect(within(card).queryByRole("status")).not.toBeInTheDocument();
    };

    await runErrorCase(
      {
        status: "error",
        reason: "pending-blobs",
        message:
          "Some book files are still downloading. Finish downloading them before backing up.",
      },
      "Some book files are still downloading. Finish downloading them before backing up.",
    );
    await runErrorCase(
      {
        status: "error",
        reason: "failed",
        message: "Couldn’t save the Library backup. Try again.",
      },
      "Couldn’t save the Library backup. Try again.",
    );

    fireEvent.click(within(card).getByRole("button", { name: "Back Up Now…" }));
    await within(card).findByRole("button", { name: "Backing up…" });
    await act(async () => {
      resolveExport({ status: "cancelled" });
    });
    await waitFor(() => {
      expect(within(card).getByRole("button", { name: "Back Up Now…" })).toBeEnabled();
    });
    expect(within(card).queryByRole("status")).not.toBeInTheDocument();
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("prepares restore with a busy Restoring… state and clears silently when the picker is cancelled", async () => {
    let resolvePrepare!: (result: LibraryBackupRestorePrepareResult) => void;
    const onPrepareRestore = vi.fn(
      () =>
        new Promise<LibraryBackupRestorePrepareResult>((resolve) => {
          resolvePrepare = resolve;
        }),
    );
    renderStorage({ onPrepareRestore });
    const card = screen.getByTestId("library-backup-card");

    fireEvent.click(within(card).getByRole("button", { name: "Restore…" }));
    expect(onPrepareRestore).toHaveBeenCalledTimes(1);
    const busy = await within(card).findByRole("button", { name: "Restoring…" });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(within(card).getByRole("button", { name: "Back Up Now…" })).toBeDisabled();

    await act(async () => {
      resolvePrepare({ status: "cancelled" });
    });
    await waitFor(() => {
      expect(within(card).getByRole("button", { name: "Restore…" })).toBeEnabled();
      expect(within(card).getByRole("button", { name: "Back Up Now…" })).toBeEnabled();
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(within(card).queryByRole("status")).not.toBeInTheDocument();
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows calm inline validation errors for newer, invalid, and unavailable backups without opening the modal", async () => {
    const invalidCopy = "Couldn’t restore this backup. It may be damaged or incomplete.";
    const cases = [
      [
        "newer-format",
        "This backup was made by a newer version of Tranquility. Update Tranquility to restore it.",
      ],
      ["invalid", invalidCopy],
      ["unavailable", invalidCopy],
    ] as const;

    for (const [reason, copy] of cases) {
      renderStorage({
        onPrepareRestore: vi.fn(async () => ({
          status: "error" as const,
          reason,
          message: "Safe details stayed in main.",
        })),
      });
      const card = screen.getByTestId("library-backup-card");
      fireEvent.click(within(card).getByRole("button", { name: "Restore…" }));
      await waitFor(() => {
        expect(within(card).getByRole("alert")).toHaveTextContent(copy);
      });
      expect(within(card).queryByRole("status")).not.toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("opens the Restore Library Backup? modal with localized summary, plural counts, warning copy, and modal semantics", async () => {
    const createdAt = "2026-12-20T17:14:00.000Z";
    const formatted = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(createdAt));
    const variants = [
      {
        summary: { createdAt, books: 2, collections: 1, annotations: 3 },
        counts: "2 books · 1 collection · 3 annotations",
      },
      {
        summary: { createdAt, books: 1, collections: 0, annotations: 1 },
        counts: "1 book · 0 collections · 1 annotation",
      },
      {
        summary: { createdAt, books: 0, collections: 2, annotations: 0 },
        counts: "0 books · 2 collections · 0 annotations",
      },
    ];

    for (const variant of variants) {
      renderStorage({
        onPrepareRestore: vi.fn(async () => ({
          status: "ready" as const,
          restoreToken: "restore-token-1",
          summary: variant.summary,
        })),
      });
      fireEvent.click(
        within(screen.getByTestId("library-backup-card")).getByRole("button", { name: "Restore…" }),
      );
      const dialog = await screen.findByRole("dialog", { name: "Restore Library Backup?" });
      expect(dialog).toHaveAttribute("aria-modal", "true");
      expect(dialog).toHaveAttribute("aria-describedby");
      expect(within(dialog).getByText(`Backup from ${formatted}`)).toBeVisible();
      expect(within(dialog).getByText(variant.counts)).toBeVisible();
      expect(within(dialog).getByText(RESTORE_LIBRARY_BACKUP_WARNING)).toBeVisible();
      expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeEnabled();
      expect(within(dialog).getByRole("button", { name: "Restore Backup" })).toBeEnabled();
      expect(dialog.contains(document.activeElement)).toBe(true);
      cleanup();
    }
  });

  it("cancels restore staging on Cancel, Escape, and backdrop with no message or changes and returns focus", async () => {
    const createdAt = "2026-12-20T17:14:00.000Z";
    const summary = { createdAt, books: 1, collections: 1, annotations: 1 };
    let tokenSeq = 0;
    const onPrepareRestore = vi.fn(async () => ({
      status: "ready" as const,
      restoreToken: `token-${++tokenSeq}`,
      summary,
    }));
    const onCancelRestore = vi.fn(async () => undefined);
    renderStorage({ onPrepareRestore, onCancelRestore });
    const card = screen.getByTestId("library-backup-card");
    const trigger = within(card).getByRole("button", { name: "Restore…" });

    const openDialog = async () => {
      trigger.focus();
      fireEvent.click(trigger);
      return screen.findByRole("dialog", { name: "Restore Library Backup?" });
    };

    let dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onCancelRestore).toHaveBeenCalledWith("token-1"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(within(card).queryByRole("status")).not.toBeInTheDocument();
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();

    dialog = await openDialog();
    const closeButton = within(dialog).getByRole("button", {
      name: "Close Restore Library Backup",
    });
    closeButton.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(onCancelRestore).toHaveBeenCalledWith("token-2"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    dialog = await openDialog();
    const backdrop = dialog.parentElement as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    await waitFor(() => expect(onCancelRestore).toHaveBeenCalledWith("token-3"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(within(card).queryByRole("status")).not.toBeInTheDocument();
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the restore modal busy and non-dismissible while confirming, closes on success, and shows inline success", async () => {
    let resolveConfirm!: (result: LibraryBackupRestoreConfirmResult) => void;
    const onConfirmRestore = vi.fn(
      () =>
        new Promise<LibraryBackupRestoreConfirmResult>((resolve) => {
          resolveConfirm = resolve;
        }),
    );
    const onCancelRestore = vi.fn(async () => undefined);
    renderStorage({
      onPrepareRestore: vi.fn(async () => ({
        status: "ready" as const,
        restoreToken: "restore-token-1",
        summary: {
          createdAt: "2026-12-20T17:14:00.000Z",
          books: 1,
          collections: 1,
          annotations: 1,
        },
      })),
      onConfirmRestore,
      onCancelRestore,
    });
    const card = screen.getByTestId("library-backup-card");
    fireEvent.click(within(card).getByRole("button", { name: "Restore…" }));
    const dialog = await screen.findByRole("dialog", { name: "Restore Library Backup?" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Restore Backup" }));
    expect(onConfirmRestore).toHaveBeenCalledWith("restore-token-1");
    const busy = await within(dialog).findByRole("button", { name: "Restoring…" });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Close Restore Library Backup" }),
    ).toBeDisabled();
    expect(within(card).getByRole("button", { name: "Restoring…" })).toBeDisabled();
    expect(within(card).getByRole("button", { name: "Back Up Now…" })).toBeDisabled();

    fireEvent.keyDown(document, { key: "Escape" });
    const backdrop = dialog.parentElement as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(screen.getByRole("dialog", { name: "Restore Library Backup?" })).toBeInTheDocument();

    await act(async () => {
      resolveConfirm({ status: "restored" });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Restore Library Backup?" }),
      ).not.toBeInTheDocument();
      expect(within(card).getByRole("status")).toHaveTextContent("Library restored.");
    });
    expect(onCancelRestore).not.toHaveBeenCalled();
    expect(within(card).getByRole("button", { name: "Restore…" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Back Up Now…" })).toBeEnabled();
  });

  it("closes the restore modal and shows the calm inline error when confirming fails", async () => {
    renderStorage({
      onPrepareRestore: vi.fn(async () => ({
        status: "ready" as const,
        restoreToken: "restore-token-1",
        summary: {
          createdAt: "2026-12-20T17:14:00.000Z",
          books: 1,
          collections: 1,
          annotations: 1,
        },
      })),
      onConfirmRestore: vi.fn(async () => ({
        status: "error" as const,
        reason: "failed" as const,
        message: "Safe details stayed in main.",
      })),
    });
    const card = screen.getByTestId("library-backup-card");
    fireEvent.click(within(card).getByRole("button", { name: "Restore…" }));
    const dialog = await screen.findByRole("dialog", { name: "Restore Library Backup?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Restore Backup" }));
    await waitFor(() => {
      expect(within(card).getByRole("alert")).toHaveTextContent(
        "Couldn’t restore this backup. It may be damaged or incomplete.",
      );
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(within(card).queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows the compact inline disconnect confirmation, cancels on Cancel/Escape with no change, and disconnects on confirm", async () => {
    let resolveDisconnect!: () => void;
    const onDisconnect = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDisconnect = resolve;
        }),
    );
    renderStorage({
      syncState: {
        phase: "synced",
        connectedFolderPath: "/Users/reader/Drive/Tranquility",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      },
      onDisconnect,
    });

    const card = screen.getByTestId("sync-backup-card");
    const disconnectTrigger = within(card).getByRole("button", { name: "Disconnect" });
    fireEvent.click(disconnectTrigger);

    let confirm = within(card).getByTestId("disconnect-confirm");
    expect(within(card).getByRole("group", { name: "Disconnect confirmation" })).toBe(confirm);
    expect(
      within(confirm).getByText("Stop syncing with this folder? Local books stay on this Mac."),
    ).toBeVisible();
    expect(disconnectTrigger).toHaveAttribute("aria-expanded", "true");
    const cancel = within(confirm).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());

    fireEvent.click(cancel);
    expect(within(card).queryByTestId("disconnect-confirm")).not.toBeInTheDocument();
    expect(disconnectTrigger).toHaveFocus();
    expect(onDisconnect).not.toHaveBeenCalled();

    fireEvent.click(disconnectTrigger);
    confirm = within(card).getByTestId("disconnect-confirm");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(within(card).queryByTestId("disconnect-confirm")).not.toBeInTheDocument();
    expect(disconnectTrigger).toHaveFocus();
    expect(onDisconnect).not.toHaveBeenCalled();

    fireEvent.click(disconnectTrigger);
    confirm = within(card).getByTestId("disconnect-confirm");
    const confirmButton = within(confirm).getByRole("button", { name: "Disconnect" });
    fireEvent.click(confirmButton);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(confirmButton).toBeDisabled();
    expect(confirmButton).toHaveAttribute("aria-busy", "true");
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(within(card).getByTestId("disconnect-confirm")).toBeInTheDocument();

    await act(async () => {
      resolveDisconnect();
    });
    await waitFor(() => {
      expect(within(card).queryByTestId("disconnect-confirm")).not.toBeInTheDocument();
    });
  });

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

  it("surfaces connect results and picker failures as inline errors without closing the modal", async () => {
    const onConnectFolder = vi.fn(async () => ({
      status: "error" as const,
      reason: "invalid-folder" as const,
    }));
    const onPickFolder = vi.fn(async () => {
      throw new Error("picker failed");
    });
    renderStorage({ candidates: CANDIDATES, onConnectFolder, onPickFolder });

    fireEvent.click(screen.getByRole("button", { name: "Connect Folder…" }));
    let dialog = screen.getByRole("dialog", { name: "Choose a Sync Folder" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Use Folder" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "That folder can’t be used for sync. Choose another folder.",
      );
    });
    expect(within(dialog).getAllByRole("radio")).toHaveLength(2);

    fireEvent.click(within(dialog).getByRole("button", { name: "Choose Another Folder…" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Can’t use that folder right now. Choose another folder.",
      );
    });
    expect(onPickFolder).toHaveBeenCalledTimes(1);
    dialog = screen.getByRole("dialog", { name: "Choose a Sync Folder" });
    expect(dialog).toBeVisible();
  });

  it("offers Connect Google Drive… with connecting/waiting states, cancel support, and focus return on success", async () => {
    let resolveConnect!: (result: GoogleDriveConnectResult) => void;
    const onConnectGoogleDrive = vi.fn(
      () =>
        new Promise<GoogleDriveConnectResult>((resolve) => {
          resolveConnect = resolve;
        }),
    );
    const onCancelGoogleDriveConnect = vi.fn(async () => undefined);
    const { rerender, props } = renderStorage({
      candidates: CANDIDATES,
      onConnectGoogleDrive,
      onCancelGoogleDriveConnect,
    });
    const trigger = screen.getByRole("button", { name: "Connect Folder…" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Choose a Sync Folder" });
    const googleOption = within(dialog).getByRole("region", { name: "Google Drive sync option" });
    expect(within(googleOption).getByText("Google Drive")).toBeVisible();
    expect(within(googleOption).getByText(GOOGLE_DRIVE_OPTION_DESCRIPTION)).toBeVisible();
    const connectGoogle = within(googleOption).getByRole("button", {
      name: "Connect Google Drive…",
    });
    expect(connectGoogle).toBeEnabled();
    expect(within(dialog).getByRole("radio", { name: /iCloud Drive/ })).toBeEnabled();

    fireEvent.click(connectGoogle);
    expect(onConnectGoogleDrive).toHaveBeenCalledTimes(1);
    const connecting = await within(googleOption).findByRole("button", { name: "Connecting…" });
    expect(connecting).toBeDisabled();
    expect(connecting).toHaveAttribute("aria-busy", "true");
    expect(dialog).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("status")).toHaveTextContent("Connecting to Google Drive…");
    expect(within(dialog).getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("radio", { name: /iCloud Drive/ })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Choose Another Folder…" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Use Folder" })).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Close Choose a Sync Folder" }),
    ).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Choose a Sync Folder" })).toBeInTheDocument();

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
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Waiting for you to finish signing in with your browser…",
    );
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    expect(cancel).toBeEnabled();
    fireEvent.click(cancel);
    await waitFor(() => expect(onCancelGoogleDriveConnect).toHaveBeenCalledTimes(1));

    await act(async () => {
      resolveConnect({ status: "connected" });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Choose a Sync Folder" }),
      ).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();
  });

  it("shows cancelled, denied, timeout, and error Google Drive states with retry available", async () => {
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
      fireEvent.click(screen.getByRole("button", { name: "Connect Folder…" }));
      const dialog = screen.getByRole("dialog", { name: "Choose a Sync Folder" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Connect Google Drive…" }));
      await waitFor(() => {
        expect(within(dialog).getByRole(testCase.role)).toHaveTextContent(testCase.copy);
      });
      expect(dialog).toBeVisible();
      expect(within(dialog).getByRole("button", { name: "Connect Google Drive…" })).toBeEnabled();
      expect(
        within(dialog).getByRole("button", { name: "Connect Google Drive…" }),
      ).not.toHaveAttribute("aria-busy");
      cleanup();
    }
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
    expect(within(card).queryByRole("button", { name: "Connect Folder…" })).not.toBeInTheDocument();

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

function createTestDesktopState(): DesktopAppState {
  return {
    workerConnected: true,
    workerHealth: {
      status: "ok",
      version: "0.1.0",
      pid: 4242,
      mock_mode: true,
      active_stt: {
        provider_id: "mock-stt",
        model_id: "mock-stt-base",
        state: "unloaded",
        error_message: null,
      },
      active_tts: {
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        state: "unloaded",
        error_message: null,
      },
      playback_state: "idle",
    },
    providers: structuredClone(providersFixture) as ProvidersResponse,
    overlay: {
      phase: "idle",
      subtitle: null,
      sessionId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    },
    permissions: {
      microphone: "granted",
      accessibility: "granted",
      inputMonitoring: "granted",
      postEvent: "granted",
    },
    readAloudShortcut: {
      active: "Option+Fn",
      optionFnAvailable: true,
      fallbackAvailable: true,
      optionFnReason: null,
    },
  };
}

function createSyncBridgeMock(overrides?: Partial<TranquilityBridge>) {
  let syncListener: ((state: SyncStateSnapshot) => void) | null = null;
  const unsubSync = vi.fn(() => {
    syncListener = null;
  });
  const bridge: TranquilityBridge = {
    getSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
    updateSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
    getState: vi.fn().mockResolvedValue(createTestDesktopState()),
    refreshWorker: vi.fn().mockResolvedValue(createTestDesktopState()),
    listProviders: vi.fn().mockResolvedValue(createTestDesktopState().providers),
    loadModel: vi.fn(),
    unloadModel: vi.fn(),
    speak: vi.fn(),
    controlSpeech: vi.fn(),
    toggleOverlay: vi.fn(),
    onSettingsChanged: vi.fn().mockReturnValue(() => {}),
    onStateChanged: vi.fn().mockReturnValue(() => {}),
    onNavigate: vi.fn().mockReturnValue(() => {}),
    getSyncState: vi.fn().mockResolvedValue(NOT_CONNECTED),
    onSyncStateChanged: vi.fn((listener) => {
      syncListener = listener;
      return unsubSync;
    }),
    detectSyncFolders: vi.fn().mockResolvedValue(CANDIDATES),
    pickSyncFolder: vi.fn().mockResolvedValue({ status: "cancelled" as const }),
    connectSyncFolder: vi.fn().mockResolvedValue({ status: "connected" as const }),
    disconnectSyncFolder: vi.fn().mockResolvedValue(NOT_CONNECTED),
    setSyncPaused: vi.fn().mockResolvedValue(NOT_CONNECTED),
    syncNow: vi.fn().mockResolvedValue(NOT_CONNECTED),
    ...overrides,
  };
  return {
    bridge,
    emitSyncState: (state: SyncStateSnapshot) => syncListener?.(state),
    unsubSync,
    syncListener: () => syncListener,
  };
}

function openStorageSettings() {
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
      name: "Storage",
    }),
  );
  const section = screen.getByTestId("storage-section");
  for (const name of ["Sync & Backup", "Library Backup"]) {
    const toggle = within(section).getByRole("button", { name });
    if (toggle.getAttribute("aria-expanded") === "false") {
      fireEvent.click(toggle);
    }
  }
  return section;
}

describe("SettingsView Storage integration", () => {
  afterEach(() => {
    cleanup();
  });

  it("selects Storage from left navigation with collapsed subsections, auto-expands them by search, and shows matching content for every approved term", async () => {
    const { bridge } = createSyncBridgeMock({
      getSyncState: vi.fn().mockResolvedValue({
        phase: "synced",
        connectedFolderPath: "/Users/reader/Drive/Tranquility",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      }),
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );

    expect(screen.getByTestId("general-section")).toBeVisible();
    expect(screen.queryByTestId("storage-section")).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Storage" }));

    const storage = screen.getByTestId("storage-section");
    expect(storage).toBeVisible();
    expect(screen.queryByTestId("general-section")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(within(storage).getByTestId("storage-status-badge")).toHaveTextContent("Synced");
    });
    const syncToggle = within(storage).getByRole("button", { name: "Sync & Backup" });
    const backupToggle = within(storage).getByRole("button", { name: "Library Backup" });
    expect(syncToggle).toHaveAttribute("aria-expanded", "false");
    expect(backupToggle).toHaveAttribute("aria-expanded", "false");

    const searchInput = screen.getByLabelText("Search settings");
    const terms = [
      "Storage",
      "Sync",
      "Syncing",
      "Synced",
      "Paused",
      "Pause",
      "Resume",
      "Disconnect",
      "Connect Folder",
      "Connected folder",
      "Sync folder",
      "iCloud",
      "iCloud Drive",
      "Google Drive",
      "CloudStorage",
      "OneDrive",
      "Dropbox",
      "Tranquility folder",
      "Folder",
      "Backup",
      "Back up",
      "Restore",
      "Library backup",
      "Export",
      "Import",
      "Last synced",
      "Downloading",
      "Pending",
    ];
    for (const term of terms) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("storage-section")).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByRole("button", {
          name: "Sync & Backup",
        }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("sync-backup-card"),
      ).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("library-backup-card"),
      ).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("library-backup-panel"),
      ).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("sync-backup-panel"),
      ).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("sync-privacy-note"),
      ).toBeVisible();
    }

    fireEvent.change(searchInput, { target: { value: "nonexistent-storage-xyz" } });
    expect(screen.queryByTestId("storage-section")).not.toBeInTheDocument();
    expect(screen.getByText(/No settings match/i)).toBeInTheDocument();
  });

  it("owns the sync bridge subscription and wires connect, pause, resume, sync now, disconnect, and candidates", async () => {
    let resolveConnect!: (result: SyncConnectResult) => void;
    const connected: SyncStateSnapshot = {
      phase: "synced",
      connectedFolderPath: CANDIDATES[0].path,
      lastSyncedAt: "2026-12-20T17:14:00.000Z",
      pendingCount: 0,
      errorReason: null,
    };
    const paused: SyncStateSnapshot = { ...connected, phase: "paused" };
    const syncing: SyncStateSnapshot = { ...connected, phase: "syncing" };
    const { bridge, emitSyncState, unsubSync } = createSyncBridgeMock({
      connectSyncFolder: vi.fn(
        () =>
          new Promise<SyncConnectResult>((resolve) => {
            resolveConnect = resolve;
          }),
      ),
      setSyncPaused: vi.fn(async (value: boolean) => (value ? paused : connected)),
      syncNow: vi.fn(async () => syncing),
      disconnectSyncFolder: vi.fn(async () => NOT_CONNECTED),
    });

    const { unmount } = render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();

    await waitFor(() => expect(bridge.getSyncState).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(bridge.detectSyncFolders).toHaveBeenCalledTimes(1));
    expect(bridge.onSyncStateChanged).toHaveBeenCalledTimes(1);
    expect(within(screen.getByTestId("sync-backup-card")).getByRole("status")).toHaveTextContent(
      "Not connected",
    );

    // Connect flow through the modal with live busy state and state subscription on success.
    fireEvent.click(screen.getByRole("button", { name: "Connect Folder…" }));
    const dialog = await screen.findByRole("dialog", { name: "Choose a Sync Folder" });
    expect(within(dialog).getByRole("radio", { name: /iCloud Drive/ })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: "Use Folder" }));
    expect(bridge.connectSyncFolder).toHaveBeenCalledWith(CANDIDATES[0].path);
    expect(await screen.findByRole("button", { name: "Connecting…" })).toBeVisible();
    expect(within(screen.getByTestId("sync-backup-card")).getByRole("status")).toHaveTextContent(
      "Connecting…",
    );

    act(() => {
      emitSyncState(connected);
      resolveConnect({ status: "connected" });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Choose a Sync Folder" }),
      ).not.toBeInTheDocument();
    });
    expect(within(screen.getByTestId("sync-backup-card")).getByRole("status")).toHaveTextContent(
      "Synced",
    );

    fireEvent.click(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Pause" }),
    );
    await waitFor(() => expect(bridge.setSyncPaused).toHaveBeenCalledWith(true));
    await waitFor(() =>
      expect(within(screen.getByTestId("sync-backup-card")).getByRole("status")).toHaveTextContent(
        "Paused",
      ),
    );

    fireEvent.click(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Resume" }),
    );
    await waitFor(() => expect(bridge.setSyncPaused).toHaveBeenCalledWith(false));
    await waitFor(() =>
      expect(within(screen.getByTestId("sync-backup-card")).getByRole("status")).toHaveTextContent(
        "Synced",
      ),
    );
    expect(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Sync now" }),
    ).toBeEnabled();

    fireEvent.click(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Sync now" }),
    );
    expect(bridge.syncNow).toHaveBeenCalledTimes(1);

    act(() => {
      emitSyncState(connected);
    });
    fireEvent.click(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Disconnect" }),
    );
    const confirm = within(screen.getByTestId("sync-backup-card")).getByTestId(
      "disconnect-confirm",
    );
    fireEvent.click(within(confirm).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(bridge.disconnectSyncFolder).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(within(screen.getByTestId("sync-backup-card")).getByRole("status")).toHaveTextContent(
        "Not connected",
      ),
    );

    unmount();
    expect(unsubSync).toHaveBeenCalledTimes(1);
  });

  it("wires Library backup export and restore bridge actions and surfaces post-restore sync failure only in the Sync & Backup card", async () => {
    const connected: SyncStateSnapshot = {
      phase: "synced",
      connectedFolderPath: CANDIDATES[0].path,
      lastSyncedAt: "2026-12-20T17:14:00.000Z",
      pendingCount: 0,
      errorReason: null,
    };
    const { bridge, emitSyncState } = createSyncBridgeMock({
      getSyncState: vi.fn().mockResolvedValue(connected),
      exportLibraryBackup: vi.fn(async () => ({ status: "exported" as const })),
      prepareLibraryRestore: vi.fn(async () => ({
        status: "ready" as const,
        restoreToken: "restore-token-1",
        summary: {
          createdAt: "2026-12-20T10:00:00.000Z",
          books: 2,
          collections: 1,
          annotations: 3,
        },
      })),
      confirmLibraryRestore: vi.fn(async () => ({ status: "restored" as const })),
      cancelLibraryRestore: vi.fn(async () => undefined),
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() =>
      expect(within(screen.getByTestId("sync-backup-card")).getByRole("status")).toHaveTextContent(
        "Synced",
      ),
    );
    const backupCard = screen.getByTestId("library-backup-card");

    fireEvent.click(within(backupCard).getByRole("button", { name: "Back Up Now…" }));
    await waitFor(() => expect(bridge.exportLibraryBackup).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(within(backupCard).getByRole("status")).toHaveTextContent("Library backup saved."),
    );

    fireEvent.click(within(backupCard).getByRole("button", { name: "Restore…" }));
    let dialog = await screen.findByRole("dialog", { name: "Restore Library Backup?" });
    expect(bridge.prepareLibraryRestore).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(bridge.cancelLibraryRestore).toHaveBeenCalledWith("restore-token-1"),
    );
    expect(
      screen.queryByRole("dialog", { name: "Restore Library Backup?" }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(backupCard).getByRole("button", { name: "Restore…" }));
    dialog = await screen.findByRole("dialog", { name: "Restore Library Backup?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Restore Backup" }));
    await waitFor(() =>
      expect(bridge.confirmLibraryRestore).toHaveBeenCalledWith("restore-token-1"),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Restore Library Backup?" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(within(backupCard).getByRole("status")).toHaveTextContent("Library restored."),
    );

    act(() => {
      emitSyncState({
        phase: "error",
        connectedFolderPath: CANDIDATES[0].path,
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: "folder-unavailable",
      });
    });
    expect(within(screen.getByTestId("sync-backup-card")).getByRole("alert")).toHaveTextContent(
      "Can’t reach the sync folder right now. Your Library is safe on this Mac.",
    );
    expect(within(backupCard).getByRole("status")).toHaveTextContent("Library restored.");
    expect(within(backupCard).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("surfaces connect validation errors from the bridge inline in the modal and keeps choices available", async () => {
    const { bridge, emitSyncState } = createSyncBridgeMock({
      connectSyncFolder: vi
        .fn()
        .mockResolvedValueOnce({ status: "error", reason: "permission-denied" }),
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() => expect(bridge.detectSyncFolders).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Connect Folder…" }));
    const dialog = await screen.findByRole("dialog", { name: "Choose a Sync Folder" });
    await within(dialog).findByRole("radio", { name: /iCloud Drive/ });
    fireEvent.click(within(dialog).getByRole("button", { name: "Use Folder" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Tranquility can’t access that folder. Check Files and Folders permission in System Settings or choose another folder.",
      );
    });
    expect(within(dialog).getAllByRole("radio")).toHaveLength(2);
    expect(within(dialog).getByRole("button", { name: "Use Folder" })).toBeEnabled();

    // Update notification from the bridge keeps the card in sync.
    act(() => {
      emitSyncState({
        phase: "error",
        connectedFolderPath: CANDIDATES[0].path,
        lastSyncedAt: null,
        pendingCount: 0,
        errorReason: "newer-format",
      });
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(within(screen.getByTestId("sync-backup-card")).getByRole("alert")).toHaveTextContent(
      "This folder was saved by a newer version of Tranquility. Update Tranquility before syncing.",
    );
  });

  it("keeps the inline disconnect confirmation busy and open until bridge disconnect resolves", async () => {
    const connected: SyncStateSnapshot = {
      phase: "synced",
      connectedFolderPath: CANDIDATES[0].path,
      lastSyncedAt: "2026-12-20T17:14:00.000Z",
      pendingCount: 0,
      errorReason: null,
    };
    let resolveDisconnect!: (state: SyncStateSnapshot) => void;
    const disconnectSyncFolder = vi.fn(
      () =>
        new Promise<SyncStateSnapshot>((resolve) => {
          resolveDisconnect = resolve;
        }),
    );
    const { bridge } = createSyncBridgeMock({
      getSyncState: vi.fn().mockResolvedValue(connected),
      disconnectSyncFolder,
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() =>
      expect(within(screen.getByTestId("sync-backup-card")).getByRole("status")).toHaveTextContent(
        "Synced",
      ),
    );

    const card = screen.getByTestId("sync-backup-card");
    fireEvent.click(within(card).getByRole("button", { name: "Disconnect" }));
    const confirm = within(card).getByTestId("disconnect-confirm");
    const confirmButton = within(confirm).getByRole("button", { name: "Disconnect" });
    fireEvent.click(confirmButton);

    expect(disconnectSyncFolder).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(confirmButton).toBeDisabled());
    expect(confirmButton).toHaveAttribute("aria-busy", "true");
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(within(card).getByTestId("disconnect-confirm")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();

    await act(async () => {
      resolveDisconnect(NOT_CONNECTED);
    });
    await waitFor(() => {
      expect(within(card).queryByTestId("disconnect-confirm")).not.toBeInTheDocument();
      expect(within(card).getByRole("status")).toHaveTextContent("Not connected");
    });
  });

  it("wires Google Drive connect, cancel, phase events, and search terms through the bridge", async () => {
    let resolveGoogleDrive!: (result: GoogleDriveConnectResult) => void;
    const connectGoogleDrive = vi.fn(
      () =>
        new Promise<GoogleDriveConnectResult>((resolve) => {
          resolveGoogleDrive = resolve;
        }),
    );
    const cancelGoogleDriveConnect = vi.fn(async () => undefined);
    let phaseListener: ((phase: GoogleDriveConnectPhase) => void) | null = null;
    const unsubPhase = vi.fn(() => {
      phaseListener = null;
    });
    const onGoogleDriveConnectPhaseChanged = vi.fn(
      (listener: (phase: GoogleDriveConnectPhase) => void) => {
        phaseListener = listener;
        return unsubPhase;
      },
    );
    const { bridge } = createSyncBridgeMock({
      connectGoogleDrive,
      cancelGoogleDriveConnect,
      onGoogleDriveConnectPhaseChanged,
    });
    const { unmount } = render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    await waitFor(() => expect(bridge.detectSyncFolders).toHaveBeenCalledTimes(1));
    expect(onGoogleDriveConnectPhaseChanged).toHaveBeenCalledTimes(1);
    openStorageSettings();

    const searchInput = screen.getByLabelText("Search settings");
    for (const term of [
      "Connect Google Drive",
      "Google Drive sign-in",
      "Google Drive OAuth",
      "Google account",
      "app data folder",
      "OAuth",
    ]) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("storage-section")).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("sync-backup-card"),
      ).toBeVisible();
    }
    fireEvent.change(searchInput, { target: { value: "" } });

    fireEvent.click(screen.getByRole("button", { name: "Connect Folder…" }));
    const dialog = await screen.findByRole("dialog", { name: "Choose a Sync Folder" });
    const googleOption = within(dialog).getByRole("region", { name: "Google Drive sync option" });
    fireEvent.click(within(googleOption).getByRole("button", { name: "Connect Google Drive…" }));
    expect(connectGoogleDrive).toHaveBeenCalledTimes(1);
    await within(googleOption).findByRole("button", { name: "Connecting…" });

    act(() => {
      phaseListener?.("waiting");
    });
    expect(
      await within(googleOption).findByRole("button", { name: "Waiting for browser…" }),
    ).toBeDisabled();
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Waiting for you to finish signing in with your browser…",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(cancelGoogleDriveConnect).toHaveBeenCalledTimes(1));

    await act(async () => {
      resolveGoogleDrive({ status: "connected" });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Choose a Sync Folder" }),
      ).not.toBeInTheDocument();
    });
    unmount();
    expect(unsubPhase).toHaveBeenCalledTimes(1);
  });
});
