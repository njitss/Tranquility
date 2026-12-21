import {
  Button,
  ChevronDown,
  ChevronRight,
  Download,
  History,
  Icon,
} from "@tranquility/design-system";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { LIBRARY_BACKUP_DESCRIPTION } from "./storageCopy.js";

export interface LibraryBackupCardProps {
  expanded: boolean;
  panelId: string;
  backupBusy: boolean;
  exportingBackup: boolean;
  restoringBackup: boolean;
  feedback: { tone: "success" | "error"; message: string } | null;
  onToggle: () => void;
  onExport: () => void;
  onPrepareRestore: () => void;
}

export function LibraryBackupCard({
  expanded,
  panelId,
  backupBusy,
  exportingBackup,
  restoringBackup,
  feedback,
  onToggle,
  onExport,
  onPrepareRestore,
}: LibraryBackupCardProps) {
  return (
    <div
      data-testid="library-backup-card"
      aria-busy={backupBusy ? true : undefined}
      className="flex flex-col gap-2.5 border-t border-outline-variant/60 px-2 py-1.5"
    >
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex min-w-0 items-center gap-1.5">
            <Button
              size="unstyled"
              variant="utility"
              type="button"
              aria-expanded={expanded}
              aria-controls={panelId}
              onClick={onToggle}
              className="-ml-1.5 inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-default px-1.5 py-1 text-left hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={Download} size="xs" className="text-on-surface-variant" />
              <h3 className="truncate font-label text-label-md text-on-surface">Library Backup</h3>
              <Icon
                icon={expanded ? ChevronDown : ChevronRight}
                size="xs"
                className="text-on-surface-variant"
              />
            </Button>
            <InfoTooltip label="About Library Backup">
              <span>{LIBRARY_BACKUP_DESCRIPTION}</span>
            </InfoTooltip>
          </div>
        </div>
        <p className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant">
          {LIBRARY_BACKUP_DESCRIPTION}
        </p>
      </div>

      <div
        id={panelId}
        data-testid="library-backup-panel"
        hidden={!expanded}
        className="flex flex-col gap-2"
      >
        {feedback?.tone === "success" ? (
          <output className="font-ui text-label-md text-primary">{feedback.message}</output>
        ) : feedback?.tone === "error" ? (
          <p role="alert" className="m-0 font-ui text-label-md text-status-err">
            {feedback.message}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-1">
          <Button
            size="unstyled"
            variant="utility"
            type="button"
            disabled={backupBusy}
            aria-busy={exportingBackup ? true : undefined}
            onClick={onExport}
            className="inline-flex cursor-pointer items-center gap-1 rounded-default px-2 py-1 font-label text-label-md font-medium text-on-surface-variant transition-colors duration-state-change hover:bg-surface-container hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-55"
          >
            <Icon icon={Download} size="xs" />
            <span>{exportingBackup ? "Backing up…" : "Back Up Now…"}</span>
          </Button>
          <Button
            size="unstyled"
            variant="utility"
            type="button"
            disabled={backupBusy}
            aria-busy={restoringBackup ? true : undefined}
            onClick={onPrepareRestore}
            className="inline-flex cursor-pointer items-center gap-1 rounded-default px-2 py-1 font-label text-label-md font-medium text-on-surface-variant transition-colors duration-state-change hover:bg-surface-container hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-55"
          >
            <Icon icon={History} size="xs" />
            <span>{restoringBackup ? "Restoring…" : "Restore…"}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
