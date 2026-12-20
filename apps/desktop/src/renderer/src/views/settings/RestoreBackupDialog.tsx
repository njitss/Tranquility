import { Button, History, Icon, Modal, X } from "@tranquility/design-system";
import type { LibraryBackupPreview } from "@tranquility/shared";
import { useId } from "react";
import {
  ICON_ACTION_CLASS,
  RESTORE_LIBRARY_BACKUP_WARNING,
  formatBackupCounts,
  formatLastSynced,
} from "./storageCopy.js";

export interface RestoreBackupDialogProps {
  restoreSession: { token: string; summary: LibraryBackupPreview } | null;
  confirmingRestore: boolean;
  onDismiss: () => void;
  onConfirm: () => void;
}

export function RestoreBackupDialog({
  restoreSession,
  confirmingRestore,
  onDismiss,
  onConfirm,
}: RestoreBackupDialogProps) {
  const restoreTitleId = useId();
  const restoreDescriptionId = useId();
  return (
    <Modal
      open={restoreSession !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onDismiss();
        }
      }}
      aria-labelledby={restoreTitleId}
      aria-describedby={restoreDescriptionId}
      aria-busy={confirmingRestore ? true : undefined}
      closeOnEscape={!confirmingRestore}
      closeOnBackdropClick={!confirmingRestore}
      className="max-w-[440px]"
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-outline-variant/60">
        <div className="flex items-center gap-2">
          <Icon icon={History} size="sm" className="text-primary" />
          <h2
            id={restoreTitleId}
            className="m-0 font-label text-label-md font-semibold text-on-surface"
          >
            Restore Library Backup?
          </h2>
        </div>
        <button
          type="button"
          aria-label="Close Restore Library Backup"
          title="Close Restore Library Backup"
          disabled={confirmingRestore}
          onClick={onDismiss}
          className={ICON_ACTION_CLASS}
        >
          <Icon icon={X} size="sm" />
        </button>
      </div>

      {restoreSession ? (
        <>
          <div className="flex flex-col gap-1">
            <span className="font-label text-label-md font-medium text-on-surface-variant">
              Snapshot
            </span>
            <div className="flex flex-col gap-0.5 rounded-default border border-outline-variant bg-surface-container-low px-2.5 py-1.5">
              <p className="m-0 font-ui text-ui-md text-on-surface">
                Backup from {formatLastSynced(restoreSession.summary.createdAt)}
              </p>
              <p className="m-0 font-mono text-[11px] text-on-surface-variant">
                {formatBackupCounts(restoreSession.summary)}
              </p>
            </div>
          </div>
          <p
            id={restoreDescriptionId}
            className="m-0 font-ui text-ui-md leading-relaxed text-on-surface-variant"
          >
            {RESTORE_LIBRARY_BACKUP_WARNING}
          </p>
          <div className="pt-2 flex items-center justify-end gap-2">
            <Button variant="secondary" size="sm" disabled={confirmingRestore} onClick={onDismiss}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={confirmingRestore}
              aria-busy={confirmingRestore ? true : undefined}
              onClick={onConfirm}
            >
              {confirmingRestore ? "Restoring…" : "Restore Backup"}
            </Button>
          </div>
        </>
      ) : null}
    </Modal>
  );
}
