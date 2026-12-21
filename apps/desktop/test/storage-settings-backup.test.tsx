// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type {
  LibraryBackupExportResult,
  LibraryBackupRestoreConfirmResult,
  LibraryBackupRestorePrepareResult,
  SyncStateSnapshot,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import {
  LIBRARY_BACKUP_DESCRIPTION,
  RESTORE_LIBRARY_BACKUP_WARNING,
} from "../src/renderer/src/views/settings/StorageSection.js";
import { NOT_CONNECTED, renderStorage } from "./helpers/storage-settings-fixtures.js";

describe("StorageSettings — backup", () => {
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
          "Some book or voice files are still downloading. Finish downloading them before backing up.",
      },
      "Some book or voice files are still downloading. Finish downloading them before backing up.",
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
});
